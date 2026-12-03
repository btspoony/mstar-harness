/** Pure coordinator intent and delivery rules shared by FILE and ACTIVE routes. */
import type { ValidationResult } from "./core.js";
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
} from "./coordination-write.js";
import type { PlanRow } from "./status.js";
import {
  deliveryBranchOf,
  isStandaloneDevelopmentWorkflow,
  isStandaloneReportOnlyWorkflow,
  type WorkflowSnapshot,
} from "./workflow.js";
import { _DEFAULT_PROJECT } from "./project.js";
import { assertSafePathComponent } from "./path.js";

export type CoordinationRole = "coordinator";
export type CoordinationSeat = { role: CoordinationRole; sessionId: string };

export function summarize(violations: readonly { message: string }[]): string {
  return violations.map((violation) => violation.message).join("; ");
}

export function projectBucketOf(row: PlanRow): string {
  const metadata = isPlainObject(row.metadata) ? row.metadata : {};
  if (!isNonEmptyString(metadata.project_id)) return _DEFAULT_PROJECT;
  try {
    assertSafePathComponent(metadata.project_id, "metadata.project_id");
  } catch (error) {
    throw new CoordinationError(
      "coordination.invalid-input",
      "Invalid metadata.project_id: it must be a single safe path component. Correct the plan row's project_id, then retry. Inspect workflow state with mstar status validate.",
      { field: "metadata.project_id", cause: error instanceof Error ? error.message : String(error) },
    );
  }
  return metadata.project_id;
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
const OPERATION_NAMES = Object.keys(IMPLEMENTED_OPERATIONS);
const NON_COMPLETION_OPERATIONS = OPERATION_NAMES.filter((operation) => operation !== "complete");

export const PROGRESS_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  Todo: ["InProgress", "Blocked"],
  InProgress: ["InProgress", "Blocked", "InReview"],
  Blocked: ["Blocked", "InProgress"],
  InReview: ["InReview", "InProgress", "Blocked"],
};

export function allowedOperations(_role: CoordinationRole, row: PlanRow): string[] {
  if (rowStatusOf(row) === "Done") return [];
  return ["InProgress", "InReview"].includes(rowStatusOf(row))
    ? [...OPERATION_NAMES]
    : [...NON_COMPLETION_OPERATIONS];
}

export function assertPlanAddress(_seat: CoordinationSeat, planId: unknown): string {
  if (!isNonEmptyString(planId)) {
    throw new CoordinationError("coordination.invalid-input", "Invalid coordinator intent: provide the explicit planId; inspect registered workflow state with mstar status validate.", { field: "planId" });
  }
  return planId;
}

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
    throw new CoordinationError("coordination.invalid-input", "Invalid Git object id: provide a full lowercase 40- or 64-character hexadecimal value. Inspect workflow state with mstar status validate.", { field: what, actual: value });
  }
  return value;
}

/** One submitted evidence value and the payload field that carried it. */
export type EvidencePathRef = { field: string; path: string };

export type ValidatedCompletionEvidence = {
  source_sha: string | null;
  review_base: string | null;
  review_head: string | null;
  qc_decision: "Approve" | "Approve with residuals";
  qc_reports: string[];
  qc_consolidated: string;
  acceptance_gate: "pm-acceptance";
  acceptance_decision: "pass";
  acceptance_report: string;
  /** Every evidence value with its payload field, so a path refusal can name it. */
  evidence_refs: EvidencePathRef[];
};

