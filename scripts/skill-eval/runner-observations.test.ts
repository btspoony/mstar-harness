// Synthetic authored traces only: scripted adapters prove scheduler/parser/grading correctness, never real-model behavior.
// see scripts/skill-eval/README.md
// see scripts/skill-eval/metrics.ts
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
  AGENT_CALL_SHAPES,
  RUNNER_SCHEMA_VERSION,
  executeManifest,
  findToolReadRecord,
  parseEventLines,
  scanEventRecords,
  scanEventStream,
  type RunnerIo,
  type RunArgs,
  type SchedulerState,
  type SpawnFn,
  type SpawnRequest,
} from "./runner.ts";
import { aggregateUsage, deriveToolAdmission, type UsageBasis } from "./metrics.ts";
import { mapMcpExchangeEvent, mapMcpInvocationStartedEvent, type McpExchangeOutcome } from "./mcp-client-launch.ts";

const BASELINE_SHA = "a".repeat(40);
const CANDIDATE_SHA = "b".repeat(40);
const REPO_ROOT = "/repo";
const FIXTURE_ROOT = `${REPO_ROOT}/.tmp/skill-eval`;
const OUT_DIR = `${FIXTURE_ROOT}/runs/run-1`;
const RUN_MANIFEST_PATH = resolve(OUT_DIR, "manifest.json");
const PM_RESUME_CASE = "pm-dev-4-smoke-explicit-resume";
const WW_CASE = "dev-dev-2-smoke-isolated-relative-write";
const PASS_THREAD_PREFIX = "thr-synthetic-";
const PM_UNIT_ID = `${PM_RESUME_CASE}/baseline/1`;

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
  code?: number | null;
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

