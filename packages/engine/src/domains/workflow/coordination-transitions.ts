import type { ValidationResult } from "../../kernel/core.js";
import {
  CoordinationError,
  assertExactKeys,
  isNonEmptyString,
  isPlainObject,
  validateRowCoordination,
  type CoordinationErrorCode,
  type DeliveryResultInput,
  type PlanProgress,
  type RowCoordination,
  type RowValidationRoute,
} from "../../kernel/coordination-primitives.js";
import type { PlanRow } from "./status.js";
import {
  deliveryBranchOf,
  isStandaloneDevelopmentWorkflow,
  isStandaloneReportOnlyWorkflow,
  type WorkflowSnapshot,
} from "./workflow.js";


export type CoordinationRole = "coordinator";
export type CoordinationSeat = { role: CoordinationRole; sessionId: string };

export function summarize(violations: readonly { message: string }[]): string {
  return violations.map((violation) => violation.message).join("; ");
}


export function rowStatusOf(row: PlanRow): string {
  return typeof row.status === "string" ? row.status : "";
}

export function rowCoordinationOf(row: PlanRow): RowCoordination | undefined {
  return row.coordination as RowCoordination | undefined;
}

export const IMPLEMENTED_OPERATIONS: Readonly<Record<string, true>> = {
  prepare: true,
  progress: true,
  "residual-add": true,
  "residual-close": true,
  complete: true,
};
export const PROGRESS_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  Todo: ["InProgress", "Blocked"],
  InProgress: ["InProgress", "Blocked", "InReview"],
  Blocked: ["Blocked", "InProgress"],
  InReview: ["InReview", "InProgress", "Blocked"],
};

export function requireProgressStatus(row: PlanRow, target: PlanProgress["status"], planId: string): void {
  const current = rowStatusOf(row);
  if (!PROGRESS_TRANSITIONS[current]?.includes(target)) {
    throw new CoordinationError(
      "coordination.progress-transition",
      "Plan progress transition is not allowed from its current status. Inspect current workflow and plan state with mstar status validate.",
      { plan_id: planId, current, target, allowed: PROGRESS_TRANSITIONS[current] ?? [] },
    );
  }
}

export function assertOperationRole(seat: CoordinationSeat, kind: string): void {
  if (seat.role !== "coordinator") {
    throw new CoordinationError("coordination.session-role", "This operation requires the workflow coordinator identity. Inspect the current binding with mstar status validate.", { role: seat.role, kind });
  }
}

export function assertPrepareAdmission(input: { planId: string; row: PlanRow }): void {
  if (rowStatusOf(input.row) === "Done") {
    throw new CoordinationError("coordination.prepare-status", "A completed plan row cannot be revised by prepare. Inspect current workflow state with mstar status validate.", { plan_id: input.planId });
  }
}

export function assertTrackBranches(
  source: { planId: string; branch: unknown; plans: readonly unknown[] },
  branches: readonly string[],
): void {
  const protectedBranches = new Set<string>(["main", "master", "develop", "dev"]);
  if (isPlainObject(source.branch)) {
    for (const key of ["base", "integration", "target"]) {
      const branch = source.branch[key];
      if (isNonEmptyString(branch)) protectedBranches.add(branch);
    }
  }
  const otherPlanBranches = new Set<string>();
  for (const candidate of source.plans) {
    if (!isPlainObject(candidate) || candidate.id === source.planId || !isPlainObject(candidate.metadata)) continue;
    if (isNonEmptyString(candidate.metadata.working_branch)) otherPlanBranches.add(candidate.metadata.working_branch);
    if (Array.isArray(candidate.metadata.track_branches)) {
      for (const branch of candidate.metadata.track_branches) {
        if (isNonEmptyString(branch)) otherPlanBranches.add(branch);
      }
    }
  }
  const seen = new Set<string>();
  for (const branch of branches) {
    if (!isNonEmptyString(branch) || protectedBranches.has(branch) || otherPlanBranches.has(branch) || seen.has(branch)) {
      throw new CoordinationError(
        "coordination.scope-mismatch",
        "Track branches must be distinct, unprotected feature branches owned by this plan. Inspect current plan ownership with mstar status validate.",
        { plan_id: source.planId, branch },
      );
    }
    seen.add(branch);
  }
}

export function assertGitObjectId(value: unknown, what: string): string {
  if (!isNonEmptyString(value) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)) {
    throw new CoordinationError("coordination.invalid-input", "Invalid Git object id: a full lowercase 40- or 64-character hexadecimal value is required. Inspect workflow state with mstar status validate.", { field: what, actual: value });
  }
  return value;
}

/** One submitted evidence value and the payload field that carried it. */
export type EvidencePathRef = { field: string; path: string };

