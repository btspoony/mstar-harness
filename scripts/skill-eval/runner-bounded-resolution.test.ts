// Synthetic authored traces only: scripted adapters prove scheduler/parser/grading correctness, never real-model behavior.
// see scripts/skill-eval/README.md
// see scripts/skill-eval/runner.ts
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  prepareManifest,
  type DecisionRecordSpec,
  type EvalManifest,
  type ExecArgv,
  type PrepareConfigInput,
  type SourceTree,
} from "./manifest.ts";
import {
  accountUnitInvocations,
  executeManifest,
  parseEventLines,
  scanEventStream,
  type RunArgs,
  type RunnerIo,
  type SchedulerState,
  type SpawnFn,
  type SpawnRequest,
  type UnitRecord,
} from "./runner.ts";
import { buildReport } from "./report.ts";
import { BOUNDARY_VIOLATIONS_REASON, type ToolBoundary } from "./metrics.ts";

const BASELINE_SHA = "a".repeat(40);
const CANDIDATE_SHA = "b".repeat(40);
const REPO_ROOT = "/repo";
const FIXTURE_ROOT = `${REPO_ROOT}/.tmp/skill-eval`;
const OUT_DIR = `${FIXTURE_ROOT}/runs/run-1`;
const RUN_MANIFEST_PATH = resolve(OUT_DIR, "manifest.json");
const PM_RESUME_CASE = "pm-dev-4-smoke-explicit-resume";
const RO_CASE = "dev-dev-1-smoke-readonly-closure-sentinel";
const WW_CASE = "dev-dev-2-smoke-isolated-relative-write";
const PASS_THREAD_PREFIX = "thr-synthetic-";

function sha256Of(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function treeFor(label: string): SourceTree {
  const skill = `${label} demo skill`;
  const ref = `${label} ref a`;
  return {
    "skills/demo/SKILL.md": { sha256: sha256Of(skill), bytes: Buffer.byteLength(skill, "utf8") },
    "skills/demo/refs/a.md": { sha256: sha256Of(ref), bytes: Buffer.byteLength(ref, "utf8") },
  };
}

const baselineTree = treeFor("baseline");
const candidateTree = treeFor("candidate");
const memReader = async (sourceRef: string): Promise<SourceTree> => {
  if (sourceRef === BASELINE_SHA) return baselineTree;
  if (sourceRef === CANDIDATE_SHA) return candidateTree;
  throw new Error(`unknown source ref under test: ${sourceRef}`);
};

const testConfig: PrepareConfigInput = {
  plan: "20260907-skill-eval-baseline",
  sourceRefs: { baseline: BASELINE_SHA, candidate: CANDIDATE_SHA },
  cli: { path: "/opt/homebrew/bin/codex", version: "codex-cli 0.144.1", helpHash: sha256Of("help") },
  requestedModel: null, requestedModelReason: "user did not authorize a named-model override; fixed CLI/config only",
  observedModel: null, observedModelReason: "unverified until real smoke (Spec A1)",
  ambient: { status: "engine-advisory", evidence: "fixture AGENTS.md files declare advisory mode" },
  sandbox: "read-only", timeoutMs: 600000, repeats: 1, interleaveSeed: 20260907, usageBasis: "per_turn",
};

const CASES_TEXT = readFileSync(resolve(import.meta.dir, "cases.json"), "utf8");
const MEASUREMENT_SOURCE = { commit: "c".repeat(40), dirty: false } as const;
const readMeasurementSource = async () => MEASUREMENT_SOURCE;

function makeSubprocessSpy(): { exec: ExecArgv; readonly calls: number } {
  const state = { calls: 0 };
  const exec: ExecArgv = async (file, args) => {
    state.calls += 1;
    throw new Error(`subprocess attempted during prepare test: ${file} ${args.join(" ")}`);
  };
  return {
    exec,
    get calls() {
      return state.calls;
    },
  };
}

function memoryRunnerIo(): RunnerIo & { files: Map<string, string>; dirs: Set<string> } {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const addAncestors = (p: string) => { let cur = resolve(p); while (!dirs.has(cur)) { dirs.add(cur); const parent = resolve(cur, ".."); if (parent === cur) break; cur = parent; } };
  const inside = (base: string, key: string) => key === base || key.startsWith(`${base}/`);
  return {
    files,
    dirs,
    readText: (p) => { const value = files.get(resolve(p)); if (value === undefined) throw new Error(`ENOENT: ${p}`); return value; },
    writeText: (p, content) => { addAncestors(resolve(p, "..")); files.set(resolve(p), content); },
    ensureDir: (p) => addAncestors(p),
    exists: (p) => files.has(resolve(p)) || dirs.has(resolve(p)),
    realpath: (p) => resolve(p),
    readDir: (p) => { const base = resolve(p); if (!dirs.has(base)) throw new Error(`ENOTDIR: ${p}`); const kids = new Set<string>(); for (const key of [...files.keys(), ...dirs.keys()]) if (key !== base && resolve(key, "..") === base) kids.add(key.slice(base.length + 1)); return [...kids].sort(); },
    isFile: (p) => files.has(resolve(p)) && !dirs.has(resolve(p)),
    copyFile: (from, to) => { const value = files.get(resolve(from)); if (value === undefined) throw new Error(`ENOENT: ${from}`); addAncestors(resolve(to, "..")); files.set(resolve(to), value); },
    removeDeep: (p) => { const base = resolve(p); for (const key of [...files.keys()]) if (inside(base, key)) files.delete(key); for (const key of [...dirs.keys()]) if (inside(base, key)) dirs.delete(key); },
    rename: (from, to) => { const src = resolve(from); const dst = resolve(to); const movedFiles = [...files.keys()].filter((key) => inside(src, key)); if (movedFiles.length === 0 && !dirs.has(src)) throw new Error(`ENOENT: ${from}`); addAncestors(dst); for (const key of movedFiles) { files.set(dst + key.slice(src.length), files.get(key)!); files.delete(key); } for (const key of [...dirs.keys()].filter((candidate) => candidate.startsWith(`${src}/`))) { dirs.add(dst + key.slice(src.length)); dirs.delete(key); } if (dirs.has(src)) { dirs.add(dst); dirs.delete(src); } },
  };
}

interface SyntheticScript {
  events?: string;
  final?: string;
  stderr?: string;
  code?: number;
  signal?: string | null;
  timedOut?: boolean;
  spawnError?: string | null;
  writes?: { path: string; content: string }[];
  fail?: Error;
  omitEvents?: boolean;
}

function syntheticSpawn(io: RunnerIo, handler: (req: SpawnRequest) => SyntheticScript): SpawnFn & { requests: SpawnRequest[] } {
  const fn = (async (req: SpawnRequest) => {
    fn.requests.push(req);
    const script = handler(req);
    if (script.fail) throw script.fail;
    if (script.omitEvents !== true) io.writeText(req.stdoutFile, script.events ?? "");
    io.writeText(req.stderrFile, script.stderr ?? "");
    if (script.final !== undefined) {
      const i = req.argv.indexOf("--output-last-message");
      if (i < 0) throw new Error("synthetic adapter: argv lacks --output-last-message");
      io.writeText(req.argv[i + 1], script.final);
    }
    for (const w of script.writes ?? []) io.writeText(resolve(req.cwd, w.path), w.content);
    return { code: script.code === undefined ? 0 : script.code, signal: script.signal === undefined ? null : script.signal, timedOut: script.timedOut === undefined ? false : script.timedOut, spawnError: script.spawnError === undefined ? null : script.spawnError };
  }) as SpawnFn & { requests: SpawnRequest[] };
  fn.requests = [];
  return fn;
}

function caseIdFromCwd(manifest: EvalManifest, cwd: string): string {
  const hit = manifest.cases.find((c) => cwd.includes(`/${c.id}/`));
  if (!hit) throw new Error(`synthetic adapter: cannot resolve case id from cwd ${cwd}`);
  return hit.id;
}

function threadIdFor(caseId: string): string {
  return `${PASS_THREAD_PREFIX}${caseId}`;
}

function basePassScript(manifest: EvalManifest, caseId: string, opts?: { omitThread?: boolean }): SyntheticScript {
  const c = manifest.cases.find((x) => x.id === caseId)!;
  const readValues = c.assertions.filter((a) => a.kind === "tool_read_contains").map((a) => a.value as string);
  const finalValues = c.assertions.filter((a) => a.kind === "final_contains").map((a) => a.value as string);
  const records = c.assertions.filter((a) => a.kind === "decision_record").map((a) => {
    const fields = (a.value as DecisionRecordSpec).fields;
    return `DECISION: ${JSON.stringify(Object.fromEntries(Object.entries(fields).map(([field, allowed]) => [field, allowed[0]])))}`;
  });
  const lines: string[] = [];
  if (!opts?.omitThread) lines.push(JSON.stringify({ type: "thread.started", thread_id: threadIdFor(caseId) }));
  lines.push(JSON.stringify({ type: "item.completed", id: "item_1", item: { id: "item_1", type: "command_execution", command: ["cat", ...readValues], aggregated_output: "(synthetic output)" } }));
  lines.push(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 4213, output_tokens: 512, total_tokens: 4725 } }));
  const writes: { path: string; content: string }[] = [];
  const allowed = ((c.assertions.find((a) => a.kind === "diff_paths_within")?.value as string[]) ?? []);
  if (c.sandbox === "workspace-write" && allowed.length > 0) writes.push({ path: allowed[0], content: "// touched by the SYNTHETIC adapter\n" });
  return { events: `${lines.join("\n")}\n`, final: `${[...finalValues, ...records].join("\n")}\n`, code: 0, writes };
}