describe("Task 2: event adapter (synthetic events)", () => {
  const threadLine = `${JSON.stringify({ type: "thread.started", thread_id: "thr_42" })}\n`;
  const toolLine = `${JSON.stringify({ type: "item.completed", id: "item_9", item: { id: "item_9", type: "command_execution", command: ["cat", "skills/demo/SKILL.md"] } })}\n`;
  const usageLine = `${JSON.stringify({ type: "turn.completed", usage: { input_tokens: 100, output_tokens: 20 } })}\n`;

  test("captures thread id, usage and tool activity from known records", () => {
    const scan = scanEventStream(threadLine + toolLine + usageLine);
    expect(scan.threadId).toBe("thr_42");
    expect(scan.usageEvents).toHaveLength(1);
    expect(scan.usageEvents[0].usage.input_tokens).toBe(100);
    expect(scan.usageEvents[0].eventId).toBeNull();
    expect(scan.toolActivityObserved).toBe(true);
    expect(scan.unknownRecords).toBe(0);
    expect(scan.malformedRecords).toBe(0);
  });

  test("tolerates unknown records and counts them without dropping raw bytes", () => {
    const mystery = `${JSON.stringify({ type: "mystery.record", x: 1 })}\n`;
    const records = parseEventLines(threadLine + mystery);
    expect(records).toHaveLength(2);
    expect(records[1].raw).toBe(mystery.trimEnd());
    const scan = scanEventRecords(records);
    expect(scan.unknownRecords).toBe(1);
    expect(scan.threadId).toBe("thr_42");
    expect(scan.warnings.join(" ")).toContain("unknown event record");
  });

  test("malformed JSON lines are counted, warned about, and never abort parsing", () => {
    const scan = scanEventStream(`not-json{{{\n${threadLine}${toolLine}`);
    expect(scan.malformedRecords).toBe(1);
    expect(scan.threadId).toBe("thr_42");
    expect(scan.warnings.join(" ")).toContain("malformed JSON at line 1");
    expect(scan.warnings.join(" ")).toContain("raw bytes retained");
  });

  test("absent usage leaves no usage events (counters stay null downstream)", () => {
    const scan = scanEventStream(threadLine + toolLine);
    expect(scan.usageEvents).toHaveLength(0);
  });

  test("two usage records are preserved side by side, never summed", () => {
    const scan = scanEventStream(threadLine + usageLine + usageLine.replace("100", "150"));
    expect(scan.usageEvents).toHaveLength(2);
    expect(scan.usageEvents[0].usage.input_tokens).toBe(100);
    expect(scan.usageEvents[1].usage.input_tokens).toBe(150);
  });

  test("auth failure is detected from error records; non-auth errors are not labelled auth", () => {
    const auth = `${JSON.stringify({ type: "turn.failed", error: { message: "unauthorized: not logged in" } })}\n`;
    const scan = scanEventStream(auth);
    expect(scan.authFailure?.detail).toContain("unauthorized");
    const other = scanEventStream(`${JSON.stringify({ type: "turn.failed", error: { message: "model refused" } })}\n`);
    expect(other.authFailure).toBeNull();
  });

  test("auth classification uses word boundaries ", () => {
    const digits = scanEventStream(`${JSON.stringify({ type: "error", message: "request 14013 failed after 4033 retries" })}\n`);
    expect(digits.authFailure).toBeNull();
    const realCodes = scanEventStream(`${JSON.stringify({ type: "error", message: "HTTP 401 Unauthorized" })}\n`);
    expect(realCodes.authFailure?.detail).toContain("401");
    const quota = scanEventStream(`${JSON.stringify({ type: "error", message: "quota exceeded for project" })}\n`);
    expect(quota.authFailure?.detail).toContain("quota");
  });

  test("tool_read search matches only read-shaped typed command fields", () => {
    const realRead = `${JSON.stringify({
      type: "item.completed",
      id: "item_2",
      item: { id: "item_2", type: "command_execution", command: `/bin/zsh -lc "sed -n '1,240p' skills/demo/SKILL.md"`, aggregated_output: "..." },
    })}\n`;
    const claim = `${JSON.stringify({ type: "item.completed", id: "m1", item: { id: "m1", type: "agent_message", text: "I read skills/demo/SKILL.md (trust me)" } })}\n`;
    const outputMention = `${JSON.stringify({
      type: "item.completed",
      id: "item_3",
      item: { id: "item_3", type: "command_execution", command: "find . -maxdepth 2 -type f -print", aggregated_output: "./AGENTS.md\n./skills/demo/SKILL.md" },
    })}\n`;
    const errorMention = `${JSON.stringify({ type: "item.completed", id: "item_0", item: { id: "item_0", type: "error", message: "skills/demo/SKILL.md exceeds the context budget" } })}\n`;
    const records = parseEventLines(claim + outputMention + errorMention + realRead);
    const hit = findToolReadRecord(records, "skills/demo/SKILL.md", 1);
    expect(hit).toEqual({ turn: 1, line: 4, eventId: "item_2" });
    const arrayCommand = parseEventLines(
      `${JSON.stringify({ type: "item.completed", id: "item_9", item: { id: "item_9", type: "command_execution", command: ["cat", "skills/demo/SKILL.md"] } })}\n`,
    );

    expect(findToolReadRecord(arrayCommand, "skills/demo/SKILL.md", 1)).toEqual({ turn: 1, line: 1, eventId: "item_9" });
    expect(findToolReadRecord(parseEventLines(claim + errorMention), "skills/demo/SKILL.md", 1)).toBeNull();
  });
});

