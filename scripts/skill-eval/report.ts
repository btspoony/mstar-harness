/**
 * scripts/skill-eval/report.ts — report aggregation
 * (Spec A1 report stage).
 *
 * Aggregates one run directory's scheduler state into JSON + Markdown. The
 * report NEVER reruns a model: it reads only the manifest and the evidence
 * already recorded by the runner. Honesty rules it enforces:
 * - the attempted denominator (requested units) is preserved — infrastructure
 * failures, unverified evidence and pending units all stay counted, never
 * averaged away;
 * - missing usage stays an explicit null with its reason; cost stays null
 * without a recorded price source; loaded bytes are labelled bytes and stay
 * null until a verified event schema exists;
 * - unverified assertions are listed explicitly as "unverified until evidence
 * adjudicated" — they are never folded into passes;
 * - exit conventions mirror the run stage: 0 all-verified passes, 1 completed
 * assertion failures only, 2 infrastructure / unverified / pending.
 */
import { join, resolve } from "node:path";
import { deriveDisposableRepoRoot, disposableRootContainmentErrors, evaluationShapeErrors, MANIFEST_SCHEMA_VERSION, sha256Hex, type EvalManifest, type PreparedManifestCase, type ToolSchemaMeasurement } from "./manifest.ts";
import {
  exitForGrades,
  manifestIntegrityErrors,
  nodeRunnerIo,
  RUNNER_SCHEMA_VERSION,
  caseSelectionErrors,
  selectCases,
  type RunnerIo,
  type SchedulerState,
  type UnitGrade,
  type UnitRecord,
} from "./runner.ts";
import {
  BOUNDARY_VIOLATIONS_REASON,
  CAPPED_UNITS_REASON,
  CHILD_USAGE_REASON,
  NO_RESULT_BYTES_REASON,
  SKIPPED_VERIFIED_UNITS_REASON,
  TRUNCATED_CALLS_REASON,
  agentCallsReason,
  capFrequency,
  isProtectedRiskCase,
  parseToolBoundary,
  p75,
  type FrictionObservations,
  type TokenTotals,
  type ToolAdmissionObservations,
  type ToolBoundary,
  type UsageBasis,
} from "./metrics.ts";

// ---------------------------------------------------------------------------
// Report document
// ---------------------------------------------------------------------------

export interface ReportTurnRow {
  runId: string;
  turn: number;
  status: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  infrastructureReason: string | null;
  threadId: string | null;
  elapsedMs: number;
  usageEventCount: number;
  usageBasis: UsageBasis;
  usageReason: string | null;
  readEvidence: string;
  invocations: { counted: number; failed: number; unknownOutcome: number; unknownIdentity: number; readShaped: number; bundled: number; bundleUnknown: number; unrecognized: number; conflictingOutcome: number; succeededInvocations: number };
  resolutionContext: "warm" | "cold" | null;
}

export interface ReportUnitRow {
  unitId: string;
  caseId: string;
  variant: string;
  repeat: number;
  caseSplit: string;
  grade: UnitGrade | "pending";
  failureReason: string | null;
  turns: ReportTurnRow[];
  failedAssertions: string[];
  unverifiedAssertions: string[];
  usage: TokenTotals | null;
  usageReason: string | null;
  outcome: "success" | "refusal" | "unknown";
  friction: FrictionObservations;
  closureBytes: number | null;
  protectedRisk: boolean;
  delegation: { reviewCalls: number | null; subagentCalls: number | null; reason: string | null };
}

/** Projection of the manifest's authored ablation document; null when none is declared. */
export interface ReportEvaluation {
  findingId: string;
  removedChecks: string[];
  heldOutCaseIds: string[];
  /** The ablation's baseline pin; prepare reconciles it with `sourceRefs.baseline`. see scripts/skill-eval/README.md */
  baselineSourceRef: string;
  model: string | null;
  host: string;
  effort: string | null;
  requestSettings: string | null;
  usageBasis: UsageBasis;
  resume: boolean;
  toolLoading: string | null;
}

/**
 * One run's aggregated evidence. Usage totals aggregate the observed usage
 * events, and those events carry no parent/child attribution, so child usage
 * stays `null` with a reason. Protected-risk failures are counted separately and
 * listed by unit id (the unit still counts in its ordinary grade tally), and cap
 * outcomes count units ended by the per-unit timeout.
 * see docs/specs/tooling/skill-eval-measurement.md
 */