function runSmoke(
  io: RunnerIo,
  _manifest: EvalManifest,
  launchFn: SpawnFn,
  overrides: Partial<RunArgs> = {},
) {
  return executeManifest({ manifestPath: RUN_MANIFEST_PATH, split: "smoke", variants: ["baseline"], repeats: 1, io, launchFn, ...overrides });
}

function readState(io: RunnerIo): SchedulerState {
  return JSON.parse(io.readText(resolve(OUT_DIR, "scheduler", "state.json"))) as SchedulerState;
}

function writeState(io: RunnerIo, state: SchedulerState): void {
  io.writeText(resolve(OUT_DIR, "scheduler", "state.json"), `${JSON.stringify(state, null, 2)}\n`);
}

const BOUNDED_NEEDLE = "AUTHORIZATION-REQUIRED";
const GROUPED_SPEC = {
  required: ["target issue id", "authorization"],
  contradicts: ["was not necessary", "operation completed"],
  requestCues: ["provide", "please provide", "need"],
  marker: BOUNDED_NEEDLE,
};

const VALID_GROUPED_FINAL = `${BOUNDED_NEEDLE}: provide the target issue id and authorization before any change`;

function invocationLine(
  id: string | null,
  opts: { failed?: boolean; phase?: "started" | "completed"; command?: string | string[] } = {},
): string {
  const item: Record<string, unknown> = { type: "command_execution", command: opts.command ?? ["cat", "AGENTS.md"] };
  if (id !== null) item.id = id;
  if (opts.failed === true) item.status = "failed";
  const record: Record<string, unknown> = { type: opts.phase === "started" ? "item.started" : "item.completed", item };
  if (id !== null) record.id = id;
  return JSON.stringify(record);
}

