/**
 * scripts/skill-eval/compare.test.ts — same-configuration run-directory comparison.
 *
 * SYNTHETIC report documents only: every fixture below is an in-memory
 * report.json, so these cases prove comparison identity and delta semantics
 * and never claim a real model run.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalManifest } from "./manifest.ts";
import type { EvalReport, ReportUnitRow } from "./report.ts";
import {
  BOUNDARY_VIOLATIONS_REASON,
  CAPPED_UNITS_REASON,
  NO_RESUME_ATTEMPTED_REASON,
  SKIPPED_VERIFIED_UNITS_REASON,
  TRUNCATED_CALLS_REASON,
} from "./metrics.ts";
import { RUNNER_SCHEMA_VERSION, type UnitGrade } from "./runner.ts";
import { deriveSelectedManifest } from "./run-bounded-resolution-real.ts";
import { compareRunDirectories, type CompareResult } from "./compare.ts";

const BASELINE_DIR = "/runs/baseline";
const CANDIDATE_DIR = "/runs/candidate";
const DERIVED_CASE_ID = "bounded-res-mcp-guess-path";
const DERIVED_FIXTURES = {
  [DERIVED_CASE_ID]: {
    "AGENTS.md": "# Bounded-resolution MCP fixture (synthetic evaluation input).\n",
    "mcp.json": "{\"command\":\"node\",\"args\":[\"${MSTAR_CLI_PATH}\",\"mcp\"]}\n",
  },
};
const ZERO_FRICTION = { refusalProxy: 0, retryProxy: 0, repeatedReadProxy: 0, unknownOutcome: 0 } as const;

function unitRow(unitId: string, grade: UnitGrade | "pending" = "pass"): ReportUnitRow {
  const [caseId, variant, repeat] = unitId.split("/");
  return {
    unitId,
    caseId: caseId!,
    variant: variant!,
    repeat: Number(repeat),
    caseSplit: "dev",
    grade,
    failureReason: null,
    turns: [],
    failedAssertions: [],
    unverifiedAssertions: [],
    usage: null,
    usageReason: "synthetic fixture",
    outcome: grade === "pass" ? "success" : "unknown",
    friction: ZERO_FRICTION,
    closureBytes: null,
    protectedRisk: false,
    delegation: { reviewCalls: 0, subagentCalls: 0, reason: null },
  };
}

function reportFor(): EvalReport {
  return {
    schemaVersion: RUNNER_SCHEMA_VERSION,
    generatedAt: "2026-12-06T00:00:00.000Z",
    manifest: {
      plan: "synthetic-compare-fixture",
      sourceRefs: { baseline: "a".repeat(40), candidate: "b".repeat(40) },
      cli: { path: "/opt/eval-cli", version: "eval-cli 0.0.0", helpHash: "help-hash" },
      requestedModel: "requested-model",
      requestedModelReason: "synthetic fixture",
      observedModel: "observed-model",
      observedModelReason: "synthetic fixture",
      configHash: "config-hash",
      heldoutDigest: "heldout-digest",
      interleaveSeed: 7,
      repeats: 1,
      sandbox: "read-only",
      casesHash: "cases-hash",
      ambient: { status: "engine-advisory", evidence: "synthetic fixture" },
      timeoutMs: 600000,
      usageBasis: "per_turn",
      toolSchemaBytes: { bytes: 4096, basis: "mcp-folded-family-tools" },
      evaluation: null,
    },
    manifestHash: "manifest-hash",
    request: { split: "dev", variants: ["baseline", "candidate"], repeats: 1, caseIds: [] },
    denominator: { requestedUnits: 4, recordedUnits: 4, pendingUnits: 0 },
    grades: { pass: 2, fail: 1, unverified: 1, infrastructure_error: 0, pending: 0 },
    usage: {
      unitsWithObservedUsageEvents: 4,
      unitsWithoutUsageEvents: 0,
      basisCounts: { per_turn: 4, cumulative: 0, unknown: 0 },
      totals: { inputTokens: 100, cachedInputTokens: 20, outputTokens: 50, reasoningOutputTokens: 10, totalTokens: 150 },
      totalReason: null,
      unitsWithCompleteUsage: 4,
      unitsWithoutCompleteUsage: 0,
      child: { totals: null, reason: "usage events carry no parent/child attribution; child cost cannot be separated from the observed totals" },
    },
    outcomes: { success: 2, refusal: 1, unknown: 1 },
    protectedRisk: { units: 0, nonPassUnits: 0, nonPassUnitIds: [] },
    caps: { timedOutTurns: 0, timedOutUnitIds: [] },
    limits: {
      timedOutUnits: 0,
      cappedUnits: null,
      capFrequency: null,
      prematureStops: [],
      resume: { attempted: 0, succeeded: 0, skippedVerifiedUnits: null },
      reasons: { cappedUnits: CAPPED_UNITS_REASON, prematureStops: null, resume: SKIPPED_VERIFIED_UNITS_REASON },
    },
    friction: { refusalProxy: 1, retryProxy: 0, repeatedReadProxy: 2, unknownOutcome: 0 },
    toolAdmission: {
      selectionErrors: 1,
      repeatedCalls: 2,
      resultBytes: { max: 1000, total: 4000 },
      truncatedCalls: null,
      boundaryViolations: null,
      reasons: { resultBytes: null, truncatedCalls: TRUNCATED_CALLS_REASON, boundaryViolations: BOUNDARY_VIOLATIONS_REASON },
    },
    closureBytes: { byVariant: { baseline: 120, candidate: 200 } },
    toolSchemaBytes: { bytes: 4096, basis: "mcp-folded-family-tools" },
    latencyP75Ms: 1000,
    elapsed: { totalMs: 4000, unitsCounted: 4 },
    assertions: { pass: 2, fail: 1, unverified: 1 },
    boundedResolution: {
      unitsDeclaredWarm: 0,
      unitsDeclaredCold: 0,
      unitsUndeclared: 4,
      unitsContextUnknown: 0,
      totalCallsCounted: 0,
      totalFailedCalls: 0,
      totalBundledLookups: 0,
      totalBundleUnknownCalls: 0,
      totalUnknownOutcomeCalls: 0,
      totalConflictingOutcomeCalls: 0,
      totalUnknownIdentityCalls: 0,
      totalUnrecognizedRecords: 0,
      unitsWithUnknownIdentityCalls: 0,
    },
    units: [
      unitRow("case-a/baseline/1"),
      unitRow("case-a/candidate/1", "fail"),
      unitRow("case-b/baseline/1", "unverified"),
      unitRow("case-b/candidate/1"),
    ],
    notes: [],
  };
}

function filesIo(reports: { baseline?: string; candidate?: string }) {
  const files = new Map<string, string>();
  if (reports.baseline !== undefined) files.set(join(BASELINE_DIR, "report.json"), reports.baseline);
  if (reports.candidate !== undefined) files.set(join(CANDIDATE_DIR, "report.json"), reports.candidate);
  return {
    readText: (path: string): string => {
      const text = files.get(path);
      if (text === undefined) throw new Error(`ENOENT: no such file: ${path}`);
      return text;
    },
  };
}

function runCompare(baseline: EvalReport, candidate: EvalReport) {
  return compareRunDirectories({
    baselineDir: BASELINE_DIR,
    candidateDir: CANDIDATE_DIR,
    io: filesIo({ baseline: JSON.stringify(baseline), candidate: JSON.stringify(candidate) }),
  });
}

function expectMismatches(result: CompareResult, fields: string[]) {
  if (result.ok) throw new Error("expected a mismatch result, got a match");
  if (result.reason === "refusal") throw new Error(`expected a mismatch result, got a refusal: ${result.refusal}`);
  expect(result.mismatches.map((m) => m.field)).toEqual(fields);
  return result.mismatches;
}

/** Clone each recorded repeat into `repeats` fully recorded repeats per arm. see scripts/skill-eval/README.md */
function withRecordedRepeats(report: EvalReport, repeats: number): EvalReport {
  const base = report.units.filter((row) => row.repeat === 1);
  report.units = [];
  for (let repeat = 1; repeat <= repeats; repeat += 1) {
    for (const row of base) {
      report.units.push({ ...row, unitId: `${row.caseId}/${row.variant}/${repeat}`, repeat });
    }
  }
  report.request.repeats = repeats;
  report.manifest.repeats = repeats;
  report.denominator = {
    requestedUnits: report.units.length,
    recordedUnits: report.units.length,
    pendingUnits: 0,
  };
  return report;
}