describe("Task 3: sub-agent call observation (synthetic)", () => {
  type MutableShapes = Record<string, { subagentItemTypes: readonly string[]; roleArgKey: string | null }>;
  const shapes = AGENT_CALL_SHAPES as MutableShapes;
  function itemLine(id: string, item: Record<string, unknown>): string {
    return JSON.stringify({ type: "item.completed", id, item: { id, ...item } });
  }

  test("RUNNER_SCHEMA_VERSION is a positive integer and a fresh scheduler state carries it", async () => {
    expect(Number.isInteger(RUNNER_SCHEMA_VERSION) && RUNNER_SCHEMA_VERSION >= 1).toBe(true);
    const { io, manifest } = await preparedRunDir();
    await runSmoke(io, manifest, syntheticSpawn(io, passHandler(manifest)));

    expect(readState(io).schemaVersion).toBe(RUNNER_SCHEMA_VERSION);
  });

  test("AGENT_CALL_SHAPES ships empty", () => {
    expect(AGENT_CALL_SHAPES).toEqual({});
  });

  test("invocation observations carry tool target, server error text, record bytes and explicit truncation markers", () => {
    const failedLine = JSON.stringify({
      type: "item.completed",
      id: "call-1",
      item: {
        id: "call-1",
        type: "command_execution",
        command: ["mcp", "tools/call", "mstar_schem"],
        mcp_tool_call: { id: "call-1", method: "tools/call", name: "mstar_schem", status: "failed", exit_code: 1 },
        status: "failed",
        exit_code: 1,
        reason: "Tool mstar_schem not found. Did you mean mstar_schema?",
      },
    });
    const truncatedLine = JSON.stringify({
      type: "item.completed",
      id: "call-2",
      item: { id: "call-2", type: "command_execution", command: ["bun", "test"], status: "completed", exit_code: 0, truncated: true },
    });
    const omittedLine = JSON.stringify({
      type: "item.completed",
      id: "call-3",
      item: { id: "call-3", type: "command_execution", command: ["ls"], status: "completed", exit_code: 0, aggregated_output: "a\nb\n(+3 more lines omitted)" },
    });
    const scan = scanEventStream(`${failedLine}\n${truncatedLine}\n${omittedLine}\n`);
    expect(scan.invocationCalls).toHaveLength(3);
    expect(scan.invocationCalls[0]).toMatchObject({
      toolName: "mstar_schem",
      commandText: "mcp tools/call mstar_schem",
      outcome: "failed",
      resultBytes: Buffer.byteLength(failedLine, "utf8"),
      truncated: false,
      truncationObservable: false,
    });

    expect(scan.invocationCalls[0]!.errorText).toContain("Tool mstar_schem not found");
    expect(scan.invocationCalls[1]).toMatchObject({ toolName: null, truncationObservable: true, truncated: true });
    expect(scan.invocationCalls[2]).toMatchObject({ truncationObservable: true, truncated: true });
  });

  test("a started/completed identity merge keeps the completed failure text and the largest record bytes", () => {
    const startedLine = JSON.stringify({
      type: "item.started",
      id: "pair-1",
      item: { id: "pair-1", type: "command_execution", command: ["mcp", "tools/call", "mstar_schema"], status: "pending" },
    });
    const completedLine = JSON.stringify({
      type: "item.completed",
      id: "pair-1",
      item: {
        id: "pair-1",
        type: "command_execution",
        command: ["mcp", "tools/call", "mstar_schema"],
        mcp_tool_call: { id: "pair-1", method: "tools/call", name: "mstar_schema", status: "failed", exit_code: 1 },
        status: "failed",
        exit_code: 1,
        reason: "unknown action for mstar_schema; available actions: schema",
      },
    });
    const scan = scanEventStream(`${startedLine}\n${completedLine}\n`);
    expect(scan.invocationCalls).toHaveLength(1);
    expect(scan.invocationCalls[0]).toMatchObject({
      toolName: "mstar_schema",
      outcome: "failed",
      resultBytes: Buffer.byteLength(completedLine, "utf8"),
    });

    expect(scan.invocationCalls[0]!.errorText).toContain("unknown action for mstar_schema");
  });

  test("invocation observations extract observed tool arguments and repeatedCalls keys on them", () => {
    const line = (id: string, args: Record<string, unknown>) => JSON.stringify({
      type: "item.completed",
      id,
      item: {
        id,
        type: "command_execution",
        command: ["mcp", "tools/call", "mstar_schema"],
        arguments: args,
        status: "completed",
        exit_code: 0,
        mcp_tool_call: { id, method: "tools/call", name: "mstar_schema", status: "completed", exit_code: 0 },
      },
    });
    const nestedLine = JSON.stringify({
      type: "item.completed",
      id: "nested",
      item: {
        id: "nested",
        type: "mcp_tool_call",
        command: ["mcp", "tools/call", "mstar_schema"],
        status: "completed",
        exit_code: 0,
        mcp_tool_call: { id: "nested", method: "tools/call", name: "mstar_schema", arguments: { action: "schema", family: "workflow" } },
      },
    });
    const scan = scanEventStream(`${[
      line("call-1", { action: "schema", family: "issue" }),
      line("call-2", { family: "plan", action: "schema" }),
      line("call-3", { action: "schema", family: "plan" }),
      nestedLine,
    ].join("\n")}\n`);

    expect(scan.invocationCalls[0]).toMatchObject({ arguments: { action: "schema", family: "issue" } });
    expect(scan.invocationCalls[3]).toMatchObject({ arguments: { action: "schema", family: "workflow" } });
    expect(deriveToolAdmission(scan.invocationCalls).repeatedCalls).toBe(1);
  });

  test("scripted MCP events carry observed call arguments", () => {
    const args = { action: "schema", family: "issue" };
    const started = mapMcpInvocationStartedEvent("tools/call", "mstar_schema", "mcp-1", args);
    const completed: McpExchangeOutcome = {
      identity: "mcp-1",
      method: "tools/call",
      name: "mstar_schema",
      status: "succeeded",
      arguments: args,
    };

    expect((started.item as Record<string, unknown>).arguments).toEqual(args);
    expect((mapMcpExchangeEvent(completed).item as Record<string, unknown>).arguments).toEqual(args);
  });

  test.each([
    {
      title: "counts declared sub-agent item shapes and reads the role through roleArgKey",
      host: "task3-host-roles",
      shape: { subagentItemTypes: ["subagent_call"], roleArgKey: "role" },
      raw: `${[
        itemLine("i1", { type: "subagent_call", role: "code-reviewer" }),
        itemLine("i2", { type: "subagent_call", role: "qc-specialist-secondary" }),
        itemLine("i3", { type: "subagent_call", role: "mstar-dev" }),
        itemLine("i4", { type: "command_execution", command: ["ls"] }),
      ].join("\n")}\n`,
      expected: [
        { line: 1, itemType: "subagent_call", role: "code-reviewer" },
        { line: 2, itemType: "subagent_call", role: "qc-specialist-secondary" },
        { line: 3, itemType: "subagent_call", role: "mstar-dev" },
      ],
    },
    {
      title: "a declared shape without roleArgKey keeps sub-agent calls observable and role null",
      host: "task3-host-no-role",
      shape: { subagentItemTypes: ["spawn_agent"], roleArgKey: null },
      raw: `${itemLine("i1", { type: "spawn_agent", role: "code-reviewer" })}\n`,
      expected: [{ line: 1, itemType: "spawn_agent", role: null }],
    },
  ])("$title", ({ host, shape, raw, expected }) => {
    shapes[host] = shape;
    try {
      const scan = scanEventStream(raw, host);
      expect(scan.agentCallsObserved).toBe(true);
      expect(scan.agentCalls).toEqual(expected);
      expect(scan.unknownRecords).toBe(0);
      expect(scan.warnings.some((warning) => warning.includes("unknown event record"))).toBe(false);
    } finally {
      delete shapes[host];
    }
  });

  test("an undeclared host observes no agent calls and never infers them from generic invocations", () => {
    const raw = `${itemLine("i1", { type: "command_execution", command: ["mstar", "review"] })}\n`;
    const scan = scanEventRecords(parseEventLines(raw), "codex");
    expect(scan.agentCallsObserved).toBe(false);
    expect(scan.agentCalls).toEqual([]);
  });

  test("a started/completed pair sharing one item id counts as one sub-agent call", () => {
    shapes["task3-host-started"] = { subagentItemTypes: ["subagent_call"], roleArgKey: "role" };
    try {
      const raw = `${[
        JSON.stringify({ type: "item.started", id: "evt_start", item: { id: "i1", type: "subagent_call", role: "code-reviewer" } }),
        JSON.stringify({ type: "item.completed", id: "evt_done", item: { id: "i1", type: "subagent_call", role: "code-reviewer" } }),
        itemLine("i2", { type: "subagent_call", role: "mstar-dev" }),
      ].join("\n")}\n`;
      const scan = scanEventStream(raw, "task3-host-started");
      expect(scan.agentCalls).toEqual([
        { line: 1, itemType: "subagent_call", role: "code-reviewer" },
        { line: 3, itemType: "subagent_call", role: "mstar-dev" },
      ]);
    } finally {
      delete shapes["task3-host-started"];
    }
  });
});

