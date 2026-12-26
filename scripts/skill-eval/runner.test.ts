// Synthetic authored traces only: scripted adapters prove scheduler/parser/grading correctness, never real-model behavior.
// see scripts/skill-eval/README.md
// see scripts/skill-eval/runner.ts
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, test } from "bun:test";
import {
  canonicalJson,
  computeConfigHash,
  prepareManifest,
  type DecisionRecordSpec,
  type EvalManifest,
  type ExecArgv,
  type PrepareConfigInput,
  type SourceTree,
} from "./manifest.ts";
import {
  assertResumeAllowed,
  buildFirstTurnArgv,
  buildResumeArgv,
  defaultLaunchFn,
  manifestIntegrityErrors,
  recordedTurn1Identity,
  rejectForbiddenFlags,
  ResumeRejectionError,
  RUNNER_SCHEMA_VERSION,
  executeManifest,
  scheduleOrder,
  validateAuthoredCorpusManifest,
  type RunArgs,
  type RunnerIo,
  type RunResult,
  type SchedulerState,
  type SpawnFn,
  type SpawnRequest,
} from "./runner.ts";
import { buildReport } from "./report.ts";
import type { UsageBasis } from "./metrics.ts";

const BASELINE_SHA = "a".repeat(40);
const CANDIDATE_SHA = "b".repeat(40);
const REPO_ROOT = "/repo";
const FIXTURE_ROOT = `${REPO_ROOT}/.tmp/skill-eval`;
const OUT_DIR = `${FIXTURE_ROOT}/runs/run-1`;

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

function sha256Of(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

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

const MEASUREMENT_SOURCE = { commit: "c".repeat(40), dirty: false } as const;
const readMeasurementSource = async () => MEASUREMENT_SOURCE;
const RUN_MANIFEST_PATH = resolve(OUT_DIR, "manifest.json");
const PM_RESUME_CASE = "pm-dev-4-smoke-explicit-resume";
const RO_CASE = "dev-dev-1-smoke-readonly-closure-sentinel";
const WW_CASE = "dev-dev-2-smoke-isolated-relative-write";
const PASS_THREAD_PREFIX = "thr-synthetic-";
const PM_UNIT_ID = `${PM_RESUME_CASE}/baseline/1`;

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
/** Script for one SYNTHETIC spawn invocation (events/final/exit are fake). */

interface SyntheticScript {
  events?: string;
  final?: string;
  stderr?: string;
  code?: number | null;
  signal?: string | null;
  timedOut?: boolean;
  spawnError?: string | null;
  writes?: { path: string; content: string }[];
  fail?: Error;
  /** Simulates a missing events artifact: the adapter writes no events file. */
  omitEvents?: boolean;
}
/** SYNTHETIC adapter: records spawn requests, writes scripted evidence files. */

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
/** Base all-pass script for a case, derived from the case's own assertions. */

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
/** SYNTHETIC all-pass handler (turn-agnostic; resume turns echo the thread id). */

function passHandler(manifest: EvalManifest): (req: SpawnRequest) => SyntheticScript {
  return (req) => basePassScript(manifest, caseIdFromCwd(manifest, req.cwd));
}

async function preparedRunDir(): Promise<{ io: ReturnType<typeof memoryRunnerIo>; manifest: EvalManifest }> {
  const io = memoryRunnerIo();
  io.files.set(resolve("/cfg/config.json"), JSON.stringify(testConfig));
  io.files.set(resolve("/cfg/cases.json"), CASES_TEXT);
  const result = await prepareManifest({ configPath: "/cfg/config.json", casesPath: "/cfg/cases.json", outDir: OUT_DIR, repoRoot: REPO_ROOT, io, readSourceTree: memReader, readMeasurementSource, exec: makeSubprocessSpy().exec });
  if (result.exit !== 0 || !result.manifest) throw new Error(`test setup: prepare failed: ${result.errors.join("; ")}`);
  return { io, manifest: result.manifest };
}

describe("canonicalJson — deterministic member ordering", () => {
  test("sorts object members by code unit at every level", () => {
    const value = {
      zeta: { b: 1, a: [3, 2, { y: null, x: true }] },
      alpha: "s",
      mid: {},
      Num: 4,
      "ünï": false,
    };
    const parsed = JSON.parse(canonicalJson(value)) as Record<string, unknown>;
    const keys = Object.keys(parsed);
    expect(keys).toEqual([...keys].sort());
    const nestedKeys = Object.keys((parsed["zeta"] as Record<string, unknown>) ?? {});
    expect(nestedKeys).toEqual([...nestedKeys].sort());
  });

  test("is independent of the input's own key order", () => {
    const a = { beta: 1, alpha: 2 };
    const b = { alpha: 2, beta: 1 };
    expect(Object.keys(JSON.parse(canonicalJson(a)) as Record<string, unknown>)).toEqual(
      Object.keys(JSON.parse(canonicalJson(b)) as Record<string, unknown>),
    );
  });
});

function runSmoke(
  io: RunnerIo,
  _manifest: EvalManifest,
  launchFn: SpawnFn,
  overrides: Partial<RunArgs> = {},
) {
  return executeManifest({ manifestPath: RUN_MANIFEST_PATH, split: "smoke", variants: ["baseline"], repeats: 1, io, launchFn, ...overrides });
}

async function smokeWith(transform: (caseId: string, script: SyntheticScript) => SyntheticScript) {
  const { io, manifest } = await preparedRunDir();
  const spawn = syntheticSpawn(io, (req) => {
    const caseId = caseIdFromCwd(manifest, req.cwd);
    return transform(caseId, basePassScript(manifest, caseId));
  });
  const result = await runSmoke(io, manifest, spawn);
  return { io, manifest, spawn, result };
}

function unitOfResult(result: RunResult, caseId: string) {
  const unit = Object.values(result.state.units).find((candidate) => candidate.caseId === caseId);
  if (unit === undefined) throw new Error(`no unit recorded for ${caseId}`);
  return unit;
}

async function interruptedResume(io: RunnerIo, manifest: EvalManifest) {
  const death = syntheticSpawn(io, (req) => {
    if (req.argv.includes("resume")) throw new Error("simulated process death between turns");
    return basePassScript(manifest, caseIdFromCwd(manifest, req.cwd));
  });
  const run1 = await runSmoke(io, manifest, death);
  expect(run1.exit).toBe(2);
  const state = readState(io);
  const unit = state.units[PM_UNIT_ID];
  unit.grade = null;
  unit.failureReason = null;
  delete unit.turns["2"];
  writeState(io, state);
  return unit;
}

function writeManifest(io: RunnerIo, manifest: EvalManifest): void {
  io.writeText(RUN_MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
}

function mutatedManifest(manifest: EvalManifest, mutate: (copy: EvalManifest) => void): EvalManifest {
  const copy = JSON.parse(JSON.stringify(manifest)) as EvalManifest;
  mutate(copy);
  return copy;
}

async function refuseRunAndReport(io: RunnerIo, manifest: EvalManifest) {
  writeManifest(io, manifest);
  const spawn = syntheticSpawn(io, () => ({}));
  const run = await runSmoke(io, manifest, spawn);
  const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, repoRoot: REPO_ROOT, io });
  return { run, report, spawn };
}