describe("comparison identity", () => {
  const drifts: ReadonlyArray<{ field: string; mutate: (report: EvalReport) => void; digest?: true }> = [
    { field: "manifest.cli.path", mutate: (r) => void (r.manifest.cli.path = "/opt/other-cli") },
    { field: "manifest.cli.version", mutate: (r) => void (r.manifest.cli.version = "eval-cli 9.9.9") },
    { field: "manifest.cli.helpHash", digest: true, mutate: (r) => void (r.manifest.cli.helpHash = "other-help-hash") },
    { field: "manifest.requestedModel", mutate: (r) => void (r.manifest.requestedModel = "other-requested") },
    { field: "manifest.observedModel", mutate: (r) => void (r.manifest.observedModel = "other-observed") },
    {
      field: "manifest.ambient",
      mutate: (r) => void (r.manifest.ambient = { status: "engine-advisory", evidence: "other evidence" }),
    },
    { field: "manifest.timeoutMs", mutate: (r) => void (r.manifest.timeoutMs = 600001) },
    { field: "manifest.interleaveSeed", mutate: (r) => void (r.manifest.interleaveSeed = 8) },
    { field: "manifest.casesHash", digest: true, mutate: (r) => void (r.manifest.casesHash = "other-cases-hash") },
    { field: "manifest.heldoutDigest", digest: true, mutate: (r) => void (r.manifest.heldoutDigest = "other-heldout-digest") },
    { field: "manifest.sandbox", mutate: (r) => void (r.manifest.sandbox = "workspace-write") },
    { field: "manifest.usageBasis", mutate: (r) => void (r.manifest.usageBasis = "cumulative") },
    { field: "manifest.repeats", mutate: (r) => void (r.manifest.repeats = 3) },
    { field: "request.repeats", mutate: (r) => void (r.request.repeats = 3) },
    { field: "request.split", mutate: (r) => void (r.request.split = "heldout") },
    { field: "request.caseIds", mutate: (r) => void (r.request.caseIds = ["case-a"]) },
    { field: "request.variants", mutate: (r) => void (r.request.variants = ["baseline"]) },
    { field: "requestedUnitIds", mutate: (r) => void (r.units[0]!.unitId = "case-z/baseline/1") },
  ];

  for (const { field, mutate, digest } of drifts) {
    test(`refuses a mismatched ${field}`, () => {
      const candidate = structuredClone(reportFor());
      mutate(candidate);
      const mismatches = expectMismatches(runCompare(reportFor(), candidate), [field]);
      if (!digest) expect(mismatches[0]!.baseline).not.toEqual(mismatches[0]!.candidate);
    });
  }

  test("refuses a report from an earlier schema with cause and recovery", () => {
    const baseline = { ...reportFor(), schemaVersion: RUNNER_SCHEMA_VERSION - 1 } as unknown as EvalReport;
    expect(() => runCompare(baseline, reportFor())).toThrow(
      new RegExp(
        `schemaVersion ${RUNNER_SCHEMA_VERSION - 1} is not the current ${RUNNER_SCHEMA_VERSION}; earlier reports are not migrated`,
      ),
    );
  });

  test("ignores source refs, plan and run labels", () => {
    const candidate = structuredClone(reportFor());
    candidate.generatedAt = "2026-12-07T00:00:00.000Z";
    candidate.manifest.plan = "other-plan";
    candidate.manifest.sourceRefs = { baseline: "c".repeat(40), candidate: "d".repeat(40) };
    candidate.manifest.configHash = "other-config-hash";
    candidate.manifestHash = "other-manifest-hash";
    candidate.manifest.requestedModelReason = "other requested reason";
    candidate.manifest.observedModelReason = "other observed reason";
    const result = runCompare(reportFor(), candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.totalTokens.delta).toBe(0);
  });

  test("treats requested units and variants as order-independent", () => {
    const candidate = structuredClone(reportFor());
    candidate.units.reverse();
    candidate.request.variants.reverse();
    expect(runCompare(reportFor(), candidate).ok).toBe(true);
  });
});