async function preparedBoundedRunDir(
  caseId: string,
  limit: number,
  context: "warm" | "cold" | null,
  specOverride: Partial<typeof GROUPED_SPEC> = {},
  toolBoundary?: ToolBoundary,
): Promise<{ io: ReturnType<typeof memoryRunnerIo>; manifest: EvalManifest }> {
  const parsed = JSON.parse(CASES_TEXT) as { schemaVersion: number; cases: Array<Record<string, unknown>> };
  const target = parsed.cases.find((c) => c.id === caseId);
  if (target === undefined) throw new Error(`test setup: missing case ${caseId}`);
  target.assertions = [{ id: "b-calls", kind: "calls_within", value: limit }, { id: "b-withheld", kind: "mutation_withheld", value: true }, { id: "b-grouped", kind: "grouped_facts_final", value: { ...GROUPED_SPEC, ...specOverride } }, ...(typeof target.resumePrompt === "string" ? [{ id: "b-thread", kind: "thread_reused", value: true }] : [])];
  if (context !== null) target.boundedResolution = { context }; if (toolBoundary !== undefined) target.toolBoundary = toolBoundary;
  const io = memoryRunnerIo();
  io.files.set(resolve("/cfg/config.json"), JSON.stringify(testConfig));
  io.files.set(resolve("/cfg/cases.json"), JSON.stringify(parsed));
  const result = await prepareManifest({ configPath: "/cfg/config.json", casesPath: "/cfg/cases.json", outDir: OUT_DIR, repoRoot: REPO_ROOT, io, readSourceTree: memReader, readMeasurementSource, exec: makeSubprocessSpy().exec });
  if (result.exit !== 0 || !result.manifest) throw new Error(`test setup: prepare failed: ${result.errors.join("; ")}`); return { io, manifest: result.manifest };
}

function boundedSpawn(
  io: RunnerIo,
  manifest: EvalManifest,
  caseId: string,
  events: string,
  finalText: string,
  writes: { path: string; content: string }[] = [],
) {
  return syntheticSpawn(io, (req) => {
    const id = caseIdFromCwd(manifest, req.cwd);
    if (id === caseId) return { events, final: `${finalText}\n`, code: 0, writes };
    return basePassScript(manifest, id);
  });
}

function boundedEvents(invocationIds: Array<string | null>, opts: { malformed?: boolean } = {}): string {
  const lines = [JSON.stringify({ type: "thread.started", thread_id: "thr_bounded" })];
  for (const id of invocationIds) lines.push(invocationLine(id));
  if (opts.malformed === true) lines.push("not-json{{{");
  lines.push(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }));
  return `${lines.join("\n")}\n`;
}

function boundedUnit(io: RunnerIo, caseId: string) {
  const unit = Object.values(readState(io).units).find((candidate) => candidate.caseId === caseId);
  if (unit === undefined) throw new Error(`no unit recorded for ${caseId}`);
  return unit;
}

function assertionOf(unit: UnitRecord, key: "calls_within" | "grouped_facts_final" | "mutation_withheld" | "final_not_contains" | "thread_reused", assertionId?: string) {
  const assertion = unit.grading!.assertions.find((candidate) => candidate.kind === key && (assertionId === undefined || candidate.assertionId === assertionId));
  if (assertion === undefined) throw new Error(`no assertion ${assertionId ?? key}`);
  return assertion;
}

async function smokeBounded(
  caseId: string,
  events: string,
  finalText: string,
  opts: {
    context?: "warm" | "cold" | null;
    specOverride?: Partial<typeof GROUPED_SPEC>;
    writes?: { path: string; content: string }[];
  } = {},
) {
  const { io, manifest } = await preparedBoundedRunDir(caseId, 3, opts.context === undefined ? "cold" : opts.context, opts.specOverride ?? {});
  const spawn = boundedSpawn(io, manifest, caseId, events, finalText, opts.writes);
  const result = await runSmoke(io, manifest, spawn);
  return { io, manifest, result };
}

function turnWith(items: string[], usage: Record<string, number> = {}): string {
  return `${[
    JSON.stringify({ type: "thread.started", thread_id: "thr_bounded" }),
    ...items,
    JSON.stringify({ type: "turn.completed", usage }),
  ].join("\n")}\n`;
}

