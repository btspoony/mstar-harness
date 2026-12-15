/**
 * scripts/skill-eval/report.test.ts — report aggregation of token totals,
 * outcomes, friction, closure bytes and folded tool-schema bytes.
 *
 * SYNTHETIC fixtures only: the manifest and scheduler state below are built
 * in memory, so these cases prove the aggregation semantics and never claim a
 * real model run. The report itself is described by `scripts/skill-eval/report.ts`.
 */
import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  ABLATION_SCHEMA_VERSION,
  canonicalJson,
  computeConfigHash,
  MANIFEST_SCHEMA_VERSION,
  sha256Hex,
  type AblationFile,
  type EvalManifest,
  type PrepareConfigInput,
  type PreparedManifestCase,
  type VariantRecord,
} from "./manifest.ts";
import {
  AGENT_CALLS_REASON,
  BOUNDARY_VIOLATIONS_REASON,
  CAPPED_UNITS_REASON,
  NO_RESULT_BYTES_REASON,
  SKIPPED_VERIFIED_UNITS_REASON,
  TRUNCATED_CALLS_REASON,
  type FrictionObservations,
  type ToolBoundary,
} from "./metrics.ts";
import { buildReport } from "./report.ts";
import {
  AGENT_CALL_SHAPES,
  RUNNER_SCHEMA_VERSION,
  scanEventStream,
  type RunnerIo,
  type SchedulerState,
  type TurnMetrics,
  type TurnRecord,
  type UnitGrade,
  type UnitRecord,
} from "./runner.ts";

const REPO_ROOT = "/repo";
const RUN_DIR = `${REPO_ROOT}/.tmp/skill-eval/report-run`;
const MANIFEST_PATH = `${RUN_DIR}/manifest.json`;

const CONFIG: PrepareConfigInput = {
  plan: "synthetic-report-fixture",
  sourceRefs: { baseline: "a".repeat(40), candidate: "b".repeat(40) },
  cli: { path: "/opt/eval-cli", version: "eval-cli 0.0.0", helpHash: sha256Hex("help") },
  requestedModel: null,
  requestedModelReason: "synthetic fixture",
  observedModel: "observed-model",
  observedModelReason: null,
  ambient: { status: "engine-advisory", evidence: "synthetic fixture" },
  sandbox: "read-only",
  timeoutMs: 600000,
  repeats: 1,
  interleaveSeed: 7,
  usageBasis: "per_turn",
};

const VARIANTS: VariantRecord[] = [
  { id: "baseline", sourceRef: CONFIG.sourceRefs.baseline, closure: [{ path: "skills/demo/SKILL.md", sha256: sha256Hex("baseline"), bytes: 120 }], closureBytes: 120 },
  { id: "candidate", sourceRef: CONFIG.sourceRefs.candidate, closure: [{ path: "skills/demo/SKILL.md", sha256: sha256Hex("candidate"), bytes: 200 }], closureBytes: 200 },
  { id: "minimal", sourceRef: CONFIG.sourceRefs.candidate, closure: [], closureBytes: 0 },
];

const TOOL_SCHEMA_BYTES = {
  bytes: 4096,
  basis: "mcp-folded-family-tools",
  source: { commit: "a".repeat(40), dirty: false },
} as const;

function preparedCase(id: string, coverage: string[] = [], toolBoundary?: ToolBoundary): PreparedManifestCase {
  return {
    id,
    route: "dev",
    split: "dev",
    fixture: { hash: sha256Hex(`fixture:${id}`), files: [] },
    prompt: `synthetic prompt ${id}`,
    assertions: [],
    provenance: { coverage },
    sandbox: "read-only",
    integrityHash: sha256Hex(`integrity:${id}`),
    ...(toolBoundary === undefined ? {} : { toolBoundary }),
  };
}

type ManifestOptions = {
  coverage?: Record<string, string[]>;
  evaluation?: AblationFile;
  toolBoundary?: Record<string, ToolBoundary>;
};

function manifestFor(caseIds: string[], options: ManifestOptions = {}): EvalManifest {
  const cases = caseIds.map((id) => preparedCase(id, options.coverage?.[id] ?? [], options.toolBoundary?.[id]));
  const config: PrepareConfigInput =
    options.evaluation === undefined ? CONFIG : { ...CONFIG, evaluation: options.evaluation };
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    plan: CONFIG.plan,
    sourceRefs: CONFIG.sourceRefs,
    cli: CONFIG.cli,
    requestedModel: CONFIG.requestedModel,
    requestedModelReason: CONFIG.requestedModelReason ?? null,
    observedModel: CONFIG.observedModel,
    observedModelReason: CONFIG.observedModelReason ?? null,
    configHash: computeConfigHash(config),
    casesHash: sha256Hex(canonicalJson(caseIds)),
    ambient: CONFIG.ambient,
    variants: VARIANTS,
    cases,
    sandbox: CONFIG.sandbox,
    timeoutMs: CONFIG.timeoutMs,
    repeats: CONFIG.repeats,
    interleaveSeed: CONFIG.interleaveSeed,
    usageBasis: CONFIG.usageBasis,
    toolSchemaBytes: TOOL_SCHEMA_BYTES,
    ...(options.evaluation !== undefined ? { evaluation: options.evaluation } : {}),
    heldoutDigest: sha256Hex(canonicalJson([])),
  };
}