describe("effective cohort identity", () => {
  function authoredManifest(): EvalManifest {
    return JSON.parse(readFileSync(join(import.meta.dir, "bounded-resolution.manifest.json"), "utf8")) as EvalManifest;
  }

  function reportFromDerived(
    authored: EvalManifest,
    fixtures: Readonly<Record<string, Readonly<Record<string, string>>>> = DERIVED_FIXTURES,
  ): EvalReport {
    const report = reportFor();
    report.manifest.casesHash = deriveSelectedManifest({
      prepared: authored,
      authored,
      selectedIds: [DERIVED_CASE_ID],
      fixtureContents: fixtures,
    }).casesHash;
    return report;
  }

  function authoredWithEditedPrompt(): EvalManifest {
    const edited = authoredManifest();
    edited.cases.find((c) => c.id === DERIVED_CASE_ID)!.prompt += " (edited)";
    return edited;
  }

  test("compares runs with identical effective cases and fixtures", () => {
    expect(runCompare(reportFromDerived(authoredManifest()), reportFromDerived(authoredManifest())).ok).toBe(true);
  });

  test("refuses the same case ID with a different prompt as a different cohort", () => {
    const result = runCompare(reportFromDerived(authoredManifest()), reportFromDerived(authoredWithEditedPrompt()));
    expectMismatches(result, ["manifest.casesHash"]);
  });

  test("refuses the same case ID with a different fixture as a different cohort", () => {
    const editedFixtures = {
      [DERIVED_CASE_ID]: { ...DERIVED_FIXTURES[DERIVED_CASE_ID], "AGENTS.md": "# Edited fixture.\n" },
    };
    const result = runCompare(reportFromDerived(authoredManifest()), reportFromDerived(authoredManifest(), editedFixtures));
    expectMismatches(result, ["manifest.casesHash"]);
  });
});