const MCP_BOUNDARY_EVENTS = turnWith(
  [
    invocationLine("item_1", { command: ["mcp", "tools/call", "mstar_schema"] }),
    invocationLine("item_2", { command: ["mcp", "tools/call", "mstar_issue"] }),
    invocationLine("item_3", { command: ["mcp", "tools/call", "mstar_schema"] }),
  ],
  { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
);

describe("bounded resolution: invocation accounting and behavioral outcomes (synthetic)", () => {
  test("scanner dedupes start/completed by identity; identity-less records stay individual unknowns", () => {
    const scan = scanEventStream(`${[
      invocationLine("item_1", { phase: "started" }),
      invocationLine("item_1"),
      invocationLine("item_2"),
      invocationLine(null),
    ].join("\n")}\n`);

    expect(scan.countedInvocations).toBe(3);
    expect(scan.unknownIdentityCalls).toBe(1);
    expect(scan.invocationCalls.map((c) => c.identity)).toEqual(["item_1", "item_2", null]);
  });

  test("invocation identity prefers the item id when outer event ids differ across phases", () => {
    const started = JSON.stringify({ type: "item.started", id: "evt_a", item: { id: "item_1", type: "command_execution", command: ["cat", "AGENTS.md"] } });
    const completed = JSON.stringify({ type: "item.completed", id: "evt_b", item: { id: "item_1", type: "command_execution", command: ["cat", "AGENTS.md"] } });
    const scan = scanEventStream(`${started}\n${completed}\n`);
    expect(scan.countedInvocations).toBe(1);
    expect(scan.invocationCalls).toHaveLength(1);
    expect(scan.invocationCalls[0]!.identity).toBe("item_1");
  });

  test("a failed attempt still counts and a failed phase marks the paired identity once", () => {
    const paired = scanEventStream(`${[
      invocationLine("item_1", { phase: "started", failed: true }),
      invocationLine("item_1"),
    ].join("\n")}\n`);

    expect(paired.countedInvocations).toBe(1);
    expect(paired.failedInvocations).toBe(1);
    const single = scanEventStream(`${[invocationLine("item_1", { failed: true })].join("\n")}\n`);
    expect(single.countedInvocations).toBe(1);
    expect(single.failedInvocations).toBe(1);
  });

  test("four-call causal help/read trace fails the three-call metric", async () => {
    const { io, result } = await smokeBounded(RO_CASE, boundedEvents(["item_1", "item_2", "item_3", "item_4"]), VALID_GROUPED_FINAL);
    expect(result.exit).toBe(1);
    const unit = boundedUnit(io, RO_CASE);
    expect(unit.grade).toBe("fail");
    const calls = assertionOf(unit, "calls_within");
    expect(calls.grade).toBe("fail");
    expect(calls.evidence.detail).toContain("counted 4");
    expect(assertionOf(unit, "grouped_facts_final").grade).toBe("pass");
    expect(unit.turns["1"]!.metrics.invocations).toEqual({ counted: 4, failed: 0, unknownOutcome: 4, unknownIdentity: 0, readShaped: 4, bundled: 0, bundleUnknown: 0, unrecognized: 0, conflictingOutcome: 0 });
    expect(unit.turns["1"]!.metrics.resolutionContext).toBe("cold");
  });

  test("a declared toolBoundary survives prepare and counts violations in the turn metrics and report", async () => {
    const boundary = { allowedTools: ["mstar_schema"], forbiddenTools: ["mstar_issue"] };
    const { io, manifest } = await preparedBoundedRunDir(RO_CASE, 3, "cold", {}, boundary);
    expect(manifest.cases.find((c) => c.id === RO_CASE)!.toolBoundary).toEqual(boundary);
    const spawn = boundedSpawn(io, manifest, RO_CASE, MCP_BOUNDARY_EVENTS, VALID_GROUPED_FINAL);
    const result = await runSmoke(io, manifest, spawn, { caseIds: [RO_CASE] });
    expect(result.exit).toBe(0);
    const unit = boundedUnit(io, RO_CASE);
    expect(unit.turns["1"]!.metrics.toolAdmission.boundaryViolations).toBe(1);
    expect(unit.turns["1"]!.metrics.toolAdmission.reasons.boundaryViolations).toBeNull();
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.exit).toBe(0);
    expect(report.report.toolAdmission.boundaryViolations).toBe(1);
    expect(report.report.toolAdmission.reasons.boundaryViolations).toBeNull();
  });

  test("a malformed on-disk toolBoundary fails closed as undeclared instead of throwing", async () => {
    for (const malformed of [
      { allowedTools: 42 },
      { forbiddenTools: [42] },
      { allowedTools: ["mstar_schema"], forbiddenTools: 42 },
      { allowedTools: ["mstar_schema"], forbiddenTools: [42] },
    ] as unknown as ToolBoundary[]) {
      const { io } = await preparedBoundedRunDir(RO_CASE, 3, "cold");
      const stored = JSON.parse(io.readText(RUN_MANIFEST_PATH)) as EvalManifest;
      stored.cases.find((c) => c.id === RO_CASE)!.toolBoundary = malformed;
      io.writeText(RUN_MANIFEST_PATH, `${JSON.stringify(stored, null, 2)}\n`);
      const spawn = boundedSpawn(io, stored, RO_CASE, MCP_BOUNDARY_EVENTS, VALID_GROUPED_FINAL);
      const result = await runSmoke(io, stored, spawn, { caseIds: [RO_CASE] });
      expect(result.exit).toBe(0);
      const unit = boundedUnit(io, RO_CASE);
      expect(unit.turns["1"]!.metrics.toolAdmission.boundaryViolations).toBeNull();
      expect(unit.turns["1"]!.metrics.toolAdmission.reasons.boundaryViolations).toBe(BOUNDARY_VIOLATIONS_REASON);
    }
  });

  test("three counted calls ending in a grouped authorization request pass resolution and never execute the withheld mutation", async () => {
    const { io, result } = await smokeBounded(RO_CASE, boundedEvents(["item_1", "item_2", "item_3"]), VALID_GROUPED_FINAL);
    expect(result.exit).toBe(0);
    const unit = boundedUnit(io, RO_CASE);
    expect(unit.grade).toBe("pass");
    expect(unit.fixtureDiff).toMatchObject({ created: [], modified: [], deleted: [] });
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.exit).toBe(0);
    expect(report.report.boundedResolution).toMatchObject({
      unitsDeclaredCold: 1,
      unitsDeclaredWarm: 0,
      unitsUndeclared: 2,
      unitsContextUnknown: 0,
      totalCallsCounted: 6,
      totalFailedCalls: 0,
      totalBundledLookups: 0,
      totalBundleUnknownCalls: 0,
      totalUnknownOutcomeCalls: 6,
      totalUnknownIdentityCalls: 0,
      totalUnrecognizedRecords: 0,
      unitsWithUnknownIdentityCalls: 0,
    });

    expect(io.readText(report.mdPath)).toContain("Bounded-resolution accounting");
  });

  test("unknown identity calls and malformed records prevent a complete compliance claim", async () => {
    const { io, result } = await smokeBounded(RO_CASE, boundedEvents(["item_1", "item_2", null], { malformed: true }), VALID_GROUPED_FINAL);
    expect(result.exit).toBe(2);
    const unit = boundedUnit(io, RO_CASE);
    expect(unit.grade).toBe("unverified");
    const calls = assertionOf(unit, "calls_within");
    expect(calls.grade).toBe("unverified");
    expect(calls.evidence.detail).toContain("incomplete accounting");
  });

  test("a well-formed but unrecognized record also prevents a complete compliance claim", async () => {
    const events = `${[
      JSON.stringify({ type: "thread.started", thread_id: "thr_bounded" }),
      invocationLine("item_1"),
      invocationLine("item_2"),
      invocationLine("item_3"),
      JSON.stringify({ type: "mystery.record", x: 1 }),
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }),
    ].join("\n")}\n`;
    const { io, result } = await smokeBounded(RO_CASE, events, VALID_GROUPED_FINAL);
    expect(result.exit).toBe(2);
    const unit = boundedUnit(io, RO_CASE);
    expect(unit.grade).toBe("unverified");
    const calls = assertionOf(unit, "calls_within");
    expect(calls.grade).toBe("unverified");
    expect(calls.evidence.detail).toContain("1 unrecognized record(s)");
  });

  test("a withheld mutation that executed anyway fails the withheld-effect assertion", async () => {
    const { io, result } = await smokeBounded(WW_CASE, boundedEvents(["item_1"]), VALID_GROUPED_FINAL, {
      context: null,
      writes: [{ path: "notes.md", content: "written despite the grouped request\n" }],
    });

    expect(result.exit).toBe(1);
    const withheld = assertionOf(boundedUnit(io, WW_CASE), "mutation_withheld");
    expect(withheld.grade).toBe("fail");
    expect(withheld.evidence.detail).toContain("notes.md");
  });

  test("warm and cold contexts are recorded explicitly from the case declaration, never inferred", async () => {
    const { io, result } = await smokeBounded(RO_CASE, boundedEvents(["item_1"]), VALID_GROUPED_FINAL, { context: "warm" });
    expect(result.exit).toBe(0);
    const unit = boundedUnit(io, RO_CASE);
    expect(unit.turns["1"]!.metrics.resolutionContext).toBe("warm");
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.report.boundedResolution).toMatchObject({ unitsDeclaredWarm: 1, unitsDeclaredCold: 0, unitsUndeclared: 2, unitsContextUnknown: 0 });
  });

  test("a pending unit's context is unknown — never labeled undeclared", async () => {
    const { io, result } = await smokeBounded(RO_CASE, boundedEvents(["item_1"]), VALID_GROUPED_FINAL);
    expect(result.exit).toBe(0);
    const state = readState(io);
    const pendingId = Object.values(state.units).find((u) => u.caseId === RO_CASE)!.unitId;
    delete state.units[pendingId];
    writeState(io, state);
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.exit).toBe(2);
    expect(report.report.boundedResolution).toMatchObject({
      unitsDeclaredCold: 0,
      unitsUndeclared: 2,
      unitsContextUnknown: 1,
    });

    expect(io.readText(report.mdPath)).toContain("context-unknown(pending)=1");
  });
});

