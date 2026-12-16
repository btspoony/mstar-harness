/**
 * Shared pure domain contracts, vocabularies, error classes, and stateless
 * helpers lifted from status, workflow, dispatch, project, issue, milestone,
 * store-db, cross-authority-move, and execution modules.
 * see packages/engine/src/kernel/index.ts
 */
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, type Dirent } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { SEVERITY_ORDER, type GateResult, type Severity, type ValidationResult } from "./core.js";
import {
  parseDocumentFrontmatterEntries,
  type FrontmatterEntry,
  type FrontmatterProfile,
} from "./document-frontmatter.js";
import {
  isNonEmptyString,
  isPlainObject,
  type CompletionEvidence,
  type DeliveryResultInput,
  type FindingsCleanupMode,
  type PlanPrepareConfig,
  type PlanProgress,
  type RowValidationRoute,
  type SnapshotCoordination,
} from "./coordination-primitives.js";

export type { FindingsCleanupMode };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function contractViolation(
  severity: Severity,
  code: string,
  message: string,
  fix?: string,
): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

function validateContractNonEmptyString(
  violations: ValidationResult[],
  value: unknown,
  field: string,
  missingCode: string,
  invalidCode: string,
): void {
  if (value === undefined) {
    violations.push(contractViolation("high", missingCode, `missing required field: ${field}`));
  } else if (typeof value !== "string" || value.trim() === "") {
    violations.push(contractViolation("medium", invalidCode, `${field} must be a non-empty string`));
  }
}

function shellQuoteContract(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Stable refusal codes for the SQLite execution and collaboration stores. */
export type StoreErrorCode =
  | "store.runtime-unsupported"
  | "store.not-initialized"
  | "store.already-exists"
  | "store.schema-unsupported"
  | "store.schema-drift"
  | "store.corrupt"
  | "store.busy"
  | "store.upgrade-attestation-missing"
  | "store.upgrade-active-integration-workflow"
  | "store.upgrade-sync-run-open"
  | "store.upgrade-composite-open"
  | "store.upgrade-state-changed"
  | "store.upgrade-staged-record-missing"
  | "store.upgrade-staged-record-malformed"
  | "store.upgrade-staged-record-inconsistent"
  | "store.upgrade-staged-manifest-missing"
  | "execution.direct-write-refused"
  | "execution.consumer-not-ready"
  | "execution.workflow-identity-mismatch"
  | "store.stale-epoch"
  | "store.not-active"
  | "store.corrupt"
  | "store.publication-failed"
  | "store.publication-barrier-failed"
  | "store.created-handle-failed"
  | "store.upgrade-dsh-source-refused"
  | "store.upgrade-dsh-ack-unmatched"
  | "store.upgrade-dsh-failed"
  | "collaboration.not-initialized"
  | "collaboration.not-active"
  | "collaboration.upgrade-required"
  | "collaboration.mode-unavailable"
  | "collaboration.operation-partial"
  | "issue.move-in-progress"
  | "collaboration.move-phase-invalid"
  | "collaboration.move-destination-occupied"
  | "collaboration.unreadable"
  | "collaboration.stale-binding"
  | "collaboration.observation-incomplete"
  | "collaboration.observation-stale"
  | "remote.input-invalid"
  | "remote.scope-mismatch"
  | "remote.denied"
  | "remote.revoked"
  | "remote.unsafe-fidelity"
  | "remote.unavailable"
  | "remote.operation-conflict"
  | "remote.intent-not-found"
  | "remote.dispatch-refused"
  | "remote.effect-pending"
  | "remote.effect-mismatch"
  | "migration.output-exists"
  | "migration.publish-failed"
  | "collaboration.cutover-required"
  | "collaboration.restore-legacy-catalog"
  | "catalog.duplicate"
  | "collaboration.cutover-conflict"
  | "collaboration.cutover-not-quiescent"
  | "collaboration.cutover-unconfirmed"
  | "collaboration.backup-incomplete"
  | "store.attestation-invalid";

/** Typed refusal with an actionable, stable code and optional machine facts. */
export class StoreError extends Error {
  readonly code: StoreErrorCode;
  details?: Record<string, unknown>;

  constructor(code: StoreErrorCode, message: string, details?: Record<string, unknown>) {
    super(`[${code}] ${message}`);
    this.name = "StoreError";
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/** Minimal structural view of the synchronous SQLite driver used by the store. */
export interface StoreDb {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
  close(): void;
}

/** Selected harness directory and optional caller checkout root. */
export type StoreContext = {
  harnessDir: string;
  checkoutRoot?: string;
};

export type ExecutionAuthorityState = "legacy" | "staged" | "active";

/** The `execution_meta` singleton (id = 1) as read from a migrated store. */
export type ExecutionMeta = {
  protocolVersion: number;
  authorityState: ExecutionAuthorityState;
  revision: number;
  rootUpdatedAt: string;
  manifestId: string | null;
  activatedAt: string | null;
};

/** Current UTC timestamp in RFC 3339 format. */
export function nowRfc3339(): string {
  return new Date().toISOString();
}

/** Stable refusal codes of the execution authority. */
export type ExecutionErrorCode =
  | "execution.not-active"
  | "execution.not-empty"
  | "execution.reentrant"
  | "execution.token-invalid"
  | "execution.token-kind"
  | "execution.scope-mismatch"
  | "execution.stale-token"
  | "execution.session-unavailable"
  | "execution.canonical-value"
  | "execution.operation-conflict"
  | "execution.lease-held"
  | "execution.partial-effect"
  | "execution.migration-conflict"
  | "execution.adoption-refused"
  | "execution.header-revision-conflict"
  | "execution.plan-target-conflict"
  | "execution.adoption-invalid"
  | "execution.delivery-declaration-required"
  | "execution.workflow-skip-unmatched"
  | "execution.compass-skip-unmatched"
  | "execution.composite-not-found"
  | "execution.composite-not-abandonable"
  | "collaboration.unreadable"
  | "workflow.reopen-completed"
  | "workflow.reopen-not-terminal"
  | "workflow.reopen-retired-anchor"
  | "workflow.discard-not-terminal"
  | "workflow.discard-promotion-missing"
  | "workflow.discard-composite-open"
  | "workflow.discard-unknown"
  | "workflow.evidence-terminal-refused"
  | "collaboration.operation-partial"
  | "store.not-active"
  | "store.corrupt"
  | "store.stale-epoch"
  | "store.upgrade-active-integration-workflow";

/** Typed execution-authority refusal with stable code and machine details. */
export class ExecutionError extends Error {
  readonly code: ExecutionErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ExecutionErrorCode, message: string, details?: Record<string, unknown>) {
    super(`[${code}] ${message}`);
    this.name = "ExecutionError";
    this.code = code;
    this.details = details;
  }
}

/** Versioned coordinator-owned execution records. */
export type ExecutionKind = "root" | "workflow" | "plan" | "session" | "integration-lease" | "input";
export type ExecutionToken = string & { readonly __executionToken: unique symbol };
export type ExecutionSessionRef = {
  storeId: string;
  epoch: number;
  workflowId: string;
  role: "coordinator";
  sessionId: string;
};

/** Trusted caller identity passed to execution domain verbs. */
export type ExecutionCaller = {
  sessionId: string;
  role: "coordinator";
  workflowId: string;
  /**
   * Where the identity was acquired. It is attribution, never authorization, and
   * is never part of a request hash: a discard records it as the disposed
   * caller's attestation host because `execution_sessions` stores no host column.
   * see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair
   */
  source?: "host" | "local";
};

/** Domain call context: addressed store plus trusted caller. */
export type ExecutionContext = StoreContext & { caller: ExecutionCaller };

/** Per-call envelope of one execution domain mutation. */
export type ExecutionMutation = {
  operationId: string;
  session: ExecutionSessionRef;
  expected: ExecutionToken;
};

/** Owned execution transaction handle plus store identity. */
export type ExecutionTransaction = {
  db: StoreDb;
  storeId: string;
  epoch: number;
  execution: ExecutionMeta;
};

/** Snapshot file name inside the legacy `workflows/<id>/` document. */
export const WORKFLOW_SNAPSHOT_FILE = "snapshot.json";

/** Lifecycle status enum. */
export const WORKFLOW_LIFECYCLE_STATUSES = ["running", "paused", "completed", "failed", "stopped"] as const;

/** Terminal statuses: snapshot must carry `ended_at` and no dangling leases. */
export const WORKFLOW_TERMINAL_STATUSES = ["completed", "failed", "stopped"] as const;

/** Lifecycle type enum. */
export const WORKFLOW_LIFECYCLE_TYPES = ["plan", "iteration"] as const;

/** Delivery kinds declared at registration. */
export const WORKFLOW_DELIVERY_KINDS = ["development", "verification/report-only"] as const;
export type WorkflowDeliveryKind = (typeof WORKFLOW_DELIVERY_KINDS)[number];

/** Compound disposition outcomes. */
export const WORKFLOW_COMPOUND_OUTCOMES = ["created", "updated", "skipped"] as const;
export type WorkflowCompoundOutcome = (typeof WORKFLOW_COMPOUND_OUTCOMES)[number];

/**
 * The operation a recorded checkout serves. Named rather than free text so a
 * cleanup reader can decide eligibility by purpose, never by prose.
 */
export const WORKFLOW_OPERATION_CHECKOUT_PURPOSES = ["review", "review-fix", "propagation", "validation"] as const;
export type WorkflowOperationCheckoutPurpose = (typeof WORKFLOW_OPERATION_CHECKOUT_PURPOSES)[number];

/**
 * Disposition of one recorded operation checkout: `active` while an operation
 * may still be using it, `released` once its coordinator attests that every
 * user of that operation stopped.
 */
export const WORKFLOW_OPERATION_CHECKOUT_STATES = ["active", "released"] as const;
export type WorkflowOperationCheckoutState = (typeof WORKFLOW_OPERATION_CHECKOUT_STATES)[number];

/** One close-delta delivery advance: base commit, result commit, and layer ref. */
export type WorkflowDeliveryCloseInput = { base_sha: string; result_sha: string; layer_ref: string };

/**
 * The accepted delivery result a first close delta preserved: the pre-delta
 * delivery head. Later close deltas never overwrite it, so the terminal close
 * proves the accepted snapshot rather than the latest successor.
 */
export type WorkflowAcceptedFloor = { head_ref: string; head_sha: string };

/**
 * Provenance of the latest accepted-snapshot rewrite: the accepted snapshot it
 * replaced, whether that snapshot was a preserved floor, and the operation
 * that recorded the rewrite. Every acceptance stays durable in
 * `execution_operations`; this block records the latest replacement.
 */
export type WorkflowDeliverySnapshotRewrite = {
  previous_head_ref: string | null;
  previous_head_sha: string;
  previous_floor: boolean;
  reason: string;
  operation_id: string;
};

/**
 * Delivery evidence recorded on a workflow snapshot.
 *
 * `merge` records the provider commit(s) the delivery landed as: one `commit`
 * when a single squash carries the whole delivery, or `commits` in landing
 * order when it took several (a squash, then a fix-forward squash on the same
 * delivery branch), where only the last recorded commit must carry the
 * delivery's changed paths.
 */
export type WorkflowDeliveryEvidence = {
  head_ref?: string;
  base_sha?: string;
  head_sha?: string;
  accepted_floor?: WorkflowAcceptedFloor;
  snapshot_rewrite?: WorkflowDeliverySnapshotRewrite;
  delivery_close?: WorkflowDeliveryCloseInput;
  compound?: { outcome: WorkflowCompoundOutcome; reason?: string };
  merge?: { commit?: string; commits?: string[] };
};

/**
 * One recorded operation checkout: the physical ownership this workflow
 * asserts over one linked checkout, plus the Git identity last observed there.
 * `head`/`branch` are observed facts, never caller claims, so a later reader
 * can compare what it finds with what was recorded. `released` records the
 * coordinator's assertion that the operation stopped - it proves no process
 * death, cleanliness or merge, so a reclaiming reader still re-reads the
 * checkout.
 */
export type WorkflowOperationCheckout = {
  path: string;
  purpose: WorkflowOperationCheckoutPurpose;
  state: WorkflowOperationCheckoutState;
  head: string;
  branch: string | null;
  reason: string;
  recorded_at: string;
  released_at?: string;
};

export type WorkflowLifecycleStatus = (typeof WORKFLOW_LIFECYCLE_STATUSES)[number];
export type WorkflowLifecycleType = (typeof WORKFLOW_LIFECYCLE_TYPES)[number];

/** First-class lifecycle execution policy. */
export type WorkflowExecutionPolicy = {
  plan_parallelism?: unknown;
  worktree_mode?: unknown;
  push_policy?: unknown;
  /** see skills/mstar-roles/references/project-manager/pr-delivery.md — the iteration's authored merge authorization policy. */
  pr_merge_policy?: unknown;
};

/** The branch anchors of one lifecycle (`type: plan` and `type: iteration`). */
export type WorkflowBranchAnchors = {
  base?: string;
  work?: string;
  source?: string;
  target?: string;
};

/** Resolve the delivery branch recorded by a `branch` object (`work` or legacy `source`). */
export function deliveryBranchOf(branch: unknown): string | undefined {
  if (!isPlainObject(branch)) return undefined;
  if (isNonEmptyString(branch.work)) return branch.work;
  return isNonEmptyString(branch.source) ? branch.source : undefined;
}

export const PREPARE_PHASE = "phase-1-prepare";
export const EXECUTE_PHASE = "phase-2-execute";
export const CLOSE_PHASE = "phase-3-close";

/** Legacy control-worktree path violation code. */
export const LEGACY_WORKTREE_PATH_CODE = "workflow.snapshot.legacy-control-worktree-path";

/** Snapshot top-level `integration_merge_lease`. */
export type IntegrationMergeLease = {
  holder: string;
  claimed_at: string;
  plan_id: string;
  source_branch: string;
  target_branch: string;
  session_label?: string;
  [key: string]: unknown;
};

const LEASE_DATE_PART = String.raw`\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])`;
const LEASE_RFC3339_Z_RE = new RegExp(String.raw`^${LEASE_DATE_PART}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$`);
const LEASE_DATE_ONLY_RE = new RegExp(String.raw`^${LEASE_DATE_PART}$`);

/** Validate one snapshot top-level `integration_merge_lease` object. */
export function validateIntegrationMergeLease(lease: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!isPlainObject(lease)) {
    return {
      ok: false,
      violations: [
        contractViolation(
          "high",
          "lease.merge-lease.invalid",
          "integration_merge_lease must be an object \u2014 absent means unclaimed; null and tombstone objects are invalid; writers delete the key on release",
        ),
      ],
    };
  }
  validateContractNonEmptyString(
    violations,
    lease.holder,
    "holder",
    "lease.merge-lease.missing-holder",
    "lease.merge-lease.invalid-holder",
  );
  if (lease.claimed_at === undefined) {
    violations.push(contractViolation("high", "lease.merge-lease.missing-claimed-at", "missing required field: claimed_at"));
  } else if (
    typeof lease.claimed_at !== "string" ||
    !(LEASE_RFC3339_Z_RE.test(lease.claimed_at) || LEASE_DATE_ONLY_RE.test(lease.claimed_at))
  ) {
    violations.push(
      contractViolation(
        "medium",
        "lease.merge-lease.invalid-claimed-at",
        "claimed_at must be an RFC 3339 UTC timestamp with explicit Z (e.g. 2026-07-22T04:00:00Z) or a YYYY-MM-DD date",
      ),
    );
  }
  validateContractNonEmptyString(violations, lease.plan_id, "plan_id", "lease.merge-lease.missing-plan-id", "lease.merge-lease.invalid-plan-id");
  validateContractNonEmptyString(
    violations,
    lease.source_branch,
    "source_branch",
    "lease.merge-lease.missing-source-branch",
    "lease.merge-lease.invalid-source-branch",
  );
  validateContractNonEmptyString(
    violations,
    lease.target_branch,
    "target_branch",
    "lease.merge-lease.missing-target-branch",
    "lease.merge-lease.invalid-target-branch",
  );
  if (lease.session_label !== undefined && typeof lease.session_label !== "string") {
    violations.push(
      contractViolation(
        "medium",
        "lease.merge-lease.invalid-session-label",
        "session_label must be a string (display only \u2014 never used for ownership comparison)",
      ),
    );
  }
  return { ok: violations.length === 0, violations };
}

/** Loose shape of a parsed status.json document. */
export type StatusDoc = {
  version?: unknown;
  updated_at?: unknown;
  plans?: unknown;
  residual_findings?: unknown;
  metadata?: unknown;
  [key: string]: unknown;
};

/** v2 root status document (`version`, `updated_at`, `workflows[]`). */
export type StatusV2Doc = {
  version: 2;
  updated_at: string;
  workflows: WorkflowEntry[];
};

/** One active lifecycle entry of the v2 root `workflows[]` list. */
export type WorkflowEntry = {
  id: string;
  type: WorkflowLifecycleType;
  started_at: string;
  dir: string;
};

/** Residual entry as parsed from status.json. */
export type ResidualEntry = {
  id?: unknown;
  title?: unknown;
  severity?: unknown;
  source?: unknown;
  scope?: unknown;
  decision?: unknown;
  owner?: unknown;
  target?: unknown;
  tracking?: unknown;
  detail_doc?: unknown;
  lifecycle?: unknown;
  closed_at?: unknown;
  closure_note?: unknown;
  closure_evidence?: unknown;
  superseded_by?: unknown;
  [key: string]: unknown;
};

/** Plan row as parsed from status.json. */
export type PlanRow = {
  id?: unknown;
  plan_id?: unknown;
  title?: unknown;
  file?: unknown;
  status?: unknown;
  metadata?: unknown;
  [key: string]: unknown;
};

/** Workflow snapshot schema shared across execution, status, and workflow validators. */
export type WorkflowSnapshot = {
  schema_version: 1;
  id: string;
  type: WorkflowLifecycleType;
  status: WorkflowLifecycleStatus;
  started_at: string;
  ended_at?: string;
  updated_at: string;
  phase?: string;
  plans: PlanRow[];
  execution_policy?: WorkflowExecutionPolicy;
  integration_merge_lease?: IntegrationMergeLease;
  branch?: WorkflowBranchAnchors;
  delivery_worktree_path?: string;
  operation_checkouts?: WorkflowOperationCheckout[];
  legacy_metadata?: Record<string, unknown>;
  compass_ref?: string;
  coordination?: SnapshotCoordination;
  delivery_kind?: WorkflowDeliveryKind;
  project?: string;
  projects?: string[];
  completion_policy?: string;
  delivery?: WorkflowDeliveryEvidence;
};

/** True exactly for a single-row standalone development plan workflow. */
export function isStandaloneDevelopmentWorkflow(snapshot: WorkflowSnapshot): boolean {
  return (
    snapshot.type === "plan" &&
    snapshot.delivery_kind === "development" &&
    Array.isArray(snapshot.plans) &&
    snapshot.plans.length === 1
  );
}

/** True exactly for a single-row verification/report-only plan workflow. */
export function isStandaloneReportOnlyWorkflow(snapshot: WorkflowSnapshot): boolean {
  return (
    snapshot.type === "plan" &&
    snapshot.delivery_kind === "verification/report-only" &&
    Array.isArray(snapshot.plans) &&
    snapshot.plans.length === 1
  );
}

/** Classify row coordination validation: standalone delivery vs integration delivery. */
export function rowValidationRoute(snapshot: WorkflowSnapshot, row: PlanRow): RowValidationRoute {
  if (isStandaloneDevelopmentWorkflow(snapshot) && snapshot.plans[0]?.id === row.id) {
    return "standalone-development";
  }
  if (isStandaloneReportOnlyWorkflow(snapshot) && snapshot.plans[0]?.id === row.id) {
    return "standalone-report-only";
  }
  return "integration";
}

/** Stable JSON for change detection (sorted keys, recursive). */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

/** Derived phase label for a workflow snapshot lacking an explicit `phase`. */
export type LifecyclePhaseDerivation = Readonly<{
  phase: string | undefined;
  facts: readonly string[];
}>;

/** Derive the factual lifecycle phase for a snapshot that declares no `phase`. */
export function deriveLifecyclePhase(snapshot: WorkflowSnapshot): LifecyclePhaseDerivation {
  const facts: string[] = [`type=${snapshot.type}`, `status=${snapshot.status}`];
  if (snapshot.type !== "iteration" || snapshot.status !== "running") {
    return { phase: undefined, facts };
  }
  const ownership: string[] = [];
  if (snapshot.integration_merge_lease !== undefined) ownership.push("workflow integration_merge_lease");
  const rows = Array.isArray(snapshot.plans) ? snapshot.plans : [];
  for (const row of rows) {
    const planId = typeof row.id === "string" && row.id !== "" ? row.id : "(unnamed row)";
    if (row.status !== undefined && row.status !== "Todo") ownership.push(`plan ${planId} status=${String(row.status)}`);
    if (row.progress !== undefined && row.progress !== 0) ownership.push(`plan ${planId} progress=${String(row.progress)}`);
    if (isPlainObject(row.coordination) && row.coordination.progress !== undefined) ownership.push(`plan ${planId} progress`);
  }
  if (ownership.length === 0) {
    return { phase: PREPARE_PHASE, facts: [...facts, `plans=${rows.length}`, "every row Todo", "no execution ownership"] };
  }
  const allDone = rows.length > 0 && rows.every((row) => row.status === "Done");
  return { phase: allDone ? CLOSE_PHASE : EXECUTE_PHASE, facts: [...facts, ...ownership] };
}

/** Delivery-registration inputs every producer declares. */
export type DeliveryRegistrationEvidence = {
  branchWork?: string;
  branchTarget?: string;
  completionPolicy?: string;
};

/** Per-kind registration-evidence coherence check. */
export function assertDeliveryRegistrationCoherence(
  kind: WorkflowDeliveryKind,
  evidence: DeliveryRegistrationEvidence,
  what: string,
): void {
  if (kind === "development" && (!isNonEmptyString(evidence.branchWork) || !isNonEmptyString(evidence.branchTarget))) {
    throw new Error(
      `${what}: a development workflow requires its delivery branch and its target branch (--branch-work/--branch-target) \u2014 missing branch fields are incomplete registration, not an exempt workflow (contract \u00a71/\u00a74a)`,
    );
  }
  if (kind === "verification/report-only" && !isNonEmptyString(evidence.completionPolicy)) {
    throw new Error(
      `${what}: a verification/report-only workflow requires the completion policy (--completion-policy) naming the evidence that completes it (contract \u00a71)`,
    );
  }
  for (const [field, value] of Object.entries({
    branchWork: evidence.branchWork,
    branchTarget: evidence.branchTarget,
    completionPolicy: evidence.completionPolicy,
  })) {
    if (value !== undefined && !isNonEmptyString(value)) {
      throw new Error(`${what}: ${field} must be a non-empty string when given`);
    }
  }
}

/** Every plan id a `plans[]` row can be addressed by (`id`, else legacy `plan_id`). */
export function rowPlanIds(row: unknown): string[] {
  if (!isPlainObject(row)) return [];
  const ids: string[] = [];
  for (const value of [row.id, row.plan_id]) {
    if (isNonEmptyString(value)) ids.push(value);
  }
  return [...new Set(ids)];
}

/** The canonical single plan id of a row — `id`, else legacy `plan_id`. */
export function rowPlanId(row: unknown): string | undefined {
  return rowPlanIds(row)[0];
}

const PLAN_STATUSES = ["Todo", "InProgress", "InReview", "Blocked", "Done"] as const;
const RESIDUAL_DECISIONS = ["defer", "accept", "risk-accepted"] as const;

/** Normalize a residual `severity` value (`warning` -> `low`, `null`/empty -> `medium`). */
export function normalizeSeverity(value: unknown): unknown {
  if (value === "warning") return "low";
  if (value === null || value === "") return "medium";
  return value;
}

/** True when a residual entry's effective lifecycle is open. */
export function isOpenResidual(entry: Record<string, unknown>): boolean {
  const lifecycle = entry.lifecycle;
  const effective = lifecycle === false || lifecycle === null || lifecycle === undefined ? "open" : lifecycle;
  return effective === "open";
}

/** Validate one `plans[]` row. */
export function validatePlanRow(row: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!isPlainObject(row)) {
    return { ok: false, violations: [contractViolation("high", "status.plan-row.invalid", "plan row must be an object")] };
  }
  const { id, plan_id: planId, title, file, status, metadata } = row;

  if (id === undefined && planId === undefined) {
    violations.push(contractViolation("high", "status.plan-row.missing-id", "missing required field: id (or legacy plan_id)"));
  } else {
    if (id !== undefined) {
      validateContractNonEmptyString(violations, id, "id", "status.plan-row.missing-id", "status.plan-row.invalid-id");
    }
    if (planId !== undefined) {
      validateContractNonEmptyString(
        violations,
        planId,
        "plan_id",
        "status.plan-row.missing-plan-id",
        "status.plan-row.invalid-plan-id",
      );
    }
    if (id !== undefined && planId !== undefined && id !== planId) {
      violations.push(
        contractViolation(
          "medium",
          "status.plan-row.dual-id",
          "row has both id and plan_id with different values \u2014 write one canonical key (prefer id)",
        ),
      );
    }
  }

  validateContractNonEmptyString(violations, title, "title", "status.plan-row.missing-title", "status.plan-row.invalid-title");
  validateContractNonEmptyString(violations, file, "file", "status.plan-row.missing-file", "status.plan-row.invalid-file");

  if (status === undefined) {
    violations.push(contractViolation("high", "status.plan-row.missing-status", "missing required field: status"));
  } else if (typeof status !== "string" || !(PLAN_STATUSES as readonly string[]).includes(status)) {
    violations.push(
      contractViolation(
        "medium",
        "status.plan-row.invalid-status",
        `status must be one of ${PLAN_STATUSES.join(" | ")} \u2014 got ${JSON.stringify(status)}`,
      ),
    );
  }

  if (metadata !== undefined && !isPlainObject(metadata)) {
    violations.push(contractViolation("medium", "status.plan-row.invalid-metadata", "metadata must be an object"));
  }

  return { ok: violations.length === 0, violations };
}