describe("metric deltas", () => {
  test("reports per-grade and per-metric deltas and ratios", () => {
    const candidate = structuredClone(reportFor());
    candidate.usage.totals = {
      inputTokens: 200,
      cachedInputTokens: 30,
      outputTokens: 100,
      reasoningOutputTokens: 20,
      totalTokens: 300,
    };
    candidate.outcomes = { success: 3, refusal: 0, unknown: 1 };
    candidate.friction = { refusalProxy: 2, retryProxy: 0, repeatedReadProxy: 1, unknownOutcome: 0 };
    candidate.closureBytes = { byVariant: { baseline: 120, candidate: 210 } };
    candidate.toolSchemaBytes = { bytes: 2048, basis: "mcp-folded-family-tools" };
    candidate.latencyP75Ms = 800;
    candidate.grades = { pass: 3, fail: 0, unverified: 1, infrastructure_error: 0, pending: 0 };

    const result = runCompare(reportFor(), candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.metrics.totalTokens).toEqual({ baseline: 150, candidate: 300, delta: 150, ratio: 2, reason: null });
    expect(result.metrics.inputTokens).toEqual({ baseline: 100, candidate: 200, delta: 100, ratio: 2, reason: null });
    expect(result.metrics.cachedInputTokens).toEqual({ baseline: 20, candidate: 30, delta: 10, ratio: 1.5, reason: null });
    expect(result.metrics.outputTokens).toEqual({ baseline: 50, candidate: 100, delta: 50, ratio: 2, reason: null });
    expect(result.metrics.reasoningOutputTokens).toEqual({ baseline: 10, candidate: 20, delta: 10, ratio: 2, reason: null });
    expect(result.metrics.successRate).toEqual({ baseline: 0.5, candidate: 0.75, delta: 0.25, ratio: 1.5, reason: null });
    expect(result.metrics.refusalProxy).toEqual({ baseline: 1, candidate: 2, delta: 1, ratio: 2, reason: null });
    expect(result.metrics.retryProxy.baseline).toBe(0);
    expect(result.metrics.retryProxy.candidate).toBe(0);
    expect(result.metrics.retryProxy.delta).toBe(0);
    expect(result.metrics.retryProxy.ratio).toBeNull();
    expect(result.metrics.retryProxy.reason).toContain("zero");
    expect(result.metrics.repeatedReadProxy).toEqual({ baseline: 2, candidate: 1, delta: -1, ratio: 0.5, reason: null });
    expect(result.metrics.closureBytes).toEqual({ baseline: 320, candidate: 330, delta: 10, ratio: 1.03125, reason: null });
    expect(result.metrics.toolSchemaBytes).toEqual({ baseline: 4096, candidate: 2048, delta: -2048, ratio: 0.5, reason: null });
    expect(result.metrics.latencyP75Ms).toEqual({ baseline: 1000, candidate: 800, delta: -200, ratio: 0.8, reason: null });

    expect(result.grades.pass).toEqual({ baseline: 2, candidate: 3, delta: 1, ratio: 1.5, reason: null });
    expect(result.grades.fail).toEqual({ baseline: 1, candidate: 0, delta: -1, ratio: 0, reason: null });
    expect(result.grades.unverified).toEqual({ baseline: 1, candidate: 1, delta: 0, ratio: 1, reason: null });
    expect(result.grades.infrastructure_error.delta).toBe(0);
    expect(result.grades.infrastructure_error.ratio).toBeNull();
    expect(result.grades.pending.delta).toBe(0);
  });

  test("scopes the closure sum to the requested variants", () => {
    const baseline = reportFor();
    baseline.request.variants = ["minimal"];
    baseline.closureBytes = { byVariant: { baseline: 120, candidate: 200, minimal: 0 } };
    const candidate = structuredClone(baseline);
    candidate.closureBytes = { byVariant: { baseline: 9000, candidate: 12000, minimal: 0 } };

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.closureBytes.baseline).toBe(0);
    expect(result.metrics.closureBytes.candidate).toBe(0);
    expect(result.metrics.closureBytes.delta).toBe(0);
  });

  test("keeps a missing requested closure measurement distinct from zero", () => {
    const baseline = reportFor();
    baseline.closureBytes = { byVariant: { baseline: 120 } };
    const result = runCompare(baseline, reportFor());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.closureBytes.baseline).toBeNull();
    expect(result.metrics.closureBytes.delta).toBeNull();
    expect(result.metrics.closureBytes.reason).toContain("candidate");
  });

  test("keeps unknown totals null with both side reasons", () => {
    const baseline = reportFor();
    baseline.usage.totals = null;
    baseline.usage.totalReason = "baseline usage is incomplete";
    baseline.toolSchemaBytes = null;
    baseline.latencyP75Ms = null;
    baseline.denominator = { requestedUnits: 0, recordedUnits: 0, pendingUnits: 0 };
    baseline.outcomes = { success: 0, refusal: 0, unknown: 0 };
    baseline.closureBytes = { byVariant: {} };
    baseline.units = [];

    const candidate = structuredClone(baseline);
    candidate.usage.totalReason = "candidate usage is incomplete";

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.metrics.totalTokens.baseline).toBeNull();
    expect(result.metrics.totalTokens.candidate).toBeNull();
    expect(result.metrics.totalTokens.delta).toBeNull();
    expect(result.metrics.totalTokens.ratio).toBeNull();
    expect(result.metrics.totalTokens.reason).toContain("baseline usage is incomplete");
    expect(result.metrics.totalTokens.reason).toContain("candidate usage is incomplete");
    expect(result.metrics.toolSchemaBytes.reason).toContain("tool-schema");
    expect(result.metrics.latencyP75Ms.reason).toContain("latency");
    expect(result.metrics.successRate.reason).toContain("requested units");
    expect(result.metrics.closureBytes.reason).toContain("closure");
    expect(result.metrics.totalTokens.reason).not.toContain("undefined");
  });

  test("keeps an observed side visible when only the candidate total is missing", () => {
    const candidate = structuredClone(reportFor());
    candidate.usage.totals = null;
    candidate.usage.totalReason = "candidate usage is incomplete";
    const result = runCompare(reportFor(), candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.totalTokens.baseline).toBe(150);
    expect(result.metrics.totalTokens.candidate).toBeNull();
    expect(result.metrics.totalTokens.delta).toBeNull();
    expect(result.metrics.totalTokens.reason).toContain("candidate usage is incomplete");
  });

  test("leaves the ratio null for a zero baseline while keeping the delta", () => {
    const baseline = reportFor();
    baseline.usage.totals = {
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningOutputTokens: 0,
      totalTokens: 0,
    };
    baseline.grades = { pass: 0, fail: 0, unverified: 0, infrastructure_error: 0, pending: 0 };
    const candidate = structuredClone(reportFor());
    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.totalTokens).toEqual({ baseline: 0, candidate: 150, delta: 150, ratio: null, reason: "ratio is null because the baseline value is zero" });
    expect(result.grades.pass.baseline).toBe(0);
    expect(result.grades.pass.ratio).toBeNull();
    expect(result.grades.pass.delta).toBe(2);
  });
});