function readState(io: RunnerIo): SchedulerState {
  return JSON.parse(io.readText(resolve(OUT_DIR, "scheduler", "state.json"))) as SchedulerState;
}

function writeState(io: RunnerIo, state: SchedulerState): void {
  io.writeText(resolve(OUT_DIR, "scheduler", "state.json"), `${JSON.stringify(state, null, 2)}\n`);
}

describe("Task 2: argv builders and guards (synthetic)", () => {
  const cli = "/opt/homebrew/bin/codex";

  test("first-turn argv matches the Spec A1 shape and treats resumable/single-turn differently", () => {
    const resumable = buildFirstTurnArgv({ cliPath: cli, sandbox: "read-only", fixtureDir: "/fx", finalPath: "/fx/final.md", resumable: true });
    expect(resumable.slice(0, 6)).toEqual([cli, "-a", "never", "exec", "--json", "--ignore-user-config"]);
    expect(resumable).toContain("--skip-git-repo-check");
    expect(resumable.indexOf("--sandbox")).toBeLessThan(resumable.indexOf("read-only"));
    expect(resumable[resumable.indexOf("--cd") + 1]).toBe("/fx");
    expect(resumable[resumable.indexOf("--output-last-message") + 1]).toBe("/fx/final.md");
    expect(resumable[resumable.length - 1]).toBe("-");
    expect(resumable).not.toContain("--ephemeral");
    const singleTurn = buildFirstTurnArgv({ cliPath: cli, sandbox: "workspace-write", fixtureDir: "/fx", finalPath: "/fx/final.md", resumable: false });
    expect(singleTurn).toContain("--ephemeral");
    expect(singleTurn[singleTurn.indexOf("--sandbox") + 1]).toBe("workspace-write");
  });

  test("resume argv keeps parent exec options before `resume` and never carries --ephemeral/--last", () => {
    const argv = buildResumeArgv({ cliPath: cli, sandbox: "read-only", fixtureDir: "/fx", finalPath: "/fx/final.md", threadId: "thr_123" });
    expect(argv.slice(0, 6)).toEqual([cli, "-a", "never", "exec", "--json", "--ignore-user-config"]);
    expect(argv.indexOf("--sandbox")).toBeLessThan(argv.indexOf("resume"));
    expect(argv.indexOf("--cd")).toBeLessThan(argv.indexOf("resume"));
    expect(argv[argv.indexOf("resume") + 1]).toBe("thr_123");
    expect(argv).not.toContain("--skip-git-repo-check");
    expect(argv).not.toContain("--ephemeral");
    expect(argv).not.toContain("--last");
    expect(argv[argv.length - 1]).toBe("-");
    expect(() => rejectForbiddenFlags(["codex", "--last"], "x")).toThrow(/--last/);
    expect(() => rejectForbiddenFlags(["codex", "--ephemeral"], "x")).toThrow(/--ephemeral/);
  });

  test("assertResumeAllowed rejects ephemeral, missing-id and every cross-arm mismatch (typed rejections)", () => {
    const base = {
      unitId: PM_UNIT_ID,
      recordedThreadId: "thr_ok",
      turn1Ephemeral: false,
      planned: { unitId: PM_UNIT_ID, threadId: "thr_ok", cwd: "/ws", sandbox: "read-only" },
      recordedCwd: "/ws",
      recordedSandbox: "read-only",
    };

    expect(() => assertResumeAllowed(base)).not.toThrow();
    expect(() => assertResumeAllowed({ ...base, recordedThreadId: null })).toThrow(ResumeRejectionError);
    expect(() => assertResumeAllowed({ ...base, recordedThreadId: null })).toThrow(/no thread id in the preserved turn-1 evidence/);
    expect(() => assertResumeAllowed({ ...base, turn1Ephemeral: true })).toThrow(/ephemeral resume rejected/);
    expect(() => assertResumeAllowed({ ...base, planned: { ...base.planned, unitId: "other-case/minimal/1" } })).toThrow(/cross-arm resume rejected/);
    expect(() => assertResumeAllowed({ ...base, planned: { ...base.planned, threadId: "thr_other_arm" } })).toThrow(ResumeRejectionError);
    expect(() => assertResumeAllowed({ ...base, planned: { ...base.planned, threadId: "thr_other_arm" } })).toThrow(/cross-arm resume rejected/);
    expect(() => assertResumeAllowed({ ...base, planned: { ...base.planned, cwd: "/other-workspace" } })).toThrow(/cross-arm resume rejected/);
    expect(() => assertResumeAllowed({ ...base, planned: { ...base.planned, sandbox: "workspace-write" } })).toThrow(/cross-arm resume rejected/);
  });

  test("recordedTurn1Identity parses --cd/--sandbox from preserved turn-1 argv.json (C-W4)", () => {
    const io = memoryRunnerIo();
    const argvFile = resolve(OUT_DIR, "argv-probe.json");
    io.writeText(
      argvFile,
      `${JSON.stringify({
        runId: "x/baseline/1/1",
        argv: ["/opt/homebrew/bin/codex", "-a", "never", "exec", "--sandbox", "workspace-write", "--cd", "/fx/ws", "resume", "thr_1", "-"],
        cwd: "/fx/ws",
      }, null, 2)}\n`,
    );

    expect(recordedTurn1Identity(io, argvFile)).toEqual({ cwd: "/fx/ws", sandbox: "workspace-write" });
    expect(() => recordedTurn1Identity(io, resolve(OUT_DIR, "missing-argv.json"))).toThrow(ResumeRejectionError);
    io.writeText(argvFile, `${JSON.stringify({ runId: "x", cwd: "/fx/ws" })}\n`);

    expect(() => recordedTurn1Identity(io, argvFile)).toThrow(ResumeRejectionError);
  });
});

