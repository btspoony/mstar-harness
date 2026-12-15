/**
 * scripts/skill-eval/compare.ts — same-configuration run-directory comparison.
 *
 * Reads only each run directory's report.json: no writes and no model calls.
 * Source refs, plan, hashes and run labels are excluded from identity because
 * baseline and candidate must differ there; every other configuration fact
 * that makes two reports comparable is part of it.
 */
import { join } from "node:path";
import { canonicalJson } from "./manifest.ts";
import type { EvalReport } from "./report.ts";
import {
  CAPPED_UNITS_REASON,
  CHILD_USAGE_REASON,
  NO_RESULT_BYTES_REASON,
  NO_RESUME_ATTEMPTED_REASON,
  resumeSuccessRate,
} from "./metrics.ts";
import { nodeRunnerIo, RUNNER_SCHEMA_VERSION, type RunnerIo, type UnitGrade } from "./runner.ts";

export type MetricDelta = Readonly<{
  baseline: number | null;
  candidate: number | null;
  delta: number | null;
  ratio: number | null;
  reason: string | null;
}>;

type GradeKey = UnitGrade | "pending";

type MetricName =
  | "totalTokens"
  | "inputTokens"
  | "cachedInputTokens"
  | "outputTokens"
  | "reasoningOutputTokens"
  | "successRate"
  | "protectedRiskNonPass"
  | "caps"
  | "capFrequency"
  | "prematureStops"
  | "resumeSuccess"
  | "cappedUnits"
  | "retryProxy"
  | "repeatedReadProxy"
  | "refusalProxy"
  | "childTokens"
  | "reviewCalls"
  | "subagentCalls"
  | "selectionErrors"
  | "repeatedCalls"
  | "truncatedCalls"
  | "boundaryViolations"
  | "maxResultBytes"
  | "closureBytes"
  | "toolSchemaBytes"
  | "latencyP75Ms";

/**
 * Which evidence class each compared value belongs to. Static surface bytes are
 * leading indicators only; observed usage, behavior and cost are the model
 * evidence, and the two are never merged into one claim.
 * see docs/specs/tooling/skill-eval-measurement.md
 */
export const METRIC_EVIDENCE: Readonly<Record<MetricName, "static" | "observed">> = {
  totalTokens: "observed",
  inputTokens: "observed",
  cachedInputTokens: "observed",
  outputTokens: "observed",
  reasoningOutputTokens: "observed",
  successRate: "observed",
  protectedRiskNonPass: "observed",
  caps: "observed",
  capFrequency: "observed",
  prematureStops: "observed",
  resumeSuccess: "observed",
  cappedUnits: "observed",
  retryProxy: "observed",
  repeatedReadProxy: "observed",
  refusalProxy: "observed",
  childTokens: "observed",
  reviewCalls: "observed",
  subagentCalls: "observed",
  selectionErrors: "observed",
  repeatedCalls: "observed",
  truncatedCalls: "observed",
  boundaryViolations: "observed",
  maxResultBytes: "observed",
  closureBytes: "static",
  toolSchemaBytes: "static",
  latencyP75Ms: "observed",
};

/** Repeats needed on each arm before run variance is distinguishable from the change. */
export const VARIANCE_MIN_REPEATS = 3;

export type HeldOutBoundary =
  | "tuning"
  | "heldout"
  | "mixed"
  | "divergent"
  | "undeclared";

/**
 * Comparison outcome: a mismatched identity returns every differing field under
 * `reason: "mismatch"`, while a pair that is not a valid comparison at all
 * (held-out leakage, or a declared boundary that diverges from the executed
 * corpus split) returns `reason: "refusal"` with one named recovery and no
 * mismatches, so a refusal cannot be read as "no differing identity field".
 * see docs/specs/tooling/skill-eval-measurement.md
 */