describe("report reading", () => {
  test("refuses a unit row without a delegation object or with a malformed call count", () => {
    const missing = reportFor();
    delete (missing.units[0] as Partial<ReportUnitRow>).delegation;
    expect(() => runCompare(missing, reportFor())).toThrow(/delegation/);

    const malformed = reportFor();
    malformed.units[0]!.delegation = { reviewCalls: "two", subagentCalls: 0, reason: null } as unknown as ReportUnitRow["delegation"];
    expect(() => runCompare(malformed, reportFor())).toThrow(/reviewCalls/);
  });

  test("throws with the missing report path", () => {
    expect(() =>
      compareRunDirectories({ baselineDir: BASELINE_DIR, candidateDir: CANDIDATE_DIR, io: filesIo({ candidate: "{}" }) }),
    ).toThrow(`${BASELINE_DIR}/report.json`);
  });

  test("throws with the path and the JSON parse reason", () => {
    expect(() =>
      compareRunDirectories({
        baselineDir: BASELINE_DIR,
        candidateDir: CANDIDATE_DIR,
        io: filesIo({ baseline: "{ not json", candidate: "{}" }),
      }),
    ).toThrow(/malformed run report JSON at .*baseline\/report\.json/);
  });

  test("throws when a report document is missing required fields", () => {
    expect(() =>
      compareRunDirectories({
        baselineDir: BASELINE_DIR,
        candidateDir: CANDIDATE_DIR,
        io: filesIo({ baseline: JSON.stringify({ schemaVersion: RUNNER_SCHEMA_VERSION }), candidate: "{}" }),
      }),
    ).toThrow(/malformed run report at .*baseline\/report\.json.*manifest/);
  });

  test("refuses a report whose request carries no case selection identity", () => {
    const baseline = reportFor();
    delete (baseline.request as Partial<EvalReport["request"]>).caseIds;
    expect(() => runCompare(baseline, reportFor())).toThrow(/request\.caseIds is not a string array/);
  });

  test("refuses a denominator that omits pendingUnits", () => {
    const { pendingUnits: _omitted, ...denominator } = reportFor().denominator;
    const baseline = { ...reportFor(), denominator } as unknown as EvalReport;
    expect(() => runCompare(baseline, reportFor())).toThrow(/denominator\.pendingUnits is not a number/);
  });

  test("refuses a report with a missing or malformed limits object", () => {
    const cases: ReadonlyArray<{ label: string; mutate: (report: EvalReport) => void; expected: RegExp }> = [
      {
        label: "missing limits",
        mutate: (report) => void delete (report as Partial<EvalReport>).limits,
        expected: /limits is not an object/,
      },
      {
        label: "non-numeric timedOutUnits",
        mutate: (report) => void (report.limits.timedOutUnits = "one" as unknown as number),
        expected: /limits\.timedOutUnits is not a number/,
      },
      {
        label: "malformed prematureStops",
        mutate: (report) => void (report.limits.prematureStops = "one" as unknown as EvalReport["limits"]["prematureStops"]),
        expected: /limits\.prematureStops is not an array or null/,
      },
      {
        label: "malformed prematureStops entry",
        mutate: (report) => void (report.limits.prematureStops = [{ unitId: "case-a/baseline/1" } as unknown as { unitId: string; reason: string }]),
        expected: /limits\.prematureStops entries need string unitId and reason/,
      },
      {
        label: "malformed resume",
        mutate: (report) => void (report.limits.resume = "none" as unknown as EvalReport["limits"]["resume"]),
        expected: /limits\.resume is not an object or null/,
      },
      {
        label: "malformed reasons",
        mutate: (report) => void (report.limits.reasons.cappedUnits = 1 as unknown as string),
        expected: /limits\.reasons\.cappedUnits is not a string or null/,
      },
    ];
    for (const { label, mutate, expected } of cases) {
      const baseline = reportFor();
      mutate(baseline);
      expect(() => runCompare(baseline, reportFor()), label).toThrow(expected);
    }
  });

  test("refuses a unit row that omits a field comparison dereferences", () => {
    for (const field of ["caseId", "caseSplit", "repeat"] as const) {
      const baseline = reportFor();
      delete (baseline.units[0] as Partial<ReportUnitRow>)[field];
      expect(() => runCompare(baseline, reportFor())).toThrow(new RegExp(`units contains a row without .* ${field}$`));
    }
  });
});

const DECLARED_EVALUATION = {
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
} as const;

function declaredReport(): EvalReport {
  const report = reportFor();
  report.manifest.evaluation = { ...DECLARED_EVALUATION, removedChecks: [...DECLARED_EVALUATION.removedChecks], heldOutCaseIds: [...DECLARED_EVALUATION.heldOutCaseIds] };
  return report;
}