export function readCompletionEvidence(value: unknown): ValidatedCompletionEvidence {
  if (!isPlainObject(value)) throw new CoordinationError("coordination.invalid-input", "Invalid completion evidence: provide an evidence object. Inspect workflow state with mstar status validate.");
  if (value.qa !== undefined) {
    // A submission still carrying the retired `qa` member is not completion
    // evidence: it names a seat this system does not have. The refusal points at
    // the member that is accepted so the retry is mechanical. Stored rows are a
    // different question — `validateRowCoordination` still reads their legacy key.
    throw new CoordinationError("coordination.invalid-input", "Completion evidence must carry `acceptance` ({gate, decision, report}), not the retired `qa` member; correct the completion evidence and retry plan complete with the acceptance evidence object.");
  }
  assertExactKeys(value, ["source_sha", "review_base", "review_head", "qc", "acceptance", "evidence_paths"], "completion evidence");
  // The commits are provenance the engine derives from the recorded worktree;
  // a supplied value is verified, never trusted. Every route accepts absence,
  // and a present value still has to be a full object id.
  const sourceSha = value.source_sha === undefined ? null : assertGitObjectId(value.source_sha, "source_sha");
  const reviewBase = value.review_base === undefined ? null : assertGitObjectId(value.review_base, "review_base");
  const reviewHead = value.review_head === undefined ? null : assertGitObjectId(value.review_head, "review_head");
  if (!isPlainObject(value.qc)) throw new CoordinationError("coordination.invalid-input", "Completion evidence must include QC evidence. Inspect workflow state with mstar status validate.");
  assertExactKeys(value.qc, ["decision", "reports", "consolidated"], "completion evidence qc");
  const qc = value.qc;
  if (qc.decision !== "Approve" && qc.decision !== "Approve with residuals") {
    throw new CoordinationError("coordination.invalid-input", "Invalid QC decision: provide Approve or Approve with residuals. Inspect workflow state with mstar status validate.");
  }
  if (!Array.isArray(qc.reports) || qc.reports.length === 0 || !qc.reports.every(isNonEmptyString)) {
    throw new CoordinationError("coordination.invalid-input", "Invalid QC evidence: qc.reports must name at least one report. Inspect workflow state with mstar status validate.");
  }
  if (!isNonEmptyString(qc.consolidated)) throw new CoordinationError("coordination.invalid-input", "Invalid QC evidence: qc.consolidated must name the plan QC decision report. Inspect workflow state with mstar status validate.");
  if (!isPlainObject(value.acceptance)) throw new CoordinationError("coordination.invalid-input", "Invalid completion evidence: provide a PM acceptance report and retry plan complete.");
  assertExactKeys(value.acceptance, ["gate", "decision", "report"], "completion evidence acceptance");
  if (value.acceptance.gate !== "pm-acceptance" || value.acceptance.decision !== "pass" || !isNonEmptyString(value.acceptance.report)) {
    throw new CoordinationError("coordination.invalid-input", "Acceptance evidence requires acceptance.gate pm-acceptance, acceptance.decision pass and a PM acceptance report; correct the completion evidence and retry plan complete.");
  }
  const acceptanceGate = value.acceptance.gate;
  const acceptanceReport = value.acceptance.report;
  const extra = value.evidence_paths === undefined ? [] : value.evidence_paths;
  if (!Array.isArray(extra) || !extra.every(isNonEmptyString)) {
    // A caller with four paths needs to know WHICH entry is not a path, so the
    // refusal names the index. The message cannot also name a command here
    // (Rule #341 class 4: an interpolated message carries no statically provable
    // verb), so the transport's recovery channel names the repair.
    // reachability: manual — the message must name the runtime index of the offending entry, so no statically provable command can live in it; the transport recovery channel names plan show
    const entries: readonly unknown[] = Array.isArray(extra) ? extra : [];
    const index = entries.findIndex((entry) => !isNonEmptyString(entry));
    throw new CoordinationError(
      "coordination.invalid-input",
      index < 0
        ? "Invalid evidence_paths: provide an array of absolute evidence paths. Inspect workflow state with mstar status validate."
        : `Invalid evidence_paths[${index}]: every entry must be a non-empty evidence path.`,
      index < 0 ? {} : { field: `evidence_paths[${index}]`, value: entries[index] },
    );
  }
  const evidenceRefs: EvidencePathRef[] = [
    ...(qc.reports as string[]).map((path, index) => ({ field: `qc.reports[${index}]`, path })),
    { field: "qc.consolidated", path: qc.consolidated },
    { field: "acceptance.report", path: acceptanceReport },
    ...(extra as string[]).map((path, index) => ({ field: `evidence_paths[${index}]`, path })),
  ];
  return {
    source_sha: sourceSha,
    review_base: reviewBase,
    review_head: reviewHead,
    qc_decision: qc.decision as ValidatedCompletionEvidence["qc_decision"],
    qc_reports: [...qc.reports] as string[],
    qc_consolidated: qc.consolidated,
    acceptance_gate: acceptanceGate,
    acceptance_decision: "pass",
    acceptance_report: acceptanceReport,
    evidence_refs: evidenceRefs,
  };
}

export function assertCompletionReviewDecision(
  evidence: ValidatedCompletionEvidence,
  planId: string,
  acceptanceGate: "mandatory" | "pm-acceptance",
): void {
  if (evidence.acceptance_gate !== acceptanceGate) {
    throw new CoordinationError("coordination.invalid-transition", "The plan retains a retired mandatory acceptance gate. Run mstar plan prepare --workflow <workflow-id> --plan <plan-id> --acceptance-gate pm-acceptance for this plan, then retry plan complete with PM acceptance evidence.", { plan_id: planId, required: acceptanceGate });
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

export function missingDecision(input: {
  planId: string;
  what: string;
  component: string;
  field: string;
  source: string;
  message: string;
}): CoordinationError {
  return new CoordinationError("coordination.invalid-input", input.message, {
    plan_id: input.planId,
    path: input.field,
    recoveryFacts: {
      outcome: "unresolved",
      target: { planId: input.planId },
      applied: [],
      unresolved: [{
        component: input.component, path: input.field, code: "coordination.invalid-input",
        sourcesTried: [input.source], currentFacts: [input.message],
        needed: input.message,
        withheldEffect: `${input.what} on plan ${input.planId}`,
        availableWork: ["supply the named facts through the documented operation, then retry", "independent plan operations remain available"],
      }],
      resolvedFrom: [], warnings: [], commitState: "none",
    },
  });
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
    throw deliveryUnresolved("The workflow records no delivery worktree, so the serial merge has no workspace. Record it with `mstar workflow delivery-worktree --workflow <workflow-id> --path <absolute-path>`, then retry the completion.", { plan_id: planId, delivery_worktree: worktreePath });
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

export function standaloneDeliveryAnchors(snapshot: WorkflowSnapshot, planId: string): StandaloneDeliveryAnchors {
  const row = snapshot.plans.find((candidate) => candidate.id === planId);
  const worktreePath = isPlainObject(row?.metadata) ? row.metadata.worktree_path : undefined;
  // The delivery branch, whichever spelling the row carries (see
  // `deliveryBranchOf`): this is the ONE reader of the stored `branch`.
  const sourceBranch = deliveryBranchOf(snapshot.branch);
  const targetBranch = snapshot.branch?.target;
  if (!isNonEmptyString(sourceBranch) || !isNonEmptyString(targetBranch) || !isNonEmptyString(worktreePath)) {
    throw new CoordinationError("coordination.invalid-transition", "Standalone development requires registered delivery and target branches and a row worktree. Inspect workflow and plan registration with mstar status validate.", { plan_id: planId, delivery_branch: sourceBranch, target_branch: targetBranch, worktree_path: worktreePath });
  }
  return { sourceBranch, targetBranch, worktreePath };
}