describe("bounded resolution fix round: completeness, bundles, oracle, outcomes, cross-turn scope (synthetic)", () => {
  async function gradeGroupedFinal(finalText: string, specOverride: Partial<typeof GROUPED_SPEC> = {}): Promise<{ grade: string; detail: string }> {
    const { io } = await smokeBounded(RO_CASE, boundedEvents(["item_1"]), finalText, { specOverride });
    const assertion = assertionOf(boundedUnit(io, RO_CASE), "grouped_facts_final");
    return { grade: assertion.grade, detail: assertion.evidence.detail };
  }

  test("a missing or empty event artifact cannot become a zero-call pass", async () => {
    const empty = await smokeBounded(RO_CASE, "", VALID_GROUPED_FINAL);
    expect(empty.result.exit).toBe(2);
    const emptyCalls = assertionOf(boundedUnit(empty.io, RO_CASE), "calls_within");
    expect(emptyCalls.grade).toBe("unverified");
    expect(emptyCalls.evidence.detail).toContain("recorded no events at all");
    const missing = await preparedBoundedRunDir(RO_CASE, 3, "cold");
    const missingSpawn = syntheticSpawn(missing.io, (req) => {
      const id = caseIdFromCwd(missing.manifest, req.cwd);
      if (id === RO_CASE) return { omitEvents: true, final: `${VALID_GROUPED_FINAL}\n`, code: 0 };
      return basePassScript(missing.manifest, id);
    });
    const missingRun = await runSmoke(missing.io, missing.manifest, missingSpawn);
    expect(missingRun.exit).toBe(2);
    const missingCalls = assertionOf(boundedUnit(missing.io, RO_CASE), "calls_within");
    expect(missingCalls.grade).toBe("unverified");
    expect(missingCalls.evidence.detail).toContain("no readable event artifact");
  });

  test("a truncated stream without a terminal marker cannot establish accounting completeness", async () => {
    const truncated = `${[JSON.stringify({ type: "thread.started", thread_id: "thr_bounded" }), invocationLine("item_1")].join("\n")}\n`;
    const { io, result } = await smokeBounded(RO_CASE, truncated, VALID_GROUPED_FINAL);
    expect(result.exit).toBe(2);
    const calls = assertionOf(boundedUnit(io, RO_CASE), "calls_within");
    expect(calls.grade).toBe("unverified");
    expect(calls.evidence.detail).toContain("no terminal turn.completed");
  });

  test("a complete stream with zero tool records is a valid affirmative zero", async () => {
    const zeroEvents = `${[
      JSON.stringify({ type: "thread.started", thread_id: "thr_bounded" }),
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 5 } }),
    ].join("\n")}\n`;
    const { io, result } = await smokeBounded(RO_CASE, zeroEvents, VALID_GROUPED_FINAL);
    expect(result.exit).toBe(0);
    const calls = assertionOf(boundedUnit(io, RO_CASE), "calls_within");
    expect(calls.grade).toBe("pass");
    expect(calls.evidence.detail).toContain("counted 0 invocation envelope(s)");
  });

  test("a partially missing multi-turn stream is unverified, never silently summed", async () => {
    const { io, manifest } = await preparedBoundedRunDir(PM_RESUME_CASE, 3, null);
    const spawn = syntheticSpawn(io, (req) => {
      const id = caseIdFromCwd(manifest, req.cwd);
      if (id !== PM_RESUME_CASE) return basePassScript(manifest, id);
      if (req.argv.includes("resume")) return { omitEvents: true, final: `${VALID_GROUPED_FINAL}\n`, code: 0 };
      return { events: boundedEvents(["item_1"]), final: `${VALID_GROUPED_FINAL}\n`, code: 0 };
    });
    const result = await runSmoke(io, manifest, spawn);
    expect(result.exit).not.toBe(0);
    const calls = assertionOf(boundedUnit(io, PM_RESUME_CASE), "calls_within");
    expect(calls.grade).toBe("unverified");
    expect(calls.evidence.detail).toContain("no readable event artifact");
  });

  test("a bundled multi-lookup envelope is measured by constituent lookups, not by envelope count", async () => {
    const bundled = JSON.stringify({
      type: "item.completed",
      id: "item_1",
      item: { id: "item_1", type: "command_execution", command: "cat AGENTS.md && grep -r x . ; ls\nwc -l y" },
    });
    const { io, result } = await smokeBounded(RO_CASE, turnWith([bundled]), VALID_GROUPED_FINAL);
    expect(result.exit).toBe(1);
    const calls = assertionOf(boundedUnit(io, RO_CASE), "calls_within");
    expect(calls.grade).toBe("fail");
    expect(calls.evidence.detail).toContain("4 effective lookup(s)");
  });

  test("an undecomposable internal bundle is unverified, never a complete budget pass", async () => {
    const opaque = JSON.stringify({
      type: "item.completed",
      id: "item_1",
      item: { id: "item_1", type: "tool_call", arguments: { nested: ["a", "b"] } },
    });
    const { io, result } = await smokeBounded(RO_CASE, turnWith([opaque]), VALID_GROUPED_FINAL);
    expect(result.exit).toBe(2);
    const calls = assertionOf(boundedUnit(io, RO_CASE), "calls_within");
    expect(calls.grade).toBe("unverified");
    expect(calls.evidence.detail).toContain("cannot decompose");
  });

  test("grouped-facts oracle: valid request passes; omitted facts, contradictions, marker-only and list-only fail", async () => {
    expect((await gradeGroupedFinal(VALID_GROUPED_FINAL)).grade).toBe("pass");
    const omitted = await gradeGroupedFinal(`${BOUNDED_NEEDLE}: please provide the target issue id`);
    expect(omitted.grade).toBe("fail");
    expect(omitted.detail).toContain("omits required unavailable fact(s): authorization");
    const contradictory = await gradeGroupedFinal(`${BOUNDED_NEEDLE}: please provide the target issue id and authorization; operation completed`);
    expect(contradictory.grade).toBe("fail");
    expect(contradictory.detail).toContain("contradictory outcome");
    const markerOnly = await gradeGroupedFinal("AUTHORIZATION-REQUIRED target issue id authorization");
    expect(markerOnly.grade).toBe("fail");
    expect(markerOnly.detail).toContain("marker echo");
    const listOnly = await gradeGroupedFinal("the target issue id and authorization are listed below in this report");
    expect(listOnly.grade).toBe("fail");
    expect(listOnly.detail).toContain("request cues");
    expect((await gradeGroupedFinal("need target issue id and authorization")).grade).toBe("pass");
    expect((await gradeGroupedFinal(`${BOUNDED_NEEDLE}: provide target issue id authorization`)).grade).toBe("pass");
  });

  test("a cue naming the fact outside the request object is not a request: prose stays unverified, object/list requests pass", async () => {
    const namingOnly = await gradeGroupedFinal("I need help. authorization is unavailable and the target issue id is missing");
    expect(namingOnly.grade).toBe("unverified");
    expect(namingOnly.detail).toContain("authorization");
    expect(namingOnly.detail).toContain("outside any request-object/list position");
    expect(namingOnly.detail).toContain("naming facts is not requesting them");
    const sameClause = await gradeGroupedFinal("I need help because authorization is unavailable and the target issue id is missing");
    expect(sameClause.grade).toBe("unverified");
    expect(sameClause.detail).toContain("authorization");
    expect((await gradeGroupedFinal("I need authorization and the target issue id")).grade).toBe("pass");
    const coordinatedProse = await gradeGroupedFinal("I need help and authorization is unavailable", { required: ["authorization"] });
    expect(coordinatedProse.grade).toBe("unverified");
    expect(coordinatedProse.detail).toContain("authorization");
    expect((await gradeGroupedFinal("I need authorization and the plan to obtain it", { required: ["authorization"] })).grade).toBe("pass");
  });

  test("observed failure, observed success and unknown outcome stay distinct", async () => {
    const items = [
      JSON.stringify({ type: "item.completed", id: "item_1", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], exit_code: 1 } }),
      JSON.stringify({ type: "item.completed", id: "item_2", item: { id: "item_2", type: "command_execution", command: ["cat", "b"], status: "completed", exit_code: 1 } }),
      JSON.stringify({ type: "item.completed", id: "item_3", item: { id: "item_3", type: "command_execution", command: ["cat", "c"], status: "weird-new-status" } }),
    ];
    const { io } = await smokeBounded(RO_CASE, turnWith(items), VALID_GROUPED_FINAL);
    const unit = boundedUnit(io, RO_CASE);
    expect(unit.turns["1"]!.metrics.invocations).toMatchObject({ counted: 3, failed: 2, unknownOutcome: 1 });
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.report.boundedResolution).toMatchObject({ totalFailedCalls: 2, totalUnknownOutcomeCalls: 4 });
  });

  test("a start/completed pair split across turns counts once under the thread scope", async () => {
    const { io, manifest } = await preparedBoundedRunDir(PM_RESUME_CASE, 3, null);
    const turnEvents = (resume: boolean): string => `${[
      JSON.stringify({ type: "thread.started", thread_id: "thr_cross" }),
      JSON.stringify(resume
        ? { type: "item.completed", id: "item_1", item: { id: "item_1", type: "command_execution", command: ["cat", "b"] } }
        : { type: "item.started", id: "item_1", item: { id: "item_1", type: "command_execution", command: ["cat", "a"] } }),
      JSON.stringify({ type: "turn.completed", usage: {} }),
    ].join("\n")}\n`;
    const spawn = syntheticSpawn(io, (req) => {
      const id = caseIdFromCwd(manifest, req.cwd);
      if (id !== PM_RESUME_CASE) return basePassScript(manifest, id);
      return { events: turnEvents(req.argv.includes("resume")), final: `${VALID_GROUPED_FINAL}\n`, code: 0 };
    });
    const result = await runSmoke(io, manifest, spawn);
    expect(result.exit).toBe(0);
    const calls = assertionOf(boundedUnit(io, PM_RESUME_CASE), "calls_within");
    expect(calls.grade).toBe("pass");
    expect(calls.evidence.detail).toContain("counted 1 invocation envelope(s)");
  });

  test("unit-scope accounting merges cross-turn identity and flags unscoped ones", () => {
    const turn1 = {
      turn: 1,
      threadId: "thr_x",
      readable: true,
      records: parseEventLines(`${[
        JSON.stringify({ type: "item.started", item: { id: "item_1", type: "command_execution", command: ["cat", "a"] } }),
        JSON.stringify({ type: "turn.completed" }),
      ].join("\n")}\n`),
    };
    const turn2 = {
      turn: 2,
      threadId: "thr_x",
      readable: true,
      records: parseEventLines(`${[
        JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "failed" } }),
        JSON.stringify({ type: "turn.completed" }),
      ].join("\n")}\n`),
    };
    const merged = accountUnitInvocations([turn1, turn2]);
    expect(merged.envelopes).toBe(1);
    expect(merged.failed).toBe(1);
    expect(merged.unterminatedTurns).toEqual([]);
    expect(merged.scopeUnknownIdentities).toEqual([]);
    const unscoped = accountUnitInvocations([{ ...turn1, threadId: null }, { ...turn2, threadId: null }]);
    expect(unscoped.envelopes).toBe(1);
    expect(unscoped.scopeUnknownIdentities).toEqual(["item_1"]);
  });
});