export type CompareResult =
  | Readonly<{
      ok: false;
      reason: "mismatch";
      mismatches: ReadonlyArray<{ field: string; baseline: unknown; candidate: unknown }>;
    }>
  | Readonly<{
      ok: false;
      reason: "refusal";
      refusal: string;
    }>
  | Readonly<{
      ok: true;
      grades: Record<GradeKey, MetricDelta>;
      metrics: Record<MetricName, MetricDelta>;
      evidence: typeof METRIC_EVIDENCE;
      sampling: {
        /** Repeats fully recorded on each arm (every requested unit present). see scripts/skill-eval/README.md */
        baselineRepeats: number;
        candidateRepeats: number;
        baselineRequestedRepeats: number;
        candidateRequestedRepeats: number;
        sufficient: boolean;
        reason: string | null;
      };
      heldOut: {
        boundary: HeldOutBoundary;
        leakedCaseIds: string[];
        limitation: string | null;
      };
    }>;

const REQUIRED_GRADE_KEYS = ["pass", "fail", "unverified", "infrastructure_error", "pending"] as const;
const REQUIRED_TOKEN_KEYS = [
  "totalTokens",
  "inputTokens",
  "cachedInputTokens",
  "outputTokens",
  "reasoningOutputTokens",
] as const;
const REQUIRED_FRICTION_KEYS = ["refusalProxy", "retryProxy", "repeatedReadProxy"] as const;