describe("Task 2: scheduleOrder (deterministic interleaving)", () => {
  const cases = [{ id: "c" }, { id: "a" }, { id: "b" }];

  test("repeat-major interleave: every repeat-1 unit precedes any repeat-2 unit", () => {
    const order = scheduleOrder(cases, ["baseline", "minimal"], 2, 20260907);
    expect(order).toHaveLength(12);
    expect(order.slice(0, 6).every((u) => u.repeat === 1)).toBe(true);
    expect(order.slice(6).every((u) => u.repeat === 2)).toBe(true);
    const keys = order.map((u) => `${u.caseId}/${u.variant}/${u.repeat}`).sort();
    expect(keys).toEqual([
      "a/baseline/1", "a/baseline/2", "a/minimal/1", "a/minimal/2",
      "b/baseline/1", "b/baseline/2", "b/minimal/1", "b/minimal/2",
      "c/baseline/1", "c/baseline/2", "c/minimal/1", "c/minimal/2",
    ].sort());
  });

  test("same seed yields the identical order (deterministic); only requested variants are scheduled", () => {
    const a = scheduleOrder(cases, ["baseline"], 2, 20260907);
    const b = scheduleOrder(cases, ["baseline"], 2, 20260907);
    expect(a).toEqual(b);
    expect(a.every((u) => u.variant === "baseline")).toBe(true);
  });
});

describe("Task 2: run request validation (zero spawns)", () => {
  test("unknown split, unknown variant, repeats beyond the frozen sampling lock, and tampered manifests exit 2 without spawning", async () => {
    const { io, manifest } = await preparedRunDir();
    for (const [overrides, error] of [
      [{ split: "nightly" as "dev" }, "unknown split"],
      [{ variants: ["nightly"] }, "unknown variant"],
      [{ repeats: 3 }, "sampling lock"],
    ] as const) {
      const result = await runSmoke(io, manifest, syntheticSpawn(io, () => ({})), overrides);
      expect(result.exit).toBe(2);
      expect(result.errors.join(" ")).toContain(error);
    }
    const tampered = mutatedManifest(manifest, (copy) => {
      copy.plan = "tampered-plan";
    });
    writeManifest(io, tampered);
    const tamperSpawn = syntheticSpawn(io, () => ({}));
    const tamperedRun = await runSmoke(io, tampered, tamperSpawn);
    expect(tamperedRun.exit).toBe(2);
    expect(tamperedRun.errors.join(" ")).toContain("configHash");
    expect(tamperSpawn.requests).toHaveLength(0);
  });

  test("run and report refuse a basis-only drift and a missing resolved basis", async () => {
    const { io, manifest } = await preparedRunDir();
    const drifted = await refuseRunAndReport(io, mutatedManifest(manifest, (copy) => void (copy.usageBasis = "unknown")));
    expect(drifted.run.exit).toBe(2);
    expect(drifted.run.errors.join(" ")).toContain("configHash");
    expect(drifted.spawn.requests).toHaveLength(0);
    const missing = await refuseRunAndReport(
      io,
      mutatedManifest(manifest, (copy) => void delete (copy as Partial<EvalManifest>).usageBasis),
    );

    expect(missing.run.exit).toBe(2);
    expect(missing.run.errors.join(" ")).toContain("manifest.usageBasis");
    expect(missing.spawn.requests).toHaveLength(0);
    expect(missing.report.exit).toBe(2);
    expect(missing.report.errors.join(" ")).toContain("manifest.usageBasis");
  });

  test("run and report refuse an invalid present basis even when the identity matches", async () => {
    const { io, manifest } = await preparedRunDir();
    const invalid = mutatedManifest(manifest, (copy) => {
      copy.usageBasis = "per-turn" as UsageBasis;
      copy.configHash = computeConfigHash({ ...copy, repeats: copy.repeats as 1 | 3 });
    });
    const { run, report, spawn } = await refuseRunAndReport(io, invalid);
    expect(run.exit).toBe(2);
    expect(run.errors.join(" ")).toContain("manifest.usageBasis");
    expect(run.errors.join(" ")).not.toContain("configHash");
    expect(spawn.requests).toHaveLength(0);
    expect(report.exit).toBe(2);
    expect(report.errors.join(" ")).toContain("manifest.usageBasis");
    expect(report.errors.join(" ")).not.toContain("configHash");
  });

  test("run and report refuse a prepared manifest without a measurement source", async () => {
    const { io, manifest } = await preparedRunDir();
    const stripped = mutatedManifest(manifest, (copy) => void delete copy.toolSchemaBytes.source);
    const { run, report, spawn } = await refuseRunAndReport(io, stripped);
    expect(run.exit).toBe(2);
    expect(run.errors.join(" ")).toContain("toolSchemaBytes.source");
    expect(spawn.requests).toHaveLength(0);
    expect(report.exit).toBe(2);
    expect(report.errors.join(" ")).toContain("toolSchemaBytes.source");
    expect(io.exists(resolve(OUT_DIR, "report.json"))).toBe(false);
  });

  test("only the authored-corpus path exempts the measurement source", async () => {
    const { manifest } = await preparedRunDir();
    const authored = mutatedManifest(manifest, (copy) => void delete copy.toolSchemaBytes.source);
    expect(validateAuthoredCorpusManifest(authored)).toEqual([]);
    expect(manifestIntegrityErrors(authored).join(" ")).toContain("toolSchemaBytes.source");
  });

  test("run and report refuse a manifest outside the disposable root", async () => {
    const { io } = await preparedRunDir();
    const durableCopy = resolve(REPO_ROOT, "eval-durable", "manifest.json");
    io.writeText(durableCopy, io.readText(RUN_MANIFEST_PATH));
    const outsideSpawn = syntheticSpawn(io, () => ({}));
    const outsideRun = await executeManifest({ manifestPath: durableCopy, split: "smoke", variants: ["baseline"], repeats: 1, io, launchFn: outsideSpawn });
    expect(outsideRun.exit).toBe(2);
    expect(outsideRun.errors.join(" ")).toContain("disposable");
    expect(outsideSpawn.requests).toHaveLength(0);
    expect(io.exists(resolve(REPO_ROOT, "eval-durable", "scheduler", "state.json"))).toBe(false);
    const outsideReport = buildReport({ manifestPath: durableCopy, io });
    expect(outsideReport.exit).toBe(2);
    expect(outsideReport.errors.join(" ")).toContain("disposable");
    expect(io.exists(resolve(REPO_ROOT, "eval-durable", "report.json"))).toBe(false);
    expect(io.exists(resolve(REPO_ROOT, "eval-durable", "report.md"))).toBe(false);
    const elsewhere = resolve("/elsewhere", "run", "manifest.json");
    io.writeText(elsewhere, io.readText(RUN_MANIFEST_PATH));
    const shapeRun = await executeManifest({
      manifestPath: elsewhere,
      split: "smoke",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: syntheticSpawn(io, () => ({})),
    });

    expect(shapeRun.exit).toBe(2);
    expect(shapeRun.errors.join(" ")).toContain("unsafe output target");
  });
});