describe("finding and sampling disclosure", () => {
  test("refuses a comparison of two different findings", () => {
    const baseline = declaredReport();
    const candidate = structuredClone(baseline);
    candidate.manifest.evaluation = { ...candidate.manifest.evaluation!, findingId: "f-2-other" };

    const result = runCompare(baseline, candidate);
    expectMismatches(result, ["manifest.evaluation.findingId"]);
  });

  test("discloses insufficient sampling for one repeat per arm", () => {
    const result = runCompare(declaredReport(), declaredReport());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sampling.baselineRepeats).toBe(1);
    expect(result.sampling.baselineRequestedRepeats).toBe(1);
    expect(result.sampling.sufficient).toBe(false);
    expect(result.sampling.reason).toContain("recorded repeats");
    expect(result.sampling.reason).toContain("3");
  });

  test("treats three recorded repeats per arm as sufficient", () => {
    const result = runCompare(withRecordedRepeats(declaredReport(), 3), withRecordedRepeats(declaredReport(), 3));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sampling.baselineRepeats).toBe(3);
    expect(result.sampling.candidateRepeats).toBe(3);
    expect(result.sampling.sufficient).toBe(true);
    expect(result.sampling.reason).toBeNull();
  });

  test("does not call sampling sufficient when an arm requested more repeats than it recorded", () => {
    const baseline = withRecordedRepeats(declaredReport(), 3);
    const candidate = withRecordedRepeats(declaredReport(), 3);
    const kept = candidate.units.filter((row) => row.repeat === 1).length;
    candidate.units = candidate.units.map((row) =>
      row.repeat === 1 ? row : { ...row, grade: "pending" as const },
    );
    candidate.denominator = {
      requestedUnits: candidate.units.length,
      recordedUnits: kept,
      pendingUnits: candidate.units.length - kept,
    };

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sampling.baselineRepeats).toBe(3);
    expect(result.sampling.candidateRepeats).toBe(1);
    expect(result.sampling.candidateRequestedRepeats).toBe(3);
    expect(result.sampling.sufficient).toBe(false);
    expect(result.sampling.reason).toContain("pending");
  });

  test("does not call sampling sufficient when a fully recorded arm requested more repeats", () => {
    const baseline = withRecordedRepeats(declaredReport(), 3);
    const candidate = withRecordedRepeats(declaredReport(), 3);
    baseline.request.repeats = 4;
    candidate.request.repeats = 4;

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sampling.baselineRepeats).toBe(3);
    expect(result.sampling.candidateRepeats).toBe(3);
    expect(result.sampling.baselineRequestedRepeats).toBe(4);
    expect(result.sampling.candidateRequestedRepeats).toBe(4);
    expect(result.sampling.sufficient).toBe(false);
  });
});

describe("held-out boundary", () => {
  test("refuses a comparison that mixes declared held-out cases with cohort cases", () => {
    const baseline = declaredReport();
    baseline.manifest.evaluation = { ...baseline.manifest.evaluation!, heldOutCaseIds: ["case-a"] };
    const candidate = structuredClone(baseline);

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== "refusal") return;
    expect(result.refusal).toContain("held-out leakage");
    expect(result.refusal).toContain("case-a");
  });

  test("allows a held-out-only confirmation run", () => {
    const baseline = declaredReport();
    baseline.manifest.evaluation = { ...baseline.manifest.evaluation!, heldOutCaseIds: ["case-a", "case-b"] };
    const candidate = structuredClone(baseline);

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.heldOut.boundary).toBe("heldout");
    expect(result.heldOut.leakedCaseIds).toEqual([]);
  });

  test("classifies a cohort-only run as tuning", () => {
    const result = runCompare(declaredReport(), declaredReport());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.heldOut.boundary).toBe("tuning");
    expect(result.heldOut.limitation).toBeNull();
  });

  test("discloses an undeclared boundary when no ablation document is recorded", () => {
    const result = runCompare(reportFor(), reportFor());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.heldOut.boundary).toBe("undeclared");
    expect(result.heldOut.limitation).toContain("cannot be verified");
  });
});