export type CompletionAdvisoryWarning = { code: string; path?: string; message: string };

export type ValidatedCompletionEvidence = {
  source_sha: string | null;
  review_base: string | null;
  review_head: string | null;
  qc_decision: "Approve" | "Approve with residuals" | null;
  qc_reports: string[];
  qc_consolidated: string | null;
  acceptance_gate: "pm-acceptance" | null;
  acceptance_decision: "pass" | null;
  acceptance_report: string | null;
  /** Every evidence value with its payload field, so a path refusal can name it. */
  evidence_refs: EvidencePathRef[];
  warnings: CompletionAdvisoryWarning[];
};

export function readCompletionEvidence(value: unknown): ValidatedCompletionEvidence {
  if (!isPlainObject(value)) throw new CoordinationError("coordination.invalid-input", "Invalid completion evidence: an evidence object is required. Inspect workflow state with mstar status validate.");
  if (value.qa !== undefined) {
    // A submission still carrying the retired `qa` member is not completion
    // evidence: it names a seat this system does not have. The refusal points at
    // the member that is accepted so the retry is mechanical. Stored rows are a
    // different question — `validateRowCoordination` still reads their legacy key.
    throw new CoordinationError("coordination.invalid-input", "Completion evidence must carry `acceptance` ({gate, decision, report}), not the retired `qa` member; correct the completion evidence and retry plan done with the acceptance evidence object.");
  }
  assertExactKeys(value, ["source_sha", "review_base", "review_head", "qc", "acceptance", "evidence_paths"], "completion evidence");
  // The commits are provenance the engine derives from the recorded worktree;
  // a supplied value is verified, never trusted. Every route accepts absence,
  // and a present value still has to be a full object id.
  const sourceSha = value.source_sha === undefined ? null : assertGitObjectId(value.source_sha, "source_sha");
  const reviewBase = value.review_base === undefined ? null : assertGitObjectId(value.review_base, "review_base");
  const reviewHead = value.review_head === undefined ? null : assertGitObjectId(value.review_head, "review_head");
  const warnings: CompletionAdvisoryWarning[] = [];
  const qcIssues: string[] = [];
  let qcDecision: ValidatedCompletionEvidence["qc_decision"] = null;
  let qcReports: string[] = [];
  let qcConsolidated: string | null = null;
  if (value.qc === undefined) {
    qcIssues.push("qc is absent");
  } else {
    if (!isPlainObject(value.qc)) {
      throw new CoordinationError("coordination.invalid-input", "Invalid completion evidence: qc must be an object when supplied. Inspect workflow state with mstar status validate.");
    }
    assertExactKeys(value.qc, ["decision", "reports", "consolidated"], "completion evidence qc");
    const qc = value.qc;
    if (qc.decision === undefined) qcIssues.push("decision is missing");
    else if (typeof qc.decision !== "string") {
      throw new CoordinationError("coordination.invalid-input", "Invalid QC decision: decision must be a string when supplied. Inspect workflow state with mstar status validate.");
    } else if (qc.decision === "Approve" || qc.decision === "Approve with residuals") qcDecision = qc.decision;
    else qcIssues.push(`decision ${JSON.stringify(qc.decision)} is not approving`);
    if (qc.reports === undefined) qcIssues.push("reports is missing");
    else if (!Array.isArray(qc.reports) || !qc.reports.every((entry): entry is string => typeof entry === "string")) {
      throw new CoordinationError("coordination.invalid-input", "Invalid QC evidence: qc.reports must be an array of report paths when supplied. Inspect workflow state with mstar status validate.");
    } else if (qc.reports.length === 0) qcIssues.push("reports is empty");
    else {
      qcReports = qc.reports.filter(isNonEmptyString);
      if (qcReports.length !== qc.reports.length) qcIssues.push("reports contains a missing report path");
    }
    if (qc.consolidated === undefined) qcIssues.push("consolidated is missing");
    else if (typeof qc.consolidated !== "string") {
      throw new CoordinationError("coordination.invalid-input", "Invalid QC evidence: qc.consolidated must be a report path string when supplied. Inspect workflow state with mstar status validate.");
    } else if (!isNonEmptyString(qc.consolidated)) qcIssues.push("consolidated is missing");
    else qcConsolidated = qc.consolidated;
  }
  const acceptanceIssues: string[] = [];
  let acceptanceGate: ValidatedCompletionEvidence["acceptance_gate"] = null;
  let acceptanceDecision: ValidatedCompletionEvidence["acceptance_decision"] = null;
  let acceptanceReport: string | null = null;
  if (value.acceptance === undefined) {
    acceptanceIssues.push("acceptance is absent");
  } else {
    if (!isPlainObject(value.acceptance)) {
      throw new CoordinationError("coordination.invalid-input", "Invalid completion evidence: acceptance must be an object when supplied. Inspect workflow state with mstar status validate.");
    }
    assertExactKeys(value.acceptance, ["gate", "decision", "report"], "completion evidence acceptance");
    const acceptance = value.acceptance;
    if (acceptance.gate === undefined) acceptanceIssues.push("gate is missing");
    else if (typeof acceptance.gate !== "string") {
      throw new CoordinationError("coordination.invalid-input", "Invalid acceptance evidence: acceptance.gate must be a string when supplied. Inspect workflow state with mstar status validate.");
    } else if (acceptance.gate === "pm-acceptance") acceptanceGate = "pm-acceptance";
    else acceptanceIssues.push(`gate ${JSON.stringify(acceptance.gate)} is not pm-acceptance`);
    if (acceptance.decision === undefined) acceptanceIssues.push("decision is missing");
    else if (typeof acceptance.decision !== "string") {
      throw new CoordinationError("coordination.invalid-input", "Invalid acceptance evidence: acceptance.decision must be a string when supplied. Inspect workflow state with mstar status validate.");
    } else if (acceptance.decision === "pass") acceptanceDecision = "pass";
    else acceptanceIssues.push(`decision ${JSON.stringify(acceptance.decision)} is not pass`);
    if (acceptance.report === undefined) acceptanceIssues.push("report is missing");
    else if (typeof acceptance.report !== "string") {
      throw new CoordinationError("coordination.invalid-input", "Invalid acceptance evidence: acceptance.report must be a report path string when supplied. Inspect workflow state with mstar status validate.");
    } else if (!isNonEmptyString(acceptance.report)) acceptanceIssues.push("report is missing");
    else acceptanceReport = acceptance.report;
  }
  if (qcIssues.length > 0) {
    warnings.push({
      code: "completion.qc-advisory",
      message: `Completion records no approved local QC evidence: ${qcIssues.join(", ")}. Supply qc {decision, reports, consolidated} with an approving decision, at least one report and a consolidated report path.`,
    });
  }
  if (acceptanceIssues.length > 0) {
    warnings.push({
      code: "completion.acceptance-advisory",
      message: `Completion records no passing PM Acceptance evidence: ${acceptanceIssues.join(", ")}. Supply acceptance {gate, decision, report} with gate pm-acceptance, decision pass and a report path.`,
    });
  }
  const extra = value.evidence_paths === undefined ? [] : value.evidence_paths;
  if (!Array.isArray(extra) || !extra.every(isNonEmptyString)) {
    // A caller with four paths needs to know WHICH entry is not a path, so the
    // refusal names the index. The message cannot also name a command here
    // (Rule #341 class 4: an interpolated message carries no statically provable
    // verb), so the transport's recovery channel names the repair.
    // reachability: manual — the message must name the runtime index of the offending entry, so no statically provable command can live in it; the transport recovery channel names plan status
    const entries: readonly unknown[] = Array.isArray(extra) ? extra : [];
    const index = entries.findIndex((entry) => !isNonEmptyString(entry));
    throw new CoordinationError(
      "coordination.invalid-input",
      index < 0
        ? "Invalid evidence_paths: an array of absolute evidence paths is required. Inspect workflow state with mstar status validate."
        : `Invalid evidence_paths[${index}]: every entry must be a non-empty evidence path.`,
      index < 0 ? {} : { field: `evidence_paths[${index}]`, value: entries[index] },
    );
  }
  const evidenceRefs: EvidencePathRef[] = [
    ...qcReports.map((path, index) => ({ field: `qc.reports[${index}]`, path })),
    ...(qcConsolidated === null ? [] : [{ field: "qc.consolidated", path: qcConsolidated }]),
    ...(acceptanceReport === null ? [] : [{ field: "acceptance.report", path: acceptanceReport }]),
    ...(extra as string[]).map((path, index) => ({ field: `evidence_paths[${index}]`, path })),
  ];
  return {
    source_sha: sourceSha,
    review_base: reviewBase,
    review_head: reviewHead,
    qc_decision: qcDecision,
    qc_reports: qcReports,
    qc_consolidated: qcConsolidated,
    acceptance_gate: acceptanceGate,
    acceptance_decision: acceptanceDecision,
    acceptance_report: acceptanceReport,
    evidence_refs: evidenceRefs,
    warnings,
  };
}