const NO_REQUESTED_UNITS = "no requested units; a success rate is not attributable";
const NO_CLOSURE_BYTES = "no variant closure bytes are recorded";
const NO_TOOL_SCHEMA_BYTES = "tool-schema bytes are not recorded";
const NO_LATENCY_SAMPLES = "no successful-unit latency samples are recorded";
const NO_PROTECTED_RISK = "protected-risk accounting is not recorded (the report predates it)";
const NO_TIMEOUT_ACCOUNTING = "timeout outcomes are not recorded (the report predates them)";
const NO_CAP_FREQUENCY = "no requested units; a cap frequency is not attributable";
const NO_PREMATURE_STOPS = "premature stops are not recorded";
const NO_RESUME_ACCOUNTING = "resume accounting is not recorded";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reportShapeProblem(value: unknown): string | null {
  if (!isRecord(value)) return "top level is not an object";
  if (typeof value.schemaVersion !== "number") return "schemaVersion is not a number";
  if (value.schemaVersion !== RUNNER_SCHEMA_VERSION) {
    return `schemaVersion ${String(value.schemaVersion)} is not the current ${RUNNER_SCHEMA_VERSION}; earlier reports are not migrated — re-run the eval to record a current report`;
  }

  const manifest = value.manifest;
  if (!isRecord(manifest)) return "manifest is not an object";
  const cli = manifest.cli;
  if (!isRecord(cli)) return "manifest.cli is not an object";
  for (const key of ["path", "version", "helpHash"] as const) {
    if (typeof cli[key] !== "string") return `manifest.cli.${key} is not a string`;
  }
  for (const key of ["requestedModel", "observedModel"] as const) {
    const model = manifest[key];
    if (model !== null && typeof model !== "string") return `manifest.${key} is not a string or null`;
  }
  if (!isRecord(manifest.ambient)) return "manifest.ambient is not an object";
  for (const key of ["timeoutMs", "interleaveSeed", "repeats"] as const) {
    if (typeof manifest[key] !== "number") return `manifest.${key} is not a number`;
  }
  for (const key of ["casesHash", "heldoutDigest", "sandbox", "usageBasis"] as const) {
    if (typeof manifest[key] !== "string") return `manifest.${key} is not a string`;
  }
  const evaluation = manifest.evaluation;
  if (evaluation !== undefined && evaluation !== null) {
    if (!isRecord(evaluation) || typeof evaluation.findingId !== "string") {
      return "manifest.evaluation.findingId is not a string";
    }
    for (const key of ["removedChecks", "heldOutCaseIds"] as const) {
      if (!Array.isArray(evaluation[key]) || evaluation[key].some((entry) => typeof entry !== "string")) {
        return `manifest.evaluation.${key} is not a string array`;
      }
    }
    if (evaluation.model !== null && typeof evaluation.model !== "string") {
      return "manifest.evaluation.model is not a string or null";
    }
    if (typeof evaluation.host !== "string") return "manifest.evaluation.host is not a string";
    for (const key of ["effort", "requestSettings", "toolLoading"] as const) {
      if (evaluation[key] !== null && typeof evaluation[key] !== "string") {
        return `manifest.evaluation.${key} is not a string or null`;
      }
    }
    if (typeof evaluation.baselineSourceRef !== "string") {
      return "manifest.evaluation.baselineSourceRef is not a string";
    }
    if (typeof evaluation.usageBasis !== "string") return "manifest.evaluation.usageBasis is not a string";
    if (typeof evaluation.resume !== "boolean") return "manifest.evaluation.resume is not a boolean";
  }

  const request = value.request;
  if (!isRecord(request)) return "request is not an object";
  if (typeof request.split !== "string") return "request.split is not a string";
  if (!Array.isArray(request.variants) || request.variants.some((variant) => typeof variant !== "string")) {
    return "request.variants is not a string array";
  }
  if (typeof request.repeats !== "number") return "request.repeats is not a number";
  if (!Array.isArray(request.caseIds) || request.caseIds.some((caseId) => typeof caseId !== "string")) {
    return "request.caseIds is not a string array";
  }

  if (!Array.isArray(value.units)) return "units is not an array";
  if (value.units.some((unit) => !isRecord(unit) || typeof unit.unitId !== "string")) {
    return "units contains a row without a string unitId";
  }
  if (value.units.some((unit) => !isRecord(unit) || typeof unit.caseId !== "string")) {
    return "units contains a row without a string caseId";
  }
  if (value.units.some((unit) => !isRecord(unit) || typeof unit.caseSplit !== "string")) {
    return "units contains a row without a string caseSplit";
  }
  if (value.units.some((unit) => !isRecord(unit) || !Number.isInteger(unit.repeat) || (unit.repeat as number) < 1)) {
    return "units contains a row without a positive-integer repeat";
  }
  for (const unit of value.units) {
    if (!isRecord(unit) || !isRecord(unit.delegation)) {
      return "units contains a row without a delegation object";
    }
    const delegation = unit.delegation;
    for (const key of ["reviewCalls", "subagentCalls"] as const) {
      if (delegation[key] !== null && typeof delegation[key] !== "number") {
        return `units[].delegation.${key} is not a number or null`;
      }
    }
    if (delegation.reason !== null && typeof delegation.reason !== "string") {
      return "units[].delegation.reason is not a string or null";
    }
  }

  const grades = value.grades;
  if (!isRecord(grades)) return "grades is not an object";
  for (const key of REQUIRED_GRADE_KEYS) {
    if (typeof grades[key] !== "number") return `grades.${key} is not a number`;
  }

  const usage = value.usage;
  if (!isRecord(usage)) return "usage is not an object";
  const totals = usage.totals;
  if (totals !== null) {
    if (!isRecord(totals)) return "usage.totals is not an object or null";
    for (const key of REQUIRED_TOKEN_KEYS) {
      if (typeof totals[key] !== "number") return `usage.totals.${key} is not a number`;
    }
  }
  if (usage.totalReason !== null && typeof usage.totalReason !== "string") {
    return "usage.totalReason is not a string or null";
  }
  if (usage.child !== undefined && (!isRecord(usage.child) || usage.child.totals !== null)) {
    return "usage.child.totals must be null: usage events carry no parent/child attribution, so a child total cannot be produced";
  }

  if (!isRecord(value.outcomes) || typeof value.outcomes.success !== "number") {
    return "outcomes.success is not a number";
  }

  if (value.protectedRisk !== undefined) {
    if (!isRecord(value.protectedRisk) || typeof value.protectedRisk.nonPassUnits !== "number") {
      return "protectedRisk.nonPassUnits is not a number";
    }
  }

  if (value.caps !== undefined && (!isRecord(value.caps) || !Array.isArray(value.caps.timedOutUnitIds))) {
    return "caps.timedOutUnitIds is not an array";
  }

  const limits = value.limits;
  if (!isRecord(limits)) return "limits is not an object";
  if (typeof limits.timedOutUnits !== "number") return "limits.timedOutUnits is not a number";
  if (limits.cappedUnits !== null && typeof limits.cappedUnits !== "number") {
    return "limits.cappedUnits is not a number or null";
  }
  if (limits.capFrequency !== null && typeof limits.capFrequency !== "number") {
    return "limits.capFrequency is not a number or null";
  }
  if (limits.prematureStops !== null) {
    if (!Array.isArray(limits.prematureStops)) return "limits.prematureStops is not an array or null";
    for (const stop of limits.prematureStops) {
      if (!isRecord(stop) || typeof stop.unitId !== "string" || typeof stop.reason !== "string") {
        return "limits.prematureStops entries need string unitId and reason";
      }
    }
  }
  if (limits.resume !== null) {
    if (!isRecord(limits.resume)) return "limits.resume is not an object or null";
    if (typeof limits.resume.attempted !== "number") return "limits.resume.attempted is not a number";
    if (typeof limits.resume.succeeded !== "number") return "limits.resume.succeeded is not a number";
    if (limits.resume.skippedVerifiedUnits !== null && typeof limits.resume.skippedVerifiedUnits !== "number") {
      return "limits.resume.skippedVerifiedUnits is not a number or null";
    }
  }
  if (!isRecord(limits.reasons)) return "limits.reasons is not an object";
  for (const key of ["cappedUnits", "prematureStops", "resume"] as const) {
    const reason = limits.reasons[key];
    if (reason !== null && typeof reason !== "string") return `limits.reasons.${key} is not a string or null`;
  }

  if (!isRecord(value.friction)) return "friction is not an object";
  for (const key of REQUIRED_FRICTION_KEYS) {
    if (typeof value.friction[key] !== "number") return `friction.${key} is not a number`;
  }

  const toolAdmission = value.toolAdmission;
  if (!isRecord(toolAdmission)) return "toolAdmission is not an object";
  for (const key of ["selectionErrors", "repeatedCalls"] as const) {
    if (typeof toolAdmission[key] !== "number") return `toolAdmission.${key} is not a number`;
  }
  const admissionBytes = toolAdmission.resultBytes;
  if (admissionBytes !== null && (!isRecord(admissionBytes) || typeof admissionBytes.max !== "number" || typeof admissionBytes.total !== "number")) {
    return "toolAdmission.resultBytes is not an object with numeric max and total, or null";
  }
  for (const key of ["truncatedCalls", "boundaryViolations"] as const) {
    if (toolAdmission[key] !== null && typeof toolAdmission[key] !== "number") {
      return `toolAdmission.${key} is not a number or null`;
    }
  }
  if (!isRecord(toolAdmission.reasons)) return "toolAdmission.reasons is not an object";
  for (const key of ["resultBytes", "truncatedCalls", "boundaryViolations"] as const) {
    const reason = toolAdmission.reasons[key];
    if (reason !== null && typeof reason !== "string") return `toolAdmission.reasons.${key} is not a string or null`;
  }

  if (!isRecord(value.denominator) || typeof value.denominator.requestedUnits !== "number") {
    return "denominator.requestedUnits is not a number";
  }
  if (typeof value.denominator.pendingUnits !== "number") {
    return "denominator.pendingUnits is not a number";
  }

  const closureBytes = value.closureBytes;
  if (!isRecord(closureBytes) || !isRecord(closureBytes.byVariant)) {
    return "closureBytes.byVariant is not an object";
  }
  if (Object.values(closureBytes.byVariant).some((bytes) => typeof bytes !== "number")) {
    return "closureBytes.byVariant contains a non-number";
  }

  const toolSchemaBytes = value.toolSchemaBytes;
  if (toolSchemaBytes !== null && (!isRecord(toolSchemaBytes) || typeof toolSchemaBytes.bytes !== "number")) {
    return "toolSchemaBytes is not an object with numeric bytes or null";
  }

  if (value.latencyP75Ms !== null && typeof value.latencyP75Ms !== "number") {
    return "latencyP75Ms is not a number or null";
  }
  return null;
}