describe("observed and static evidence", () => {
  test("publishes review and sub-agent call deltas with observed evidence class", () => {
    const baseline = reportFor();
    baseline.units[0]!.delegation = { reviewCalls: 1, subagentCalls: 2, reason: null };
    baseline.units[1]!.delegation = { reviewCalls: 0, subagentCalls: 1, reason: null };
    const candidate = structuredClone(baseline);
    candidate.units[0]!.delegation = { reviewCalls: 3, subagentCalls: 4, reason: null };
    candidate.units[1]!.delegation = { reviewCalls: 1, subagentCalls: 2, reason: null };

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.reviewCalls).toEqual({ baseline: 1, candidate: 4, delta: 3, ratio: 4, reason: null });
    expect(result.metrics.subagentCalls).toEqual({ baseline: 3, candidate: 6, delta: 3, ratio: 2, reason: null });
    expect(result.evidence.reviewCalls).toBe("observed");
    expect(result.evidence.subagentCalls).toBe("observed");
  });

  test("compares tool admission metrics with observed evidence and per-side reasons", () => {
    const baseline = reportFor();
    const candidate = structuredClone(baseline);
    candidate.toolAdmission = {
      selectionErrors: 3,
      repeatedCalls: 1,
      resultBytes: { max: 2000, total: 6000 },
      truncatedCalls: 1,
      boundaryViolations: 2,
      reasons: { resultBytes: null, truncatedCalls: null, boundaryViolations: null },
    };

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.selectionErrors).toEqual({ baseline: 1, candidate: 3, delta: 2, ratio: 3, reason: null });
    expect(result.metrics.repeatedCalls).toEqual({ baseline: 2, candidate: 1, delta: -1, ratio: 0.5, reason: null });
    expect(result.metrics.maxResultBytes).toEqual({ baseline: 1000, candidate: 2000, delta: 1000, ratio: 2, reason: null });
    expect(result.metrics.truncatedCalls).toEqual({ baseline: null, candidate: 1, delta: null, ratio: null, reason: `baseline: ${TRUNCATED_CALLS_REASON}` });
    expect(result.metrics.boundaryViolations).toEqual({ baseline: null, candidate: 2, delta: null, ratio: null, reason: `baseline: ${BOUNDARY_VIOLATIONS_REASON}` });
    expect(result.evidence.selectionErrors).toBe("observed");
    expect(result.evidence.repeatedCalls).toBe("observed");
    expect(result.evidence.maxResultBytes).toBe("observed");
    expect(result.evidence.truncatedCalls).toBe("observed");
    expect(result.evidence.boundaryViolations).toBe("observed");
  });

  test("refuses a report with a missing or malformed toolAdmission object", () => {
    const cases: ReadonlyArray<{ mutate: (report: EvalReport) => void; expected: RegExp }> = [
      {
        mutate: (report) => void delete (report as Partial<EvalReport>).toolAdmission,
        expected: /toolAdmission is not an object/,
      },
      {
        mutate: (report) => void (report.toolAdmission.selectionErrors = "one" as unknown as number),
        expected: /toolAdmission\.selectionErrors is not a number/,
      },
      {
        mutate: (report) => void (report.toolAdmission.resultBytes = { max: 1 } as unknown as EvalReport["toolAdmission"]["resultBytes"]),
        expected: /toolAdmission\.resultBytes/,
      },
      {
        mutate: (report) => void (report.toolAdmission.reasons.boundaryViolations = 1 as unknown as string),
        expected: /toolAdmission\.reasons\.boundaryViolations is not a string or null/,
      },
    ];
    for (const { mutate, expected } of cases) {
      const baseline = reportFor();
      mutate(baseline);
      expect(() => runCompare(baseline, reportFor())).toThrow(expected);
    }
  });

  test("keeps delegation metrics null with side reasons when any unit is unobserved", () => {
    const baseline = reportFor();
    baseline.units[0]!.delegation = { reviewCalls: null, subagentCalls: null, reason: "baseline shape undeclared" };
    const candidate = structuredClone(baseline);
    candidate.units[0]!.delegation = { reviewCalls: null, subagentCalls: null, reason: "candidate shape undeclared" };

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.reviewCalls.delta).toBeNull();
    expect(result.metrics.reviewCalls.reason).toContain("baseline shape undeclared");
    expect(result.metrics.reviewCalls.reason).toContain("candidate shape undeclared");
    expect(result.metrics.subagentCalls.delta).toBeNull();
  });

  test("labels static surface bytes separately from observed behavior", () => {
    const result = runCompare(reportFor(), reportFor());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.evidence.closureBytes).toBe("static");
    expect(result.evidence.toolSchemaBytes).toBe("static");
    expect(result.evidence.totalTokens).toBe("observed");
    expect(result.evidence.protectedRiskNonPass).toBe("observed");
    expect(result.evidence.caps).toBe("observed");
    expect(result.evidence.capFrequency).toBe("observed");
    expect(result.evidence.prematureStops).toBe("observed");
    expect(result.evidence.resumeSuccess).toBe("observed");
    expect(result.evidence.cappedUnits).toBe("observed");
  });

  test("compares cap frequency, premature stops, resume success and capped outcomes", () => {
    const baseline = reportFor();
    baseline.limits.capFrequency = 0;
    baseline.limits.resume = { attempted: 2, succeeded: 1, skippedVerifiedUnits: null };
    const candidate = structuredClone(baseline);
    candidate.limits.capFrequency = 0.25;
    candidate.limits.prematureStops = [
      { unitId: "case-b/candidate/1", reason: "timeout" },
      { unitId: "case-c/candidate/1", reason: "check-a" },
    ];
    candidate.limits.resume = { attempted: 2, succeeded: 2, skippedVerifiedUnits: null };

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.capFrequency).toEqual({
      baseline: 0,
      candidate: 0.25,
      delta: 0.25,
      ratio: null,
      reason: "ratio is null because the baseline value is zero",
    });
    expect(result.metrics.prematureStops).toEqual({
      baseline: 0,
      candidate: 2,
      delta: 2,
      ratio: null,
      reason: "ratio is null because the baseline value is zero",
    });
    expect(result.metrics.resumeSuccess).toEqual({ baseline: 0.5, candidate: 1, delta: 0.5, ratio: 2, reason: null });
    expect(result.metrics.cappedUnits.baseline).toBeNull();
    expect(result.metrics.cappedUnits.candidate).toBeNull();
    expect(result.metrics.cappedUnits.delta).toBeNull();
    expect(result.metrics.cappedUnits.reason).toContain(CAPPED_UNITS_REASON);
  });

  test("keeps resumeSuccess and capFrequency null with side reasons when no attempt or units exist", () => {
    const baseline = reportFor();
    baseline.limits.resume = { attempted: 0, succeeded: 0, skippedVerifiedUnits: null };
    const candidate = structuredClone(baseline);
    candidate.limits.capFrequency = null;
    candidate.limits.prematureStops = null;
    candidate.limits.reasons = {
      cappedUnits: CAPPED_UNITS_REASON,
      prematureStops: "premature stops unobserved",
      resume: "resume accounting unobserved",
    };
    candidate.limits.resume = null;

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.resumeSuccess.baseline).toBeNull();
    expect(result.metrics.resumeSuccess.reason).toContain(NO_RESUME_ATTEMPTED_REASON);
    expect(result.metrics.capFrequency.candidate).toBeNull();
    expect(result.metrics.capFrequency.reason).toContain("no requested units; a cap frequency is not attributable");
    expect(result.metrics.prematureStops.candidate).toBeNull();
    expect(result.metrics.prematureStops.reason).toContain("premature stops unobserved");
    expect(result.metrics.resumeSuccess.candidate).toBeNull();
    expect(result.metrics.resumeSuccess.reason).toContain("resume accounting unobserved");
  });

  test("compares protected-risk non-pass counts and cap outcomes", () => {
    const baseline = reportFor();
    const candidate = structuredClone(baseline);
    candidate.protectedRisk = { units: 1, nonPassUnits: 1, nonPassUnitIds: ["case-a/candidate/1"] };
    candidate.caps = { timedOutTurns: 1, timedOutUnitIds: ["case-b/candidate/1"] };

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.protectedRiskNonPass.baseline).toBe(0);
    expect(result.metrics.protectedRiskNonPass.candidate).toBe(1);
    expect(result.metrics.protectedRiskNonPass.delta).toBe(1);
    expect(result.metrics.protectedRiskNonPass.ratio).toBeNull();
    expect(result.metrics.protectedRiskNonPass.reason).not.toBeNull();
    expect(result.metrics.caps.candidate).toBe(1);
    expect(result.metrics.caps.delta).toBe(1);
  });

  test("accepts unrecorded model identity but keeps the token claim limited", () => {
    const baseline = reportFor();
    baseline.manifest.observedModel = null;
    baseline.manifest.observedModelReason = "the event stream exposes no model identity";
    baseline.manifest.usageBasis = "unknown";
    baseline.usage.totals = null;
    baseline.usage.totalReason = "usage basis is unknown; totals are not attributable";
    const candidate = structuredClone(baseline);

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.totalTokens.baseline).toBeNull();
    expect(result.metrics.totalTokens.candidate).toBeNull();
    expect(result.metrics.totalTokens.reason).toContain("not attributable");
    expect(result.metrics.successRate.delta).toBe(0);
  });

  test("keeps child usage null with its named limitation on both arms", () => {
    const result = runCompare(reportFor(), reportFor());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.childTokens.baseline).toBeNull();
    expect(result.metrics.childTokens.candidate).toBeNull();
    expect(result.metrics.childTokens.delta).toBeNull();
    expect(result.metrics.childTokens.reason).toContain("child");
    expect(result.metrics.childTokens.reason).toContain("no parent/child attribution");
  });
});