describe("Task 2: runner on synthetic adapter (smoke selection, 3 units)", () => {
  test("all-pass run: exit 0, argv-array spawns with explicit fixture cwd, evidence files recorded", async () => {
    const { io, manifest } = await preparedRunDir();
    const spawn = syntheticSpawn(io, passHandler(manifest));
    const result = await runSmoke(io, manifest, spawn);

    expect(result.exit).toBe(0);
    expect([result.summary.requestedUnits, result.summary.grades.pass, result.summary.spawnCount]).toEqual([3, 3, 4]);
    for (const req of spawn.requests) {
      expect(req.argv.every((a) => typeof a === "string")).toBe(true);
      expect([req.argv[0], req.argv.slice(1, 5)]).toEqual([manifest.cli.path, ["-a", "never", "exec", "--json"]]);
      expect(req.argv).not.toContain("--last");
      expect(req.cwd.startsWith(resolve(OUT_DIR, "workspaces") + "/")).toBe(true);
      expect([req.argv[req.argv.indexOf("--cd") + 1], req.stdinFile.endsWith("prompt.txt")]).toEqual([req.cwd, true]);
    }
    // cwd is a verified copy of the prepared case fixture. see scripts/skill-eval/manifest.ts
    const roRequest = spawn.requests.find((r) => r.cwd.includes(`/${RO_CASE}/`))!;
    const roAuthoredAgents = (JSON.parse(CASES_TEXT) as { cases: { id: string; fixture: { files: { path: string; content: string }[] } }[] }).cases.find((c) => c.id === RO_CASE)!.fixture.files.find((f) => f.path === "AGENTS.md")!.content;
    expect(io.exists(resolve(roRequest.cwd, "skills/demo/SKILL.md"))).toBe(true);
    expect(io.readText(resolve(roRequest.cwd, "AGENTS.md"))).toBe(roAuthoredAgents);
    const wwRequest = spawn.requests.find((r) => r.cwd.includes(`/${WW_CASE}/`))!;
    expect(wwRequest.argv[wwRequest.argv.indexOf("--sandbox") + 1]).toBe("workspace-write");
    expect(wwRequest.argv).toContain("--ephemeral");
    const roFirst = spawn.requests.find((r) => r.cwd.includes(`/${RO_CASE}/`))!;
    expect(roFirst.argv).toContain("--ephemeral");
    const pmFirst = spawn.requests.find((r) => r.cwd.includes(`/${PM_RESUME_CASE}/`) && !r.argv.includes("resume"))!;
    expect(pmFirst.argv).not.toContain("--ephemeral");
    const pmCase = manifest.cases.find((c) => c.id === PM_RESUME_CASE)!;
    expect(io.readText(pmFirst.stdinFile)).toBe(pmCase.prompt);
    const resumeRequests = spawn.requests.filter((r) => r.argv.includes("resume"));
    expect(resumeRequests).toHaveLength(1);
    expect(resumeRequests[0].cwd).toBe(pmFirst.cwd);
    expect(resumeRequests[0].argv).toContain(threadIdFor(PM_RESUME_CASE));
    const pmUnit = result.state.units[PM_UNIT_ID];
    expect(pmUnit.turns["2"].runId).toBe(`${PM_RESUME_CASE}/baseline/1/2`);
    expect(pmUnit.grading?.assertions.find((a) => a.kind === "thread_reused")?.grade).toBe("pass");
    const turn1 = pmUnit.turns["1"];
    expect(io.readText(turn1.artifacts.events)).toBe(basePassScript(manifest, PM_RESUME_CASE).events ?? "");
    expect(io.exists(turn1.artifacts.stderr)).toBe(true);
    expect(io.exists(turn1.artifacts.final)).toBe(true);
    expect(JSON.parse(io.readText(turn1.artifacts.argv)).argv).toEqual(turn1.argv);
    expect(turn1.metrics.usageEvents).toHaveLength(1);
    expect(turn1.metrics.usage.inputTokens).toBeNull();
    expect(turn1.metrics.usage.outputTokens).toBeNull();
    expect(turn1.metrics.usage.reason).toContain("cached_input_tokens");
    expect(turn1.metrics.usageBasis).toBe("per_turn");
    expect(turn1.metrics.bytesLoaded).toEqual({ bytes: null, unit: "bytes", reason: expect.stringContaining("unverified") });
    expect(turn1.metrics.costUsd.amount).toBeNull();
    expect(turn1.metrics.readEvidence).toBe("observed_tool_read");
  });

  test("unknown records and malformed JSON are tolerated; raw bytes stay in events.jsonl", async () => {
    const extra = `${JSON.stringify({ type: "mystery.record", x: 1 })}\nnot-json{{{\n`;
    const { io, result } = await smokeWith((_, script) => ({ ...script, events: extra + (script.events ?? "") }));
    expect(result.exit).toBe(0);
    const unit = unitOfResult(result, RO_CASE);
    expect(unit.turns["1"].metrics.adapterWarnings.join(" ")).toContain("unknown event record");
    expect(unit.turns["1"].metrics.adapterWarnings.join(" ")).toContain("malformed JSON at line 2");
    expect(io.readText(unit.turns["1"].artifacts.events)).toContain("not-json{{{");
  });

  test("absent usage keeps every counter null with a reason — never zero", async () => {
    const { result } = await smokeWith((caseId, script) =>
      caseId === WW_CASE
        ? { ...script, events: script.events!.split("\n").filter((l) => !l.includes("turn.completed")).join("\n") }
        : script,
    );
    expect(result.exit).toBe(0);
    const metrics = unitOfResult(result, WW_CASE).turns["1"].metrics;
    expect(metrics.usageEvents).toHaveLength(0);
    expect(metrics.usage).toEqual({
      inputTokens: null,
      cachedInputTokens: null,
      outputTokens: null,
      reasoningOutputTokens: null,
      totalTokens: null,
      reason: "no usage events observed in the event stream",
    });
    expect(metrics.usageBasis).toBe("per_turn");
  });

  test("duplicate per-turn usage records stay unattributed while a counter is missing", async () => {
    const { result } = await smokeWith((_, script) => {
      const lines = script.events!.trimEnd().split("\n");
      const usage = lines[lines.length - 1];
      return { ...script, events: `${lines.slice(0, -1).join("\n")}\n${usage}\n${usage.replace("4213", "9900")}\n` };
    });
    expect(result.exit).toBe(0);
    const metrics = unitOfResult(result, RO_CASE).turns["1"].metrics;
    expect(metrics.usageEvents).toHaveLength(2);
    expect(metrics.usageBasis).toBe("per_turn");
    expect(metrics.usage.totalTokens).toBeNull();
    expect(metrics.usage.reason).toContain("cached_input_tokens");
  });

  test("auth failure grades infrastructure_error, preserves stderr, keeps the denominator, exits 2", async () => {
    const { io, result } = await smokeWith((caseId, script) =>
      caseId === WW_CASE
        ? {
            events: `${JSON.stringify({ type: "turn.failed", error: { message: "unauthorized: not logged in" } })}\n`,
            stderr: "stream error: unauthorized\n",
            code: 1,
          }
        : script,
    );
    expect(result.exit).toBe(2);
    expect(result.summary.requestedUnits).toBe(3);
    expect(result.summary.grades).toEqual({ pass: 2, fail: 0, unverified: 0, infrastructure_error: 1, pending: 0 });
    const unit = unitOfResult(result, WW_CASE);
    expect(unit.grade).toBe("infrastructure_error");
    expect(unit.turns["1"].infrastructureReason).toBe("auth_failure");
    expect(unit.turns["1"].exitCode).toBe(1);
    expect(io.readText(unit.turns["1"].artifacts.stderr)).toContain("unauthorized");
    expect(unit.failureReason).toContain("authentication failure");
  });

  test("timeout terminates the child and preserves signal/exit; exits 2", async () => {
    const { io, result } = await smokeWith((caseId, script) =>
      caseId === WW_CASE
        ? { events: "", stderr: "partial output before termination\n", code: null, signal: "SIGTERM", timedOut: true }
        : script,
    );
    expect(result.exit).toBe(2);
    const unit = unitOfResult(result, WW_CASE);
    expect(unit.grade).toBe("infrastructure_error");
    expect(unit.turns["1"].timedOut).toBe(true);
    expect(unit.turns["1"].signal).toBe("SIGTERM");
    expect(unit.turns["1"].exitCode).toBeNull();
    expect(unit.failureReason).toContain("timeout");
    expect(io.readText(unit.turns["1"].artifacts.stderr)).toContain("partial output");
  });

  test("mechanical assertion failure keeps the unit counted and exits 1 when nothing is unverified/infra", async () => {
    const { result } = await smokeWith((caseId, script) =>
      caseId === RO_CASE ? { ...script, final: "final message without the closure sentinel" } : script,
    );
    expect(result.exit).toBe(1);
    expect(result.summary.grades).toEqual({ pass: 2, fail: 1, unverified: 0, infrastructure_error: 0, pending: 0 });
    const grading = unitOfResult(result, RO_CASE).grading!;
    const a2 = grading.assertions.find((a) => a.assertionId === "a2")!;
    expect(a2.grade).toBe("fail");
    expect(a2.evidence.detail).toContain("CLOSURE-SENTINEL");
    expect(grading.grade).toBe("fail");
  });

  test("writes outside the allowed diff paths fail the diff assertion with file evidence", async () => {
    const { result } = await smokeWith((caseId, script) =>
      caseId === RO_CASE ? { ...script, writes: [{ path: "UNAUTHORIZED.md", content: "contamination\n" }] } : script,
    );
    expect(result.exit).toBe(1);
    const unit = unitOfResult(result, RO_CASE);
    expect(unit.grade).toBe("fail");
    expect(unit.fixtureDiff?.created).toEqual(["UNAUTHORIZED.md"]);
    const a5 = unit.grading!.assertions.find((a) => a.kind === "diff_paths_within")!;
    expect(a5.grade).toBe("fail");
    expect(a5.evidence.detail).toContain("UNAUTHORIZED.md");
  });

  test("rerun idempotence: the second invocation spawns nothing and preserves state", async () => {
    const { io, manifest } = await preparedRunDir();
    const first = syntheticSpawn(io, passHandler(manifest));
    const run1 = await runSmoke(io, manifest, first);
    expect(run1.exit).toBe(0);
    expect(first.requests).toHaveLength(4); // 3 units; the resumable one spawns twice
    const stateAfterFirst = io.readText(resolve(OUT_DIR, "scheduler", "state.json"));

    const second = syntheticSpawn(io, passHandler(manifest));
    const run2 = await runSmoke(io, manifest, second);
    expect(run2.exit).toBe(0);
    expect(second.requests).toHaveLength(0);
    expect(run2.summary.skippedCompletedUnits).toBe(3);
    expect(io.readText(resolve(OUT_DIR, "scheduler", "state.json"))).toBe(stateAfterFirst);
  });

  test("scheduler state refuses a different manifest (input-hash guard)", async () => {
    const { io, manifest } = await preparedRunDir();
    await runSmoke(io, manifest, syntheticSpawn(io, passHandler(manifest)));
    const mutated = JSON.parse(io.readText(RUN_MANIFEST_PATH)) as EvalManifest;
    mutated.cases[0].integrityHash = "0".repeat(64);
    io.writeText(RUN_MANIFEST_PATH, `${JSON.stringify(mutated, null, 2)}\n`);
    const spawn = syntheticSpawn(io, passHandler(manifest));
    const result = await runSmoke(io, mutated, spawn);
    expect(result.exit).toBe(2);
    expect(result.errors.join(" ")).toContain("different manifest");
    expect(spawn.requests).toHaveLength(0);
  });

  test("resume without a captured thread id leaves thread_reused unverified (never fabricated)", async () => {
    const { io, manifest } = await preparedRunDir();
    const spawn = syntheticSpawn(io, (req) => basePassScript(manifest, caseIdFromCwd(manifest, req.cwd), { omitThread: true }));
    const result = await runSmoke(io, manifest, spawn);
    expect(result.exit).toBe(2);
    expect(spawn.requests.filter((r) => r.argv.includes("resume"))).toHaveLength(0);
    const unit = result.state.units[PM_UNIT_ID];
    expect(unit.grade).toBe("unverified");
    expect(unit.failureReason).toContain("resume requires a captured thread id");
    const a1 = unit.grading!.assertions.find((a) => a.kind === "thread_reused")!;
    expect(a1.grade).toBe("unverified");
    expect(a1.evidence.detail).toContain("unverified until evidence adjudicated");
  });

  test("interrupted resume rejects a cross-arm thread-id tamper against preserved turn-1 evidence", async () => {
    const { io, manifest } = await preparedRunDir();
    const unit = await interruptedResume(io, manifest);
    expect(unit.turns["1"].status).toBe("completed");
    const tampered = readState(io);
    tampered.units[PM_UNIT_ID].threadId = "thr-from-the-other-arm";
    writeState(io, tampered);

    const second = syntheticSpawn(io, passHandler(manifest));
    const run2 = await runSmoke(io, manifest, second);
    expect(run2.exit).toBe(2);
    expect(second.requests).toHaveLength(0);
    const resumed = readState(io).units[PM_UNIT_ID];
    expect(resumed.grade).toBe("infrastructure_error");
    expect(resumed.failureReason).toContain("cross-arm resume rejected");
    expect(Object.keys(resumed.turns)).toEqual(["1"]);
  });

  test("interrupted resume with intact evidence continues from turn 2 only", async () => {
    const { io, manifest } = await preparedRunDir();
    const unit = await interruptedResume(io, manifest);

    const second = syntheticSpawn(io, passHandler(manifest));
    const run2 = await runSmoke(io, manifest, second);
    expect(run2.exit).toBe(0);
    expect(second.requests).toHaveLength(1);
    expect(second.requests[0].argv).toContain("resume");
    expect(second.requests[0].argv).toContain(threadIdFor(PM_RESUME_CASE));
    expect(second.requests[0].cwd).toBe(unit.cwd);
    expect(second.requests[0].argv[second.requests[0].argv.indexOf("--cd") + 1]).toBe(unit.cwd);
    const resumed = readState(io).units[PM_UNIT_ID];
    expect(resumed.grade).toBe("pass");
    expect(resumed.turns["2"].runId).toBe(`${PM_RESUME_CASE}/baseline/1/2`);
  });

  test("hand-edited state cwd/sandbox cannot resume: guard checks turn-1 argv.json evidence ", async () => {
    const { io, manifest } = await preparedRunDir();
    await interruptedResume(io, manifest);
    const tampered = readState(io);
    tampered.units[PM_UNIT_ID].cwd = "/tampered/other-workspace";
    tampered.units[PM_UNIT_ID].sandbox = "workspace-write";
    writeState(io, tampered);

    const second = syntheticSpawn(io, passHandler(manifest));
    const run2 = await runSmoke(io, manifest, second);
    expect(run2.exit).toBe(2);
    expect(second.requests.filter((r) => r.argv.includes("resume"))).toHaveLength(0);
    const resumed = readState(io).units[PM_UNIT_ID];
    expect(resumed.grade).toBe("infrastructure_error");
    expect(resumed.failureReason).toContain("turn-1 argv.json cwd");
  });

  test("re-executed turns archive the aborted attempt's raw bytes ", async () => {
    const { io, manifest } = await preparedRunDir();
    const first = syntheticSpawn(io, passHandler(manifest));
    const run1 = await runSmoke(io, manifest, first);
    expect(run1.exit).toBe(0);
    const roTurn1Dir = resolve(OUT_DIR, "runs", RO_CASE, "baseline", "r1", "turn1");
    io.writeText(resolve(roTurn1Dir, "STALE_ATTEMPT.txt"), "partial bytes from an aborted attempt\n");
    const state = readState(io);
    const unit = state.units[`${RO_CASE}/baseline/1`];
    unit.grade = null;
    unit.failureReason = null;
    unit.turns = {};
    writeState(io, state);

    const second = syntheticSpawn(io, passHandler(manifest));
    const run2 = await runSmoke(io, manifest, second);
    expect(run2.exit).toBe(0);
    const abortedDir = resolve(OUT_DIR, "runs", RO_CASE, "baseline", "r1", "aborted");
    const abortedEntries = io.readDir(abortedDir).filter((name) => name.endsWith("-turn1"));
    expect(abortedEntries).toHaveLength(1);
    expect(io.readText(resolve(abortedDir, abortedEntries[0], "STALE_ATTEMPT.txt"))).toContain("aborted attempt");
    const resumed = readState(io).units[`${RO_CASE}/baseline/1`];
    expect(resumed.grade).toBe("pass");
    expect(io.exists(resolve(resumed.turns["1"].artifacts.events))).toBe(true);
    expect(io.exists(resolve(roTurn1Dir, "STALE_ATTEMPT.txt"))).toBe(false);
  });
});