export function assertCompletionReviewDecision(
  evidence: ValidatedCompletionEvidence,
  planId: string,
  acceptanceGate: "mandatory" | "pm-acceptance",
): void {
  // see docs/adr/implemented/process/2026-11-11-acceptance-carrier-rename.md — prepared gate check rejects legacy mandatory rows
  if (acceptanceGate !== "pm-acceptance") {
    throw new CoordinationError("coordination.invalid-transition", "The plan retains a retired mandatory acceptance gate. Run mstar plan prepare --workflow <workflow-id> --plan <plan-id> for this plan, then retry plan done with PM acceptance evidence.", { plan_id: planId, required: "pm-acceptance" });
  }
}

export function assertNoDeliveryContamination(input: {
  snapshot: WorkflowSnapshot;
  planId: string;
  delivery?: DeliveryResultInput;
  what: string;
  code?: CoordinationErrorCode;
}): void {
  if (!isStandaloneDevelopmentWorkflow(input.snapshot) && !isStandaloneReportOnlyWorkflow(input.snapshot)) return;
  if (input.delivery !== undefined || input.snapshot.integration_merge_lease !== undefined) {
    throw new CoordinationError(
      input.code ?? "coordination.invalid-transition",
      "Standalone operation does not consume an integration lane; omit integration input and follow its own source or report-policy completion route. Inspect workflow state with mstar status validate.",
      { plan_id: input.planId, operation: input.what, delivery: input.delivery, integration_merge_lease: input.snapshot.integration_merge_lease },
    );
  }
}