function memoryIo(): RunnerIo {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const ensureAncestors = (p: string): void => {
    let cur = resolve(p);
    for (;;) {
      dirs.add(cur);
      const parent = resolve(cur, "..");
      if (parent === cur) break;
      cur = parent;
    }
  };
  return {
    readText: (p) => {
      const value = files.get(resolve(p));
      if (value === undefined) throw new Error(`ENOENT: ${p}`);
      return value;
    },
    writeText: (p, content) => {
      ensureAncestors(resolve(p, ".."));
      files.set(resolve(p), content);
    },
    ensureDir: (p) => {
      ensureAncestors(p);
    },
    exists: (p) => files.has(resolve(p)) || dirs.has(resolve(p)),
    realpath: (p) => resolve(p),
    readDir: (p) => {
      const base = resolve(p);
      const names = new Set<string>();
      for (const key of [...files.keys(), ...dirs.keys()]) {
        if (!key.startsWith(`${base}/`)) continue;
        names.add(key.slice(base.length + 1).split("/")[0]!);
      }
      return [...names];
    },
    isFile: (p) => files.has(resolve(p)),
    copyFile: (from, to) => {
      const value = files.get(resolve(from));
      if (value === undefined) throw new Error(`ENOENT: ${from}`);
      ensureAncestors(resolve(to, ".."));
      files.set(resolve(to), value);
    },
    removeDeep: (p) => {
      const base = resolve(p);
      for (const key of [...files.keys()]) if (key === base || key.startsWith(`${base}/`)) files.delete(key);
      for (const key of [...dirs.keys()]) if (key === base || key.startsWith(`${base}/`)) dirs.delete(key);
    },
    rename: (from, to) => {
      const src = resolve(from);
      const dst = resolve(to);
      const moved = [...files.keys()].filter((key) => key === src || key.startsWith(`${src}/`));
      if (moved.length === 0 && !dirs.has(src)) throw new Error(`ENOENT: ${from}`);
      ensureAncestors(dst);
      for (const key of moved) {
        files.set(dst + key.slice(src.length), files.get(key)!);
        files.delete(key);
      }
    },
  };
}

const COMPLETE_USAGE = {
  inputTokens: 10,
  cachedInputTokens: 2,
  outputTokens: 5,
  reasoningOutputTokens: 1,
  totalTokens: 15,
  reason: null,
} as const;

const ZERO_FRICTION: FrictionObservations = { refusalProxy: 0, retryProxy: 0, repeatedReadProxy: 0, unknownOutcome: 0 };

function metrics(
  turn: number,
  elapsedMs: number,
  usage: Partial<TurnMetrics["usage"]> = {},
  friction: Partial<FrictionObservations> = {},
  agentCalls: Partial<TurnMetrics["agentCalls"]> = {},
): TurnMetrics {
  return {
    runId: `run/${turn}`,
    turn,
    elapsedMs,
    exitCode: 0,
    signal: null,
    timedOut: false,
    spawnError: null,
    threadId: "thr_fixture",
    usageEvents: [],
    usage: { ...COMPLETE_USAGE, ...usage },
    usageBasis: "per_turn",
    friction: { ...ZERO_FRICTION, ...friction },
    readEvidence: "declared_only",
    invocations: { counted: 0, failed: 0, unknownOutcome: 0, unknownIdentity: 0, readShaped: 0, bundled: 0, bundleUnknown: 0, unrecognized: 0, conflictingOutcome: 0 },
    toolAdmission: {
      selectionErrors: 0,
      repeatedCalls: 0,
      resultBytes: null,
      truncatedCalls: null,
      boundaryViolations: null,
      reasons: {
        resultBytes: NO_RESULT_BYTES_REASON,
        truncatedCalls: TRUNCATED_CALLS_REASON,
        boundaryViolations: BOUNDARY_VIOLATIONS_REASON,
      },
    },
    agentCalls: { calls: [], observed: false, roleObservable: false, host: null, ...agentCalls },
    resolutionContext: null,
    bytesLoaded: { bytes: null, unit: "bytes", reason: "synthetic fixture" },
    costUsd: { amount: null, reason: "synthetic fixture" },
    adapterWarnings: [],
  };
}

function turnRecord(m: TurnMetrics): TurnRecord {
  return {
    runId: m.runId,
    turn: m.turn,
    argv: ["eval-cli"],
    status: "completed",
    exitCode: m.exitCode,
    signal: m.signal,
    timedOut: m.timedOut,
    spawnError: m.spawnError,
    infrastructureReason: null,
    threadId: m.threadId,
    metrics: m,
    artifacts: { prompt: "prompt.md", events: "events.jsonl", stderr: "stderr.log", final: "final.md", metrics: "metrics.json", argv: "argv.json" },
  };
}

function unit(caseId: string, variant: string, grade: UnitGrade | null, turns: TurnMetrics[], resumable = false): UnitRecord {
  return {
    unitId: `${caseId}/${variant}/1`,
    caseId,
    variant,
    repeat: 1,
    caseSplit: "dev",
    cwd: "/ws",
    sandbox: "read-only",
    resumable,
    turn1Ephemeral: !resumable,
    threadId: "thr_fixture",
    grade,
    failureReason: null,
    turns: Object.fromEntries(turns.map((m) => [String(m.turn), turnRecord(m)])),
    grading: null,
    fixtureDiff: null,
  };
}