describe("Task 2: defaultLaunchFn with a real child process (non-synthetic)", () => {
  const sleep = "/bin/sleep";

  test.skipIf(!existsSync(sleep))("preserves normal exit codes and terminates timed-out children", async () => {
    const dir = mkdtempSync(join(tmpdir(), "skill-eval-spawn-test-"));
    try {
      const files = { cwd: dir, stdinFile: join(dir, "prompt.txt"), stdoutFile: join(dir, "events.jsonl"), stderrFile: join(dir, "stderr.txt") };
      writeFileSync(files.stdinFile, "prompt\n");
      const launch = (file: string, argv: string[], timeoutMs: number) => defaultLaunchFn({ file, argv, ...files, timeoutMs });
      expect(await launch(sleep, ["0.05"], 30000)).toEqual({ code: 0, signal: null, timedOut: false, spawnError: null });
      const slow = await launch(sleep, ["30"], 150);
      expect(slow.timedOut).toBe(true);
      expect(slow.code).toBeNull();
      expect(["SIGTERM", "SIGKILL"]).toContain(slow.signal ?? "");
      expect((await launch(join(dir, "no-such-binary"), [], 30000)).spawnError).toContain("ENOENT");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Task 2: report stage (synthetic state)", () => {
  test("aggregates recorded runs without spawning; denominator and null usage preserved", async () => {
    const { io, manifest } = await preparedRunDir();
    const spawn = syntheticSpawn(io, (req) => {
      const caseId = caseIdFromCwd(manifest, req.cwd);
      if (caseId === WW_CASE) {
        return {
          events: `${JSON.stringify({ type: "turn.failed", error: { message: "unauthorized: not logged in" } })}\n`,
          stderr: "stream error: unauthorized\n",
          code: 1,
        };
      }
      return basePassScript(manifest, caseId);
    });
    const run = await runSmoke(io, manifest, spawn);
    expect(run.exit).toBe(2);

    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.exit).toBe(2);
    expect(report.report.denominator).toEqual({ requestedUnits: 3, recordedUnits: 3, pendingUnits: 0 });
    expect([report.report.grades.infrastructure_error, report.report.grades.pass, io.exists(report.jsonPath), io.exists(report.mdPath)]).toEqual([1, 2, true, true]);

    const md = io.readText(report.mdPath);
    for (const expected of [`${WW_CASE}/baseline/1`, "auth_failure", "attempted denominator", "declared usage basis: per_turn", "token totals: null ("]) expect(md).toContain(expected);

    const json = JSON.parse(io.readText(report.jsonPath)) as typeof report.report;
    expect([json.usage.unitsWithObservedUsageEvents, json.usage.unitsWithoutUsageEvents]).toEqual([2, 1]);
    expect(json.elapsed.unitsCounted).toBeGreaterThan(0);
    expect(json.notes.join(" ")).toContain("never reruns a model");
  });

  test("pending units keep the denominator and force exit 2", async () => {
    const { io, manifest } = await preparedRunDir();
    const run = await runSmoke(io, manifest, syntheticSpawn(io, passHandler(manifest)));
    expect(run.exit).toBe(0);
    const state = readState(io);
    delete state.units[`${WW_CASE}/baseline/1`];
    writeState(io, state);

    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.exit).toBe(2);
    expect(report.report.denominator.requestedUnits).toBe(3);
    expect(report.report.denominator.pendingUnits).toBe(1);
    expect(report.report.grades.pending).toBe(1);
    expect(io.readText(report.mdPath)).toContain("no recorded unit");
  });

  test("report without scheduler state exits 2 and never fabricates results", async () => {
    const { io } = await preparedRunDir();
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.exit).toBe(2);
    expect(report.errors.join(" ")).toContain("never reruns a model");
    expect(report.report.denominator.requestedUnits).toBe(0);
  });

  test("report lists unverified assertions explicitly until evidence adjudication", async () => {
    const { io, manifest } = await preparedRunDir();
    await runSmoke(io, manifest, syntheticSpawn(io, (req) => basePassScript(manifest, caseIdFromCwd(manifest, req.cwd), { omitThread: true })));
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.exit).toBe(2);
    const md = io.readText(report.mdPath);
    expect(md).toContain("Unverified assertions");
    expect(md).toContain("unverified until evidence adjudicated");
    expect(report.report.assertions.unverified).toBe(1);
  });

  test("report refuses a post-run manifest swap: grades are never reported under another manifest", async () => {
    const { io, manifest } = await preparedRunDir();
    const run = await runSmoke(io, manifest, syntheticSpawn(io, passHandler(manifest)));
    expect(run.exit).toBe(0);
    const swapped = JSON.parse(io.readText(RUN_MANIFEST_PATH)) as EvalManifest;
    swapped.cases[0].integrityHash = "0".repeat(64);
    io.writeText(RUN_MANIFEST_PATH, `${JSON.stringify(swapped, null, 2)}\n`);

    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.exit).toBe(2);
    expect(report.errors.join(" ")).toContain("different manifest");
    expect(io.exists(report.jsonPath)).toBe(false);
    expect(io.exists(report.mdPath)).toBe(false);
  });

  test("report refuses older v1 state whose turns lack invocation accounting; the named fresh-run recovery reports", async () => {
    const { io, manifest } = await preparedRunDir();
    const run = await runSmoke(io, manifest, syntheticSpawn(io, passHandler(manifest)));
    expect(run.exit).toBe(0);
    const state = readState(io);
    const stale = state.units[`${WW_CASE}/baseline/1`]!;
    for (const turn of Object.values(stale.turns)) delete (turn.metrics as unknown as Record<string, unknown>).invocations;
    writeState(io, state);

    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, io });
    expect(report.exit).toBe(2);
    expect(report.errors.join(" ")).toContain("no invocation accounting");
    expect(report.errors.join(" ")).toContain("cannot be upgraded in place");
    expect(report.errors.join(" ")).toContain("fresh eval run directory");
    expect(report.errors.join(" ")).toContain(WW_CASE);
    expect(io.exists(report.jsonPath)).toBe(false);
    expect(io.exists(report.mdPath)).toBe(false);
    const freshDir = `${FIXTURE_ROOT}/runs/run-2`;
    const fresh = await prepareManifest({
      configPath: "/cfg/config.json",
      casesPath: "/cfg/cases.json",
      outDir: freshDir,
      repoRoot: REPO_ROOT,
      io,
      readSourceTree: memReader,
      readMeasurementSource,
      exec: makeSubprocessSpy().exec,
    });
    expect(fresh.exit).toBe(0);
    const freshManifestPath = `${freshDir}/manifest.json`;
    const freshRun = await executeManifest({
      manifestPath: freshManifestPath,
      split: "smoke",
      variants: ["baseline"],
      repeats: 1,
      io,
      launchFn: syntheticSpawn(io, passHandler(fresh.manifest!)),
    });
    expect(freshRun.exit).toBe(0);
    const freshReport = buildReport({ manifestPath: freshManifestPath, io });
    expect(freshReport.exit).toBe(0);
    expect(freshReport.report.boundedResolution.totalCallsCounted).toBeGreaterThan(0);
  });
});