function isHarnessRelativePath(dir: string): boolean {
  if (dir.startsWith("/") || dir.startsWith("\\")) return false;
  if (/^[A-Za-z]:[\\/]/.test(dir)) return false;
  return !dir.split(/[\\/]+/).includes("..");
}

/** Validate one v2 root `workflows[]` entry. */
export function validateWorkflowEntry(entry: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!isPlainObject(entry)) {
    return {
      ok: false,
      violations: [contractViolation("high", "status.workflow.invalid", "workflow entry must be an object")],
    };
  }

  validateContractNonEmptyString(violations, entry.id, "id", "status.workflow.missing-id", "status.workflow.invalid-id");

  if (entry.type === undefined) {
    violations.push(contractViolation("high", "status.workflow.missing-type", "missing required field: type"));
  } else if (typeof entry.type !== "string" || !(WORKFLOW_LIFECYCLE_TYPES as readonly string[]).includes(entry.type)) {
    violations.push(
      contractViolation(
        "medium",
        "status.workflow.invalid-type",
        `type must be one of ${WORKFLOW_LIFECYCLE_TYPES.join(" | ")} \u2014 got ${JSON.stringify(entry.type)}`,
      ),
    );
  }

  validateContractNonEmptyString(
    violations,
    entry.started_at,
    "started_at",
    "status.workflow.missing-started-at",
    "status.workflow.invalid-started-at",
  );

  if (entry.dir === undefined) {
    violations.push(contractViolation("high", "status.workflow.missing-dir", "missing required field: dir"));
  } else if (typeof entry.dir !== "string" || entry.dir.trim() === "") {
    violations.push(contractViolation("medium", "status.workflow.invalid-dir", "dir must be a non-empty string"));
  } else if (!isHarnessRelativePath(entry.dir)) {
    violations.push(
      contractViolation(
        "medium",
        "status.workflow.invalid-dir",
        `dir must be a harness-relative path (no absolute paths, no ".." segments) \u2014 got ${JSON.stringify(entry.dir)}`,
      ),
    );
  }

  return { ok: violations.length === 0, violations };
}

/** Parsed Assignment header fields relevant to dispatch validation. */
export type AssignmentFields = {
  executeAs?: string;
  delegation?: string;
  taskCategory?: string;
  workingBranches?: string[];
  worktreePaths?: string[];
  executionMode?: string;
  workingBranch?: string;
  worktreePath?: string;
  writeDomain?: string;
  controlWritePaths?: string[];
  branchPolicy?: string;
  budget?: string;
  returnShape?: string;
  taskBudget?: string;
  planId?: string;
  delegationReasons?: string[];
  delegationReason?: string;
  delegationIsolated?: string;
  delegationUnit?: string;
  reviewRisks?: string[];
  reviewHandoffs?: string[];
};

/** Parsed branch forms of an Assignment. */
export type AssignmentBranchForms = {
  workingBranch?: string;
  workingBranches?: string[];
  createForm?: { branch: string; base: string };
  directOn?: { branch: string; reason: string };
  malformedCreate?: string;
  malformedDirectOn?: string;
};