export function storedCoordinationViolations(
  block: Record<string, unknown>,
  input: { revision: number; route: RowValidationRoute; what: string },
): ValidationResult[] {
  return validateRowCoordination({ ...block, revision: input.revision }, input.what, input.route);
}

export function deliveryDiverged(message: string, details?: Record<string, unknown>): CoordinationError {
  return new CoordinationError("coordination.delivery-diverged", message, details);
}

export function deliveryUnresolved(message: string, details?: Record<string, unknown>): CoordinationError {
  return new CoordinationError("coordination.delivery-unresolved", message, details);
}

export function gitProof(message: string, details?: Record<string, unknown>): CoordinationError {
  return new CoordinationError("coordination.git-proof", message, details);
}

/** The detached delivery workspace a serial merge reads: its head ref (absent until the first layer lands) and its checkout. */
export type DeliveryAnchors = { headRef?: string; worktreePath: string };

export function deliveryAnchors(snapshot: WorkflowSnapshot, planId: string): DeliveryAnchors {
  const headRef = snapshot.delivery?.head_ref;
  const worktreePath = snapshot.delivery_worktree_path;
  if (!isNonEmptyString(worktreePath)) {
    throw deliveryUnresolved("The workflow records no delivery worktree, so the serial merge has no workspace. Record it with `mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>`, then retry the completion.", { plan_id: planId, delivery_worktree: worktreePath });
  }
  return isNonEmptyString(headRef) ? { headRef, worktreePath } : { worktreePath };
}

/**
 * The ref the delivery line currently points at: the recorded head ref once a
 * layer landed, and the registered base before that. The merge lease and the
 * serial merge base read this ONE value, so the first layer and every later
 * layer describe the same line.
 */
export function deliveryLineTarget(snapshot: WorkflowSnapshot): string | undefined {
  const headRef = snapshot.delivery?.head_ref;
  if (isNonEmptyString(headRef)) return headRef;
  const base = snapshot.branch?.base;
  return isNonEmptyString(base) ? base : undefined;
}

export type StandaloneDeliveryAnchors = { sourceBranch: string; targetBranch: string; worktreePath: string };

export function standaloneDeliveryBranches(snapshot: WorkflowSnapshot, planId: string): { sourceBranch: string; targetBranch: string } {
  const sourceBranch = deliveryBranchOf(snapshot.branch);
  const targetBranch = snapshot.branch?.target;
  if (!isNonEmptyString(sourceBranch) || !isNonEmptyString(targetBranch)) {
    throw new CoordinationError("coordination.invalid-transition", "Standalone development requires registered delivery and target branches. Inspect workflow and plan registration with mstar status validate.", { plan_id: planId, delivery_branch: sourceBranch, target_branch: targetBranch });
  }
  return { sourceBranch, targetBranch };
}

export function standaloneDeliveryAnchors(snapshot: WorkflowSnapshot, planId: string): StandaloneDeliveryAnchors {
  const row = snapshot.plans.find((candidate) => candidate.id === planId);
  const worktreePath = isPlainObject(row?.metadata) ? row.metadata.worktree_path : undefined;
  const { sourceBranch, targetBranch } = standaloneDeliveryBranches(snapshot, planId);
  if (!isNonEmptyString(worktreePath)) {
    throw new CoordinationError("coordination.invalid-transition", "Standalone development requires registered delivery and target branches and a row worktree. Inspect workflow and plan registration with mstar status validate.", { plan_id: planId, delivery_branch: sourceBranch, target_branch: targetBranch, worktree_path: worktreePath });
  }
  return { sourceBranch, targetBranch, worktreePath };
}