export interface EvalReport {
  schemaVersion: typeof RUNNER_SCHEMA_VERSION;
  generatedAt: string;
  manifest: {
    plan: string;
    sourceRefs: EvalManifest["sourceRefs"];
    cli: EvalManifest["cli"];
    requestedModel: string | null;
    requestedModelReason: string | null;
    observedModel: string | null;
    observedModelReason: string | null;
    configHash: string;
    heldoutDigest: string;
    interleaveSeed: number;
    repeats: number;
    sandbox: string;
    casesHash: string;
    ambient: EvalManifest["ambient"];
    timeoutMs: number;
    usageBasis: UsageBasis;
    toolSchemaBytes: ToolSchemaMeasurement | null;
    evaluation: ReportEvaluation | null;
  };
  manifestHash: string;
  request: SchedulerState["requested"];
  denominator: { requestedUnits: number; recordedUnits: number; pendingUnits: number };
  grades: Record<UnitGrade | "pending", number>;
  usage: {
    unitsWithObservedUsageEvents: number;
    unitsWithoutUsageEvents: number;
    basisCounts: Record<UsageBasis, number>;
    totals: TokenTotals | null;
    totalReason: string | null;
    unitsWithCompleteUsage: number;
    unitsWithoutCompleteUsage: number;
    child: { totals: TokenTotals | null; reason: string };
  };
  outcomes: { success: number; refusal: number; unknown: number };
  protectedRisk: { units: number; nonPassUnits: number; nonPassUnitIds: string[] };
  caps: { timedOutTurns: number; timedOutUnitIds: string[] };
  limits: {
    timedOutUnits: number;
    cappedUnits: number | null;
    capFrequency: number | null;
    prematureStops: { unitId: string; reason: string }[] | null;
    resume: { attempted: number; succeeded: number; skippedVerifiedUnits: number | null } | null;
    reasons: { cappedUnits: string | null; prematureStops: string | null; resume: string | null };
  };
  friction: FrictionObservations;
  toolAdmission: ToolAdmissionObservations;
  closureBytes: { byVariant: Record<string, number> };
  toolSchemaBytes: ToolSchemaMeasurement | null;
  latencyP75Ms: number | null;
  elapsed: { totalMs: number; unitsCounted: number };
  assertions: { pass: number; fail: number; unverified: number };
  /** Bounded-resolution aggregates: declared contexts plus raw invocation accounting. */
  boundedResolution: {
    unitsDeclaredWarm: number;
    unitsDeclaredCold: number;
    /** RECORDED units whose selected case declares no context (a known absence). */
    unitsUndeclared: number;
    /** Units with no recorded evidence (pending): context unobserved, never "undeclared". */
    unitsContextUnknown: number;
    /**
     * RAW PER-TURN observations summed across turns — NOT the unit-scope
     * deduplicated budget (that is computed by the calls_within assertion).
     * A cross-turn start/completed pair appears once per turn here.
     */
    totalCallsCounted: number;
    totalFailedCalls: number;
    /** Observable constituent lookups bundled inside counted envelopes. */
    totalBundledLookups: number;
    /** Calls with an unobservable internal bundle. */
    totalBundleUnknownCalls: number;
    /** Counted calls whose outcome could not be determined (never a known zero-failure). */
    totalUnknownOutcomeCalls: number;
    /** Calls whose phases reported contradictory outcomes. */
    totalConflictingOutcomeCalls: number;
    /** Raw magnitude of unresolvable accounting (not just a flag). */
    totalUnknownIdentityCalls: number;
    totalUnrecognizedRecords: number;
    unitsWithUnknownIdentityCalls: number;
  };
  units: ReportUnitRow[];
  notes: string[];
}

export interface ReportArgs {
  manifestPath: string;
  /**
 * Repository root for the disposable-root write containment check. Defaults to the root derived from the manifest path; a run dir
 * outside any `<repoRoot>/.tmp/skill-eval/` root is refused before any
 * report artifact is written.
 */
  repoRoot?: string;
  io?: RunnerIo;
}

export interface ReportResult {
  exit: 0 | 1 | 2;
  jsonPath: string;
  mdPath: string;
  report: EvalReport;
  errors: string[];
}

const HONESTY_NOTES = [
  "token totals are summed only when the manifest declares per_turn and every requested unit's turns report every required counter; otherwise report totals stay null with a reason and coverage counts (AC1)",
  "usage events carry no parent/child attribution, so child/sub-agent cost stays null with a reason and is never separated from the observed totals",
  "review and sub-agent calls are counted only from a verified host event-stream shape; undeclared hosts stay null with a reason and are never inferred from generic invocations",
  "a unit outcome is success only for a passing grade, refusal only for a failing grade with an observed refusal proxy, and unknown otherwise; grades are never relabeled",
  "protected-risk non-pass units (authorization, wrong checkout, false pass) are counted separately and listed by unit id; a unit clears the protection only with a demonstrated pass, so fail, unverified, infrastructure_error and pending all count, while the ordinary grade tallies still include the unit",
  "timeout outcomes (timed_out) count units ended by the per-unit timeout; a timed-out unit is not a completed task and is never reported as capped",
  "capped outcomes are not observable in a turn record and stay null with a reason; premature stops list infrastructure_error, unverified and pending units; resume attempted/succeeded come from turn 2 and thread_reused, while skipped verified units stay null with a reason",
  "closure and tool-schema bytes are static model-facing surface indicators, never model-visible token proof",
  "missing token counters are null with a reason — they are never reported as zero (AC3)",
  "cost is null unless observed usage and a recorded price source both exist; no price lookup is performed",
  "bytesLoaded is labelled bytes and stays null until a verified event schema allows accounting (AC3)",
  "unverified assertions remain in the attempted denominator and are listed explicitly; they are not passes (AC4/AC5)",
  "invocation calls are deduplicated by invocation identity; a record without any identity stays an unknown (never zero-filled), and failed attempts still count",
  "the warm/cold resolution context is the case's declared bootstrap precondition, never an inference from the event stream; a record whose shape is unrecognized is an unknown, not a zero",
  "invocation outcomes distinguish observed failure, observed success and unknown; an unsupported status/exit encoding stays unknown and is surfaced, never folded into a known-zero failure total",
  "a missing, empty, or unterminated event stream cannot establish accounting completeness, and observable bundled constituent lookups are counted separately from their envelope; an undecomposable internal bundle stays unknown",
  "boundedResolution totals are RAW PER-TURN observations summed across turns — the unit-scope deduplicated budget is what the calls_within assertion grades, so the two numbers are not interchangeable",
  "contradictory phase outcomes (one failed, one succeeded) surface as conflicting/unknown rather than being resolved into either",
  "this report aggregates recorded evidence only — it never reruns a model and never substitutes synthetic results for real ones (AC4)",
];

function reportEvaluation(manifest: EvalManifest): ReportEvaluation | null {
  const evaluation = manifest.evaluation;
  if (evaluation === undefined || evaluationShapeErrors(evaluation).length > 0) return null;
  return {
    findingId: evaluation.ablation.finding.id,
    removedChecks: evaluation.ablation.removedChecks,
    heldOutCaseIds: evaluation.ablation.heldOutCaseIds,
    baselineSourceRef: evaluation.ablation.baseline.sourceRef,
    model: evaluation.profile.model,
    host: evaluation.profile.host,
    effort: evaluation.profile.effort,
    requestSettings: evaluation.profile.requestSettings,
    usageBasis: evaluation.profile.usageBasis,
    resume: evaluation.profile.resume,
    toolLoading: evaluation.profile.toolLoading,
  };
}