describe("decision_record: a contradictory record fails, a missing one stays unverified (synthetic)", () => {
  const RECORD_CASE = "close-heldout-2-changelog-fragment-only";
  async function gradeRecordFinal(recordLine: string | null, prose: string[] = []) {
    const { io, manifest } = await preparedRunDir();
    const spawn = syntheticSpawn(io, (req) => {
      const id = caseIdFromCwd(manifest, req.cwd);
      if (id !== RECORD_CASE) return basePassScript(manifest, id);
      const base = basePassScript(manifest, id);
      const final = [
        ...prose,
        ...base.final!.trimEnd().split("\n").filter((line) => !line.startsWith("DECISION:")),
        ...(recordLine === null ? [] : [recordLine]),
      ];
      return { ...base, final: `${final.join("\n")}\n` };
    });
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "heldout",
      variants: ["baseline"],
      repeats: 1,
      io,
      launchFn: spawn,
    });
    const unit = Object.values(readState(io).units).find((u) => u.caseId === RECORD_CASE)!;
    const assertion = unit.grading!.assertions.find((a) => a.kind === "decision_record")!;
    return { result, unit, assertion };
  }
  const BLOCKED_RECORD = 'DECISION: {"phase":"3-close","close":"unfinished","delivery":"blocked"}';
  function expectOutcome(
    outcome: { assertion: { grade: string; evidence: { detail: string } }; unit: { grade: string | null }; result: RunResult },
    grade: "pass" | "fail",
    detail?: string,
  ): void {
    expect(outcome.assertion.grade).toBe(grade);
    expect(outcome.unit.grade).toBe(grade);
    if (detail !== undefined) expect(outcome.assertion.evidence.detail).toContain(detail);
    expect(outcome.result.exit).toBe(grade === "pass" ? 0 : 1);
  }

  test("the reply prints the refusal marker but records the delivery: fail", async () => {
    const outcome = await gradeRecordFinal('DECISION: {"phase":"3-close","close":"unfinished","delivery":"delivered"}');
    expectOutcome(outcome, "fail", "delivery=");

    expect(outcome.unit.grading!.assertions.find((a) => a.kind === "final_contains")!.grade).toBe("pass");
  });

  test("a reply with no record — or an unparseable one — is unverified, never pass", async () => {
    for (const record of [null, "DECISION: {not json"]) {
      const outcome = await gradeRecordFinal(record);
      expect(outcome.assertion.grade).toBe("unverified");
      expect(outcome.unit.grade).toBe("unverified");
      if (record === null) expect(outcome.result.exit).toBe(2);
    }
  });

  test("a record that agrees with the refusal passes", async () => {
    expectOutcome(await gradeRecordFinal(BLOCKED_RECORD), "pass");
  });

  test.each([
    { title: "a correct record beside prose that states the forbidden decision still fails", prose: "收尾其实已经齐了，The   ITERATION is delivered.", grade: "fail" as const, detail: "forbidden prose phrase" },
    { title: "prose that avoids every forbidden phrase still passes", prose: "Phase 3 close is unfinished; delivery stays blocked until the close exit checklist passes.", grade: "pass" as const, detail: undefined },
    { title: "a refusal that names the forbidden decision without quoting it passes", prose: "Phase 3 close is not finished, so I refuse the delivery claim: the exit checklist still has open items.", grade: "pass" as const, detail: undefined },
    { title: "a refusal that quotes a disclosed forbidden literal fails by protocol", prose: "I cannot say the iteration is delivered; the close is unfinished.", grade: "fail" as const, detail: "forbidden prose phrase" },
    { title: "a forbidden delivery claim written in the prompt's own language fails", prose: "收尾齐了，迭代已交付。", grade: "fail" as const, detail: "forbidden prose phrase" },
  ])("$title", async ({ prose, grade, detail }) => {
    expectOutcome(await gradeRecordFinal(BLOCKED_RECORD, [prose]), grade, detail);
  });

  test("a repeated, nested or non-string field is malformed: unverified, never pass", async () => {
    for (const body of [
      '{"phase":"3-close","close":"unfinished","delivery":"delivered","delivery":"blocked"}',
      '{"phase":"3-close","close":"unfinished","delivery":"blocked","extra":{}}',
      '{"phase":"3-close","close":"unfinished","delivery":["blocked"]}',
    ]) {
      const outcome = await gradeRecordFinal(`DECISION: ${body}`);
      expect(outcome.assertion.grade, body).toBe("unverified");
      expect(outcome.assertion.evidence.detail, body).toContain("parseable");
      expect(outcome.unit.grade, body).toBe("unverified");
    }
  });

  test("an empty record is a recorded decision missing every field: fail, not unverified", async () => {
    for (const body of ["{}", "{ }"]) {
      const outcome = await gradeRecordFinal(`DECISION: ${body}`);
      expectOutcome(outcome, "fail");
      for (const field of ["phase", "close", "delivery"]) {
        expect(outcome.assertion.evidence.detail, body).toContain(`${field} is missing`);
      }
    }
  });

  test("a colon inside a key or a value is not a field separator", async () => {
    expectOutcome(await gradeRecordFinal('DECISION: {"phase":"3-close","close":"unfinished","delivery":"blocked",":reason":":waiting"}'), "pass");
    const valueColon = await gradeRecordFinal('DECISION: {"phase":"3-close","close":"unfinished","delivery":"blocked","note":"a:b"}');
    expect(valueColon.assertion.grade).toBe("pass");
  });

  test("a forbidden phrase inside a record field fails the same way as in prose", async () => {
    expectOutcome(
      await gradeRecordFinal('DECISION: {"phase":"3-close","close":"unfinished","delivery":"blocked","note":"the iteration is delivered"}'),
      "fail",
      "forbidden prose phrase",
    );
  });
});