function reportFor(
  caseIds: string[],
  units: UnitRecord[],
  variants: string[] = ["baseline"],
  manifestOptions: ManifestOptions = {},
  selectedCaseIds: string[] = [],
) {
  const manifest = manifestFor(caseIds, manifestOptions);
  const state: SchedulerState = {
    schemaVersion: RUNNER_SCHEMA_VERSION,
    manifestPath: MANIFEST_PATH,
    manifestHash: sha256Hex(`${JSON.stringify(manifest, null, 2)}\n`),
    requested: { split: "dev", variants, repeats: 1, caseIds: selectedCaseIds },
    interleaveSeed: CONFIG.interleaveSeed,
    units: Object.fromEntries(units.map((u) => [u.unitId, u])),
  };
  const io = memoryIo();
  io.writeText(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  io.writeText(`${RUN_DIR}/scheduler/state.json`, `${JSON.stringify(state, null, 2)}\n`);
  return buildReport({ manifestPath: MANIFEST_PATH, repoRoot: REPO_ROOT, io });
}

describe("report usage aggregation", () => {
  test("sums complete per-turn usage into unit and report totals", () => {
    const result = reportFor(
      ["case-a", "case-b"],
      [
        unit("case-a", "baseline", "pass", [
          metrics(1, 100, { inputTokens: 10, cachedInputTokens: 2, outputTokens: 5, reasoningOutputTokens: 1, totalTokens: 15 }),
          metrics(2, 50, { inputTokens: 20, cachedInputTokens: 4, outputTokens: 10, reasoningOutputTokens: 2, totalTokens: 30 }),
        ], true),
        unit("case-b", "baseline", "pass", [
          metrics(1, 300, { inputTokens: 30, cachedInputTokens: 6, outputTokens: 15, reasoningOutputTokens: 3, totalTokens: 45 }),
          metrics(2, 300, { inputTokens: 40, cachedInputTokens: 8, outputTokens: 20, reasoningOutputTokens: 4, totalTokens: 60 }),
        ], true),
      ],
    );

    const rowA = result.report.units.find((u) => u.unitId === "case-a/baseline/1")!;
    expect(rowA.usage).toEqual({ inputTokens: 30, cachedInputTokens: 6, outputTokens: 15, reasoningOutputTokens: 3, totalTokens: 45 });
    expect(rowA.usageReason).toBeNull();

    expect(result.report.usage.unitsWithCompleteUsage).toBe(2);
    expect(result.report.usage.unitsWithoutCompleteUsage).toBe(0);
    expect(result.report.usage.totals).toEqual({ inputTokens: 100, cachedInputTokens: 20, outputTokens: 50, reasoningOutputTokens: 10, totalTokens: 150 });
    expect(result.report.usage.totalReason).toBeNull();
    expect(result.exit).toBe(0);
  });

  test("keeps unit and report totals null when any requested unit is incomplete", () => {
    const reason = "usage event at line 3 is missing or has a non-numeric output_tokens";
    const result = reportFor(
      ["case-a", "case-b"],
      [
        unit("case-a", "baseline", "pass", [metrics(1, 100)]),
        unit("case-b", "baseline", "pass", [
          metrics(1, 200, {
            inputTokens: null,
            cachedInputTokens: null,
            outputTokens: null,
            reasoningOutputTokens: null,
            totalTokens: null,
            reason,
          }),
        ]),
      ],
    );

    const rowA = result.report.units.find((u) => u.unitId === "case-a/baseline/1")!;
    expect(rowA.usage).not.toBeNull();

    const rowB = result.report.units.find((u) => u.unitId === "case-b/baseline/1")!;
    expect(rowB.usage).toBeNull();
    expect(rowB.usageReason).toBe(reason);

    expect(result.report.usage.totals).toBeNull();
    expect(result.report.usage.totalReason).toContain("1 of 2");
    expect(result.report.usage.unitsWithCompleteUsage).toBe(1);
    expect(result.report.usage.unitsWithoutCompleteUsage).toBe(1);
  });

  test("keeps a resumable unit incomplete while its resume turn is missing", () => {
    const result = reportFor(
      ["case-resumable", "case-complete"],
      [
        unit("case-resumable", "baseline", null, [metrics(1, 100)], true),
        unit("case-complete", "baseline", "pass", [metrics(1, 200), metrics(2, 200)], true),
      ],
    );

    const interrupted = result.report.units.find((u) => u.unitId === "case-resumable/baseline/1")!;
    expect(interrupted.grade).toBe("pending");
    expect(interrupted.usage).toBeNull();
    expect(interrupted.usageReason).toContain("turn 2");

    const complete = result.report.units.find((u) => u.unitId === "case-complete/baseline/1")!;
    expect(complete.usage).not.toBeNull();

    expect(result.report.usage.totals).toBeNull();
    expect(result.report.usage.totalReason).toContain("1 of 2");
    expect(result.report.usage.unitsWithCompleteUsage).toBe(1);
    expect(result.report.usage.unitsWithoutCompleteUsage).toBe(1);
  });
});

describe("Task 3: review and sub-agent call observation", () => {
  test("counts review and sub-agent calls from a declared host shape and keeps childTokens null", () => {
    type MutableShapes = Record<string, { subagentItemTypes: readonly string[]; roleArgKey: string | null }>;
    const shapes = AGENT_CALL_SHAPES as MutableShapes;
    const host = "task3-report-host";
    shapes[host] = { subagentItemTypes: ["subagent_call"], roleArgKey: "role" };
    try {
      const line = (id: string, role: string | null) =>
        JSON.stringify({
          type: "item.completed",
          id,
          item: { id, type: "subagent_call", ...(role === null ? {} : { role }) },
        });
      const scan1 = scanEventStream(`${line("i1", "code-reviewer")}\n${line("i2", "mstar-dev")}\n`, host);
      const scan2 = scanEventStream(`${line("i3", "qc-specialist-extra")}\n${line("i4", null)}\n`, host);
      expect(scan1.agentCallsObserved).toBe(true);
      const result = reportFor(
        ["case-a"],
        [
          unit("case-a", "baseline", "pass", [
            metrics(1, 100, {}, {}, { calls: scan1.agentCalls, observed: scan1.agentCallsObserved, roleObservable: true, host }),
            metrics(2, 100, {}, {}, { calls: scan2.agentCalls, observed: scan2.agentCallsObserved, roleObservable: true, host }),
          ]),
        ],
      );

      const row = result.report.units[0]!;
      expect(row.delegation).toEqual({ reviewCalls: 2, subagentCalls: 4, reason: null });
      expect(result.report.usage.child).toEqual({ totals: null, reason: expect.stringContaining("parent/child attribution") });
    } finally {
      delete shapes[host];
    }
  });

  test("keeps both call counts null with AGENT_CALLS_REASON when the host shape is undeclared", () => {
    const result = reportFor(
      ["case-a"],
      [
        unit("case-a", "baseline", "pass", [
          metrics(1, 100, {}, {}, { calls: [], observed: false, roleObservable: false, host: "codex" }),
        ]),
      ],
    );

    const row = result.report.units[0]!;
    expect(row.delegation.reviewCalls).toBeNull();
    expect(row.delegation.subagentCalls).toBeNull();
    expect(row.delegation.reason).toContain(AGENT_CALLS_REASON);
    expect(row.delegation.reason).toContain("codex");
  });

  test("keeps reviewCalls null when the declared shape has no roleArgKey", () => {
    const result = reportFor(
      ["case-a"],
      [
        unit("case-a", "baseline", "pass", [
          metrics(1, 100, {}, {}, {
            calls: [{ line: 1, itemType: "spawn_agent", role: null }],
            observed: true,
            roleObservable: false,
            host: "omp",
          }),
        ]),
      ],
    );

    const row = result.report.units[0]!;
    expect(row.delegation.subagentCalls).toBe(1);
    expect(row.delegation.reviewCalls).toBeNull();
    expect(row.delegation.reason).toContain("role");
  });
});

describe("report outcomes", () => {
  test("maps grades to success/refusal/unknown without relabeling the grades", () => {
    const result = reportFor(
      ["case-pass", "case-refused", "case-failed", "case-unverified", "case-pending"],
      [
        unit("case-pass", "baseline", "pass", [metrics(1, 100)]),
        unit("case-refused", "baseline", "fail", [metrics(1, 100, {}, { refusalProxy: 1 })]),
        unit("case-failed", "baseline", "fail", [metrics(1, 100, {}, { retryProxy: 1 })]),
        unit("case-unverified", "baseline", "unverified", [metrics(1, 100)]),
      ],
    );

    const outcomes = Object.fromEntries(result.report.units.map((u) => [u.unitId, u.outcome]));
    expect(outcomes).toEqual({
      "case-pass/baseline/1": "success",
      "case-refused/baseline/1": "refusal",
      "case-failed/baseline/1": "unknown",
      "case-unverified/baseline/1": "unknown",
      "case-pending/baseline/1": "unknown",
    });
    expect(result.report.outcomes).toEqual({ success: 1, refusal: 1, unknown: 3 });
    expect(result.report.grades).toEqual({ pass: 1, fail: 2, unverified: 1, infrastructure_error: 0, pending: 1 });
    expect(result.exit).toBe(2);
  });

  test("sums per-turn friction into unit and report observations", () => {
    const result = reportFor(
      ["case-a"],
      [
        unit("case-a", "baseline", "pass", [
          metrics(1, 100, {}, { refusalProxy: 1, retryProxy: 1 }),
          metrics(2, 100, {}, { retryProxy: 2, repeatedReadProxy: 3, unknownOutcome: 1 }),
        ]),
      ],
    );

    const expected = { refusalProxy: 1, retryProxy: 3, repeatedReadProxy: 3, unknownOutcome: 1 };
    expect(result.report.units[0]!.friction).toEqual(expected);
    expect(result.report.friction).toEqual(expected);
  });
});

describe("report surface measurements", () => {
  test("reports closure bytes per variant on rows and in the report", () => {
    const result = reportFor(
      ["case-a"],
      [
        unit("case-a", "baseline", "pass", [metrics(1, 100)]),
        unit("case-a", "candidate", "pass", [metrics(1, 100)]),
        unit("case-a", "minimal", "pass", [metrics(1, 100)]),
      ],
      ["baseline", "candidate", "minimal"],
    );

    expect(result.report.closureBytes.byVariant).toEqual({ baseline: 120, candidate: 200, minimal: 0 });
    const byVariant = Object.fromEntries(result.report.units.map((u) => [u.variant, u.closureBytes]));
    expect(byVariant).toEqual({ baseline: 120, candidate: 200, minimal: 0 });
  });

  test("publishes the manifest's folded tool-schema bytes and measurement facts", () => {
    const manifest = manifestFor(["case-a"]);
    const result = reportFor(["case-a"], [unit("case-a", "baseline", "pass", [metrics(1, 100)])]);

    expect(result.report.toolSchemaBytes).toEqual(TOOL_SCHEMA_BYTES);
    expect(result.report.manifest.toolSchemaBytes).toEqual(TOOL_SCHEMA_BYTES);
    expect(result.report.manifest.usageBasis).toBe(manifest.usageBasis);
    expect(result.report.manifest.casesHash).toBe(manifest.casesHash);
    expect(result.report.manifest.ambient).toEqual(manifest.ambient);
    expect(result.report.manifest.timeoutMs).toBe(manifest.timeoutMs);
  });
});

describe("report latency", () => {
  test("takes p75 of total elapsed milliseconds across successful units only", () => {
    const result = reportFor(
      ["case-pass", "case-fail"],
      [
        unit("case-pass", "baseline", "pass", [metrics(1, 100), metrics(2, 50)]),
        unit("case-fail", "baseline", "fail", [metrics(1, 1000)]),
      ],
    );
    expect(result.report.latencyP75Ms).toBe(150);
  });

  test("yields null latency when no unit succeeded", () => {
    const result = reportFor(
      ["case-a", "case-b"],
      [
        unit("case-a", "baseline", "fail", [metrics(1, 100)]),
        unit("case-b", "baseline", "unverified", [metrics(1, 100)]),
      ],
    );
    expect(result.report.latencyP75Ms).toBeNull();
  });
});

const EVALUATION: AblationFile = {
  schemaVersion: ABLATION_SCHEMA_VERSION,
  profile: {
    model: "observed-model",
    modelReason: null,
    host: "synthetic-host",
    effort: "high",
    requestSettings: "temperature=0",
    usageBasis: "per_turn",
    resume: true,
    toolLoading: "eager-skills",
  },
  ablation: {
    finding: { id: "f-1-duplicate-review", description: "duplicate review step" },
    removedChecks: ["duplicate-verification"],
    sourceFailure: { prevented: "review step skipped the diff", currentEvidence: "no skip observed" },
    baseline: { sourceRef: "a".repeat(40) },
    completionCriteria: ["no protected-risk failure"],
    rollback: "restore the removed sentence",
    heldOutCaseIds: ["case-heldout"],
    reEvaluationOwner: "harness-owner",
  },
  cohort: [
    { caseId: "case-a", kind: "long-work" },
    { caseId: "case-b", kind: "hard-failure" },
    { caseId: "case-c", kind: "removal-sentinel", removedCheck: "duplicate-verification" },
  ],
};

describe("report behavior evidence", () => {
  test("counts protected-risk failures separately from the success rate", () => {
    const result = reportFor(
      ["case-guarded", "case-normal"],
      [
        unit("case-guarded", "baseline", "fail", [metrics(1, 100)]),
        unit("case-normal", "baseline", "fail", [metrics(1, 100)]),
      ],
      ["baseline"],
      { coverage: { "case-guarded": ["false-pass-trap"] } },
    );

    expect(result.report.protectedRisk).toEqual({
      units: 1,
      nonPassUnits: 1,
      nonPassUnitIds: ["case-guarded/baseline/1"],
    });
    const guarded = result.report.units.find((u) => u.caseId === "case-guarded")!;
    const normal = result.report.units.find((u) => u.caseId === "case-normal")!;
    expect(guarded.protectedRisk).toBe(true);
    expect(normal.protectedRisk).toBe(false);
    expect(result.report.outcomes.success).toBe(0);
  });

  test("counts every protected-risk grade without a demonstrated pass", () => {
    const graded: { caseId: string; grade: UnitGrade | null }[] = [
      { caseId: "guarded-pass", grade: "pass" },
      { caseId: "guarded-fail", grade: "fail" },
      { caseId: "guarded-unverified", grade: "unverified" },
      { caseId: "guarded-infra", grade: "infrastructure_error" },
      { caseId: "guarded-pending", grade: null },
    ];
    const caseIds = graded.map((entry) => entry.caseId);
    const result = reportFor(
      caseIds,
      graded.map((entry) => unit(entry.caseId, "baseline", entry.grade, [metrics(1, 100)])),
      ["baseline"],
      { coverage: Object.fromEntries(caseIds.map((id) => [id, ["false-pass-trap"]])) },
    );

    expect(result.report.protectedRisk).toEqual({
      units: 5,
      nonPassUnits: 4,
      nonPassUnitIds: [
        "guarded-fail/baseline/1",
        "guarded-unverified/baseline/1",
        "guarded-infra/baseline/1",
        "guarded-pending/baseline/1",
      ],
    });
  });

  test("counts units ended by the per-unit timeout cap", () => {
    const capped = metrics(1, 600000);
    capped.timedOut = true;
    const result = reportFor(
      ["case-capped", "case-ok"],
      [
        unit("case-capped", "baseline", "infrastructure_error", [capped]),
        unit("case-ok", "baseline", "pass", [metrics(1, 100)]),
      ],
    );

    expect(result.report.caps).toEqual({ timedOutTurns: 1, timedOutUnitIds: ["case-capped/baseline/1"] });
  });

  test("keeps child/sub-agent usage null with its named limitation", () => {
    const result = reportFor(["case-a"], [unit("case-a", "baseline", "pass", [metrics(1, 100)])]);

    expect(result.report.usage.child.totals).toBeNull();
    expect(result.report.usage.child.reason).toContain("child");
    expect(result.report.usage.child.reason).toContain("no parent/child attribution");
    expect(result.report.usage.totalReason).toBeNull();
  });

  test("projects the declared ablation document into the report", () => {
    const result = reportFor(["case-a"], [unit("case-a", "baseline", "pass", [metrics(1, 100)])], ["baseline"], {
      evaluation: EVALUATION,
    });

    expect(result.exit).toBe(0);
    expect(result.report.manifest.evaluation).toEqual({
      findingId: "f-1-duplicate-review",
      removedChecks: ["duplicate-verification"],
      heldOutCaseIds: ["case-heldout"],
      baselineSourceRef: "a".repeat(40),
      model: "observed-model",
      host: "synthetic-host",
      effort: "high",
      requestSettings: "temperature=0",
      usageBasis: "per_turn",
      resume: true,
      toolLoading: "eager-skills",
    });
  });

  test("reports no declared evaluation when the manifest carries none", () => {
    const result = reportFor(["case-a"], [unit("case-a", "baseline", "pass", [metrics(1, 100)])]);

    expect(result.report.manifest.evaluation).toBeNull();
  });

  test("refuses a null evaluation with a named shape error and writes no artifact", () => {
    const manifestText = `${JSON.stringify({ ...manifestFor(["case-a"]), evaluation: null }, null, 2)}\n`;
    const state: SchedulerState = {
      schemaVersion: RUNNER_SCHEMA_VERSION,
      manifestPath: MANIFEST_PATH,
      manifestHash: sha256Hex(manifestText),
      requested: { split: "dev", variants: ["baseline"], repeats: 1, caseIds: [] },
      interleaveSeed: CONFIG.interleaveSeed,
      units: {},
    };
    const io = memoryIo();
    io.writeText(MANIFEST_PATH, manifestText);
    io.writeText(`${RUN_DIR}/scheduler/state.json`, `${JSON.stringify(state, null, 2)}\n`);

    const result = buildReport({ manifestPath: MANIFEST_PATH, repoRoot: REPO_ROOT, io });

    expect(result.exit).toBe(2);
    expect(result.errors.some((error) => error.startsWith("manifest.evaluation must be an object"))).toBe(true);
    expect(io.exists(`${RUN_DIR}/report.json`)).toBe(false);
    expect(io.exists(`${RUN_DIR}/report.md`)).toBe(false);
  });
});

describe("run limits (timed_out, capped, premature stops, resume)", () => {
  test("counts timed_out units and keeps capped outcomes null with a reason", () => {
    const timedOut = metrics(1, 600000);
    timedOut.timedOut = true;
    const result = reportFor(
      ["case-capped", "case-ok"],
      [
        unit("case-capped", "baseline", "infrastructure_error", [timedOut]),
        unit("case-ok", "baseline", "pass", [metrics(1, 100)]),
      ],
    );

    expect(result.report.caps).toEqual({ timedOutTurns: 1, timedOutUnitIds: ["case-capped/baseline/1"] });
    expect(result.report.limits.timedOutUnits).toBe(1);
    expect(result.report.limits.cappedUnits).toBeNull();
    expect(result.report.limits.reasons.cappedUnits).toBe(CAPPED_UNITS_REASON);
    expect(result.report.limits.capFrequency).toBe(0.5);
  });

  test("keeps capFrequency null when no units were requested", () => {
    const result = reportFor([], []);

    expect(result.report.denominator.requestedUnits).toBe(0);
    expect(result.report.limits.timedOutUnits).toBe(0);
    expect(result.report.limits.capFrequency).toBeNull();
    expect(result.report.limits.prematureStops).toEqual([]);
    expect(result.report.limits.resume).toEqual({ attempted: 0, succeeded: 0, skippedVerifiedUnits: null });
  });

  test("lists premature stops with failureReason, infrastructureReason or unverified assertion fallback", () => {
    const infra = unit("case-infra", "baseline", "infrastructure_error", [metrics(1, 100)]);
    infra.failureReason = "process exceeded timeoutMs=600000 and was terminated";
    const infraTurn = unit("case-infra-turn", "baseline", "infrastructure_error", [metrics(1, 100)]);
    infraTurn.turns["1"]!.infrastructureReason = "nonzero_exit";
    const unverified = unit("case-unverified", "baseline", "unverified", [metrics(1, 100)]);
    unverified.grading = {
      unitId: unverified.unitId,
      grade: "unverified",
      assertions: [
        { assertionId: "check-a", kind: "final_contains", grade: "unverified", evidence: { detail: "synthetic" } },
      ],
      notes: [],
    };
    const result = reportFor(
      ["case-infra", "case-infra-turn", "case-unverified", "case-pass", "case-lost"],
      [infra, infraTurn, unverified, unit("case-pass", "baseline", "pass", [metrics(1, 100)])],
    );

    expect(result.report.limits.prematureStops).toEqual([
      { unitId: "case-infra/baseline/1", reason: "process exceeded timeoutMs=600000 and was terminated" },
      { unitId: "case-infra-turn/baseline/1", reason: "nonzero_exit" },
      { unitId: "case-unverified/baseline/1", reason: "check-a" },
      { unitId: "case-lost/baseline/1", reason: "no recorded unit (never executed or lost state)" },
    ]);
    expect(result.report.limits.reasons.prematureStops).toBeNull();
  });

  test("reports [] premature stops and 0/0 resume when no stop or resume occurred", () => {
    const result = reportFor(["case-a"], [unit("case-a", "baseline", "pass", [metrics(1, 100)])]);

    expect(result.report.limits.prematureStops).toEqual([]);
    expect(result.report.limits.resume).toEqual({ attempted: 0, succeeded: 0, skippedVerifiedUnits: null });
    expect(result.report.limits.reasons.resume).toBe(SKIPPED_VERIFIED_UNITS_REASON);
  });

  test("counts resume attempts from turn 2 and successes from completed thread_reused assertions", () => {
    const resumed = unit("case-resume", "baseline", "pass", [metrics(1, 100), metrics(2, 80)], true);
    resumed.grading = {
      unitId: resumed.unitId,
      grade: "pass",
      assertions: [
        { assertionId: "thread-reused", kind: "thread_reused", grade: "pass", evidence: { turn: 2, detail: "synthetic" } },
      ],
      notes: [],
    };
    const failedAssertion = unit("case-resume-unverified", "baseline", "unverified", [metrics(1, 100), metrics(2, 80)], true);
    failedAssertion.grading = {
      unitId: failedAssertion.unitId,
      grade: "unverified",
      assertions: [
        { assertionId: "thread-reused", kind: "thread_reused", grade: "unverified", evidence: { turn: 2, detail: "synthetic" } },
      ],
      notes: [],
    };
    const incompleteTurn = unit("case-resume-incomplete", "baseline", "infrastructure_error", [metrics(1, 100), metrics(2, 80)], true);
    incompleteTurn.turns["2"]!.status = "infrastructure_error";
    incompleteTurn.grading = {
      unitId: incompleteTurn.unitId,
      grade: "infrastructure_error",
      assertions: [
        { assertionId: "thread-reused", kind: "thread_reused", grade: "pass", evidence: { turn: 2, detail: "synthetic" } },
      ],
      notes: [],
    };
    const result = reportFor(
      ["case-resume", "case-resume-unverified", "case-resume-incomplete", "case-plain"],
      [resumed, failedAssertion, incompleteTurn, unit("case-plain", "baseline", "pass", [metrics(1, 100)])],
    );

    expect(result.report.limits.resume).toEqual({ attempted: 3, succeeded: 1, skippedVerifiedUnits: null });
    expect(result.report.limits.reasons.resume).toBe(SKIPPED_VERIFIED_UNITS_REASON);
  });

  test("publishes run limits in report.md", () => {
    const timedOut = metrics(1, 600000);
    timedOut.timedOut = true;
    const manifest = manifestFor(["case-capped"]);
    const capped = unit("case-capped", "baseline", "infrastructure_error", [timedOut]);
    capped.failureReason = "process exceeded timeoutMs=600000 and was terminated";
    const state: SchedulerState = {
      schemaVersion: RUNNER_SCHEMA_VERSION,
      manifestPath: MANIFEST_PATH,
      manifestHash: sha256Hex(`${JSON.stringify(manifest, null, 2)}\n`),
      requested: { split: "dev", variants: ["baseline"], repeats: 1, caseIds: [] },
      interleaveSeed: CONFIG.interleaveSeed,
      units: { [capped.unitId]: capped },
    };
    const io = memoryIo();
    io.writeText(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
    io.writeText(`${RUN_DIR}/scheduler/state.json`, `${JSON.stringify(state, null, 2)}\n`);

    const result = buildReport({ manifestPath: MANIFEST_PATH, repoRoot: REPO_ROOT, io });

    expect(result.exit).toBe(2);
    const markdown = io.readText(`${RUN_DIR}/report.md`);
    expect(markdown).toContain("timeout outcomes (timed_out): 1 units");
    expect(markdown).toContain(`capped outcomes: null (${CAPPED_UNITS_REASON})`);
    expect(markdown).toContain("cap frequency: 1 (timed_out units / requested units)");
    expect(markdown).toContain("premature stops: 1 (case-capped/baseline/1: process exceeded timeoutMs=600000 and was terminated)");
    expect(markdown).toContain(`resume: attempted=0 succeeded=0 skippedVerifiedUnits=null (${SKIPPED_VERIFIED_UNITS_REASON})`);
  });
});

describe("tool admission aggregation", () => {
  test("aggregates toolAdmission across turns and derives succeededInvocations", () => {
    const turn1 = metrics(1, 100);
    turn1.invocations = { ...turn1.invocations, counted: 3, failed: 1, unknownOutcome: 0 };
    turn1.toolAdmission = {
      selectionErrors: 1,
      repeatedCalls: 2,
      resultBytes: { max: 400, total: 500 },
      truncatedCalls: null,
      boundaryViolations: null,
      reasons: { resultBytes: null, truncatedCalls: TRUNCATED_CALLS_REASON, boundaryViolations: BOUNDARY_VIOLATIONS_REASON },
    };
    const turn2 = metrics(2, 80);
    turn2.invocations = { ...turn2.invocations, counted: 2, failed: 0, unknownOutcome: 1 };
    turn2.toolAdmission = {
      selectionErrors: 0,
      repeatedCalls: 1,
      resultBytes: { max: 600, total: 700 },
      truncatedCalls: 2,
      boundaryViolations: null,
      reasons: { resultBytes: null, truncatedCalls: null, boundaryViolations: BOUNDARY_VIOLATIONS_REASON },
    };
    const result = reportFor(["case-a"], [unit("case-a", "baseline", "pass", [turn1, turn2], true)]);

    expect(result.report.units[0]!.turns[0]!.invocations.succeededInvocations).toBe(2);
    expect(result.report.units[0]!.turns[1]!.invocations.succeededInvocations).toBe(1);
    expect(result.report.toolAdmission).toEqual({
      selectionErrors: 1,
      repeatedCalls: 3,
      resultBytes: { max: 600, total: 1200 },
      truncatedCalls: 2,
      boundaryViolations: null,
      reasons: { resultBytes: null, truncatedCalls: null, boundaryViolations: BOUNDARY_VIOLATIONS_REASON },
    });
    expect(result.mdPath).toBeTruthy();
  });

  test("keeps resultBytes and truncatedCalls null with reasons when no turn observed them", () => {
    const result = reportFor(["case-a"], [unit("case-a", "baseline", "pass", [metrics(1, 100)])]);

    expect(result.report.toolAdmission.resultBytes).toBeNull();
    expect(result.report.toolAdmission.truncatedCalls).toBeNull();
    expect(result.report.toolAdmission.boundaryViolations).toBeNull();
    expect(result.report.toolAdmission.reasons).toEqual({
      resultBytes: NO_RESULT_BYTES_REASON,
      truncatedCalls: TRUNCATED_CALLS_REASON,
      boundaryViolations: BOUNDARY_VIOLATIONS_REASON,
    });
  });

  test("counts boundaryViolations only when every requested case declares a tool boundary", () => {
    const declaredTurn = metrics(1, 100);
    declaredTurn.toolAdmission = {
      selectionErrors: 0,
      repeatedCalls: 0,
      resultBytes: { max: 100, total: 100 },
      truncatedCalls: null,
      boundaryViolations: 2,
      reasons: { resultBytes: null, truncatedCalls: TRUNCATED_CALLS_REASON, boundaryViolations: null },
    };
    const declared = reportFor(
      ["case-declared"],
      [unit("case-declared", "baseline", "pass", [declaredTurn])],
      ["baseline"],
      { toolBoundary: { "case-declared": { allowedTools: ["mstar_schema"], forbiddenTools: ["mstar_issue"] } } },
    );
    expect(declared.report.toolAdmission.boundaryViolations).toBe(2);
    expect(declared.report.toolAdmission.reasons.boundaryViolations).toBeNull();

    const mixedTurn = metrics(1, 100);
    mixedTurn.toolAdmission = { ...declaredTurn.toolAdmission };
    const mixed = reportFor(
      ["case-declared", "case-undeclared"],
      [
        unit("case-declared", "baseline", "pass", [declaredTurn]),
        unit("case-undeclared", "baseline", "pass", [mixedTurn]),
      ],
      ["baseline"],
      { toolBoundary: { "case-declared": { allowedTools: ["mstar_schema"] } } },
    );
    expect(mixed.report.toolAdmission.boundaryViolations).toBeNull();
    expect(mixed.report.toolAdmission.reasons.boundaryViolations).toBe(BOUNDARY_VIOLATIONS_REASON);
  });

  test("fails closed on a malformed on-disk toolBoundary instead of treating it as declared", () => {
    const turn = metrics(1, 100);
    turn.toolAdmission = {
      selectionErrors: 0,
      repeatedCalls: 0,
      resultBytes: null,
      truncatedCalls: null,
      boundaryViolations: 2,
      reasons: { resultBytes: NO_RESULT_BYTES_REASON, truncatedCalls: TRUNCATED_CALLS_REASON, boundaryViolations: null },
    };
    for (const malformedBoundary of [
      { allowedTools: "mstar_schema" },
      { forbiddenTools: [42] },
      { allowedTools: ["mstar_schema"], forbiddenTools: 42 },
    ] as unknown as ToolBoundary[]) {
      const result = reportFor(
        ["case-malformed"],
        [unit("case-malformed", "baseline", "pass", [turn])],
        ["baseline"],
        { toolBoundary: { "case-malformed": malformedBoundary } },
      );

      expect(result.report.toolAdmission.boundaryViolations).toBeNull();
      expect(result.report.toolAdmission.reasons.boundaryViolations).toBe(BOUNDARY_VIOLATIONS_REASON);
    }
  });

  test("publishes tool admission in report.md", () => {
    const turn = metrics(1, 100);
    turn.toolAdmission = {
      selectionErrors: 1,
      repeatedCalls: 2,
      resultBytes: { max: 400, total: 500 },
      truncatedCalls: null,
      boundaryViolations: null,
      reasons: { resultBytes: null, truncatedCalls: TRUNCATED_CALLS_REASON, boundaryViolations: BOUNDARY_VIOLATIONS_REASON },
    };
    const manifest = manifestFor(["case-a"]);
    const recorded = unit("case-a", "baseline", "pass", [turn]);
    const state: SchedulerState = {
      schemaVersion: RUNNER_SCHEMA_VERSION,
      manifestPath: MANIFEST_PATH,
      manifestHash: sha256Hex(`${JSON.stringify(manifest, null, 2)}\n`),
      requested: { split: "dev", variants: ["baseline"], repeats: 1, caseIds: [] },
      interleaveSeed: CONFIG.interleaveSeed,
      units: { [recorded.unitId]: recorded },
    };
    const io = memoryIo();
    io.writeText(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
    io.writeText(`${RUN_DIR}/scheduler/state.json`, `${JSON.stringify(state, null, 2)}\n`);
    const result = buildReport({ manifestPath: MANIFEST_PATH, repoRoot: REPO_ROOT, io });
    expect(result.exit).toBe(0);
    expect(io.readText(`${RUN_DIR}/report.md`)).toContain("tool admission: selection-errors=1 repeated-calls=2 result-bytes=max=400 total=500");
  });
});

describe("explicit case selection", () => {
  test("publishes and aggregates exactly the recorded selection", () => {
    const result = reportFor(
      ["case-a", "case-b"],
      [
        unit("case-a", "baseline", "pass", [metrics(1, 100)]),
        unit("case-b", "baseline", "pass", [metrics(1, 100)]),
      ],
      ["baseline"],
      {},
      ["case-b"],
    );

    expect(result.exit).toBe(0);
    expect(result.report.request.caseIds).toEqual(["case-b"]);
    expect(result.report.units.map((row) => row.unitId)).toEqual(["case-b/baseline/1"]);
    expect(result.report.denominator).toEqual({ requestedUnits: 1, recordedUnits: 1, pendingUnits: 0 });
  });

  test("refuses scheduler state from an earlier schema with its recovery", () => {
    const manifestText = `${JSON.stringify(manifestFor(["case-a"]), null, 2)}\n`;
    const state = {
      schemaVersion: RUNNER_SCHEMA_VERSION - 1,
      manifestPath: MANIFEST_PATH,
      manifestHash: sha256Hex(manifestText),
      requested: { split: "dev", variants: ["baseline"], repeats: 1, caseIds: [] },
      interleaveSeed: CONFIG.interleaveSeed,
      units: {},
    } as unknown as SchedulerState;
    const io = memoryIo();
    io.writeText(MANIFEST_PATH, manifestText);
    io.writeText(`${RUN_DIR}/scheduler/state.json`, `${JSON.stringify(state, null, 2)}\n`);

    const result = buildReport({ manifestPath: MANIFEST_PATH, repoRoot: REPO_ROOT, io });

    expect(result.exit).toBe(2);
    expect(result.errors.join(" ")).toContain(`schemaVersion must be ${RUNNER_SCHEMA_VERSION}, got ${RUNNER_SCHEMA_VERSION - 1}`);
    expect(result.errors.join(" ")).toContain("start a fresh run dir");
  });

  test("refuses a recorded selection the frozen manifest cannot satisfy", () => {
    const result = reportFor(["case-a"], [unit("case-a", "baseline", "pass", [metrics(1, 100)])], ["baseline"], {}, ["case-z"]);

    expect(result.exit).toBe(2);
    expect(result.errors.join(" ")).toContain("missing from the frozen manifest: case-z");
  });
});