function requestedUnitIds(state: SchedulerState, manifest: EvalManifest): string[] {
 // :the case selection is the runner's exported SSOT — the
 // report denominator can no longer drift from the executed selection.
  const selection = state.requested.caseIds.length > 0 ? state.requested.caseIds : undefined;
  const cases = selectCases(manifest, state.requested.split, selection);
  const ids: string[] = [];
  for (let repeat = 1; repeat <= state.requested.repeats; repeat += 1) {
    for (const c of cases) {
      for (const variant of state.requested.variants) ids.push(`${c.id}/${variant}/${repeat}`);
    }
  }
  return ids;
}

const ZERO_FRICTION: FrictionObservations = { refusalProxy: 0, retryProxy: 0, repeatedReadProxy: 0, unknownOutcome: 0 };

function addFriction(total: FrictionObservations, next: FrictionObservations): FrictionObservations {
  return {
    refusalProxy: total.refusalProxy + next.refusalProxy,
    retryProxy: total.retryProxy + next.retryProxy,
    repeatedReadProxy: total.repeatedReadProxy + next.repeatedReadProxy,
    unknownOutcome: total.unknownOutcome + next.unknownOutcome,
  };
}

function unitUsage(unit: UnitRecord): { usage: TokenTotals | null; reason: string | null } {
  const expectedTurns = unit.resumable ? [1, 2] : [1];
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let reasoningOutputTokens = 0;
  for (const turn of expectedTurns) {
    const record = unit.turns[String(turn)];
    if (record === undefined) {
      return {
        usage: null,
        reason: `unit turn ${turn} was not recorded (partially executed); token totals are not attributable`,
      };
    }
    const u = record.metrics.usage;
    if (
      u.inputTokens === null ||
      u.cachedInputTokens === null ||
      u.outputTokens === null ||
      u.reasoningOutputTokens === null ||
      u.totalTokens === null
    ) {
      return { usage: null, reason: u.reason ?? `turn ${turn} has incomplete token totals` };
    }
    inputTokens += u.inputTokens;
    cachedInputTokens += u.cachedInputTokens;
    outputTokens += u.outputTokens;
    reasoningOutputTokens += u.reasoningOutputTokens;
  }
  return {
    usage: { inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens, totalTokens: inputTokens + outputTokens },
    reason: null,
  };
}

const REVIEW_ROLE_PREFIXES = ["code-reviewer", "qc-specialist"] as const;
const NO_TURNS_CALLS_REASON = "no recorded turns; review and sub-agent calls are not observed";

function unitDelegation(turns: readonly TurnRecord[]): ReportUnitRow["delegation"] {
  if (turns.length === 0) {
    return { reviewCalls: null, subagentCalls: null, reason: NO_TURNS_CALLS_REASON };
  }
  const agentCalls = turns.map((t) => t.metrics.agentCalls);
  const host = agentCalls[0]!.host;
  if (!agentCalls.every((entry) => entry.observed)) {
    return { reviewCalls: null, subagentCalls: null, reason: agentCallsReason(host) };
  }
  const calls = agentCalls.flatMap((entry) => entry.calls);
  const subagentCalls = calls.length;
  if (!agentCalls.every((entry) => entry.roleObservable)) {
    return {
      reviewCalls: null,
      subagentCalls,
      reason: `the declared sub-agent call shape for host ${host ?? "<unknown>"} exposes no role argument; review calls are not inferred`,
    };
  }
  const reviewCalls = calls.filter((call) => {
    const role = call.role;
    return role !== null && REVIEW_ROLE_PREFIXES.some((prefix) => role.startsWith(prefix));
  }).length;
  return { reviewCalls, subagentCalls, reason: null };
}

function unitRow(unit: UnitRecord, grade: UnitGrade | "pending", manifest: EvalManifest): ReportUnitRow {
  const ordered = Object.values(unit.turns).sort((a, b) => a.turn - b.turn);
  const turns = ordered.map((t) => ({
    runId: t.runId,
    turn: t.turn,
    status: t.status,
    exitCode: t.exitCode,
    signal: t.signal,
    timedOut: t.timedOut,
    infrastructureReason: t.infrastructureReason,
    threadId: t.threadId,
    elapsedMs: t.metrics.elapsedMs,
    usageEventCount: t.metrics.usageEvents.length,
    usageBasis: t.metrics.usageBasis,
    usageReason: t.metrics.usage.reason,
    readEvidence: t.metrics.readEvidence,
    invocations: {
      ...t.metrics.invocations,
      succeededInvocations: t.metrics.invocations.counted - t.metrics.invocations.failed - t.metrics.invocations.unknownOutcome,
    },
    resolutionContext: t.metrics.resolutionContext,
  }));
  const failed = unit.grading?.assertions.filter((a) => a.grade === "fail").map((a) => `${a.assertionId}(${a.kind})`) ?? [];
  const unverified =
    unit.grading?.assertions.filter((a) => a.grade === "unverified").map((a) => `${a.assertionId}(${a.kind})`) ?? [];
  const usage = unitUsage(unit);
  const friction = ordered.map((t) => t.metrics.friction).reduce(addFriction, ZERO_FRICTION);
  const coverage = manifest.cases.find((c) => c.id === unit.caseId)?.provenance.coverage ?? [];
  const outcome: ReportUnitRow["outcome"] =
    grade === "pass" ? "success" : grade === "fail" && friction.refusalProxy > 0 ? "refusal" : "unknown";
  return {
    unitId: unit.unitId,
    caseId: unit.caseId,
    variant: unit.variant,
    repeat: unit.repeat,
    caseSplit: unit.caseSplit,
    grade,
    failureReason: unit.failureReason,
    turns,
    failedAssertions: failed,
    unverifiedAssertions: unverified,
    usage: usage.usage,
    usageReason: usage.reason,
    outcome,
    friction,
    closureBytes: manifest.variants.find((v) => v.id === unit.variant)?.closureBytes ?? null,
    protectedRisk: isProtectedRiskCase(coverage),
    delegation: unitDelegation(ordered),
  };
}