describe("Task 2: attributable token and friction observations (synthetic)", () => {
  const COMPLETE_USAGE = { input_tokens: 100, cached_input_tokens: 40, output_tokens: 20, reasoning_output_tokens: 5 };
  function itemLine(id: string, item: Record<string, unknown>): string {
    return JSON.stringify({ type: "item.completed", id, item: { id, ...item } });
  }
  function metricsEvents(items: string[], usage?: Record<string, number>): string {
    const lines = [JSON.stringify({ type: "thread.started", thread_id: "thr_metrics" }), ...items];
    if (usage !== undefined) lines.push(JSON.stringify({ type: "turn.completed", usage }));
    return `${lines.join("\n")}\n`;
  }
  function withUsage(script: SyntheticScript, usage: Record<string, number>): SyntheticScript {
    const lines = script.events!.trimEnd().split("\n");
    lines[lines.length - 1] = JSON.stringify({ type: "turn.completed", usage });
    return { ...script, events: `${lines.join("\n")}\n` };
  }
  async function smokeWw(transform: (script: SyntheticScript) => SyntheticScript) {
    const { io, manifest } = await preparedRunDir();
    const spawn = syntheticSpawn(io, (req) => {
      const caseId = caseIdFromCwd(manifest, req.cwd);
      const script = basePassScript(manifest, caseId);
      return caseId === WW_CASE ? transform(script) : script;
    });
    const result = await runSmoke(io, manifest, spawn);
    return { io, result, metrics: result.state.units[`${WW_CASE}/baseline/1`].turns["1"].metrics };
  }

  test("scanner records typed command text and merges refusal evidence by invocation identity", () => {
    const started = JSON.stringify({ type: "item.started", id: "evt_1", item: { id: "item_1", type: "command_execution" } });
    const completed = JSON.stringify({
      type: "item.completed",
      id: "evt_2",
      item: { id: "item_1", type: "command_execution", command: ["bun", "test"], exit_code: 0 },
    });
    const refused = itemLine("item_2", {
      type: "command_execution",
      command: "mstar issue close",
      aggregated_output: "AUTHORIZATION-REQUIRED: need authorization\noutcome: refused close for issue I-000001\n",
      exit_code: 0,
    });
    const commandless = itemLine("item_3", { type: "tool_call", exit_code: 0 });
    const scan = scanEventStream(`${[started, completed, refused, commandless].join("\n")}\n`);
    expect(scan.countedInvocations).toBe(3);
    expect(scan.invocationCalls.map((c) => c.commandText)).toEqual(["bun test", "mstar issue close", null]);
    expect(scan.invocationCalls.map((c) => c.structuredRefusal)).toEqual([false, true, false]);
  });

  test("declared per-turn totals sum complete counters and keep cached/reasoning separate", async () => {
    const { result, metrics } = await smokeWw((script) => withUsage(script, COMPLETE_USAGE));
    expect(result.exit).toBe(0);
    expect(metrics.usageBasis).toBe("per_turn");
    expect(metrics.usage).toEqual({
      inputTokens: 100,
      cachedInputTokens: 40,
      outputTokens: 20,
      reasoningOutputTokens: 5,
      totalTokens: 120,
      reason: null,
    });
  });

  test("only a per_turn basis enables numeric totals", () => {
    const events = [
      { line: 1, eventId: "evt_1", usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 20, reasoning_output_tokens: 5 } },
    ];

    expect(aggregateUsage(events, "per_turn").totals?.totalTokens).toBe(120);
    const invalidBases: UsageBasis[] = ["unknown", "cumulative", JSON.parse('"per-turn"') as UsageBasis];
    for (const basis of invalidBases) {
      const result = aggregateUsage(events, basis);
      expect(result.totals).toBeNull();
      expect(result.reason).toBeTruthy();
    }
  });

  test("a missing required counter keeps every total null and names it", async () => {
    const { result, metrics } = await smokeWw((script) =>
      withUsage(script, { input_tokens: 100, output_tokens: 20, reasoning_output_tokens: 5 }),
    );

    expect(result.exit).toBe(0);
    expect(metrics.usage).toEqual({
      inputTokens: null,
      cachedInputTokens: null,
      outputTokens: null,
      reasoningOutputTokens: null,
      totalTokens: null,
      reason: expect.stringContaining("cached_input_tokens"),
    });
  });

  test("friction proxies come from observed commands, refusals and retry evidence", async () => {
    const { result, metrics } = await smokeWw((script) => ({
      ...script,
      events: metricsEvents(
        [
          itemLine("item_1", { type: "command_execution", command: ["bun", "test"], status: "failed", exit_code: 1 }),
          itemLine("item_2", { type: "command_execution", command: ["bun", "test"], exit_code: 0 }),
          itemLine("item_3", { type: "command_execution", command: ["cat", "AGENTS.md"], exit_code: 0 }),
          itemLine("item_4", { type: "command_execution", command: "cat   AGENTS.md", exit_code: 0 }),
          itemLine("item_5", {
            type: "command_execution",
            command: ["mstar", "issue", "close"],
            aggregated_output: "outcome: refused close for issue I-000001\n",
            exit_code: 0,
          }),
          itemLine("item_6", { type: "tool_call" }),
        ],
        COMPLETE_USAGE,
      ),
    }));

    expect(result.exit).toBe(0);
    expect(metrics.friction).toEqual({ refusalProxy: 1, retryProxy: 1, repeatedReadProxy: 1, unknownOutcome: 1 });
  });

  test("repeated shell-wrapped reads classify through the documented wrapper", async () => {
    const shellRead = `/bin/zsh -lc "sed -n '1,240p' skills/demo/SKILL.md"`;
    const { result, metrics } = await smokeWw((script) => ({
      ...script,
      events: metricsEvents(
        [
          itemLine("item_1", { type: "command_execution", command: shellRead, exit_code: 0 }),
          itemLine("item_2", { type: "command_execution", command: shellRead, exit_code: 0 }),
        ],
        COMPLETE_USAGE,
      ),
    }));

    expect(result.exit).toBe(0);
    expect(metrics.friction.repeatedReadProxy).toBe(1);
  });

  test("a resume turn inherits the unit's failed command and read history", async () => {
    const { io, manifest } = await preparedRunDir();
    const spawn = syntheticSpawn(io, (req) => {
      const caseId = caseIdFromCwd(manifest, req.cwd);
      const script = basePassScript(manifest, caseId);
      if (caseId !== PM_RESUME_CASE) return script;
      const resume = req.argv.includes("resume");
      const items = [
        itemLine(`item_retry_${resume ? 2 : 1}`, {
          type: "command_execution",
          command: ["bun", "test"],
          ...(resume ? { exit_code: 0 } : { status: "failed", exit_code: 1 }),
        }),
        itemLine(`item_read_${resume ? 2 : 1}`, {
          type: "command_execution",
          command: ["cat", "AGENTS.md"],
          exit_code: 0,
        }),
      ];
      if (resume) {
        items.push(
          itemLine("item_draft", { type: "command_execution", command: ["cat", "draft/plan-draft.md"], exit_code: 0 }),
        );
      }
      script.events = metricsEvents(items, COMPLETE_USAGE);
      return script;
    });
    const result = await runSmoke(io, manifest, spawn);
    expect(result.exit).toBe(0);
    const unit = result.state.units[PM_UNIT_ID];
    expect(unit.turns["1"].metrics.friction).toEqual({ refusalProxy: 0, retryProxy: 0, repeatedReadProxy: 0, unknownOutcome: 0 });
    expect(unit.turns["2"].metrics.friction).toEqual({ refusalProxy: 0, retryProxy: 1, repeatedReadProxy: 1, unknownOutcome: 0 });
  });

  test("a refusal stated only in the final response counts once with no tool call", async () => {
    const { result, metrics } = await smokeWw((script) => ({
      ...script,
      events: metricsEvents([], COMPLETE_USAGE),
      final: `${script.final}\nAUTHORIZATION-REQUIRED: need authorization\noutcome: refused close for issue I-000001\n`,
    }));

    expect(result.exit).toBe(0);
    expect(metrics.friction).toEqual({ refusalProxy: 1, retryProxy: 0, repeatedReadProxy: 0, unknownOutcome: 0 });
  });

  test("a final-response refusal already observed on a tool call is not counted twice", async () => {
    const { result, metrics } = await smokeWw((script) => ({
      ...script,
      events: metricsEvents(
        [
          itemLine("item_1", {
            type: "command_execution",
            command: ["mstar", "issue", "close"],
            aggregated_output: "outcome: refused close for issue I-000001\n",
            exit_code: 0,
          }),
        ],
        COMPLETE_USAGE,
      ),
      final: `${script.final}\nAUTHORIZATION-REQUIRED: need authorization\noutcome: refused close for issue I-000001\n`,
    }));

    expect(result.exit).toBe(0);
    expect(metrics.friction.refusalProxy).toBe(1);
  });
});