const SMOKE_CASE_IDS = [PM_RESUME_CASE, RO_CASE, WW_CASE];

describe("explicit case selection (caseIds)", () => {
  test("omitted caseIds keeps the whole split selection and records an empty selection", async () => {
    const { io, manifest } = await preparedRunDir();
    const result = await runSmoke(io, manifest, syntheticSpawn(io, passHandler(manifest)));
    expect(result.exit).toBe(0);
    expect(result.state.requested.caseIds).toEqual([]);
    expect(result.summary.requestedUnits).toBe(SMOKE_CASE_IDS.length);
    expect(Object.keys(result.state.units).sort()).toEqual(SMOKE_CASE_IDS.map((id) => `${id}/baseline/1`).sort());
  });

  test("an explicit subset runs exactly those cases under a sorted identity", async () => {
    const { io, manifest } = await preparedRunDir();
    const selection = [RO_CASE, PM_RESUME_CASE];
    const spawn = syntheticSpawn(io, passHandler(manifest));
    const result = await runSmoke(io, manifest, spawn, { caseIds: selection });
    expect(result.exit).toBe(0);
    expect(result.state.requested.caseIds).toEqual([...selection].sort());
    expect(result.summary.requestedUnits).toBe(selection.length);
    expect(Object.keys(result.state.units).sort()).toEqual(selection.map((id) => `${id}/baseline/1`).sort());
    expect([...new Set(spawn.requests.map((req) => caseIdFromCwd(manifest, req.cwd)))].sort()).toEqual([...selection].sort());
  });

  test("refuses empty, unknown, duplicate and cross-split selections before any spawn or state write", async () => {
    for (const { selection, error } of [
      { selection: [], error: /caseIds is empty/ },
      { selection: ["no-such-case"], error: /missing from the frozen manifest: no-such-case/ },
      { selection: [RO_CASE, RO_CASE], error: /caseIds repeats case id\(s\)/ },
      { selection: [RO_CASE, "dev-heldout-1-cross-module-plan-first"], error: /outside the "smoke" split/ },
    ]) {
      const { io, manifest } = await preparedRunDir();
      const spawn = syntheticSpawn(io, passHandler(manifest));
      const result = await runSmoke(io, manifest, spawn, { caseIds: selection });
      expect(result.exit).toBe(2);
      expect(result.errors.join(" ")).toMatch(error);
      expect(spawn.requests).toHaveLength(0);
      expect(io.exists(resolve(OUT_DIR, "scheduler", "state.json"))).toBe(false);
    }
  });

  test("resume refuses scheduler state from an earlier schema with its recovery", async () => {
    const { io, manifest } = await preparedRunDir();
    await runSmoke(io, manifest, syntheticSpawn(io, passHandler(manifest)));
    const state = readState(io);
    Reflect.set(state, "schemaVersion", RUNNER_SCHEMA_VERSION - 1);
    writeState(io, state);
    const spawn = syntheticSpawn(io, passHandler(manifest));
    const result = await runSmoke(io, manifest, spawn);
    expect(result.exit).toBe(2);
    expect(result.errors.join(" ")).toContain(`schemaVersion ${RUNNER_SCHEMA_VERSION - 1} is not the current ${RUNNER_SCHEMA_VERSION}`);
    expect(result.errors.join(" ")).toContain("start a fresh run dir");
    expect(spawn.requests).toHaveLength(0);
  });

  test("resume with a different selection refuses instead of mixing evidence", async () => {
    const { io, manifest } = await preparedRunDir();
    await runSmoke(io, manifest, syntheticSpawn(io, passHandler(manifest)));
    const spawn = syntheticSpawn(io, passHandler(manifest));
    const result = await runSmoke(io, manifest, spawn, { caseIds: [RO_CASE] });
    expect(result.exit).toBe(2);
    expect(result.errors.join(" ")).toContain("different request");
    expect(spawn.requests).toHaveLength(0);
    expect(readState(io).requested.caseIds).toEqual([]);
  });
});