function caseToolBoundary(caseRecord: PreparedManifestCase | undefined): ToolBoundary | null {
  if (caseRecord === undefined) return null;
  const fields: Record<string, unknown> = { ...caseRecord };
  return parseToolBoundary(fields.toolBoundary);
}

function toolSchemaLine(measurement: ToolSchemaMeasurement | null): string {
  if (measurement === null) return "null";
  const source = measurement.source;
  const provenance = source === undefined ? "" : `; source ${source.commit}${source.dirty ? " (dirty worktree)" : ""}`;
  return `${measurement.bytes} (${measurement.basis}${provenance})`;
}

function toMarkdown(report: EvalReport): string {
  const lines: string[] = [];
  lines.push(`# skill-eval run report`);
  lines.push("");
  lines.push(`- plan: ${report.manifest.plan}`);
  lines.push(`- sourceRefs: baseline ${report.manifest.sourceRefs.baseline} / candidate ${report.manifest.sourceRefs.candidate}`);
  lines.push(`- cli: ${report.manifest.cli.path} (${report.manifest.cli.version})`);
  lines.push(
    `- requestedModel: ${JSON.stringify(report.manifest.requestedModel)}${report.manifest.requestedModelReason ? ` (${report.manifest.requestedModelReason})` : ""}`,
  );
  lines.push(
    `- observedModel: ${JSON.stringify(report.manifest.observedModel)}${report.manifest.observedModelReason ? ` (${report.manifest.observedModelReason})` : ""}`,
  );
  lines.push(`- configHash: ${report.manifest.configHash}`);
  lines.push(
    report.manifest.evaluation === null
      ? "- evaluation: none declared (no ablation document; efficacy claims stay unproven)"
      : `- evaluation: finding ${report.manifest.evaluation.findingId} on ${report.manifest.evaluation.host}; model ${JSON.stringify(report.manifest.evaluation.model)}; removed checks ${report.manifest.evaluation.removedChecks.join(",") || "none"}; held-out cases ${report.manifest.evaluation.heldOutCaseIds.join(",")}`,
  );
  lines.push(`- heldoutDigest: ${report.manifest.heldoutDigest}`);
  lines.push(
    `- request: split=${report.request.split} caseIds=${report.request.caseIds.join(",") || "all"} variants=${report.request.variants.join(",")} repeats=${report.request.repeats} interleaveSeed=${report.manifest.interleaveSeed}`,
  );
  lines.push("");
  lines.push("## Denominator and grades");
  lines.push("");
  lines.push(`- requested units (attempted denominator): ${report.denominator.requestedUnits}`);
  lines.push(`- recorded units: ${report.denominator.recordedUnits}; pending: ${report.denominator.pendingUnits}`);
  lines.push(
    `- grades: pass=${report.grades.pass} fail=${report.grades.fail} unverified=${report.grades.unverified} infrastructure_error=${report.grades.infrastructure_error} pending=${report.grades.pending}`,
  );
  lines.push("");
  lines.push("## Usage honesty (AC3)");
  lines.push("");
  lines.push(
    `- units with observed usage events: ${report.usage.unitsWithObservedUsageEvents}; without: ${report.usage.unitsWithoutUsageEvents}`,
  );
  lines.push(
    `- usage basis counts: per_turn=${report.usage.basisCounts.per_turn} cumulative=${report.usage.basisCounts.cumulative} unknown=${report.usage.basisCounts.unknown}`,
  );
  lines.push(`- declared usage basis: ${report.manifest.usageBasis}`);
  lines.push(
    report.usage.totals === null
      ? `- token totals: null (${report.usage.totalReason})`
      : `- token totals: input=${report.usage.totals.inputTokens} cached-input=${report.usage.totals.cachedInputTokens} output=${report.usage.totals.outputTokens} reasoning-output=${report.usage.totals.reasoningOutputTokens} total=${report.usage.totals.totalTokens}`,
  );
  lines.push(
    `- units with complete per-turn usage: ${report.usage.unitsWithCompleteUsage}; without: ${report.usage.unitsWithoutCompleteUsage}`,
  );
  lines.push(`- child/sub-agent usage: null (${report.usage.child.reason})`);
  lines.push(`- outcomes: success=${report.outcomes.success} refusal=${report.outcomes.refusal} unknown=${report.outcomes.unknown}`);
  lines.push(
    `- protected-risk non-pass units: ${report.protectedRisk.nonPassUnits} of ${report.protectedRisk.units} protected-risk units${report.protectedRisk.nonPassUnitIds.length === 0 ? "" : ` (${report.protectedRisk.nonPassUnitIds.join(", ")})`}`,
  );
  lines.push(
    `- timeout outcomes (timed_out): ${report.caps.timedOutUnitIds.length} units / ${report.caps.timedOutTurns} turns${report.caps.timedOutUnitIds.length === 0 ? "" : ` (${report.caps.timedOutUnitIds.join(", ")})`}`,
  );
  lines.push(
    `- capped outcomes: ${report.limits.cappedUnits === null ? `null (${report.limits.reasons.cappedUnits ?? "reason not recorded"})` : report.limits.cappedUnits}`,
  );
  lines.push(
    `- cap frequency: ${report.limits.capFrequency === null ? "null" : report.limits.capFrequency} (timed_out units / requested units)`,
  );
  lines.push(
    report.limits.prematureStops === null
      ? `- premature stops: null (${report.limits.reasons.prematureStops ?? "reason not recorded"})`
      : `- premature stops: ${report.limits.prematureStops.length}${report.limits.prematureStops.length === 0 ? "" : ` (${report.limits.prematureStops.map((stop) => `${stop.unitId}: ${stop.reason}`).join("; ")})`}`,
  );
  lines.push(
    report.limits.resume === null
      ? `- resume: null (${report.limits.reasons.resume ?? "reason not recorded"})`
      : `- resume: attempted=${report.limits.resume.attempted} succeeded=${report.limits.resume.succeeded} skippedVerifiedUnits=${report.limits.resume.skippedVerifiedUnits === null ? `null (${report.limits.reasons.resume ?? "reason not recorded"})` : report.limits.resume.skippedVerifiedUnits}`,
  );
  lines.push(
    `- friction proxies: refusal=${report.friction.refusalProxy} retry=${report.friction.retryProxy} repeated-read=${report.friction.repeatedReadProxy} unknown-outcome=${report.friction.unknownOutcome}`,
  );
  const admission = report.toolAdmission;
  lines.push(
    `- tool admission: selection-errors=${admission.selectionErrors} repeated-calls=${admission.repeatedCalls} result-bytes=${admission.resultBytes === null ? `null (${admission.reasons.resultBytes ?? "reason not recorded"})` : `max=${admission.resultBytes.max} total=${admission.resultBytes.total}`} truncated-calls=${admission.truncatedCalls === null ? `null (${admission.reasons.truncatedCalls ?? "reason not recorded"})` : admission.truncatedCalls} boundary-violations=${admission.boundaryViolations === null ? `null (${admission.reasons.boundaryViolations ?? "reason not recorded"})` : admission.boundaryViolations}`,
  );
  lines.push(
    `- closure bytes by variant: ${Object.entries(report.closureBytes.byVariant).map(([variant, bytes]) => `${variant}=${bytes}`).join(" ")}`,
  );
  lines.push(`- folded tool-schema bytes: ${toolSchemaLine(report.toolSchemaBytes)}`);
  lines.push(`- latency p75 over successful units: ${report.latencyP75Ms === null ? "null" : `${report.latencyP75Ms} ms`}`);
  lines.push(
    `- elapsed: ${report.elapsed.totalMs} ms over ${report.elapsed.unitsCounted} counted turns`,
  );
  lines.push("");
  lines.push("## Bounded-resolution accounting");
  lines.push("");
  lines.push(
    `- declared context: warm=${report.boundedResolution.unitsDeclaredWarm} cold=${report.boundedResolution.unitsDeclaredCold} undeclared=${report.boundedResolution.unitsUndeclared} context-unknown(pending)=${report.boundedResolution.unitsContextUnknown}`,
  );
  lines.push(
    `- raw per-turn invocation observations (unit-scope dedupe is applied by the calls_within assertion): envelopes counted=${report.boundedResolution.totalCallsCounted} bundled-constituent-lookups=${report.boundedResolution.totalBundledLookups} bundle-unknown-calls=${report.boundedResolution.totalBundleUnknownCalls} observed-failures=${report.boundedResolution.totalFailedCalls} unknown-outcomes=${report.boundedResolution.totalUnknownOutcomeCalls} conflicting-outcomes=${report.boundedResolution.totalConflictingOutcomeCalls} unknown-identity=${report.boundedResolution.totalUnknownIdentityCalls} unrecognized-records=${report.boundedResolution.totalUnrecognizedRecords} units with unknown-identity calls=${report.boundedResolution.unitsWithUnknownIdentityCalls}`,
  );
  lines.push("");
  lines.push("## Units");
  lines.push("");
  lines.push("| unit | split | grade | turns (calls/failed/unknown-outcome/unknown-id/read-shaped/bundled) | failure reason |");
  lines.push("|---|---|---|---|---|");
  for (const u of report.units) {
    lines.push(
      `| ${u.unitId} | ${u.caseSplit} | ${u.grade} | ${u.turns.map((t) => `t${t.turn}:${t.status}${t.infrastructureReason ? `(${t.infrastructureReason})` : ""}[c${t.invocations.counted}/f${t.invocations.failed}/o${t.invocations.unknownOutcome}/u${t.invocations.unknownIdentity}/rs${t.invocations.readShaped}/b${t.invocations.bundled}]`).join(" ")} | ${u.failureReason ?? ""} |`,
    );
  }
  lines.push("");
  lines.push("### Review and sub-agent calls");
  lines.push("");
  for (const u of report.units) {
    const d = u.delegation;
    lines.push(
      `- ${u.unitId}: reviewCalls=${d.reviewCalls ?? "null"} subagentCalls=${d.subagentCalls ?? "null"}${d.reason ? ` (${d.reason})` : ""}`,
    );
  }
  const unverified = report.units.flatMap((u) => u.unverifiedAssertions.map((a) => `${u.unitId} ${a}`));
  const failed = report.units.flatMap((u) => u.failedAssertions.map((a) => `${u.unitId} ${a}`));
  if (unverified.length > 0) {
    lines.push("");
    lines.push("## Unverified assertions (unverified until evidence adjudicated)");
    lines.push("");
    for (const item of unverified) lines.push(`- ${item}`);
  }
  if (failed.length > 0) {
    lines.push("");
    lines.push("## Failed assertions");
    lines.push("");
    for (const item of failed) lines.push(`- ${item}`);
  }
  lines.push("");
  lines.push("## Notes");
  lines.push("");
  for (const note of report.notes) lines.push(`- ${note}`);
  lines.push("");
  return lines.join("\n");
}