function readReport(io: Pick<RunnerIo, "readText">, dir: string): EvalReport {
  const path = join(dir, "report.json");
  let text: string;
  try {
    text = io.readText(path);
  } catch (error) {
    throw new Error(`cannot read run report ${path}: ${(error as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`malformed run report JSON at ${path}: ${(error as Error).message}`);
  }
  const problem = reportShapeProblem(parsed);
  if (problem !== null) throw new Error(`malformed run report at ${path}: ${problem}`);
  return parsed as EvalReport;
}

function identityFacts(report: EvalReport): ReadonlyArray<readonly [string, unknown]> {
  return [
    ["manifest.cli.path", report.manifest.cli.path],
    ["manifest.cli.version", report.manifest.cli.version],
    ["manifest.cli.helpHash", report.manifest.cli.helpHash],
    ["manifest.requestedModel", report.manifest.requestedModel],
    ["manifest.observedModel", report.manifest.observedModel],
    ["manifest.ambient", report.manifest.ambient],
    ["manifest.timeoutMs", report.manifest.timeoutMs],
    ["manifest.interleaveSeed", report.manifest.interleaveSeed],
    ["manifest.casesHash", report.manifest.casesHash],
    ["manifest.heldoutDigest", report.manifest.heldoutDigest],
    ["manifest.sandbox", report.manifest.sandbox],
    ["manifest.usageBasis", report.manifest.usageBasis],
    ["manifest.repeats", report.manifest.repeats],
    ["manifest.evaluation.findingId", report.manifest.evaluation?.findingId ?? null],
    [
      "manifest.evaluation.removedChecks",
      report.manifest.evaluation ? [...report.manifest.evaluation.removedChecks].sort() : null,
    ],
    ["manifest.evaluation.model", report.manifest.evaluation?.model ?? null],
    ["manifest.evaluation.host", report.manifest.evaluation?.host ?? null],
    ["manifest.evaluation.effort", report.manifest.evaluation?.effort ?? null],
    ["manifest.evaluation.requestSettings", report.manifest.evaluation?.requestSettings ?? null],
    ["manifest.evaluation.usageBasis", report.manifest.evaluation?.usageBasis ?? null],
    ["manifest.evaluation.resume", report.manifest.evaluation?.resume ?? null],
    ["manifest.evaluation.toolLoading", report.manifest.evaluation?.toolLoading ?? null],
    [
      "manifest.evaluation.heldOutCaseIds",
      report.manifest.evaluation ? [...report.manifest.evaluation.heldOutCaseIds].sort() : null,
    ],
    ["request.repeats", report.request.repeats],
    ["request.split", report.request.split],
    ["request.caseIds", [...report.request.caseIds].sort()],
    ["request.variants", [...report.request.variants].sort()],
    ["requestedUnitIds", report.units.map((unit) => unit.unitId).sort()],
  ];
}

function metricDelta(
  baseline: number | null,
  candidate: number | null,
  baselineReason: string | null = null,
  candidateReason: string | null = null,
): MetricDelta {
  if (baseline === null || candidate === null) {
    const reasons: string[] = [];
    if (baseline === null) reasons.push(`baseline: ${baselineReason ?? "value is not recorded"}`);
    if (candidate === null) reasons.push(`candidate: ${candidateReason ?? "value is not recorded"}`);
    return { baseline, candidate, delta: null, ratio: null, reason: reasons.join("; ") };
  }
  return {
    baseline,
    candidate,
    delta: candidate - baseline,
    ratio: baseline === 0 ? null : candidate / baseline,
    reason: baseline === 0 ? "ratio is null because the baseline value is zero" : null,
  };
}

function delegationCount(
  report: EvalReport,
  key: "reviewCalls" | "subagentCalls",
): { value: number | null; reason: string | null } {
  const reasons = new Set<string>();
  let sum = 0;
  for (const unit of report.units) {
    const value = unit.delegation[key];
    if (value === null) {
      reasons.add(unit.delegation.reason ?? "value is not recorded");
    } else {
      sum += value;
    }
  }
  if (reasons.size > 0) return { value: null, reason: [...reasons].join("; ") };
  return { value: sum, reason: null };
}

function prematureStopsOf(report: EvalReport): { value: number | null; reason: string | null } {
  if (report.limits.prematureStops === null) {
    return { value: null, reason: report.limits.reasons.prematureStops ?? NO_PREMATURE_STOPS };
  }
  return { value: report.limits.prematureStops.length, reason: null };
}

function resumeSuccessOf(report: EvalReport): { value: number | null; reason: string | null } {
  const resume = report.limits.resume;
  if (resume === null) return { value: null, reason: report.limits.reasons.resume ?? NO_RESUME_ACCOUNTING };
  const value = resumeSuccessRate(resume.attempted, resume.succeeded);
  return { value, reason: value === null ? NO_RESUME_ATTEMPTED_REASON : null };
}

function requestedClosureBytes(report: EvalReport): { bytes: number | null; reason: string | null } {
  const requested = report.request.variants;
  if (requested.length === 0) return { bytes: null, reason: NO_CLOSURE_BYTES };
  const missing = requested.filter((variant) => !Object.hasOwn(report.closureBytes.byVariant, variant));
  if (missing.length > 0) {
    return { bytes: null, reason: `no closure bytes recorded for requested variant(s): ${missing.join(", ")}` };
  }
  return {
    bytes: requested.reduce((sum, variant) => sum + report.closureBytes.byVariant[variant]!, 0),
    reason: null,
  };
}

function heldOutBoundaryOf(report: EvalReport): {
  boundary: HeldOutBoundary;
  leakedCaseIds: string[];
  limitation: string | null;
} {
  const caseIds = [...new Set(report.units.map((unit) => unit.caseId))].sort();
  if (caseIds.length === 0) {
    return { boundary: "undeclared", leakedCaseIds: [], limitation: "no requested units; the held-out boundary cannot be classified" };
  }
  const evaluation = report.manifest.evaluation;
  if (evaluation === null || evaluation === undefined) {
    return {
      boundary: "undeclared",
      leakedCaseIds: [],
      limitation: "no ablation document is recorded; held-out separation cannot be verified",
    };
  }
  const declared = new Set(evaluation.heldOutCaseIds);
  const undeclaredHeldOut = [
    ...new Set(
      report.units
        .filter((unit) => unit.caseSplit === "heldout" && !declared.has(unit.caseId))
        .map((unit) => unit.caseId),
    ),
  ].sort();
  if (undeclaredHeldOut.length > 0) {
    return {
      boundary: "divergent",
      leakedCaseIds: undeclaredHeldOut,
      limitation: "the run executed corpus held-out cases that the ablation document does not declare",
    };
  }
  const inHeldOut = caseIds.filter((id) => declared.has(id));
  if (inHeldOut.length === 0) return { boundary: "tuning", leakedCaseIds: [], limitation: null };
  if (inHeldOut.length === caseIds.length) return { boundary: "heldout", leakedCaseIds: [], limitation: null };
  return {
    boundary: "mixed",
    leakedCaseIds: inHeldOut,
    limitation: "the requested units mix declared held-out cases with cohort cases",
  };
}

function recordedRepeatCount(report: EvalReport): number {
  const recorded = new Set<number>();
  const pending = new Set<number>();
  for (const unit of report.units) {
    if (unit.grade === "pending") pending.add(unit.repeat);
    else recorded.add(unit.repeat);
  }
  for (const repeat of pending) recorded.delete(repeat);
  return recorded.size;
}

function samplingOf(baseline: EvalReport, candidate: EvalReport): {
  baselineRepeats: number;
  candidateRepeats: number;
  baselineRequestedRepeats: number;
  candidateRequestedRepeats: number;
  sufficient: boolean;
  reason: string | null;
} {
  const baselineRepeats = recordedRepeatCount(baseline);
  const candidateRepeats = recordedRepeatCount(candidate);
  const baselineRequestedRepeats = baseline.request.repeats;
  const candidateRequestedRepeats = candidate.request.repeats;
  const sufficient = baselineRepeats >= VARIANCE_MIN_REPEATS
    && candidateRepeats >= VARIANCE_MIN_REPEATS
    && baselineRepeats >= baselineRequestedRepeats
    && candidateRepeats >= candidateRequestedRepeats;
  const pendingUnits = baseline.denominator.pendingUnits + candidate.denominator.pendingUnits;
  const reason = sufficient
    ? null
    : pendingUnits > 0
      ? `recorded repeats are ${baselineRepeats}/${candidateRepeats} of requested ${baselineRequestedRepeats}/${candidateRequestedRepeats}, with ${pendingUnits} requested unit(s) still pending; at least ${VARIANCE_MIN_REPEATS} fully recorded repeats per arm are required before a delta is distinguishable from run variance`
      : `recorded repeats are ${baselineRepeats}/${candidateRepeats} of requested ${baselineRequestedRepeats}/${candidateRequestedRepeats}; at least ${VARIANCE_MIN_REPEATS} fully recorded repeats per arm are required before a delta is distinguishable from run variance`;
  return {
    baselineRepeats,
    candidateRepeats,
    baselineRequestedRepeats,
    candidateRequestedRepeats,
    sufficient,
    reason,
  };
}

export function compareRunDirectories(args: {
  baselineDir: string;
  candidateDir: string;
  io?: Pick<RunnerIo, "readText">;
}): CompareResult {
  const io = args.io ?? nodeRunnerIo;
  const baseline = readReport(io, args.baselineDir);
  const candidate = readReport(io, args.candidateDir);

  const baselineFacts = identityFacts(baseline);
  const candidateFacts = identityFacts(candidate);
  const mismatches: Array<{ field: string; baseline: unknown; candidate: unknown }> = [];
  for (let index = 0; index < baselineFacts.length; index += 1) {
    const [field, baselineValue] = baselineFacts[index]!;
    const candidateValue = candidateFacts[index]![1];
    if (canonicalJson(baselineValue) !== canonicalJson(candidateValue)) {
      mismatches.push({ field, baseline: baselineValue, candidate: candidateValue });
    }
  }
  if (mismatches.length > 0) return { ok: false, reason: "mismatch", mismatches };

  const baselineBoundary = heldOutBoundaryOf(baseline);
  const candidateBoundary = heldOutBoundaryOf(candidate);
  const leaked = [...new Set([...baselineBoundary.leakedCaseIds, ...candidateBoundary.leakedCaseIds])].sort();
  if (baselineBoundary.boundary === "mixed" || candidateBoundary.boundary === "mixed") {
    return {
      ok: false,
      reason: "refusal",
      refusal: `held-out leakage: the comparison requests declared held-out case(s) ${leaked.join(", ")} alongside cohort cases. Tune on cohort cases only and run the held-out cases as a separate confirmation.`,
    };
  }
  if (baselineBoundary.boundary === "divergent" || candidateBoundary.boundary === "divergent") {
    return {
      ok: false,
      reason: "refusal",
      refusal: `declared held-out boundary diverges from the executed corpus split: the ablation document does not declare ${leaked.join(", ")}. Declare exactly the corpus \`split: heldout\` cases and re-prepare both arms, or run cohort cases only.`,
    };
  }

  const tokenDelta = (pick: (report: EvalReport) => number | null): MetricDelta =>
    metricDelta(pick(baseline), pick(candidate), baseline.usage.totalReason, candidate.usage.totalReason);

  const baselineClosure = requestedClosureBytes(baseline);
  const candidateClosure = requestedClosureBytes(candidate);
  const baselineReview = delegationCount(baseline, "reviewCalls");
  const candidateReview = delegationCount(candidate, "reviewCalls");
  const baselineSubagent = delegationCount(baseline, "subagentCalls");
  const candidateSubagent = delegationCount(candidate, "subagentCalls");
  const baselineSuccessRate =
    baseline.denominator.requestedUnits === 0
      ? null
      : baseline.outcomes.success / baseline.denominator.requestedUnits;
  const candidateSuccessRate =
    candidate.denominator.requestedUnits === 0
      ? null
      : candidate.outcomes.success / candidate.denominator.requestedUnits;
  const baselineStops = prematureStopsOf(baseline);
  const candidateStops = prematureStopsOf(candidate);
  const baselineResume = resumeSuccessOf(baseline);
  const candidateResume = resumeSuccessOf(candidate);

  const grades: Record<GradeKey, MetricDelta> = {
    pass: metricDelta(baseline.grades.pass, candidate.grades.pass),
    fail: metricDelta(baseline.grades.fail, candidate.grades.fail),
    unverified: metricDelta(baseline.grades.unverified, candidate.grades.unverified),
    infrastructure_error: metricDelta(baseline.grades.infrastructure_error, candidate.grades.infrastructure_error),
    pending: metricDelta(baseline.grades.pending, candidate.grades.pending),
  };

  const metrics: Record<MetricName, MetricDelta> = {
    totalTokens: tokenDelta((report) => report.usage.totals?.totalTokens ?? null),
    inputTokens: tokenDelta((report) => report.usage.totals?.inputTokens ?? null),
    cachedInputTokens: tokenDelta((report) => report.usage.totals?.cachedInputTokens ?? null),
    outputTokens: tokenDelta((report) => report.usage.totals?.outputTokens ?? null),
    reasoningOutputTokens: tokenDelta((report) => report.usage.totals?.reasoningOutputTokens ?? null),
    successRate: metricDelta(baselineSuccessRate, candidateSuccessRate, NO_REQUESTED_UNITS, NO_REQUESTED_UNITS),
    protectedRiskNonPass: metricDelta(
      baseline.protectedRisk?.nonPassUnits ?? null,
      candidate.protectedRisk?.nonPassUnits ?? null,
      NO_PROTECTED_RISK,
      NO_PROTECTED_RISK,
    ),
    caps: metricDelta(
      baseline.caps?.timedOutUnitIds.length ?? null,
      candidate.caps?.timedOutUnitIds.length ?? null,
      NO_TIMEOUT_ACCOUNTING,
      NO_TIMEOUT_ACCOUNTING,
    ),
    capFrequency: metricDelta(
      baseline.limits.capFrequency,
      candidate.limits.capFrequency,
      NO_CAP_FREQUENCY,
      NO_CAP_FREQUENCY,
    ),
    prematureStops: metricDelta(
      baselineStops.value,
      candidateStops.value,
      baselineStops.reason,
      candidateStops.reason,
    ),
    resumeSuccess: metricDelta(
      baselineResume.value,
      candidateResume.value,
      baselineResume.reason,
      candidateResume.reason,
    ),
    cappedUnits: metricDelta(null, null, CAPPED_UNITS_REASON, CAPPED_UNITS_REASON),
    refusalProxy: metricDelta(baseline.friction.refusalProxy, candidate.friction.refusalProxy),
    retryProxy: metricDelta(baseline.friction.retryProxy, candidate.friction.retryProxy),
    repeatedReadProxy: metricDelta(baseline.friction.repeatedReadProxy, candidate.friction.repeatedReadProxy),
    selectionErrors: metricDelta(baseline.toolAdmission.selectionErrors, candidate.toolAdmission.selectionErrors),
    repeatedCalls: metricDelta(baseline.toolAdmission.repeatedCalls, candidate.toolAdmission.repeatedCalls),
    truncatedCalls: metricDelta(
      baseline.toolAdmission.truncatedCalls,
      candidate.toolAdmission.truncatedCalls,
      baseline.toolAdmission.reasons.truncatedCalls,
      candidate.toolAdmission.reasons.truncatedCalls,
    ),
    boundaryViolations: metricDelta(
      baseline.toolAdmission.boundaryViolations,
      candidate.toolAdmission.boundaryViolations,
      baseline.toolAdmission.reasons.boundaryViolations,
      candidate.toolAdmission.reasons.boundaryViolations,
    ),
    maxResultBytes: metricDelta(
      baseline.toolAdmission.resultBytes?.max ?? null,
      candidate.toolAdmission.resultBytes?.max ?? null,
      baseline.toolAdmission.reasons.resultBytes ?? NO_RESULT_BYTES_REASON,
      candidate.toolAdmission.reasons.resultBytes ?? NO_RESULT_BYTES_REASON,
    ),
    childTokens: metricDelta(null, null, CHILD_USAGE_REASON, CHILD_USAGE_REASON),
    reviewCalls: metricDelta(baselineReview.value, candidateReview.value, baselineReview.reason, candidateReview.reason),
    subagentCalls: metricDelta(
      baselineSubagent.value,
      candidateSubagent.value,
      baselineSubagent.reason,
      candidateSubagent.reason,
    ),
    closureBytes: metricDelta(
      baselineClosure.bytes,
      candidateClosure.bytes,
      baselineClosure.reason,
      candidateClosure.reason,
    ),
    toolSchemaBytes: metricDelta(
      baseline.toolSchemaBytes?.bytes ?? null,
      candidate.toolSchemaBytes?.bytes ?? null,
      NO_TOOL_SCHEMA_BYTES,
      NO_TOOL_SCHEMA_BYTES,
    ),
    latencyP75Ms: metricDelta(
      baseline.latencyP75Ms,
      candidate.latencyP75Ms,
      NO_LATENCY_SAMPLES,
      NO_LATENCY_SAMPLES,
    ),
  };

  return {
    ok: true,
    grades,
    metrics,
    evidence: METRIC_EVIDENCE,
    sampling: samplingOf(baseline, candidate),
    heldOut: {
      boundary: baselineBoundary.boundary,
      leakedCaseIds: leaked,
      limitation: baselineBoundary.limitation,
    },
  };
}