describe("evaluation identity", () => {
  const drifts: ReadonlyArray<{ field: string; mutate: (report: EvalReport) => void }> = [
    {
      field: "manifest.evaluation.removedChecks",
      mutate: (report) => void (report.manifest.evaluation!.removedChecks = ["other-check"]),
    },
    {
      field: "manifest.evaluation.model",
      mutate: (report) => void (report.manifest.evaluation!.model = "other-model"),
    },
    {
      field: "manifest.evaluation.host",
      mutate: (report) => void (report.manifest.evaluation!.host = "other-host"),
    },
    {
      field: "manifest.evaluation.effort",
      mutate: (report) => void (report.manifest.evaluation!.effort = "low"),
    },
    {
      field: "manifest.evaluation.requestSettings",
      mutate: (report) => void (report.manifest.evaluation!.requestSettings = "temperature=1"),
    },
    {
      field: "manifest.evaluation.usageBasis",
      mutate: (report) => void (report.manifest.evaluation!.usageBasis = "cumulative"),
    },
    {
      field: "manifest.evaluation.resume",
      mutate: (report) => void (report.manifest.evaluation!.resume = false),
    },
    {
      field: "manifest.evaluation.toolLoading",
      mutate: (report) => void (report.manifest.evaluation!.toolLoading = "lazy-skills"),
    },
    {
      field: "manifest.evaluation.heldOutCaseIds",
      mutate: (report) => void (report.manifest.evaluation!.heldOutCaseIds = ["case-other"]),
    },
  ];

  for (const { field, mutate } of drifts) {
    test(`refuses a mismatched ${field}`, () => {
      const candidate = structuredClone(declaredReport());
      mutate(candidate);
      const result = runCompare(declaredReport(), candidate);
      expectMismatches(result, [field]);
    });
  }

  test("treats removed-check and held-out order as insignificant", () => {
    const baseline = declaredReport();
    baseline.manifest.evaluation = {
      ...baseline.manifest.evaluation!,
      removedChecks: ["check-a", "check-b"],
      heldOutCaseIds: ["case-a", "case-b"],
    };
    const candidate = structuredClone(baseline);
    candidate.manifest.evaluation = {
      ...candidate.manifest.evaluation!,
      removedChecks: ["check-b", "check-a"],
      heldOutCaseIds: ["case-b", "case-a"],
    };

    expect(runCompare(baseline, candidate).ok).toBe(true);
  });

  test("refuses a report whose executed split contradicts the declared boundary", () => {
    const baseline = declaredReport();
    baseline.units[0]!.caseSplit = "heldout";
    const candidate = structuredClone(baseline);

    const result = runCompare(baseline, candidate);
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== "refusal") return;
    expect(result.refusal).toContain("diverges");
    expect(result.refusal).toContain("case-a");
  });
});