/** Review seats whose dispatch must declare the round-bounding fields. */
export const REVIEW_SEAT_ROLES: readonly string[] = [
  "qc-specialist",
  "qc-specialist-2",
  "qc-specialist-3",
  "code-reviewer",
];

/** Body-label spellings of `Budget (review / QC seats)` / `Budget`. */
export const BUDGET_LABELS: readonly string[] = ["Budget (review / QC seats)", "Budget"];

/** Body-label spellings of `Return shape (review / QC seats)` / `Return shape`. */
export const RETURN_SHAPE_LABELS: readonly string[] = ["Return shape (review / QC seats)", "Return shape"];

/** True when `rawCategory` names an audit category (tolerates suffix, rejects longer word). */
export function isAuditTaskCategory(rawCategory: string): boolean {
  const category = rawCategory.replace(/^[*_`"'\s]+/, "").toLowerCase();
  return /^audit(?![A-Za-z0-9])/.test(category);
}

/** True when `rawCategory` names an evidence-collection round. */
export function isEvidenceCollectionTaskCategory(rawCategory: string): boolean {
  const category = rawCategory.replace(/^[*_`"'\s]+/, "").toLowerCase();
  return /^evidence-collection(?![A-Za-z0-9])/.test(category);
}

/** Normalize an `execute_as` role token (strip leading `@`, lowercase, first whitespace token). */
export function normalizeAssignmentRole(rawRole: string): string {
  return rawRole.trim().replace(/^@/, "").toLowerCase().split(/\s+/)[0] ?? "";
}

/** Shared review/audit round classification used by dispatch and document-schema. */
export function classifyReviewOrAuditRound(rawRole: string, rawCategory: string): {
  role: string;
  reviewSeat: boolean;
  auditRound: boolean;
  roundBounded: boolean;
} {
  const role = normalizeAssignmentRole(rawRole);
  const reviewSeat = REVIEW_SEAT_ROLES.includes(role);
  const auditRound = isAuditTaskCategory(rawCategory);
  return {
    role,
    reviewSeat,
    auditRound,
    roundBounded: reviewSeat || auditRound,
  };
}

export function isReadOnlyAssignmentRole(roleId: string): boolean {
  const role = roleId.trim().toLowerCase();
  return role === "scout" || role === "explore" || role === "verifier";
}

/** Where the `enforcement` flag was declared. */
export type EnforcementSource = "assignment" | "compass" | "mstarc" | "none";

/** Parsed hard-enforcement flag. */
export type EnforcementFlag = {
  hard: boolean;
  source: EnforcementSource;
};

function safeEntries(frontmatter: string, profile: FrontmatterProfile): Map<string, FrontmatterEntry> | null {
  try {
    return parseDocumentFrontmatterEntries(frontmatter, "frontmatter", profile);
  } catch {
    return null;
  }
}

function scalarOf(entry: FrontmatterEntry | undefined): string | undefined {
  if (entry === undefined) return undefined;
  const { value, rawText } = entry;
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return rawText.trim();
  return undefined;
}

/** Parse the `enforcement: hard` flag from an already-extracted frontmatter block. */
export function parseEnforcementFlagFromFrontmatter(
  frontmatter: string | Map<string, FrontmatterEntry> | null,
  profile: FrontmatterProfile = "document",
): EnforcementFlag {
  const entries = typeof frontmatter === "string" ? safeEntries(frontmatter, profile) : frontmatter;
  if (entries === null) return { hard: false, source: "none" };
  const entry = entries.get("enforcement");
  if (entry === undefined) return { hard: false, source: "none" };
  const value = scalarOf(entry) ?? "";
  const source: EnforcementSource =
    entries.has("execute_as") || entries.has("delegation") || entries.has("task_category") ? "assignment" : "compass";
  return { hard: value.toLowerCase() === "hard", source };
}

/** Issue domain error codes. */
export type IssueErrorCode =
  | "issue.not-found"
  | "issue.ambiguous-identity"
  | "issue.occurrence-conflict"
  | "issue.scope-refused"
  | "issue.revision-conflict"
  | "issue.invalid-disposition"
  | "issue.invalid-operation-id"
  | "issue.invalid-payload"
  | "milestone.schema-outdated"
  | "issue.schema-outdated"
  | "milestone.project-mismatch"
  | "milestone.invalid-input"
  | "milestone.not-found"
  | "milestone.revision-conflict"
  | "milestone.terminal"
  | "store.not-active"
  | "store.corrupt"
  | "store.operation-conflict";

/** Typed issue-domain refusal. */
export class IssueError extends Error {
  readonly code: IssueErrorCode;
  details: Record<string, unknown> = {};

  constructor(code: IssueErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "IssueError";
    this.code = code;
  }
}

export const ISSUE_KINDS = ["bug", "risk", "improvement", "request", "decision", "review-obligation"] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

export const ISSUE_SEVERITIES = ["critical", "high", "medium", "low", "nit"] as const;

export const TERMINAL_DISPOSITIONS = ["resolved", "waived", "duplicate", "superseded", "obsolete"] as const;
export type TerminalDisposition = (typeof TERMINAL_DISPOSITIONS)[number];

export const ISSUE_DISPOSITIONS = ["open", ...TERMINAL_DISPOSITIONS] as const;
export type Disposition = (typeof ISSUE_DISPOSITIONS)[number];

export const ISSUE_RELATIONS = ["related", "blocks", "duplicate-of", "superseded-by"] as const;
export type IssueRelationKind = (typeof ISSUE_RELATIONS)[number];

export const ISSUE_PROVENANCE_KINDS = ["plan", "iteration", "pr", "report"] as const;
export type IssueProvenanceKind = (typeof ISSUE_PROVENANCE_KINDS)[number];

/** Canonical `IssueRef` format (`mstar:issue:<lowercase uuid>`). */
export const ISSUE_REF_PATTERN = /^mstar:issue:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type IssueRef = string;

/** Scope addressed by a collaboration read or observation. */
export type CollaborationScope = Readonly<{
  kind: "repository" | "project" | "plan" | "milestone" | "query";
  key: string;
}>;

/** One selected project's provider scope and completeness evidence. */
export type CollaborationProviderScope = Readonly<{
  projectId: string;
  scope: Readonly<{ provider: "linear"; workspaceId: string; teamId: string; projectId: string }>;
  completeness: "complete" | "partial" | "unavailable";
  asOf: string | null;
  revision: number;
}>;

/** Validate one residual entry against the register/status schema. */
export function validateResidual(entry: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!isPlainObject(entry)) {
    return { ok: false, violations: [contractViolation("high", "status.residual.invalid", "residual entry must be an object")] };
  }
  const { id, title, severity, source, scope, decision, owner, target, tracking, detail_doc, lifecycle, closed_at } = entry;

  validateContractNonEmptyString(violations, id, "id", "status.residual.missing-id", "status.residual.invalid-id");
  validateContractNonEmptyString(violations, title, "title", "status.residual.missing-title", "status.residual.invalid-title");
  validateContractNonEmptyString(violations, source, "source", "status.residual.missing-source", "status.residual.invalid-source");
  validateContractNonEmptyString(violations, scope, "scope", "status.residual.missing-scope", "status.residual.invalid-scope");
  validateContractNonEmptyString(violations, owner, "owner", "status.residual.missing-owner", "status.residual.invalid-owner");

  if (severity === undefined) {
    violations.push(contractViolation("high", "status.residual.missing-severity", "missing required field: severity"));
  } else if (typeof severity !== "string" || (!(SEVERITY_ORDER as readonly string[]).includes(severity) && severity !== "warning")) {
    violations.push(
      contractViolation(
        "medium",
        "status.residual.invalid-severity",
        `severity must be one of ${SEVERITY_ORDER.join(" | ")} \u2014 got ${JSON.stringify(severity)}`,
      ),
    );
  } else if (severity === "warning") {
    violations.push(
      contractViolation(
        "low",
        "status.residual.legacy-warning",
        `severity "warning" is legacy \u2014 forbidden on new entries; read paths normalize it to "low"`,
        'use "low" (normalizeSeverity maps \'warning\' \u2192 \'low\')',
      ),
    );
  }

  if (decision === undefined) {
    violations.push(contractViolation("high", "status.residual.missing-decision", "missing required field: decision"));
  } else if (typeof decision !== "string" || !(RESIDUAL_DECISIONS as readonly string[]).includes(decision)) {
    violations.push(
      contractViolation(
        "medium",
        "status.residual.invalid-decision",
        `decision must be one of ${RESIDUAL_DECISIONS.join(" | ")} \u2014 got ${JSON.stringify(decision)}`,
      ),
    );
  }

  if (target === undefined) {
    violations.push(contractViolation("high", "status.residual.missing-target", "missing required field: target"));
  } else if (typeof target !== "string" && target !== null) {
    violations.push(contractViolation("medium", "status.residual.invalid-target", "target must be a string or null"));
  }

  if (tracking === undefined) {
    violations.push(contractViolation("high", "status.residual.missing-tracking", "missing required field: tracking"));
  } else if (typeof tracking !== "string" && tracking !== null) {
    violations.push(contractViolation("medium", "status.residual.invalid-tracking", "tracking must be a string or null"));
  }

  if (detail_doc !== undefined && typeof detail_doc !== "string" && detail_doc !== null) {
    violations.push(contractViolation("medium", "status.residual.invalid-detail-doc", "detail_doc must be a string or null"));
  }

  if (closed_at !== undefined && (typeof closed_at !== "string" || !DATE_RE.test(closed_at))) {
    violations.push(contractViolation("medium", "status.residual.invalid-closed-at", "closed_at must be YYYY-MM-DD"));
  }

  if (lifecycle !== undefined) {
    if (typeof lifecycle !== "string" || !(ISSUE_DISPOSITIONS as readonly string[]).includes(lifecycle)) {
      violations.push(
        contractViolation(
          "medium",
          "status.residual.invalid-lifecycle",
          `lifecycle must be one of ${ISSUE_DISPOSITIONS.join(" | ")} \u2014 got ${JSON.stringify(lifecycle)}`,
        ),
      );
    } else if (lifecycle !== "open") {
      if (closed_at === undefined) {
        violations.push(
          contractViolation(
            "high",
            "status.residual.closed-missing-closed-at",
            `lifecycle "${lifecycle}" requires closed_at (YYYY-MM-DD)`,
            'set closed_at (e.g. "2026-08-08")',
          ),
        );
      }
      if (entry.closure_note === undefined) {
        violations.push(
          contractViolation(
            "medium",
            "status.residual.closed-missing-closure-note",
            `lifecycle "${lifecycle}" requires closure_note (what changed; how verified)`,
            "add closure_note explaining the close",
          ),
        );
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

export type MutationContext = {
  operationId: string;
  actor: string;
  expectedRevision?: number;
};

export type CaptureInput = {
  projectId: string;
  title: string;
  kind: IssueKind;
  severity: Severity;
  impact: string;
  acceptance: string;
  owner?: string;
  sourceIdentity: string;
  rootCauseKey: string;
  acceptanceKey: string;
  occurrenceKey: string;
  sourceKind: string;
  location: string;
  observedBehavior: string;
  evidence: string[];
  discoveredAt: string;
};

export type OccurrenceInput = {
  sourceIdentity: string;
  rootCauseKey: string;
  acceptanceKey: string;
  occurrenceKey: string;
  sourceKind: string;
  location: string;
  observedBehavior: string;
  evidence: string[];
  discoveredAt: string;
};

export type MilestoneAssignment = {
  projectId: string;
  milestoneId: string | null;
  reason: string;
};

export type IssueTriage = {
  kind?: IssueKind;
  severity?: Severity;
  title?: string;
  impact?: string;
  acceptance?: string;
  owner?: string | null;
  reason: string;
};

export type ClosureEvidence = {
  reason: string;
  scope?: string;
  references?: string[];
  canonicalIssueId?: string | null;
  alignmentRef?: string;
};

export type IssueReopen = { reason: string };

export type IssueMove = {
  projectId: string;
  reason: string;
  toAuthority?: string;
  stage?: string;
};

export type IssueLink =
  | { relation: IssueRelationKind; issueId: string }
  | { kind: IssueProvenanceKind; target: string };

export type ProviderIssueIdentity = Readonly<{
  provider: "linear";
  workspaceId: string;
  teamId: string;
  projectId: string;
  issueId: string;
}>;

export type IssueReceipt = {
  issueId: string;
  occurrenceId?: number | string;
  revision: number;
  storeRevision: number;
  created: boolean;
  fromProject?: string;
  toProject?: string;
  clearedMilestoneId?: string | null;
};

export type IssueFilter = {
  projectId?: string;
  disposition?: Disposition;
  kind?: IssueKind;
  severity?: Severity;
  query?: string;
  limit?: number;
  offset?: number;
};

export type IssueSummary = {
  id: string;
  projectId: string;
  title: string;
  kind: IssueKind;
  severity: Severity;
  disposition: Disposition;
  registeredAt: string | null;
  lastActivity: string | null;
  revision: number;
  milestoneId: string | null;
  issueRef?: string;
  nativeStatus?: string;
};

export type ProviderOnlyIssue = {
  kind: "provider-only";
  issueRef: null;
  projectId: string;
  title: string;
  nativeStatus: string;
  providerUpdatedAt: string;
  identity: ProviderIssueIdentity;
};

export type IssuePage = {
  items: IssueSummary[];
  total: number;
  projectCount: number;
  storeRevision: number;
  providerIssues?: ProviderOnlyIssue[];
};

export type IssueOccurrence = {
  id: number;
  eventId?: string;
  occurrenceKey: string;
  sourceKind: string;
  sourceIdentity: string;
  rootCauseKey: string;
  acceptanceKey: string;
  location: string;
  observedBehavior: string;
  evidence: string[];
  discoveredAt: string | null;
  recordedAt: string;
  imported: boolean;
};

export type IssueTransition = {
  id: number;
  eventId?: string;
  fromDisposition: string;
  toDisposition: string;
  actor: string | null;
  occurredAt: string | null;
  recordedAt: string;
  reason: string;
  evidence: unknown;
  imported: boolean;
  issueRevision: number;
};

export type IssueRelation = {
  fromIssue: string;
  relation: string;
  toIssue: string | null;
  toRef?: string | null;
  title: string | null;
};

export type IssueProvenance = {
  id: number;
  eventId?: string;
  kind: string;
  target: string;
  sourceHash: string;
  origin: "scoped" | "unscoped";
  legacyProject: string | null;
  legacyBucket: string | null;
  legacyEntryId: string | null;
  legacyJson: string | null;
  importedAt: string | null;
};

export type IssueProjectMove = {
  fromProject: string;
  toProject: string;
  actor: string;
  reason: string;
  occurredAt: string;
  issueRevision: number;
};

export type IssueDetail = {
  id: string;
  projectId: string;
  title: string;
  kind: IssueKind;
  severity: Severity;
  disposition: Disposition;
  impact: string;
  acceptance: string;
  owner: string | null;
  registeredAt: string | null;
  closedAt: string | null;
  closureNote: string | null;
  createdAt: string;
  updatedAt: string;
  revision: number;
  milestoneId: string | null;
  provider: string;
  externalId: string | null;
  url: string | null;
  identityKey: string;
  occurrences: IssueOccurrence[];
  transitions: IssueTransition[];
  relations: IssueRelation[];
  provenance: IssueProvenance[];
  projectMoves: IssueProjectMove[];
  issueRef?: string;
  nativeTitle?: string;
  nativeStatus?: string;
  providerIdentity?: ProviderIssueIdentity;
};

export type PayloadForm = Record<string, PayloadFieldSchema>;

export type PayloadFieldSchema = {
  required: boolean;
  requiredWhen?: readonly string[];
  forbiddenWhen?: readonly string[];
  type: string;
  description: string;
  values?: readonly string[];
  nullable?: boolean;
  nonblankWhenPresent?: boolean;
  trim?: boolean;
  minItems?: number;
  itemsNonblank?: boolean;
  atLeastOneNonblank?: boolean;
  properties?: Record<string, PayloadFieldSchema>;
  oneOf?: readonly PayloadForm[];
};

export type IssuePayloadSpec = PayloadForm | Readonly<{ oneOf: readonly PayloadForm[] }>;

function isPayloadUnion(spec: IssuePayloadSpec): spec is Readonly<{ oneOf: readonly PayloadForm[] }> {
  return "oneOf" in spec && Array.isArray((spec as { oneOf?: unknown }).oneOf);
}

export function payloadForms(spec: IssuePayloadSpec): readonly PayloadForm[] {
  return isPayloadUnion(spec) ? spec.oneOf : [spec as PayloadForm];
}

export const ISSUE_PAYLOAD_SCHEMAS = {
  CaptureInput: {
    projectId: { required: true, type: "string", description: "Project identifier", nonblankWhenPresent: true },
    title: { required: true, type: "string", description: "Finding title", nonblankWhenPresent: true },
    kind: { required: true, type: "string", description: "Issue kind", values: ISSUE_KINDS },
    severity: { required: true, type: "string", description: "Severity", values: ISSUE_SEVERITIES },
    impact: { required: true, type: "string", description: "User or system impact", nonblankWhenPresent: true },
    acceptance: { required: true, type: "string", description: "Acceptance condition", nonblankWhenPresent: true },
    owner: { required: false, type: "string", description: "Optional owner" },
    sourceIdentity: { required: true, type: "string", description: "Stable source identity", nonblankWhenPresent: true },
    rootCauseKey: { required: true, type: "string", description: "Semantic root-cause key; not unknown or ?", nonblankWhenPresent: true },
    acceptanceKey: { required: true, type: "string", description: "Semantic acceptance key; not unknown or ?", nonblankWhenPresent: true },
    occurrenceKey: { required: true, type: "string", description: "Unique observation key", nonblankWhenPresent: true },
    sourceKind: { required: true, type: "string", description: "Source category", nonblankWhenPresent: true },
    location: { required: true, type: "string", description: "Source location", nonblankWhenPresent: true },
    observedBehavior: { required: true, type: "string", description: "Observed behavior", nonblankWhenPresent: true },
    evidence: { required: true, type: "string[]", description: "Evidence strings" },
    discoveredAt: { required: true, type: "string", description: "Observation timestamp", nonblankWhenPresent: true },
  },
  OccurrenceInput: {
    sourceIdentity: { required: true, type: "string", description: "Stable source identity", nonblankWhenPresent: true },
    rootCauseKey: { required: true, type: "string", description: "Semantic root-cause key; not unknown or ?", nonblankWhenPresent: true },
    acceptanceKey: { required: true, type: "string", description: "Semantic acceptance key; not unknown or ?", nonblankWhenPresent: true },
    occurrenceKey: { required: true, type: "string", description: "Unique observation key", nonblankWhenPresent: true },
    sourceKind: { required: true, type: "string", description: "Source category", nonblankWhenPresent: true },
    location: { required: true, type: "string", description: "Source location", nonblankWhenPresent: true },
    observedBehavior: { required: true, type: "string", description: "Observed behavior", nonblankWhenPresent: true },
    evidence: { required: true, type: "string[]", description: "Evidence strings" },
    discoveredAt: { required: true, type: "string", description: "Observation timestamp", nonblankWhenPresent: true },
  },
  IssueTriage: {
    reason: { required: true, type: "string", description: "Reason for triage change", nonblankWhenPresent: true },
    kind: { required: false, type: "string", description: "Replacement issue kind", values: ISSUE_KINDS },
    severity: { required: false, type: "string", description: "Replacement severity", values: ISSUE_SEVERITIES },
    title: { required: false, type: "string", description: "Corrected finding title; nonblank when supplied", nonblankWhenPresent: true },
    impact: { required: false, type: "string", description: "Updated impact; nonblank when supplied", nonblankWhenPresent: true },
    acceptance: { required: false, type: "string", description: "Updated acceptance condition; nonblank when supplied", nonblankWhenPresent: true },
    owner: { required: false, type: "string | null", description: "Updated owner, or null to clear", nullable: true },
  },
  ClosureEvidence: {
    reason: { required: true, type: "string", description: "Reason for closure", nonblankWhenPresent: true },
    references: {
      required: false,
      requiredWhen: ["resolved", "obsolete"],
      type: "string[]",
      description: "Acceptance (resolved) or removal (obsolete) evidence references; at least one nonblank when required",
      minItems: 1,
      atLeastOneNonblank: true,
    },
    scope: { required: false, requiredWhen: ["waived"], type: "string", description: "Named closure scope; required for waived closure", nonblankWhenPresent: true },
    canonicalIssueId: {
      required: false,
      requiredWhen: ["duplicate", "superseded"],
      forbiddenWhen: ["obsolete"],
      type: "string",
      description: "Canonical issue for duplicate/superseded; required and nonblank there, refused for obsolete",
      nonblankWhenPresent: true,
      nullable: true,
    },
    alignmentRef: {
      required: false,
      requiredWhen: ["resolved", "waived"],
      type: "string",
      description: "Authority alignment reference; required for resolved/waived closure",
      nonblankWhenPresent: true,
    },
  },
  IssueReopen: {
    reason: { required: true, type: "string", description: "Reason for reopening; nonblank", nonblankWhenPresent: true },
  },
  IssueMove: {
    projectId: {
      required: true,
      type: "string",
      description: "Target project; must be a registered collaboration project",
      nonblankWhenPresent: true,
    },
    reason: { required: true, type: "string", description: "Reason for moving the issue; nonblank", nonblankWhenPresent: true },
  },
  MilestoneAssignment: {
    projectId: { required: true, type: "string", description: "Project that holds the issue", nonblankWhenPresent: true },
    milestoneId: { required: true, type: "string | null", description: "Milestone to assign, or null to clear", nullable: true, nonblankWhenPresent: true },
    reason: { required: true, type: "string", description: "Reason for the assignment or clearing", nonblankWhenPresent: true },
  },
  IssueLink: {
    oneOf: [
      {
        relation: { required: true, type: "string", description: "Issue relation", values: ISSUE_RELATIONS },
        issueId: { required: true, type: "string", description: "Target issue id", nonblankWhenPresent: true, trim: true },
      },
      {
        kind: { required: true, type: "string", description: "Provenance kind", values: ISSUE_PROVENANCE_KINDS },
        target: { required: true, type: "string", description: "Provenance target", nonblankWhenPresent: true, trim: true },
      },
    ],
  },
  PlanProgress: {
    status: { required: true, type: "string", description: "Progress state", values: ["InProgress", "InReview", "Blocked"] },
    summary: { required: true, type: "string", description: "Current progress or blocker summary" },
    evidence_paths: {
      required: true,
      type: "string[]",
      description: "Canonical absolute artifact paths for this plan",
      itemsNonblank: true,
    },
    track_branches: {
      required: false,
      type: "string[]",
      description: "Reported L2 track branches",
      itemsNonblank: true,
    },
  },
} as const satisfies Record<string, IssuePayloadSpec>;

export type IssuePayloadName = keyof typeof ISSUE_PAYLOAD_SCHEMAS;

export type IssueActionSpec = {
  payload: IssuePayloadName | null;
  read: boolean;
  cas: boolean;
  disposition: TerminalDisposition | null;
};

/** Single production definition of the `issue.*` action names. */
export const ISSUE_ACTIONS = {
  add: { payload: "CaptureInput", read: false, cas: false, disposition: null },
  list: { payload: null, read: true, cas: false, disposition: null },
  show: { payload: null, read: true, cas: false, disposition: null },
  occurrence: { payload: "OccurrenceInput", read: false, cas: false, disposition: null },
  triage: { payload: "IssueTriage", read: false, cas: true, disposition: null },
  close: { payload: "ClosureEvidence", read: false, cas: true, disposition: "resolved" },
  reopen: { payload: "IssueReopen", read: false, cas: true, disposition: null },
  move: { payload: "IssueMove", read: false, cas: true, disposition: null },
  waive: { payload: "ClosureEvidence", read: false, cas: true, disposition: "waived" },
  duplicate: { payload: "ClosureEvidence", read: false, cas: true, disposition: "duplicate" },
  supersede: { payload: "ClosureEvidence", read: false, cas: true, disposition: "superseded" },
  link: { payload: "IssueLink", read: false, cas: true, disposition: null },
  export: { payload: null, read: true, cas: false, disposition: null },
} as const satisfies Record<string, IssueActionSpec>;

export type IssueAction = keyof typeof ISSUE_ACTIONS;
export const ISSUE_ACTION_NAMES: readonly IssueAction[] = Object.keys(ISSUE_ACTIONS) as IssueAction[];

function fieldSchema(field: PayloadFieldSchema, admission?: string): z.ZodType {
  const selected = field.requiredWhen !== undefined && admission !== undefined && field.requiredWhen.includes(admission);
  const forbidden = field.forbiddenWhen !== undefined && admission !== undefined && field.forbiddenWhen.includes(admission);
  if (forbidden) return z.never().optional();
  const applies = field.requiredWhen === undefined || selected;
  let schema: z.ZodType;
  if (field.oneOf !== undefined) {
    schema = z.union(
      field.oneOf.map((form) => z.strictObject(buildFields(form, admission))) as unknown as [z.ZodType, z.ZodType, ...z.ZodType[]],
    );
  } else if (field.type === "object") {
    schema = z.object(buildFields(field.properties ?? {}, admission));
  } else if (field.type === "string[]") {
    const item = applies && field.itemsNonblank === true ? z.string().regex(/\S/) : z.string();
    let array = applies && field.minItems !== undefined ? z.array(item).min(field.minItems) : z.array(item);
    if (applies && field.atLeastOneNonblank === true) {
      array = array.refine((items) => items.some((entry) => entry.trim() !== ""), "at least one item must be nonblank");
    }
    schema = array;
  } else if (field.type === "string" || field.type === "string | null") {
    if (field.values !== undefined) {
      schema = z.enum(field.values as [string, ...string[]]);
    } else {
      let text = z.string();
      if (field.trim === true) text = text.trim();
      if (applies && field.nonblankWhenPresent === true) text = text.min(1).regex(/\S/);
      schema = text;
    }
  } else {
    schema = z.unknown();
  }
  if (field.nullable === true && !selected) schema = schema.nullable();
  return field.required || selected ? schema : schema.optional();
}

function buildFields(form: PayloadForm, admission?: string): Record<string, z.ZodType> {
  return Object.fromEntries(Object.entries(form).map(([name, field]) => [name, fieldSchema(field, admission)]));
}

/** Build the Zod admission schema for one registry entry. */
export function issuePayloadSchema(name: "IssueLink", admission?: string): z.ZodType;
export function issuePayloadSchema(
  name: Exclude<IssuePayloadName, "IssueLink">,
  admission?: string,
): z.ZodObject<Record<string, z.core.$ZodType>>;
export function issuePayloadSchema(name: IssuePayloadName, admission?: string): z.ZodType;
export function issuePayloadSchema(name: IssuePayloadName, admission?: string): z.ZodType {
  const spec = ISSUE_PAYLOAD_SCHEMAS[name] as IssuePayloadSpec;
  if (isPayloadUnion(spec)) {
    const forms = spec.oneOf.map((form) => z.strictObject(buildFields(form, admission)));
    return forms.length === 1 ? forms[0]! : z.union(forms as unknown as [z.ZodType, z.ZodType, ...z.ZodType[]]);
  }
  return z.object(buildFields(spec, admission));
}

export type IssuePayloadError = { path: string; code: IssueErrorCode; message: string };

function issuePath(path: readonly (string | number)[]): string {
  return path.reduce<string>((rendered, segment) => {
    if (typeof segment === "number") return `${rendered}[${segment}]`;
    return rendered === "" ? segment : `${rendered}.${segment}`;
  }, "");
}

function normalizedPath(path: readonly PropertyKey[]): (string | number)[] {
  return path.map((segment) => (typeof segment === "number" ? segment : String(segment)));
}

type FlatIssue = { path: (string | number)[]; code: string; message: string; present: boolean; isNull: boolean };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function valueAt(root: unknown, path: readonly (string | number)[]): unknown {
  let current: unknown = root;
  for (const segment of path) {
    if (typeof segment === "number") {
      if (!Array.isArray(current)) return undefined;
      current = current[segment];
    } else {
      if (!isObject(current)) return undefined;
      current = current[segment];
    }
  }
  return current;
}

const SIMPLE_OP_NAMES = ["add", "occurrence", "triage", "reopen", "move", "link", "assign-milestone"] as const;

function fewestBranch(branches: readonly (readonly z.core.$ZodIssue[])[]): readonly z.core.$ZodIssue[] {
  return branches.reduce((best, branch) => (branch.length < best.length ? branch : best), branches[0] ?? []);
}

function chooseBranch(path: readonly (string | number)[], raw: unknown): number | undefined {
  if (path.length === 0 || path[path.length - 1] === "link") {
    if (isObject(raw)) {
      if ("relation" in raw) return 0;
      if ("kind" in raw) return 1;
    }
    return undefined;
  }
  if (path.length >= 2 && path[path.length - 2] === "operations") {
    const op = isObject(raw) ? raw.op : undefined;
    if (typeof op !== "string") return undefined;
    const simple = SIMPLE_OP_NAMES.findIndex((name) => name === op);
    if (simple >= 0) return simple;
    if (op !== "close") return undefined;
    const disposition = isObject(raw) ? raw.disposition : undefined;
    const index = TERMINAL_DISPOSITIONS.findIndex((value) => value === disposition);
    if (index < 0) return undefined;
    return SIMPLE_OP_NAMES.length + index;
  }
  return undefined;
}

function flattenIssues(
  issues: readonly z.core.$ZodIssue[],
  base: readonly (string | number)[],
  root: unknown,
): FlatIssue[] {
  const flat: FlatIssue[] = [];
  for (const issue of issues) {
    const path = [...base, ...normalizedPath(issue.path)];
    if (issue.code === "invalid_union") {
      const branches = Array.isArray(issue.errors) ? (issue.errors as readonly (readonly z.core.$ZodIssue[])[]) : [];
      const choice = chooseBranch(path, valueAt(root, path));
      if (choice === undefined) {
        const raw = valueAt(root, path);
        const op = isObject(raw) ? raw.op : undefined;
        if (path.length >= 2 && path[path.length - 2] === "operations") {
          if (typeof op !== "string" || (op !== "close" && !SIMPLE_OP_NAMES.includes(op as never))) {
            flat.push({
              path: [...path, "op"],
              code: "invalid_value",
              message: `Invalid op: expected one of ${[...SIMPLE_OP_NAMES, "close"].join(", ")}`,
              present: true,
              isNull: false,
            });
            continue;
          }
          flat.push({
            path: [...path, "disposition"],
            code: "invalid_value",
            message: `Invalid disposition: expected one of ${TERMINAL_DISPOSITIONS.join(", ")}`,
            present: true,
            isNull: false,
          });
          continue;
        }
      }
      const branch = choice === undefined ? fewestBranch(branches) : branches[choice] ?? fewestBranch(branches);
      flat.push(...flattenIssues(branch, path, root));
      continue;
    }
    const value = valueAt(root, path);
    flat.push({ path, code: issue.code, message: issue.message, present: value !== undefined, isNull: value === null });
  }
  return flat;
}

const CLOSURE_FIELDS: Record<string, true> = { references: true, alignmentRef: true, scope: true, canonicalIssueId: true };

function closureFieldOf(path: readonly (string | number)[]): string | undefined {
  for (const segment of path) {
    if (typeof segment !== "string") continue;
    const name = segment.replace(/\[\d+\]$/, "");
    if (CLOSURE_FIELDS[name] === true) return name;
  }
  return undefined;
}

function closureRuleSelected(disposition: string, field: string): boolean {
  switch (field) {
    case "references":
      return disposition === "resolved" || disposition === "obsolete";
    case "alignmentRef":
      return disposition === "resolved" || disposition === "waived";
    case "scope":
      return disposition === "waived";
    case "canonicalIssueId":
      return disposition === "duplicate" || disposition === "superseded" || disposition === "obsolete";
    default:
      return false;
  }
}

const OBSOLETE_RECOVERY =
  "Run `mstar issue close --id <id> --disposition obsolete --file <closure-evidence.json> --actor project-manager " +
  "--expect <revision>` with a nonblank reason and at least one removal reference in references: the traceable " +
  "removal commit for the named subject plus the check that its symbol/path has no replacement caller at the " +
  "execution HEAD.";

function closureMessage(disposition: string, field: string | undefined): string {
  if (disposition === "resolved") {
    return field === "alignmentRef"
      ? "resolved requires the PM acceptance record in alignmentRef under which the references were verified"
      : "resolved requires acceptance evidence in references";
  }
  if (disposition === "waived") {
    return "waived requires rationale, named scope, and a recorded user/architect alignmentRef";
  }
  if (disposition === "obsolete") {
    return field === "canonicalIssueId"
      ? "An obsolete closure takes no canonicalIssueId: the subject was removed, not replaced by a tracked issue. Omit the field."
      : "obsolete requires removal evidence in references";
  }
  return `${disposition} requires an existing canonical/replacement issue`;
}

function mappedCode(name: IssuePayloadName, admission: string | undefined, issue: FlatIssue): IssueErrorCode {
  if (name !== "ClosureEvidence" || admission === undefined) return "issue.invalid-payload";
  const field = closureFieldOf(issue.path);
  if (field === undefined || !closureRuleSelected(admission, field)) return "issue.invalid-payload";
  if (field === "canonicalIssueId" && admission === "obsolete") return "issue.invalid-disposition";
  if (field === "canonicalIssueId" && issue.isNull) return "issue.invalid-disposition";
  if (!issue.present) return "issue.invalid-disposition";
  if (issue.code === "too_small" || issue.code === "invalid_format" || issue.code === "invalid_value" || issue.code === "custom") {
    return "issue.invalid-disposition";
  }
  return "issue.invalid-payload";
}

function dispositionRefusal(disposition: string, errors: readonly IssuePayloadError[]): IssueError {
  const first = errors.find((entry) => entry.code === "issue.invalid-disposition");
  const error = new IssueError("issue.invalid-disposition", `${first?.message ?? "invalid closure evidence"}; nothing was changed.`);
  error.details = {
    errors,
    ...(disposition === "obsolete"
      ? { disposition: "obsolete", required: ["reason", "references"], recovery: OBSOLETE_RECOVERY }
      : {}),
  };
  return error;
}

function invalidPayloadRefusal(errors: readonly IssuePayloadError[]): IssueError {
  const error = new IssueError(
    "issue.invalid-payload",
    `${errors.length} invalid payload field${errors.length === 1 ? "" : "s"}: ${errors.map((entry) => entry.path).join(", ")}`,
  );
  error.details = { errors };
  return error;
}

/** Validate one registry payload at the engine trust boundary. */
export function parseIssuePayload<T = unknown>(name: IssuePayloadName, input: unknown, admission?: string): T {
  const schema =
    name === "IssueLink" ? issuePayloadSchema("IssueLink", admission) : issuePayloadSchema(name, admission);
  const result = schema.safeParse(input);
  if (result.success) return result.data as T;
  const flat = flattenIssues(result.error.issues, [], input);
  const errors: IssuePayloadError[] = flat.map((issue) => {
    const code = mappedCode(name, admission, issue);
    const field = closureFieldOf(issue.path);
    return {
      path: issuePath(issue.path),
      code,
      message: code === "issue.invalid-disposition" ? closureMessage(admission!, field) : issue.message,
    };
  });
  if (admission !== undefined && errors.some((entry) => entry.code === "issue.invalid-disposition")) {
    throw dispositionRefusal(admission, errors);
  }
  throw invalidPayloadRefusal(errors);
}

/** One batch manifest carries at most this many operations. */
export const ISSUE_BATCH_LIMIT = 100;

export const ISSUE_BATCH_OPS = [
  "add",
  "occurrence",
  "triage",
  "close",
  "reopen",
  "move",
  "link",
  "assign-milestone",
] as const;
export type IssueBatchOpName = (typeof ISSUE_BATCH_OPS)[number];

export type IssueBatchOperation =
  | { op: "add"; capture: CaptureInput }
  | { op: "occurrence"; id: string; occurrence: OccurrenceInput; expect?: number }
  | { op: "triage"; id: string; triage: IssueTriage; expect: number }
  | { op: "close"; id: string; disposition: TerminalDisposition; evidence: ClosureEvidence; expect: number }
  | { op: "reopen"; id: string; reason: string; expect: number }
  | { op: "move"; id: string; projectId: string; reason: string; expect: number }
  | { op: "link"; id: string; link: IssueLink; expect: number }
  | {
      op: "assign-milestone";
      id: string;
      projectId: string;
      milestoneId: string | null;
      reason: string;
      expect: number;
    };

export type IssueBatchManifest = { version: 1; expectStore?: number; operations: IssueBatchOperation[] };

const revisionSchema = z.number().int().nonnegative();
const batchIdSchema = z.string().min(1);
const expectStoreSchema = revisionSchema
  .optional()
  .describe(
    "The collaboration store revision the batch was planned against. Required when the manifest contains a move or assign-milestone operation, and CAS-checked whenever supplied.",
  );

const addOperation = z.object({ op: z.literal("add"), capture: issuePayloadSchema("CaptureInput") });
const occurrenceOperation = z.object({
  op: z.literal("occurrence"),
  id: batchIdSchema,
  occurrence: issuePayloadSchema("OccurrenceInput"),
  expect: revisionSchema.optional(),
});
const triageOperation = z.object({
  op: z.literal("triage"),
  id: batchIdSchema,
  triage: issuePayloadSchema("IssueTriage"),
  expect: revisionSchema,
});
const reopenOperation = issuePayloadSchema("IssueReopen").extend({
  op: z.literal("reopen"),
  id: batchIdSchema,
  expect: revisionSchema,
});
const moveOperation = issuePayloadSchema("IssueMove").extend({
  op: z.literal("move"),
  id: batchIdSchema,
  expect: revisionSchema,
});
const linkOperation = z.object({
  op: z.literal("link"),
  id: batchIdSchema,
  link: issuePayloadSchema("IssueLink"),
  expect: revisionSchema,
});
const assignMilestoneOperation = issuePayloadSchema("MilestoneAssignment").extend({
  op: z.literal("assign-milestone"),
  id: batchIdSchema,
  expect: revisionSchema,
});
const closeOperations = TERMINAL_DISPOSITIONS.map((disposition) =>
  z.strictObject({
    op: z.literal("close"),
    id: batchIdSchema,
    disposition: z.literal(disposition),
    evidence: issuePayloadSchema("ClosureEvidence", disposition),
    expect: revisionSchema,
  }),
);
const operationSchemas = [
  addOperation,
  occurrenceOperation,
  triageOperation,
  reopenOperation,
  moveOperation,
  linkOperation,
  assignMilestoneOperation,
  ...closeOperations,
] as unknown as [z.ZodType, z.ZodType, ...z.ZodType[]];

/** Batch manifest Zod schema. */
export const ISSUE_BATCH_SCHEMA = z
  .object({
    version: z.literal(1),
    expectStore: expectStoreSchema,
    operations: z.array(z.union(operationSchemas)).min(1).max(ISSUE_BATCH_LIMIT),
  })
  .superRefine((manifest, ctx) => {
    if (manifest.expectStore !== undefined) return;
    const requiresStore = (manifest.operations as Array<{ op: string }>).some(
      (operation) => operation.op === "move" || operation.op === "assign-milestone",
    );
    if (requiresStore) {
      ctx.addIssue({
        code: "custom",
        path: ["expectStore"],
        message: "expectStore is required when the manifest moves an issue or assigns a milestone",
      });
    }
  });

function publishReferenceContains(json: Record<string, unknown>): void {
  const operations = (json.properties as Record<string, unknown> | undefined)?.operations as Record<string, unknown> | undefined;
  const items = operations?.items as Record<string, unknown> | undefined;
  const variants = Array.isArray(items?.anyOf) ? (items.anyOf as Array<Record<string, unknown>>) : [];
  for (const variant of variants) {
    const properties = variant.properties as Record<string, unknown> | undefined;
    const disposition = (properties?.disposition as Record<string, unknown> | undefined)?.const;
    if (disposition !== "resolved" && disposition !== "obsolete") continue;
    const evidence = properties?.evidence as Record<string, unknown> | undefined;
    const evidenceProperties = evidence?.properties as Record<string, unknown> | undefined;
    const references = evidenceProperties?.references as Record<string, unknown> | undefined;
    if (references !== undefined) references.contains = { type: "string", pattern: "\\S" };
  }
}

const publishedBatchDocument = ISSUE_BATCH_SCHEMA.toJSONSchema() as Record<string, unknown>;
publishReferenceContains(publishedBatchDocument);

export const ISSUE_BATCH_JSON_SCHEMA: Record<string, unknown> = {
  ...publishedBatchDocument,
  allOf: [
    {
      if: {
        required: ["operations"],
        properties: {
          operations: {
            type: "array",
            contains: {
              type: "object",
              required: ["op"],
              properties: { op: { enum: ["move", "assign-milestone"] } },
            },
          },
        },
      },
      then: { required: ["expectStore"] },
    },
  ],
};

export type IssueBatchPayloadError = {
  index: number | null;
  op: string | null;
  path: string;
  code: IssueErrorCode;
  message: string;
};

function operationName(value: unknown): string | null {
  if (value === null || typeof value !== "object" || !("op" in value)) return null;
  const { op } = value;
  return typeof op === "string" ? op : null;
}

/** Validate a batch manifest before opening a store. */
export function parseIssueBatch(manifest: unknown): IssueBatchManifest {
  const result = ISSUE_BATCH_SCHEMA.safeParse(manifest);
  if (result.success) return result.data as IssueBatchManifest;
  const record = manifest !== null && typeof manifest === "object" ? (manifest as Record<string, unknown>) : undefined;
  const operations = Array.isArray(record?.operations) ? record.operations : [];
  const flat = flattenIssues(result.error.issues, [], manifest);
  const errors: IssueBatchPayloadError[] = flat.map((issue) => {
    const [head, rawIndex] = issue.path;
    const index = head === "operations" && typeof rawIndex === "number" ? rawIndex : null;
    const raw = index === null ? undefined : operations[index];
    const op = operationName(raw);
    const disposition = isObject(raw) && typeof raw.disposition === "string" ? raw.disposition : undefined;
    const admission = op === "close" ? disposition : undefined;
    const code = mappedCode("ClosureEvidence", admission, issue);
    const field = closureFieldOf(issue.path);
    return {
      index,
      op,
      path: issuePath(issue.path),
      code,
      message: code === "issue.invalid-disposition" ? closureMessage(admission!, field) : issue.message,
    };
  });
  const first = errors[0];
  const error = new IssueError(
    first?.code ?? "issue.invalid-payload",
    first?.code === "issue.invalid-disposition"
      ? `${first.message}; nothing was changed.`
      : `${errors.length} invalid batch field${errors.length === 1 ? "" : "s"}: ${errors.map((entry) => entry.path).join(", ")}`,
  );
  error.details = {
    errors,
    ...(first?.code === "issue.invalid-disposition" && first.op === "close"
      ? { recovery: OBSOLETE_RECOVERY }
      : {}),
  };
  throw error;
}

/** A lookup map for one declared vocabulary tuple. */
export function vocabularyMap<const T extends string>(values: readonly T[]): Record<T, true> {
  return Object.fromEntries(values.map((value) => [value, true])) as Record<T, true>;
}

/** Enforce semantic-key quality (`unknown` and `?` are rejected). */
export function requireSemanticKey(label: string, value: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || /^unknown$/i.test(trimmed) || trimmed === "?") {
    throw new IssueError(
      "issue.ambiguous-identity",
      `${label} is unknown or ambiguous; capture refuses a guessed dedup. Record a PM triage decision.`,
    );
  }
  return trimmed;
}

/** Length-delimited tuple so field values cannot collide across the join. */
export function lengthDelimited(parts: readonly string[]): string {
  return parts.map((part) => `${Buffer.byteLength(part, "utf8")}:${part}`).join("\n");
}

/** Compute canonical SHA-256 repo-scoped identity key for an issue occurrence triple. */
export function computeIdentityKey(
  sourceIdentity: string,
  rootCauseKey: string,
  acceptanceKey: string,
): string {
  const normalized = sourceIdentity.normalize("NFC").trim();
  return createHash("sha256")
    .update(lengthDelimited(["mstar:issue:v1", normalized, rootCauseKey, acceptanceKey]), "utf8")
    .digest("hex");
}

/** Compute the collision-disambiguated identity key for an issue whose canonical key repeats. */
export function collisionIdentityKey(
  issueRef: string,
  sourceIdentity: string,
  rootCauseKey: string,
  acceptanceKey: string,
): string {
  const normalized = sourceIdentity.normalize("NFC").trim();
  return createHash("sha256")
    .update(
      lengthDelimited(["mstar:issue:v1:collision", issueRef, normalized, rootCauseKey, acceptanceKey]),
      "utf8",
    )
    .digest("hex");
}

/** Normalized occurrence identity columns. */
export type OccurrenceColumns = {
  sourceIdentity: string;
  rootCauseKey: string;
  acceptanceKey: string;
  occurrenceKey: string;
  sourceKind: string;
  location: string;
  observedBehavior: string;
  evidenceJson: string;
  discoveredAt: string | null;
};

/** Normalize and validate occurrence identity columns. */
export function occurrenceColumns(input: OccurrenceInput): OccurrenceColumns {
  const failures: IssueError[] = [];
  const semanticKeys: Record<"rootCauseKey" | "acceptanceKey", string> = { rootCauseKey: "", acceptanceKey: "" };
  for (const label of ["rootCauseKey", "acceptanceKey"] as const) {
    try {
      semanticKeys[label] = requireSemanticKey(label, input[label]);
    } catch (error) {
      if (!(error instanceof IssueError)) throw error;
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw Object.assign(
      new IssueError("issue.ambiguous-identity", failures.map((error) => error.message.replace(/^\[[^\]]+\]\s*/, "")).join("; ")),
      { details: { causes: failures.map((error) => ({ code: error.code, message: error.message.replace(/^\[[^\]]+\]\s*/, ""), ...error.details })) } },
    );
  }
  return {
    sourceIdentity: input.sourceIdentity.trim(),
    rootCauseKey: semanticKeys.rootCauseKey,
    acceptanceKey: semanticKeys.acceptanceKey,
    occurrenceKey: input.occurrenceKey.trim(),
    sourceKind: input.sourceKind.trim(),
    location: input.location.trim(),
    observedBehavior: input.observedBehavior.trim(),
    evidenceJson: JSON.stringify(input.evidence),
    discoveredAt: input.discoveredAt.trim(),
  };
}

/** Shared deliberate-reopen recovery instruction for terminal-issue refusals. */
export function terminalReopenRoute(showId: string): string {
  return (
    `Inspect the issue with \`mstar issue show --id ${showId}\`. Reopening a terminal issue is a deliberate ` +
    `change, never a default step: read the registered inputs with \`mstar issue reopen --help\` or ` +
    `\`mstar schema IssueReopen\`; the reason is that JSON payload's field, supplied with --payload or --file ` +
    `alongside --actor project-manager and the issue's current revision as --expect.`
  );
}

export type IssueMoveRole = "source" | "destination";
export type IssueMovePhase = "staged" | "verified" | "switched" | "published" | "discarded";
export type IssueMoveRoute = "local-remote" | "remote-local" | "remote-unknown";

/** Closed route vocabulary shared by the ledger CHECK and published schema. */
export const ISSUE_MOVE_ROUTES: readonly IssueMoveRoute[] = [
  "local-remote",
  "remote-local",
  "remote-unknown",
];

const MOVE_TRANSITIONS: Readonly<Record<IssueMovePhase, readonly IssueMovePhase[]>> = {
  staged: ["verified", "discarded"],
  verified: ["switched", "discarded"],
  switched: ["published", "discarded"],
  published: [],
  discarded: [],
};

export type IssueMoveRecord = Readonly<{
  route: IssueMoveRoute;
  operationId: string;
  role: IssueMoveRole;
  requestHash: string;
  issueRef: string;
  sourceIssueId: string | null;
  destinationIssueId: string | null;
  sourceAuthority: string;
  destinationAuthority: string;
  actor: string;
  reason: string;
  phase: IssueMovePhase;
  payloadJson: string;
  payloadDigest: string;
  stagedCounts: string;
  sourceStoreId: string;
  sourceEpoch: number;
  removedSyncRows: number;
  createdAt: string;
  updatedAt: string;
}>;

export type MoveRequest = Readonly<{
  operationId: string;
  actor: string;
  sourceIssueId: string;
  destinationAuthority: string;
  destinationProject: string;
  reason: string;
  expectedRevision?: number;
  expectedStoreRevision?: number;
}>;

export type MoveCounts = Readonly<{
  occurrences: number;
  issueTransitions: number;
  provenance: number;
  relations: number;
  issueProjectMoves: number;
  relationsLeftBehind: number;
}>;

export type MoveReceipt = Readonly<{
  operationId: string;
  phase: IssueMovePhase;
  issueRef: string;
  sourceIssueId: string;
  destinationIssueId: string | null;
  destinationAuthority: string;
  destinationProject: string;
  resumedFrom: IssueMovePhase | null;
}>;

export type MoveCopy = Readonly<{
  issue: Record<string, unknown>;
  occurrences: Array<Record<string, unknown>>;
  transitions: Array<Record<string, unknown>>;
  provenance: Array<Record<string, unknown>>;
  projectMoves: Array<Record<string, unknown>>;
  relations: Array<{ relation: string; toRef: string }>;
}>;

export type IssueMoveDocumentPhase = "request" | "staged" | "switch" | "admission";

export type IssueMoveConfirmation = Readonly<{
  operationId: string;
  providerIssueId: string;
  counts: Omit<MoveCounts, "relationsLeftBehind">;
}>;

export function corruptMove(detail: string): StoreError {
  return new StoreError(
    "store.corrupt",
    `The move ledger is unreadable (${detail}); a move is never resumed or rewritten from a guess. Nothing was modified.`,
  );
}

export function moveText(value: unknown, what: string): string {
  if (typeof value !== "string") throw corruptMove(`${what} is not text`);
  return value;
}

export function moveNullableText(value: unknown, what: string): string | null {
  if (value === null) return null;
  return moveText(value, what);
}

export function moveCount(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw corruptMove(`${what} is not a non-negative safe integer`);
  }
  return value;
}

export function movePhaseOf(value: unknown): IssueMovePhase {
  if (
    value === "staged" ||
    value === "verified" ||
    value === "switched" ||
    value === "published" ||
    value === "discarded"
  ) {
    return value;
  }
  throw corruptMove(`phase is ${JSON.stringify(value)}`);
}

export function moveRoleOf(value: unknown): IssueMoveRole {
  if (value === "source" || value === "destination") return value;
  throw corruptMove(`role is ${JSON.stringify(value)}`);
}

export function moveRouteOf(value: unknown): IssueMoveRoute {
  if (typeof value === "string" && (ISSUE_MOVE_ROUTES as readonly string[]).includes(value)) {
    return value as IssueMoveRoute;
  }
  throw corruptMove(`route is ${JSON.stringify(value)}`);
}

export const MOVE_COLUMNS =
  "operation_id, role, route, request_hash, issue_ref, source_issue_id, destination_issue_id, source_authority, " +
  "destination_authority, actor, reason, phase, payload_json, payload_digest, staged_counts, " +
  "source_store_id, source_epoch, removed_sync_rows, created_at, updated_at";

function moveRowToRecord(row: Record<string, unknown>): IssueMoveRecord {
  return {
    operationId: moveText(row.operation_id, "operation_id"),
    role: moveRoleOf(row.role),
    route: moveRouteOf(row.route),
    requestHash: moveText(row.request_hash, "request_hash"),
    issueRef: moveText(row.issue_ref, "issue_ref"),
    sourceIssueId: moveNullableText(row.source_issue_id, "source_issue_id"),
    destinationIssueId: moveNullableText(row.destination_issue_id, "destination_issue_id"),
    sourceAuthority: moveText(row.source_authority, "source_authority"),
    destinationAuthority: moveText(row.destination_authority, "destination_authority"),
    actor: moveText(row.actor, "actor"),
    reason: moveText(row.reason, "reason"),
    phase: movePhaseOf(row.phase),
    payloadJson: moveText(row.payload_json, "payload_json"),
    payloadDigest: moveText(row.payload_digest, "payload_digest"),
    stagedCounts: moveText(row.staged_counts, "staged_counts"),
    sourceStoreId: moveText(row.source_store_id, "source_store_id"),
    sourceEpoch: moveCount(row.source_epoch, "source_epoch"),
    removedSyncRows: moveCount(row.removed_sync_rows, "removed_sync_rows"),
    createdAt: moveText(row.created_at, "created_at"),
    updatedAt: moveText(row.updated_at, "updated_at"),
  };
}

/** True when `to` is a legal forward move phase from `from`. */
export function isForwardMoveTransition(from: IssueMovePhase, to: IssueMovePhase): boolean {
  return MOVE_TRANSITIONS[from].includes(to);
}

/** Assert that `from -> to` is a legal move transition. */
export function assertMoveTransition(from: IssueMovePhase, to: IssueMovePhase): void {
  if (isForwardMoveTransition(from, to)) return;
  const allowed = MOVE_TRANSITIONS[from];
  throw new StoreError(
    "collaboration.move-phase-invalid",
    `A move in phase ${from} cannot become ${to}; ` +
      (allowed.length === 0
        ? `phase ${from} is terminal, so the move is finished.`
        : `the only legal next phase${allowed.length === 1 ? " is" : "s are"} ${allowed.join(", ")}.`) +
      ` Nothing was modified.`,
    { from, to, allowed },
  );
}

/** Read one move ledger row by `(operationId, role)`. */
export function readIssueMove(db: StoreDb, operationId: string, role: IssueMoveRole): IssueMoveRecord | null {
  const row = db
    .prepare(`select ${MOVE_COLUMNS} from issue_moves where operation_id = ? and role = ?`)
    .get(operationId, role) as Record<string, unknown> | undefined;
  return row === undefined ? null : moveRowToRecord(row);
}

/** Read the blocking source move for `sourceIssueId`, or `null` if writable. */
export function blockingMoveFor(
  db: StoreDb,
  sourceIssueId: string,
): Readonly<{ operationId: string; phase: IssueMovePhase }> | null {
  const row = db
    .prepare(
      "select operation_id, phase from issue_moves where role = 'source' and source_issue_id = ? " +
        "and phase in ('staged','verified','switched')",
    )
    .get(sourceIssueId) as Record<string, unknown> | undefined;
  if (row === undefined) return null;
  return { operationId: moveText(row.operation_id, "operation_id"), phase: movePhaseOf(row.phase) };
}

/** Assert that `sourceIssueId` is not frozen by an in-flight move. */
export function assertRecordWritable(db: StoreDb, sourceIssueId: string): void {
  const blocked = blockingMoveFor(db, sourceIssueId);
  if (blocked === null) return;
  throw new StoreError(
    "issue.move-in-progress",
    `Issue ${sourceIssueId} is frozen by move ${blocked.operationId} in phase ${blocked.phase}, so it cannot be written ` +
      `until that move publishes or is discarded. Resume the move with the same operation id and payload, or discard it ` +
      `from ${blocked.phase} (a discard is admitted from staged, verified or switched) while its destination step has not ` +
      `made the record a member. Nothing was modified.`,
    { issue_id: sourceIssueId, operation_id: blocked.operationId, phase: blocked.phase },
  );
}

/** Read the blocking source move by stable `issueRef`. */
export function blockingMoveForRef(
  db: StoreDb,
  issueRef: string,
): Readonly<{ operationId: string; phase: IssueMovePhase }> | null {
  const row = db
    .prepare(
      "select operation_id, phase from issue_moves where role = 'source' and issue_ref = ? " +
        "and phase in ('staged','verified','switched')",
    )
    .get(issueRef) as Record<string, unknown> | undefined;
  if (row === undefined) return null;
  return { operationId: moveText(row.operation_id, "operation_id"), phase: movePhaseOf(row.phase) };
}

/** Record one side's initial move ledger row. */
export function recordIssueMove(db: StoreDb, record: Omit<IssueMoveRecord, "createdAt" | "updatedAt">): IssueMoveRecord {
  const at = nowRfc3339();
  db.prepare(
    `insert into issue_moves(${MOVE_COLUMNS}) values (${MOVE_COLUMNS.split(",").map(() => "?").join(", ")})`,
  ).run(
    record.operationId,
    record.role,
    record.route,
    record.requestHash,
    record.issueRef,
    record.sourceIssueId,
    record.destinationIssueId,
    record.sourceAuthority,
    record.destinationAuthority,
    record.actor,
    record.reason,
    record.phase,
    record.payloadJson,
    record.payloadDigest,
    record.stagedCounts,
    record.sourceStoreId,
    record.sourceEpoch,
    record.removedSyncRows,
    at,
    at,
  );
  return { ...record, createdAt: at, updatedAt: at };
}

/** Advance one move ledger row by compare-and-set on its phase. */
export function advanceIssueMove(
  db: StoreDb,
  input: Readonly<{
    operationId: string;
    role: IssueMoveRole;
    from: IssueMovePhase;
    to: IssueMovePhase;
    destinationIssueId?: string | null;
  }>,
): IssueMoveRecord {
  assertMoveTransition(input.from, input.to);
  readIssueMove(db, input.operationId, input.role);
  const result = db
    .prepare(
      "update issue_moves set phase = ?, destination_issue_id = coalesce(?, destination_issue_id), updated_at = ? " +
        "where operation_id = ? and role = ? and phase = ?",
    )
    .run(input.to, input.destinationIssueId ?? null, nowRfc3339(), input.operationId, input.role, input.from);
  const changed = typeof result === "object" && result !== null && "changes" in result ? Number(result.changes) : 0;
  const current = readIssueMove(db, input.operationId, input.role);
  if (current === null) {
    throw corruptMove(`no ${input.role} row exists for move ${input.operationId}`);
  }
  if (changed === 0) {
    throw new StoreError(
      "collaboration.move-phase-invalid",
      `Move ${input.operationId} was at phase ${current.phase}, not ${input.from}, so the ${input.from} -> ${input.to} ` +
        `transition was not applied; another attempt already advanced this row. Re-read the move and continue from ` +
        `the phase it now holds. Nothing was modified.`,
      { operation_id: input.operationId, expected: input.from, found: current.phase },
    );
  }
  return current;
}

function moveResumeCommand(db: StoreDb, row: IssueMoveRecord): string {
  const issue = db.prepare("select revision from issues where id = ?").get(row.sourceIssueId) as { revision?: unknown } | undefined;
  const store = db.prepare("select revision from collaboration_meta where id = 1").get() as { revision?: unknown } | undefined;
  const issueRevision = typeof issue?.revision === "number" ? issue.revision : 0;
  const storeRevision = typeof store?.revision === "number" ? store.revision : 0;
  const payload = JSON.stringify({ projectId: row.destinationProject, reason: row.reason });
  return [
    "mstar issue move",
    "--id",
    shellQuoteContract(row.sourceIssueId ?? "<issue-id>"),
    "--to-authority",
    shellQuoteContract(row.destinationAuthority),
    "--payload",
    shellQuoteContract(payload),
    "--expect",
    String(issueRevision),
    "--expect-store",
    String(storeRevision),
    "--actor",
    shellQuoteContract(row.actor),
    "--operation-id",
    shellQuoteContract(row.operationId),
  ].join(" ");
}

function moveDiscardCommand(db: StoreDb, row: IssueMoveRecord): string {
  const issue = db.prepare("select revision from issues where id = ?").get(row.sourceIssueId) as { revision?: unknown } | undefined;
  const issueRevision = typeof issue?.revision === "number" ? issue.revision : 0;
  const payload = JSON.stringify({ reason: row.reason });
  return [
    "mstar issue move",
    "--id",
    shellQuoteContract(row.sourceIssueId ?? "<issue-id>"),
    "--to-authority",
    shellQuoteContract(row.destinationAuthority),
    "--payload",
    shellQuoteContract(payload),
    "--expect",
    String(issueRevision),
    "--actor",
    shellQuoteContract(row.actor),
    "--operation-id",
    shellQuoteContract(row.operationId),
    "--discard",
  ].join(" ");
}

/** Map an `issue.move-in-progress` trigger failure to `collaboration.operation-partial`. */
export function frozenMoveRefusal(db: StoreDb, cause: unknown, recordId?: string): StoreError | null {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (!message.includes("issue.move-in-progress")) return null;
  const rows = db
    .prepare(`select ${MOVE_COLUMNS} from issue_moves where role = 'source' and phase in ('staged','verified','switched') order by created_at`)
    .all() as Array<Record<string, unknown>>;
  if (rows.length === 0) return null;
  const records = rows.map(moveRowToRecord);
  const blocking = records.map((row) => ({
    operation_id: row.operationId,
    issue_ref: row.issueRef,
    source_issue_id: row.sourceIssueId,
    phase: row.phase,
  }));
  const own = recordId === undefined ? null : records.find((row) => row.sourceIssueId === recordId);
  const named = own ?? (records.length === 1 ? records[0]! : null);
  return new StoreError(
    "collaboration.operation-partial",
    `This write met \`issue.move-in-progress\`: ` +
      (named === null
        ? `${String(records.length)} cross-authority moves are in flight in this authority.`
        : `issue ${String(named.sourceIssueId)} is frozen by move ${named.operationId} in phase ${named.phase}.`) +
      ` A frozen record is read-only until its move publishes or is discarded, so the write was rolled back. Nothing was modified.`,
    {
      cause: "issue.move-in-progress",
      blocking_moves: blocking,
      recovery:
        named === null
          ? `Reissue each move named in blocking_moves (or discard it with its own --operation-id) and retry this write.`
          : `Reissue the move to finish it: \`${moveResumeCommand(db, named)}\`. To abandon it instead, ` +
            `run \`${moveDiscardCommand(db, named)}\` before the destination admits the record; then retry this write.`,
    },
  );
}

/** True when `issueId` names a source record frozen in the `switched` phase. */
export function switchedMoveFor(db: StoreDb, issueId: string): { operationId: string } | null {
  const blocked = blockingMoveFor(db, issueId);
  return blocked !== null && blocked.phase === "switched" ? { operationId: blocked.operationId } : null;
}

/** Refuse reads of a source record whose move has already switched authority. */
export function assertPresented(db: StoreDb, issueId: string): void {
  const switched = switchedMoveFor(db, issueId);
  if (switched === null) return;
  const row = readIssueMove(db, switched.operationId, "source");
  if (row === null) throw corruptMove(`move ${switched.operationId} is blocking with no source row`);
  throw new StoreError(
    "collaboration.operation-partial",
    `Issue ${issueId} already belongs to the destination authority of move ${row.operationId}; this authority keeps it ` +
      `only until that move publishes, so it is not presented here. Reissue the move to publish it and release the display id.`,
    {
      issue_id: issueId,
      operation_id: row.operationId,
      phase: "switched",
      destination_authority: row.destinationAuthority,
      recovery:
        `Reissue \`${moveResumeCommand(db, row)}\` to publish the move, then read the record from ${row.destinationAuthority}.`,
    },
  );
}

/** SQL predicate excluding `switched` source records from issue listings and counts. */
export const SWITCHED_NOT_PRESENTED_SQL =
  "not exists (select 1 from issue_moves m where m.role = 'source' and m.phase = 'switched' and m.source_issue_id = issues.id)";

export const PROJECT_REFERENCES_DIR = "references";
export const PROJECT_REGISTER_FILE = "residuals.json";
export const _DEFAULT_PROJECT = "_default";

export type ProjectRegisterEntry = ResidualEntry & {
  source_plan: string;
  registered_at: string;
  lifecycle_id?: string;
};

export type ProjectRegisterDoc = {
  entries?: Record<string, ProjectRegisterEntry[]>;
  [key: string]: unknown;
};

/** Validate a legacy project register document (`projects/<id>/residuals.json`). */
export function validateProjectRegister(doc: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!isPlainObject(doc)) {
    return {
      ok: false,
      violations: [contractViolation("high", "project.register.invalid", "project register must be an object")],
    };
  }

  if (doc.entries === undefined) {
    violations.push(contractViolation("high", "project.register.missing-entries", "missing required field: entries"));
  } else if (!isPlainObject(doc.entries)) {
    violations.push(contractViolation("high", "project.register.invalid-entries", "entries must be an object keyed by plan id"));
  } else {
    for (const [key, entries] of Object.entries(doc.entries)) {
      if (key.trim() === "") {
        violations.push(contractViolation("medium", "project.register.invalid-key", "entries keys must be non-empty plan ids"));
      }
      if (!Array.isArray(entries)) {
        violations.push(
          contractViolation(
            "high",
            "project.register.invalid-entry-list",
            `entries[${JSON.stringify(key)}] must be an array of residual entries (one entry per residual; v1 multi-finding semantics)`,
          ),
        );
        continue;
      }
      for (const entry of entries) {
        violations.push(...validateResidual(entry).violations);
        if (!isPlainObject(entry)) continue;

        validateContractNonEmptyString(
          violations,
          entry.source_plan,
          "source_plan",
          "project.register.missing-source-plan",
          "project.register.invalid-source-plan",
        );
        if (entry.registered_at === undefined) {
          violations.push(contractViolation("high", "project.register.missing-registered-at", "missing required field: registered_at"));
        } else if (typeof entry.registered_at !== "string" || !DATE_RE.test(entry.registered_at)) {
          violations.push(contractViolation("medium", "project.register.invalid-registered-at", "registered_at must be YYYY-MM-DD"));
        }
        if (entry.lifecycle_id !== undefined && (typeof entry.lifecycle_id !== "string" || entry.lifecycle_id.trim() === "")) {
          violations.push(contractViolation("medium", "project.register.invalid-lifecycle-id", "lifecycle_id must be a non-empty string"));
        }
        if (typeof entry.source_plan === "string" && entry.source_plan.trim() !== "" && entry.source_plan !== key) {
          violations.push(
            contractViolation(
              "medium",
              "project.register.mismatched-source-plan",
              `source_plan ${JSON.stringify(entry.source_plan)} does not match the entries key ${JSON.stringify(key)} \u2014 entries are keyed by plan id`,
            ),
          );
        }
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

/** List theme-scoped research files under `<projectDir>/references/`. */
export function listProjectReferenceFiles(projectDir: string): string[] {
  const root = join(projectDir, PROJECT_REFERENCES_DIR);
  let entries: Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === PROJECT_REGISTER_FILE) continue;
    if (entry.isFile()) {
      files.push(entry.name);
    } else if (entry.isDirectory()) {
      let nested: Dirent[];
      try {
        nested = readdirSync(join(root, entry.name), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const child of nested) {
        if (child.isFile()) files.push(`${entry.name}/${child.name}`);
      }
    }
  }
  return files.sort();
}

export type FindingsEvidenceCode = "collaboration.observation-incomplete" | "collaboration.observation-stale";

export class FindingsEvidenceError extends Error {
  readonly code: FindingsEvidenceCode;
  readonly details: Record<string, unknown>;

  constructor(code: FindingsEvidenceCode, message: string, details: Record<string, unknown> = {}) {
    super(`[${code}] ${message}`);
    this.name = "FindingsEvidenceError";
    this.code = code;
    this.details = details;
  }
}

export type BindingErrorCode =
  | "linear.project-unregistered"
  | "linear.rebind-refused"
  | "linear.binding-invalid"
  | "linear.binding-absent"
  | "linear.revision-conflict"
  | "linear.binding-conflict"
  | "store.operation-conflict"
  | "store.not-active"
  | "store.corrupt";

export class BindingError extends Error {
  readonly code: BindingErrorCode;

  constructor(code: BindingErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "BindingError";
    this.code = code;
  }
}

export type ProjectBinding = {
  projectId: string;
  provider: string;
  workspace: string;
  team: string;
  remoteProject: string;
  revision: number;
  updatedAt: string;
};

export type ProjectBindingTarget = {
  provider: string;
  workspace: string;
  team: string;
  remoteProject: string;
};

export type ProjectBindingMutation = { operationId: string; expectedStoreRevision?: number };

export type ProjectBindingRead =
  | { kind: "bound"; binding: ProjectBinding }
  | { kind: "absent"; code: "linear.binding-absent"; message: string };

export type ProjectBindingReceipt = {
  projectId: string;
  provider: string;
  remoteProject: string;
  revision: number;
  changed: boolean;
  storeRevision: number;
};

export type ProjectIdentityLifecycle = "active" | "archived" | "superseded";

export type ProjectIdentity = {
  projectId: string;
  title: string;
  description: string | null;
  relativePath: string | null;
  lifecycle: ProjectIdentityLifecycle;
  revision: number;
  registeredAt: string | null;
  updatedAt: string | null;
  sourceHash: string | null;
};

export type ProjectRegisterInput = {
  projectId: string;
  title: string;
  description?: string | null;
  relativePath?: string;
};

export type ProjectPatch = {
  title?: string;
  description?: string | null;
  lifecycle?: ProjectIdentityLifecycle;
};

export type ProjectMutation = { operationId: string; expectedStoreRevision?: number };
export type ProjectReceipt = { projectId: string; revision: number; changed: boolean; storeRevision: number };

export type ProjectErrorCode =
  | "project.invalid-input"
  | "project.conflict"
  | "project.not-found"
  | "project.revision-conflict"
  | "store.not-active"
  | "store.corrupt"
  | "store.operation-conflict";

export class ProjectError extends Error {
  readonly code: ProjectErrorCode;

  constructor(code: ProjectErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "ProjectError";
    this.code = code;
  }
}

export type ProjectMilestoneStatus = "planned" | "active" | "delivered" | "dropped";

export type ProjectMilestoneDTO = {
  milestoneId: string;
  projectId: string;
  name: string;
  effortSessions: number | null;
  status: ProjectMilestoneStatus;
  ordinal: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
  totalIssues: number;
  openIssues: number;
  resolvedIssues: number;
  otherRetiredIssues: number;
};

export type MilestoneAdd = { projectId: string; name: string; effortSessions: number | null; ordinal: number };
export type MilestonePatch = { name?: string; effortSessions?: number | null; ordinal?: number; status?: ProjectMilestoneStatus };
export type MilestoneMutation = { operationId: string; expectedStoreRevision: number };
export type MilestoneReceipt = { projectId: string; milestoneId: string; revision: number; storeRevision: number; changed: boolean };
export type MilestoneIssueDTO = { id: string; title: string; acceptance: string; disposition: Disposition; revision: number };
export type MilestoneRead = {
  projectId: string;
  milestones: ProjectMilestoneDTO[];
  issues: Array<MilestoneIssueDTO & { milestoneId: string }>;
  unassignedIssues: number;
};
export type MilestoneNamesRead = { milestones: Array<{ projectId: string; name: string }> };

export type MilestoneErrorCode =
  | "milestone.schema-outdated"
  | "store.not-active"
  | "store.corrupt"
  | "milestone.project-not-found"
  | "milestone.not-found"
  | "milestone.project-mismatch"
  | "milestone.invalid-input"
  | "milestone.revision-conflict"
  | "milestone.operation-conflict"
  | "store.operation-conflict"
  | "milestone.invalid-transition"
  | "milestone.open-issues"
  | "milestone.not-empty";

export class MilestoneError extends Error {
  readonly code: MilestoneErrorCode;

  constructor(code: MilestoneErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "MilestoneError";
    this.code = code;
  }
}

/** Bounded migration batch limit for remote provider exports. */
export const REMOTE_MIGRATION_BATCH_LIMIT = 100;

export type RemoteMilestone = Readonly<{
  milestoneId: string;
  name: string;
  effortSessions: number | null;
  status: ProjectMilestoneStatus;
  ordinal: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
}>;

export type RemoteMigrationIssue = Readonly<{
  issueRef: IssueRef;
  fields: Record<string, unknown>;
  occurrences: readonly Record<string, unknown>[];
  transitions: readonly Record<string, unknown>[];
  relations: readonly Record<string, unknown>[];
  provenance: readonly Record<string, unknown>[];
  projectMoves: readonly Record<string, unknown>[];
}>;

export type RemoteMigrationManifest = Readonly<{
  version: 1;
  migrationId: string;
  projectId: string;
  source: Readonly<{ repoKey: string; storeId: string; epoch: number; revision: number }>;
  milestones: readonly RemoteMilestone[];
  issues: readonly RemoteMigrationIssue[];
}>;

export type CoordinationRole = "coordinator";
export type CoordinationSeat = { role: CoordinationRole; sessionId: string };
export type ResidualInput = Omit<CaptureInput, "projectId">;

export type PlanCoordinationOperation =
  | { kind: "prepare"; config?: PlanPrepareConfig }
  | { kind: "progress"; progress: PlanProgress }
  | { kind: "residual-add"; entries: ResidualInput[] }
  | { kind: "residual-close"; issueId: string; disposition: TerminalDisposition; evidence: ClosureEvidence; expectedIssueRevision: number }
  | { kind: "complete"; evidence: CompletionEvidence; delivery?: DeliveryResultInput; evidence_file?: string };

export type DeliveryRoute = "report-only" | "development" | "integration";

export type WorkflowExecutionOperation =
  | { kind: "phase"; phase: NonNullable<WorkflowSnapshot["phase"]>; compassPath: string }
  | { kind: "lifecycle"; status: WorkflowSnapshot["status"]; reason: string }
  | { kind: "execution-policy"; policy: NonNullable<WorkflowSnapshot["execution_policy"]> }
  | { kind: "delivery-worktree"; path: string; reason?: string }
  | { kind: "delivery"; delivery: NonNullable<WorkflowSnapshot["delivery"]> }
  | { kind: "delivery-anchors"; branch: { base?: string; work?: string; target?: string }; reason: string }
  | { kind: "delivery-snapshot"; head_ref: string; head_sha: string; reason: string; accept_rewritten?: true }
  | {
      kind: "checkout";
      path: string;
      purpose?: WorkflowOperationCheckoutPurpose;
      state?: WorkflowOperationCheckoutState;
      reason: string;
    }
  | { kind: "compass-ref"; compassPath: string; reason: string }
  | { kind: "plan-rows"; rows: readonly { id: string; title: string; file: string }[] };

/** Structural shape of opened sources handed to a `StoreReadQuery`. */
export type StoreReadSourcesShape<
  TDocument = unknown,
  TCollaboration = { db: StoreDb },
  TRemote = unknown,
  TExecution = { db: StoreDb },
> = {
  context: StoreContext;
  documents: readonly TDocument[];
  collaboration: TCollaboration | null;
  remote: TRemote | null;
  execution: TExecution | null;
};

/** View query descriptor executed inside `withStoreRead`. */
export type StoreReadQuery<T, TSources = StoreReadSourcesShape> = {
  view: string;
  needsProjection: boolean;
  documents: "required" | "not-requested";
  collaboration: { scope: CollaborationScope; required: boolean; projectIds?: readonly string[] } | null;
  execution: "not-requested" | "required" | "optional";
  run(sources: TSources): { data: T; collaborationGap?: string };
};

export type AuthorityRoute = "execution";

export type AuthorityVerdict = Readonly<{
  route: AuthorityRoute;
  handle: Readonly<{ storeId: string; epoch: number }>;
}>;

export type PortableSubjectPolicy = Readonly<{
  revision: "preserve" | "advance";
  milestoneId: "source" | null;
  appendProjectMove: false | Readonly<{ project: string; actor: string; reason: string; at: string }>;
}>;

/** Convert a carried move/migration issue copy into a portable remote-ready subject. */
export function portableSubjectOfCopy(copy: MoveCopy, policy: PortableSubjectPolicy): Record<string, unknown> {
  const issue = copy.issue;
  const sourceRevision = typeof issue.revision === "number" ? issue.revision : 1;
  const revision = policy.revision === "advance" ? sourceRevision + 1 : sourceRevision;
  return {
    fields: {
      title: issue.title,
      kind: issue.kind,
      severity: issue.severity,
      disposition: issue.disposition,
      impact: issue.impact,
      acceptance: issue.acceptance,
      owner: issue.owner ?? null,
      registeredAt: issue.registered_at ?? null,
      closedAt: issue.closed_at ?? null,
      closureNote: issue.closure_note ?? null,
      createdAt: issue.created_at,
      updatedAt: issue.updated_at,
      revision,
      milestoneId: policy.milestoneId === "source" ? (issue.milestone_id ?? null) : null,
    },
    occurrences: copy.occurrences.map((row) => ({
      eventId: randomUUID(),
      occurrenceKey: row.occurrence_key,
      sourceKind: row.source_kind,
      sourceIdentity: row.source_identity,
      rootCauseKey: row.root_cause_key,
      acceptanceKey: row.acceptance_key,
      location: row.location,
      observedBehavior: row.observed_behavior,
      evidence: JSON.parse(String(row.evidence_json ?? "[]")) as string[],
      discoveredAt: row.discovered_at ?? null,
      recordedAt: row.recorded_at,
      imported: row.imported === 1,
    })),
    transitions: copy.transitions.map((row) => ({
      eventId: randomUUID(),
      fromDisposition: row.from_disposition,
      toDisposition: row.to_disposition,
      actor: row.actor ?? null,
      occurredAt: row.occurred_at ?? null,
      recordedAt: row.recorded_at,
      reason: row.reason,
      evidence: JSON.parse(String(row.evidence_json ?? "{}")),
      issueRevision: row.issue_revision,
      imported: row.imported === 1,
    })),
    relations: copy.relations.map((edge) => ({ relation: edge.relation, target: edge.toRef })),
    provenance: copy.provenance.map((row) => ({
      eventId: randomUUID(),
      kind: row.kind,
      target: row.target,
      sourceHash: row.source_hash,
      origin: row.origin,
      legacyProject: row.legacy_project ?? null,
      legacyBucket: row.legacy_bucket ?? null,
      legacyEntryId: row.legacy_entry_id ?? null,
      legacyRecord: row.legacy_json == null ? null : (JSON.parse(String(row.legacy_json)) as unknown),
      importedAt: row.imported_at ?? null,
    })),
    projectMoves: [
      ...copy.projectMoves.map((row) => ({
        eventId: randomUUID(),
        fromProject: row.from_project_id,
        toProject: row.to_project_id,
        actor: row.actor,
        reason: row.reason,
        occurredAt: row.occurred_at,
        recordedAt: row.recorded_at ?? null,
        issueRevision: row.issue_revision,
      })),
      ...(policy.appendProjectMove === false
        ? []
        : [
            {
              eventId: randomUUID(),
              fromProject: issue.project_id,
              toProject: policy.appendProjectMove.project,
              actor: policy.appendProjectMove.actor,
              reason: policy.appendProjectMove.reason,
              occurredAt: policy.appendProjectMove.at,
              recordedAt: policy.appendProjectMove.at,
              issueRevision: revision,
            },
          ]),
    ],
  };
}

function canonicalRefusal(detail: string): ExecutionError {
  return new ExecutionError(
    "execution.canonical-value",
    `${detail} is not a canonical execution value \u2014 canonical form is never normalized; supply a canonical value and retry`,
  );
}

function canonicalString(value: string): string {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw canonicalRefusal("a string carrying an unpaired high surrogate");
      index++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw canonicalRefusal("a string carrying an unpaired low surrogate");
    }
  }
  return JSON.stringify(value);
}

function canonicalNumber(value: number): string {
  if (!Number.isFinite(value)) throw canonicalRefusal(`the non-finite number ${String(value)}`);
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw canonicalRefusal(`the unsafe integer ${value}`);
  return String(value);
}

function canonicalArray(value: readonly unknown[], ancestors: Set<object>): string {
  if (ancestors.has(value)) throw canonicalRefusal("a cyclic structure");
  ancestors.add(value);
  const parts: string[] = [];
  for (let index = 0; index < value.length; index++) parts.push(canonical(value[index], ancestors));
  ancestors.delete(value);
  return `[${parts.join(",")}]`;
}

function canonicalObject(value: object, ancestors: Set<object>): string {
  if (ancestors.has(value)) throw canonicalRefusal("a cyclic structure");
  ancestors.add(value);
  const record = value as Record<string, unknown>;
  const parts = Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(record[key], ancestors)}`);
  ancestors.delete(value);
  return `{${parts.join(",")}}`;
}

function canonical(value: unknown, ancestors: Set<object>): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "string":
      return canonicalString(value);
    case "number":
      return canonicalNumber(value);
    case "object":
      break;
    default:
      throw canonicalRefusal(`an unsupported ${typeof value} value`);
  }
  if (Array.isArray(value)) return canonicalArray(value, ancestors);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw canonicalRefusal("an object whose prototype is neither Object.prototype nor null");
  }
  return canonicalObject(value as object, ancestors);
}

/** Serialize an execution value into canonical UTF-8 JSON with trailing LF. */
export function serializeExecutionValue(value: unknown): string {
  return `${canonical(value, new Set())}\n`;
}

const KIND_KEY_LENGTHS: Record<ExecutionKind, number> = {
  root: 0,
  workflow: 1,
  plan: 2,
  session: 3,
  "integration-lease": 1,
  input: 2,
};

function isExecutionKind(value: unknown): value is ExecutionKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(KIND_KEY_LENGTHS, value);
}

const TOKEN_PREFIX = "exec-v1";
const STORE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DECIMAL_RE = /^(0|[1-9][0-9]*)$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const TOKEN_KEY_DECODER = new TextDecoder("utf-8", { fatal: true });

export type ParsedExecutionToken = {
  kind: ExecutionKind;
  storeId: string;
  epoch: number;
  key: readonly string[];
  revision: number;
};

export type ExecutionTokenExpectation = {
  kind: ExecutionKind;
  storeId: string;
  epoch: number;
  key: readonly string[];
  revision?: number;
};

function tokenRefusal(detail: string): ExecutionError {
  return new ExecutionError("execution.token-invalid", detail);
}

function canonicalIntegerText(value: number, what: string): string {
  if (!Number.isInteger(value) || !Number.isSafeInteger(value) || value <= 0) {
    throw tokenRefusal(`${what} must be a positive safe integer \u2014 got ${String(value)}`);
  }
  return String(value);
}

function positiveDecimal(text: string, what: string): number {
  if (!DECIMAL_RE.test(text)) {
    throw tokenRefusal(
      `${what} must be a plain decimal without sign, whitespace or leading zeros \u2014 got ${JSON.stringify(text)}`,
    );
  }
  const value = Number(text);
  if (value === 0) throw tokenRefusal(`${what} must be greater than 0 \u2014 got ${JSON.stringify(text)}`);
  if (value > Number.MAX_SAFE_INTEGER) {
    throw tokenRefusal(`${what} exceeds Number.MAX_SAFE_INTEGER \u2014 got ${JSON.stringify(text)}`);
  }
  return value;
}

function assertKeyShape(kind: ExecutionKind, key: readonly string[]): void {
  const expected = KIND_KEY_LENGTHS[kind];
  if (key.length !== expected) {
    throw tokenRefusal(`a ${kind} token key carries ${expected} part(s) \u2014 got ${key.length}`);
  }
  for (const part of key) {
    if (!isNonEmptyString(part)) throw tokenRefusal(`every ${kind} token key part must be a non-empty string`);
  }
  if (kind === "session" && key[1] !== "coordinator") {
    throw tokenRefusal(`a session token key carries role coordinator as its second part \u2014 got ${JSON.stringify(key[1])}`);
  }
}

function encodeTokenKey(key: readonly string[]): string {
  return Buffer.from(serializeExecutionValue(key), "utf8").toString("base64url");
}

function decodeTokenKey(key64: string, kind: ExecutionKind): readonly string[] {
  if (!BASE64URL_RE.test(key64)) throw tokenRefusal("a token key must be unpadded base64url");
  let decoded: unknown;
  try {
    decoded = JSON.parse(TOKEN_KEY_DECODER.decode(Buffer.from(key64, "base64url")));
  } catch {
    throw tokenRefusal("a token key must be base64url-wrapped UTF-8 JSON");
  }
  if (!Array.isArray(decoded) || decoded.some((part) => typeof part !== "string")) {
    throw tokenRefusal("a token key must decode to a JSON array of strings");
  }
  const key = decoded as string[];
  assertKeyShape(kind, key);
  return key;
}

/** Build the `exec-v1:<kind>:<store UUID>:<epoch>:<key64>:<revision>` token. */
export function executionToken(
  kind: ExecutionKind,
  storeId: string,
  epoch: number,
  key: readonly string[],
  revision: number,
): ExecutionToken {
  if (!isExecutionKind(kind)) throw tokenRefusal(`unknown execution kind ${JSON.stringify(kind)}`);
  if (!STORE_UUID_RE.test(storeId)) throw tokenRefusal(`a store identity must be a lowercase UUID \u2014 got ${JSON.stringify(storeId)}`);
  assertKeyShape(kind, key);
  const epochText = canonicalIntegerText(epoch, "the epoch");
  const revisionText = canonicalIntegerText(revision, "the revision");
  return `${TOKEN_PREFIX}:${kind}:${storeId}:${epochText}:${encodeTokenKey(key)}:${revisionText}` as ExecutionToken;
}

/** Parse and grammar-check an `exec-v1` token. */
export function parseExecutionToken(value: unknown): ParsedExecutionToken {
  if (typeof value !== "string") throw tokenRefusal(`an execution token must be a string \u2014 got ${typeof value}`);
  const parts = value.split(":");
  if (parts.length !== 6) throw tokenRefusal(`an execution token has 6 colon-separated parts \u2014 got ${parts.length}`);
  const [prefix, kindText, storeId, epochText, key64, revisionText] = parts;
  if (prefix !== TOKEN_PREFIX) throw tokenRefusal(`an execution token starts with ${TOKEN_PREFIX} \u2014 got ${JSON.stringify(prefix)}`);
  if (!isExecutionKind(kindText)) throw tokenRefusal(`unknown execution kind ${JSON.stringify(kindText)}`);
  const kind = kindText;
  if (!STORE_UUID_RE.test(storeId)) throw tokenRefusal(`a store identity must be a lowercase UUID \u2014 got ${JSON.stringify(storeId)}`);
  const epoch = positiveDecimal(epochText, "the epoch");
  const revision = positiveDecimal(revisionText, "the revision");
  return { kind, storeId, epoch, key: decodeTokenKey(key64, kind), revision };
}

export type CompositeKind = "residual-add" | "residual-close" | "issue-move";
export type StoredCompositeKind = CompositeKind | "execution-register" | "execution-import";

export type CompositeKey = Readonly<{ executionStoreId: string; executionEpoch: number; operationId: string }>;

export type CollaborationStamp = Readonly<{
  repoKey: string;
  mode: "local" | "mirror" | "remote";
  storeId: string;
  epoch: number;
}>;

export type CompositeIntent = Readonly<{
  key: CompositeKey;
  kind: CompositeKind;
  requestHash: string;
  target: CollaborationStamp;
  scope: { workflowId: string | null; planId: string | null };
  actor: string;
  expectedExecution: ExecutionToken;
  frozenPayload: string;
}>;

export type StoredCompositeIntent = Omit<CompositeIntent, "kind"> & { kind: StoredCompositeKind };

export type DeclineCause = Readonly<{ code: string; message: string; details: Record<string, unknown> | null }>;

export type CompositeReservation = Readonly<{
  outcome: "reserved" | "resume";
  reservedRevision: number;
  requestHash: string;
}>;

export type CollaborationEffectReceipt = Readonly<{
  key: CompositeKey;
  requestHash: string;
  collaborationRevision: number;
  committedAt: string;
  facts: string;
}>;