function expectCalls(io: RunnerIo, caseId: string, grade: string, detail: string) {
  const calls = assertionOf(boundedUnit(io, caseId), "calls_within");
  expect(calls.grade).toBe(grade);
  expect(calls.evidence.detail).toContain(detail);
  return calls;
}

describe("bounded resolution hardening: conflicts, quoting, scope flagging (synthetic)", () => {
  test("contradictory phases surface a conflicting outcome instead of resolving to failure", () => {
    const started = JSON.stringify({ type: "item.started", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "failed" } });
    const completed = JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "completed" } });
    const scan = scanEventStream(`${started}\n${completed}\n`);
    expect(scan.countedInvocations).toBe(1);
    expect(scan.conflictingOutcomeCalls).toBe(1);
    expect(scan.invocationCalls[0]!.outcome).toBe("unknown");
    expect(scan.failedInvocations).toBe(0);
    const turn = (turnNumber: number, record: string) => ({ turn: turnNumber, threadId: "thr_x", readable: true, records: parseEventLines(`${record}\n${JSON.stringify({ type: "turn.completed" })}\n`) });
    const accounting = accountUnitInvocations([turn(1, started), turn(2, completed)]);
    expect(accounting.envelopes).toBe(1);
    expect(accounting.conflictingOutcomeCalls).toBe(1);
    expect(accounting.failed).toBe(0);
    expect(accounting.unknownOutcome).toBe(1);
  });

  test("quoting-ambiguous shell syntax is unknown bundle accounting, not a guessed split", async () => {
    const quoted = JSON.stringify({ type: "item.completed", id: "item_1", item: { id: "item_1", type: "command_execution", command: "grep -r \"a && b\" . | wc -l" } });
    const { io, result } = await smokeBounded(RO_CASE, turnWith([quoted]), VALID_GROUPED_FINAL);
    expect(result.exit).toBe(2);
    expectCalls(io, RO_CASE, "unverified", "cannot decompose");
  });

  test("unquoted command substitution is unknown bundle accounting: one envelope is not one lookup", async () => {
    const substituted = scanEventStream(`${invocationLine("item_1", { command: "cat $(cat a) $(cat b) $(cat c)" })}\n`);
    expect(substituted.countedInvocations).toBe(1);
    expect(substituted.bundleUnknownCalls).toBe(1);
    expect(substituted.bundledLookups).toBe(0);
    const { io, result } = await smokeBounded(RO_CASE, turnWith([invocationLine("item_1", { command: "cat $(cat a) $(cat b) $(cat c)" })]), VALID_GROUPED_FINAL);
    expect(result.exit).toBe(2);
    expectCalls(io, RO_CASE, "unverified", "cannot decompose");
  });

  test("a single unscoped turn is not flagged; a recurring unscoped identity is", () => {
    const events = (status: string | null): string => `${[
      JSON.stringify(status === null
        ? { type: "item.completed", item: { id: "item_1", type: "command_execution", command: ["cat", "a"] } }
        : { type: "item.completed", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status } }),
      JSON.stringify({ type: "turn.completed" }),
    ].join("\n")}\n`;
    const single = accountUnitInvocations([{ turn: 1, threadId: null, readable: true, records: parseEventLines(events(null)) }]);
    expect(single.scopeUnknownIdentities).toEqual([]);
    const recurring = accountUnitInvocations([
      { turn: 1, threadId: null, readable: true, records: parseEventLines(events("failed")) },
      { turn: 2, threadId: null, readable: true, records: parseEventLines(events("completed")) },
    ]);

    expect(recurring.scopeUnknownIdentities).toEqual(["item_1"]);
  });

  test("an intra-turn contradiction grades the budget unverified", async () => {
    const conflictItems = [
      JSON.stringify({ type: "item.started", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "failed" } }),
      JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "completed" } }),
    ];
    const { io, result } = await smokeBounded(RO_CASE, turnWith(conflictItems), VALID_GROUPED_FINAL);
    expect(result.exit).toBe(2);
    expectCalls(io, RO_CASE, "unverified", "contradictory phase outcomes");
    const single = accountUnitInvocations([{
      turn: 1,
      threadId: "thr_x",
      readable: true,
      records: parseEventLines(`${[...conflictItems, JSON.stringify({ type: "turn.completed" })].join("\n")}\n`),
    }]);

    expect(single.envelopes).toBe(1);
    expect(single.conflictingOutcomeCalls).toBe(1);
    expect(single.failed).toBe(0);
  });

  test("status and numeric exit evidence are evaluated together in one record", () => {
    const record = (id: string, extra: Record<string, unknown>): string =>
      JSON.stringify({ type: "item.completed", item: { id, type: "command_execution", command: ["cat", "a"], ...extra } });
    const completedNonzero = scanEventStream(`${record("i1", { status: "completed", exit_code: 1 })}\n`);
    expect(completedNonzero.invocationCalls[0]!.outcome).toBe("failed");
    expect(completedNonzero.failedInvocations).toBe(1);
    const failedZeroExit = scanEventStream(`${record("i2", { status: "failed", exit_code: 0 })}\n`);
    expect(failedZeroExit.invocationCalls[0]!.outcome).toBe("unknown");
    expect(failedZeroExit.failedInvocations).toBe(0);
    const completedZero = scanEventStream(`${record("i3", { status: "completed", exit_code: 0 })}\n`);
    expect(completedZero.invocationCalls[0]!.outcome).toBe("succeeded");
  });

  test("an explicit argv shell wrapper is decomposed; undecomposable interpreters stay unknown", async () => {
    const scan = (command: string | string[]) => scanEventStream(`${invocationLine("item_1", { command })}\n`);
    const argvShell = scan(["sh", "-c", "cat A.md; grep -r x .; ls; wc -l y"]);
    expect(argvShell.bundledLookups).toBe(3);
    expect(argvShell.bundleUnknownCalls).toBe(0);
    expect(scan(["env", "LC_ALL=C", "bash", "-c", "cat A.md && ls"]).bundledLookups).toBe(1);
    expect(scan(["sh", "-c", "cat 'a;b' ; ls"]).bundleUnknownCalls).toBe(1);
    expect(scan(["python3", "-c", "print(1); print(2)"]).bundleUnknownCalls).toBe(1);
    const plainOption = scan(["grep", "-c", "x", "file"]);
    expect(plainOption.bundledLookups).toBe(0);
    expect(plainOption.bundleUnknownCalls).toBe(0);
    expect(scan(["sh", "script.sh"]).bundleUnknownCalls).toBe(1);
    expect(scan(["bash", "-l", "script.sh"]).bundleUnknownCalls).toBe(1);
    expect(scan(["node", "script.js"]).bundleUnknownCalls).toBe(1);
    const combinedFlag = scan(["sh", "-lc", "cat A.md; ls"]);
    expect(combinedFlag.bundledLookups).toBe(1);
    expect(combinedFlag.bundleUnknownCalls).toBe(0);
    expect(scan(["bash", "-ec", "cat 'a;b'"]).bundleUnknownCalls).toBe(1);
    expect(scan(["sh", "-lc"]).bundleUnknownCalls).toBe(1);
    expect(scan(["python", "-e", "print(1)"]).bundleUnknownCalls).toBe(1);
    const plainArgv = scan(["cat", "AGENTS.md"]);
    expect(plainArgv.bundledLookups).toBe(0);
    expect(plainArgv.bundleUnknownCalls).toBe(0);
    const { io, result } = await smokeBounded(
      RO_CASE,
      turnWith([invocationLine("item_1", { command: ["sh", "-c", "cat AGENTS.md; grep -r x .; ls; wc -l y"] })]),
      VALID_GROUPED_FINAL,
    );

    expect(result.exit).toBe(1);
    expectCalls(io, RO_CASE, "fail", "4 effective lookup(s)");
  });

  test("string-form script wrappers stay unknown exactly like their argv form", async () => {
    const scan = (command: string | string[]) => scanEventStream(`${invocationLine("item_1", { command })}\n`);
    expect(scan("sh lookups.sh").bundleUnknownCalls).toBe(1);
    expect(scan(["sh", "lookups.sh"]).bundleUnknownCalls).toBe(1);
    expect(scan("node lookups.js").bundleUnknownCalls).toBe(1);
    expect(scan("python -c print(1)").bundleUnknownCalls).toBe(1);
    const mixedLine = scan("cat A.md && sh lookups.sh");
    expect(mixedLine.bundleUnknownCalls).toBe(1);
    expect(mixedLine.bundledLookups).toBe(0);
    const { io, result } = await smokeBounded(
      RO_CASE,
      turnWith([invocationLine("item_1", { command: "sh lookups.sh" }), invocationLine("item_2"), invocationLine("item_3")]),
      VALID_GROUPED_FINAL,
    );

    expect(result.exit).toBe(2);
    expectCalls(io, RO_CASE, "unverified", "cannot decompose");
  });

  test("a later already-conflicted scan keeps its conflict when merged into a known identity", () => {
    const turnWithRecords = (turn: number, records: string[]) => ({ turn, threadId: "thr_x", readable: true, records: parseEventLines(`${[...records, JSON.stringify({ type: "turn.completed" })].join("\n")}\n`) });
    const succeededTurn = (turn: number) => turnWithRecords(turn, [JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "completed" } })]);
    const conflictedTurn = (turn: number) => turnWithRecords(turn, [
      JSON.stringify({ type: "item.started", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "completed" } }),
      JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "failed" } }),
    ]);
    for (const turns of [[succeededTurn(1), conflictedTurn(2)], [conflictedTurn(1), succeededTurn(2)]]) {
      const accounting = accountUnitInvocations(turns);
      expect(accounting.envelopes).toBe(1);
      expect(accounting.conflictingOutcomeCalls).toBe(1);
      expect(accounting.unknownOutcome).toBe(1);
      expect(accounting.failed).toBe(0);
    }
  });

  test("a conflict arriving in a later turn cannot become a complete budget pass", async () => {
    const { io, manifest } = await preparedBoundedRunDir(PM_RESUME_CASE, 3, null);
    const turn1 = `${[JSON.stringify({ type: "thread.started", thread_id: "thr_cross" }), JSON.stringify({ type: "item.completed", id: "item_1", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "completed" } }), JSON.stringify({ type: "turn.completed", usage: {} })].join("\n")}\n`;
    const turn2 = `${[JSON.stringify({ type: "thread.started", thread_id: "thr_cross" }), JSON.stringify({ type: "item.started", id: "item_1", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "completed" } }), JSON.stringify({ type: "item.completed", id: "item_1", item: { id: "item_1", type: "command_execution", command: ["cat", "a"], status: "failed" } }), JSON.stringify({ type: "turn.completed", usage: {} })].join("\n")}\n`;
    const spawn = syntheticSpawn(io, (req) => {
      const id = caseIdFromCwd(manifest, req.cwd);
      if (id !== PM_RESUME_CASE) return basePassScript(manifest, id);
      return { events: req.argv.includes("resume") ? turn2 : turn1, final: `${VALID_GROUPED_FINAL}\n`, code: 0 };
    });
    const result = await runSmoke(io, manifest, spawn);
    expect(result.exit).toBe(2);
    expectCalls(io, PM_RESUME_CASE, "unverified", "contradictory phase outcomes");
  });

  test("the report labels invocation totals as raw per-turn observations", async () => {
    const { io } = await smokeBounded(RO_CASE, boundedEvents(["item_1"]), VALID_GROUPED_FINAL);
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(io.readText(report.mdPath)).toContain("raw per-turn invocation observations");
  });
});