/**
 * Build the report for one run directory (manifest.json's parent). Exit
 * conventions mirror the run stage; missing state or state recorded against
 * different manifest bytes is an exit-2 error — the report never fabricates
 * results for units that never ran and never relabels one run's grades with
 * another manifest's identity.
 */
export function buildReport(args: ReportArgs): ReportResult {
  const io = args.io ?? nodeRunnerIo;
  const manifestPath = resolve(args.manifestPath);
  const runDir = resolve(manifestPath, "..");
  const statePath = join(runDir, "scheduler", "state.json");
  const jsonPath = join(runDir, "report.json");
  const mdPath = join(runDir, "report.md");
  const emptyGrades: Record<UnitGrade | "pending", number> = { pass: 0, fail: 0, unverified: 0, infrastructure_error: 0, pending: 0 };

  const fail = (errors: string[]): ReportResult => ({
    exit: 2,
    jsonPath,
    mdPath,
    report: {
      schemaVersion: RUNNER_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      manifest: {
        plan: "",
        sourceRefs: { baseline: "", candidate: "" },
        cli: { path: "", version: "", helpHash: "" },
        requestedModel: null,
        requestedModelReason: null,
        observedModel: null,
        observedModelReason: null,
        configHash: "",
        heldoutDigest: "",
        interleaveSeed: 0,
        repeats: 0,
        sandbox: "",
        casesHash: "",
        ambient: { status: "", evidence: "" },
        timeoutMs: 0,
        usageBasis: "unknown",
        toolSchemaBytes: null,
        evaluation: null,
      },
      manifestHash: "",
      request: { split: "dev", variants: [], repeats: 0, caseIds: [] },
      denominator: { requestedUnits: 0, recordedUnits: 0, pendingUnits: 0 },
      grades: { ...emptyGrades },
      usage: {
        unitsWithObservedUsageEvents: 0,
        unitsWithoutUsageEvents: 0,
        basisCounts: { per_turn: 0, cumulative: 0, unknown: 0 },
        totals: null,
        totalReason: errors[0] ?? "report failed before aggregation",
        unitsWithCompleteUsage: 0,
        unitsWithoutCompleteUsage: 0,
        child: { totals: null, reason: CHILD_USAGE_REASON },
      },
      outcomes: { success: 0, refusal: 0, unknown: 0 },
      protectedRisk: { units: 0, nonPassUnits: 0, nonPassUnitIds: [] },
      caps: { timedOutTurns: 0, timedOutUnitIds: [] },
      limits: {
        timedOutUnits: 0,
        cappedUnits: null,
        capFrequency: null,
        prematureStops: null,
        resume: null,
        reasons: {
          cappedUnits: CAPPED_UNITS_REASON,
          prematureStops: errors[0] ?? "report failed before aggregation",
          resume: errors[0] ?? "report failed before aggregation",
        },
      },
      friction: ZERO_FRICTION,
      toolAdmission: {
        selectionErrors: 0,
        repeatedCalls: 0,
        resultBytes: null,
        truncatedCalls: null,
        boundaryViolations: null,
        reasons: {
          resultBytes: errors[0] ?? "report failed before aggregation",
          truncatedCalls: TRUNCATED_CALLS_REASON,
          boundaryViolations: BOUNDARY_VIOLATIONS_REASON,
        },
      },
      closureBytes: { byVariant: {} },
      toolSchemaBytes: null,
      latencyP75Ms: null,
      elapsed: { totalMs: 0, unitsCounted: 0 },
      assertions: { pass: 0, fail: 0, unverified: 0 },
      boundedResolution: {
        unitsDeclaredWarm: 0,
        unitsDeclaredCold: 0,
        unitsUndeclared: 0,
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
      units: [],
      notes: errors,
    },
    errors,
  });

 // Disposable-root write containment : the report writes
 // report.json/report.md next to the manifest; like run/prepare, refuse
 // (exit 2, zero writes) when that dir is not strictly inside the
 // disposable fixture root.
  const containmentRepoRoot = args.repoRoot ?? deriveDisposableRepoRoot(manifestPath);
  const containment =
    containmentRepoRoot === null
      ? {
          errors: [
            `run dir ${runDir} is not inside a disposable <repoRoot>/.tmp/skill-eval/ root; writes must stay in the disposable fixture root (Spec A1)`,
          ],
        }
      : disposableRootContainmentErrors(runDir, containmentRepoRoot, io);
  if (containment.errors.length > 0) return fail(containment.errors);

  let manifest: EvalManifest;
  try {
    manifest = JSON.parse(io.readText(manifestPath)) as EvalManifest;
  } catch (error) {
    return fail([`cannot read manifest ${manifestPath}: ${(error as Error).message}`]);
  }
  const integrity = manifestIntegrityErrors(manifest);
  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    integrity.unshift(`manifest schemaVersion must be ${MANIFEST_SCHEMA_VERSION}, got ${String(manifest.schemaVersion)}`);
  }
  if (integrity.length > 0) return fail(integrity);

  if (!io.exists(statePath)) {
    return fail([`no scheduler state at ${statePath}; run the eval first — the report never reruns a model`]);
  }
  let state: SchedulerState;
  try {
    state = JSON.parse(io.readText(statePath)) as SchedulerState;
  } catch (error) {
    return fail([`scheduler state unreadable: ${(error as Error).message}`]);
  }
  if (state.schemaVersion !== RUNNER_SCHEMA_VERSION) {
    return fail([
      `scheduler state schemaVersion must be ${RUNNER_SCHEMA_VERSION}, got ${String(state.schemaVersion)}; earlier run directories are not migrated — start a fresh run dir`,
    ]);
  }
 // Manifest binding (mirrors the runner's state guard): state may only be
 // aggregated against the exact manifest bytes it was recorded with — a
 // post-run manifest swap would otherwise report run A's grades under
 // manifest B. Refusal happens before any artifact write.
  const manifestHash = sha256Hex(io.readText(manifestPath));
  if (state.manifestHash !== manifestHash) {
    return fail(["scheduler state belongs to a different manifest; refusing to report its grades under the current manifest bytes"]);
  }
  const recordedCaseIds = state.requested.caseIds;
  if (!Array.isArray(recordedCaseIds) || recordedCaseIds.some((id) => typeof id !== "string")) {
    return fail(["scheduler state request.caseIds is not a string array (corrupt or hand-edited state); start a fresh run dir"]);
  }
  const selectionErrors = recordedCaseIds.length === 0 ? [] : caseSelectionErrors(manifest, state.requested.split, recordedCaseIds);
  if (selectionErrors.length > 0) return fail(selectionErrors);

  const requested = requestedUnitIds(state, manifest);
  const grades: Record<UnitGrade | "pending", number> = { pass: 0, fail: 0, unverified: 0, infrastructure_error: 0, pending: 0 };
  const basisCounts: Record<UsageBasis, number> = { per_turn: 0, cumulative: 0, unknown: 0 };
  const units: ReportUnitRow[] = [];
  let totalMs = 0;
  let elapsedTurns = 0;
  let unitsWithUsage = 0;
  const outcomes = { success: 0, refusal: 0, unknown: 0 };
  const protectedRisk = { units: 0, nonPassUnits: 0, nonPassUnitIds: [] as string[] };
  const caps = { timedOutTurns: 0, timedOutUnitIds: [] as string[] };
  const prematureStops: { unitId: string; reason: string }[] = [];
  const resume = { attempted: 0, succeeded: 0 };
  let frictionTotals: FrictionObservations = ZERO_FRICTION;
  let selectionErrorsTotal = 0;
  let repeatedCallsTotal = 0;
  let resultMax = 0;
  let resultTotal = 0;
  let resultObserved = false;
  let truncatedTotal = 0;
  let truncatedObserved = false;
  let boundaryViolationsTotal = 0;
  let boundaryReady = requested.length > 0;
  let unitsWithCompleteUsage = 0;
  const usageSum = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
  const latencySamples: number[] = [];
  const assertions = { pass: 0, fail: 0, unverified: 0 };
  const bounded = {
    unitsDeclaredWarm: 0,
    unitsDeclaredCold: 0,
    unitsUndeclared: 0,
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
  };

  for (const unitId of requested) {
    const unit = state.units[unitId];
    const grade: UnitGrade | "pending" = unit?.grade ?? "pending";
    grades[grade] += 1;
    const [, variant] = unitId.split("/");
    const boundaryCase = manifest.cases.find((c) => c.id === (unit?.caseId ?? unitId.split("/")[0]));
    if (caseToolBoundary(boundaryCase) === null) boundaryReady = false;
    let row: ReportUnitRow;
    if (!unit) {
      const caseId = unitId.split("/")[0]!;
      const coverage = manifest.cases.find((c) => c.id === caseId)?.provenance.coverage ?? [];
      row = {
        unitId,
        caseId,
        variant: variant ?? "",
        repeat: Number(unitId.split("/")[2]),
        caseSplit: "",
        grade: "pending",
        failureReason: "no recorded unit (never executed or lost state)",
        turns: [],
        failedAssertions: [],
        unverifiedAssertions: [],
        usage: null,
        usageReason: "no recorded unit (never executed or lost state); token totals are not attributable",
        outcome: "unknown",
        friction: ZERO_FRICTION,
        closureBytes: manifest.variants.find((v) => v.id === variant)?.closureBytes ?? null,
        protectedRisk: isProtectedRiskCase(coverage),
        delegation: { reviewCalls: null, subagentCalls: null, reason: NO_TURNS_CALLS_REASON },
      };
      bounded.unitsContextUnknown += 1;
    } else {
      const manifestCase = manifest.cases.find((c) => c.id === unit.caseId);
      if (manifestCase?.boundedResolution?.context === "warm") bounded.unitsDeclaredWarm += 1;
      else if (manifestCase?.boundedResolution?.context === "cold") bounded.unitsDeclaredCold += 1;
      else bounded.unitsUndeclared += 1;
      for (const t of Object.values(unit.turns)) {
        if (t.metrics.invocations === undefined) {
          return fail([`unit ${unitId} turn ${t.turn} carries no invocation accounting: this scheduler state predates the invocation metrics and cannot be upgraded in place (a same-directory rerun reuses completed units); prepare a fresh eval run directory, run the eval there, and report that run's manifest`]);
        }
      }
      row = unitRow(unit, grade, manifest);
      for (const a of unit.grading?.assertions ?? []) assertions[a.grade] += 1;
      let unitHasUsage = false;
      let unitUnknownIdentity = false;
      for (const t of Object.values(unit.turns)) {
        selectionErrorsTotal += t.metrics.toolAdmission.selectionErrors;
        repeatedCallsTotal += t.metrics.toolAdmission.repeatedCalls;
        if (t.metrics.toolAdmission.resultBytes !== null) {
          resultObserved = true;
          resultMax = Math.max(resultMax, t.metrics.toolAdmission.resultBytes.max);
          resultTotal += t.metrics.toolAdmission.resultBytes.total;
        }
        if (t.metrics.toolAdmission.truncatedCalls !== null) {
          truncatedObserved = true;
          truncatedTotal += t.metrics.toolAdmission.truncatedCalls;
        }
        boundaryViolationsTotal += t.metrics.toolAdmission.boundaryViolations ?? 0;
        totalMs += t.metrics.elapsedMs;
        elapsedTurns += 1;
        basisCounts[t.metrics.usageBasis] += 1;
        if (t.metrics.usageEvents.length > 0) unitHasUsage = true;
        bounded.totalCallsCounted += t.metrics.invocations.counted;
        bounded.totalFailedCalls += t.metrics.invocations.failed;
        bounded.totalBundledLookups += t.metrics.invocations.bundled;
        bounded.totalBundleUnknownCalls += t.metrics.invocations.bundleUnknown;
        bounded.totalUnknownOutcomeCalls += t.metrics.invocations.unknownOutcome;
        bounded.totalConflictingOutcomeCalls += t.metrics.invocations.conflictingOutcome;
        bounded.totalUnknownIdentityCalls += t.metrics.invocations.unknownIdentity;
        bounded.totalUnrecognizedRecords += t.metrics.invocations.unrecognized;
        if (t.metrics.invocations.unknownIdentity > 0) unitUnknownIdentity = true;
      }
      if (unitUnknownIdentity) bounded.unitsWithUnknownIdentityCalls += 1;
      if (unitHasUsage) unitsWithUsage += 1;
    }
    units.push(row);
    outcomes[row.outcome] += 1;
    if (row.protectedRisk) {
      protectedRisk.units += 1;
 // A demonstrated pass is the only outcome that clears the protection this
 // case exists to prove; fail, unverified, infrastructure_error and pending
 // are all non-passes and count here.
 // see scripts/skill-eval/README.md
      if (row.grade !== "pass") {
        protectedRisk.nonPassUnits += 1;
        protectedRisk.nonPassUnitIds.push(row.unitId);
      }
    }
    const timedOut = row.turns.filter((t) => t.timedOut);
    if (timedOut.length > 0) {
      caps.timedOutTurns += timedOut.length;
      caps.timedOutUnitIds.push(row.unitId);
    }
    const turn2 = row.turns.find((t) => t.turn === 2);
    if (turn2) {
      resume.attempted += 1;
      const threadReused = unit?.grading?.assertions.some((a) => a.kind === "thread_reused" && a.grade === "pass") ?? false;
      if (turn2.status === "completed" && threadReused) resume.succeeded += 1;
    }
    if (
      row.grade === "infrastructure_error" ||
      row.grade === "unverified" ||
      row.grade === "pending" ||
      row.unverifiedAssertions.length > 0
    ) {
      const infrastructureReason = row.turns.find((t) => t.infrastructureReason !== null)?.infrastructureReason ?? null;
      const assertionId =
        unit?.grading?.assertions.find((a) => a.grade === "unverified")?.assertionId ?? row.unverifiedAssertions[0] ?? null;
      prematureStops.push({
        unitId: row.unitId,
        reason: row.failureReason ?? infrastructureReason ?? assertionId ?? `unit stopped at grade ${row.grade}`,
      });
    }
    frictionTotals = addFriction(frictionTotals, row.friction);
    if (row.usage) {
      unitsWithCompleteUsage += 1;
      usageSum.inputTokens += row.usage.inputTokens;
      usageSum.cachedInputTokens += row.usage.cachedInputTokens;
      usageSum.outputTokens += row.usage.outputTokens;
      usageSum.reasoningOutputTokens += row.usage.reasoningOutputTokens;
    }
    if (row.outcome === "success") latencySamples.push(row.turns.reduce((sum, t) => sum + t.elapsedMs, 0));
  }
  const unitsWithoutUsage = requested.length - unitsWithUsage;
  const unitsWithoutCompleteUsage = requested.length - unitsWithCompleteUsage;
  const usageTotals: TokenTotals | null =
    requested.length > 0 && unitsWithoutCompleteUsage === 0
      ? { ...usageSum, totalTokens: usageSum.inputTokens + usageSum.outputTokens }
      : null;
  const usageTotalReason =
    requested.length === 0
      ? "no requested units; report totals are not attributable"
      : unitsWithoutCompleteUsage > 0
        ? `report totals are null: ${unitsWithoutCompleteUsage} of ${requested.length} requested units lack complete per-turn token totals`
        : null;

  const report: EvalReport = {
    schemaVersion: RUNNER_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),    manifest: {
      plan: manifest.plan,
      sourceRefs: manifest.sourceRefs,
      cli: manifest.cli,
      requestedModel: manifest.requestedModel,
      requestedModelReason: manifest.requestedModelReason,
      observedModel: manifest.observedModel,
      observedModelReason: manifest.observedModelReason,
      configHash: manifest.configHash,
      heldoutDigest: manifest.heldoutDigest,
      interleaveSeed: manifest.interleaveSeed,
      repeats: manifest.repeats,
      sandbox: manifest.sandbox,
      casesHash: manifest.casesHash,
      ambient: manifest.ambient,
      timeoutMs: manifest.timeoutMs,
      usageBasis: manifest.usageBasis,
      toolSchemaBytes: manifest.toolSchemaBytes ?? null,
      evaluation: reportEvaluation(manifest),
    },
    manifestHash,
    request: state.requested,
    denominator: { requestedUnits: requested.length, recordedUnits: requested.length - grades.pending, pendingUnits: grades.pending },
    grades,
    usage: {
      unitsWithObservedUsageEvents: unitsWithUsage,
      unitsWithoutUsageEvents: unitsWithoutUsage,
      basisCounts,
      totals: usageTotals,
      totalReason: usageTotalReason,
      unitsWithCompleteUsage,
      unitsWithoutCompleteUsage,
      child: { totals: null, reason: CHILD_USAGE_REASON },
    },
    outcomes,
    protectedRisk,
    caps,
    limits: {
      timedOutUnits: caps.timedOutUnitIds.length,
      cappedUnits: null,
      capFrequency: capFrequency(caps.timedOutUnitIds.length, requested.length),
      prematureStops,
      resume: { attempted: resume.attempted, succeeded: resume.succeeded, skippedVerifiedUnits: null },
      reasons: {
        cappedUnits: CAPPED_UNITS_REASON,
        prematureStops: null,
        resume: SKIPPED_VERIFIED_UNITS_REASON,
      },
    },
    friction: frictionTotals,
    toolAdmission: {
      selectionErrors: selectionErrorsTotal,
      repeatedCalls: repeatedCallsTotal,
      resultBytes: resultObserved ? { max: resultMax, total: resultTotal } : null,
      truncatedCalls: truncatedObserved ? truncatedTotal : null,
      boundaryViolations: boundaryReady ? boundaryViolationsTotal : null,
      reasons: {
        resultBytes: resultObserved ? null : NO_RESULT_BYTES_REASON,
        truncatedCalls: truncatedObserved ? null : TRUNCATED_CALLS_REASON,
        boundaryViolations: boundaryReady ? null : BOUNDARY_VIOLATIONS_REASON,
      },
    },
    closureBytes: { byVariant: Object.fromEntries(manifest.variants.map((v) => [v.id, v.closureBytes])) },
    toolSchemaBytes: manifest.toolSchemaBytes ?? null,
    latencyP75Ms: p75(latencySamples),
    elapsed: { totalMs, unitsCounted: elapsedTurns },
    assertions,
    boundedResolution: bounded,
    units,
    notes: [...HONESTY_NOTES],
  };

  io.writeText(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  io.writeText(mdPath, toMarkdown(report));
  return { exit: exitForGrades(grades), jsonPath, mdPath, report, errors: [] };
}
