/**
 * see skills/mstar-artifacts/references/status-and-residuals.md — shared
 * coordination error vocabulary, protected-write authorization context,
 * stored coordination validators, and persist payload contracts.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { ValidationResult } from "./core.js";
import { MSTAR_REVIEW_V1_PAYLOAD_SCHEMA } from "./qcreview-schema.js";

/** Stable refusal codes of ordinary coordinator and protected workflow writes. */
export const COORDINATION_ERROR_CODES = [
  "plan.prepare.working-branch-control",
  "plan.prepare.control-branch-unresolved",
  "coordination.harness-not-found",
  "coordination.workflow-not-found",
  "coordination.plan-not-found",
  "coordination.scope-mismatch",
  "coordination.path-mismatch",
  "coordination.session-not-found",
  "coordination.session-role",
  "coordination.invalid-session-id",
  "coordination.identity-missing",
  "coordination.identity-mismatch",
  "coordination.leaf-seat",
  "coordination.version-conflict",
  "coordination.invalid-transition",
  "coordination.prepare-status",
  "coordination.progress-phase",
  "coordination.progress-transition",
  "coordination.plan-status",
  "coordination.workflow-not-running",
  "coordination.merge-lease-foreign",
  "coordination.merge-lease-stopped-owner",
  "coordination.findings-open",
  "coordination.invalid-input",
  "coordination.forbidden-field",
  "coordination.not-in-git",
  "coordination.git-unavailable",
  "coordination.git-scratch-unavailable",
  "coordination.git-proof",
  "coordination.delivery-unresolved",
  "coordination.delivery-diverged",
  "coordination.local-store-required",
  "coordination.direct-write-refused",
  "coordination.scoped-writer-required",
  "coordination.unknown-operation",
  "coordination.store",
  "coordination.recovery-self-settlement",
  "coordination.root-register-unwritable",
  // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
  "coordination.layer-unpublished",
  // see skills/mstar-iteration/references/pr-stack.md
  "coordination.layer-build-unproven",
  // see skills/mstar-phase-gates/references/verification.md
  "coordination.steering-unresolved",
] as const;

export type CoordinationErrorCode = (typeof COORDINATION_ERROR_CODES)[number];

/**
 * Stable exception of the coordination surface: `code` is the consumer
 * contract, `details` carries the machine-readable context.
 */
export class CoordinationError extends Error {
  readonly code: CoordinationErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: CoordinationErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "CoordinationError";
    this.code = code;
    this.details = details;
  }
}

/** True when `value` is a non-null, non-array object. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Non-empty trimmed string predicate. */
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** `sha256:<64 lowercase hex>` of the exact bytes handed in. */
export function artifactVersion(bytes: Buffer | string): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/** SHA-256 (bare lowercase hex) of the exact bytes handed in. */
export function sha256Bytes(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Artifact bytes read once: payload + byte version from that same read. */
export type ArtifactBytes = { payload: unknown; version: string };

/**
 * Read an artifact once and derive both payload and version from the same
 * bytes. Missing file returns `undefined`; malformed JSON throws.
 */
export function readArtifactBytes(filePath: string): ArtifactBytes | undefined {
  if (!existsSync(filePath)) return undefined;
  const bytes = readFileSync(filePath);
  const version = artifactVersion(bytes);
  let payload: unknown;
  try {
    payload = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new CoordinationError(
      "coordination.store",
      "Coordination document contains invalid JSON. Inspect the reported path and parse cause with mstar status validate.",
      {
        path: filePath,
        cause: (error as Error).message,
      },
    );
  }
  return { payload, version };
}

/**
 * Canonicalize a target: realpath when it exists (symlinks resolved), else the
 * realpath of its nearest existing ancestor with the missing tail re-attached.
 */
export function canonicalTarget(target: string): string {
  const abs = resolve(target);
  let dir = abs;
  const tail: string[] = [];
  for (;;) {
    if (existsSync(dir)) {
      try {
        return join(realpathSync(dir), ...tail);
      } catch {
        return abs;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return abs;
    tail.unshift(basename(dir));
    dir = parent;
  }
}

/** Protected document class, decided by the caller's resolved path table. */
export type ProtectedWriteKind = "root" | "snapshot";

type WriteAuthorization = { target: string; operation: "put" | "delete" };

const writeAuthorizations = new AsyncLocalStorage<WriteAuthorization[]>();

/**
 * Run `fn` inside the private authorization context for `target`.
 */
export async function withProtectedWrite<T>(
  target: string,
  operation: "put" | "delete",
  fn: () => T | Promise<T>,
): Promise<T> {
  const inherited = writeAuthorizations.getStore() ?? [];
  return writeAuthorizations.run([...inherited, { target: canonicalTarget(target), operation }], async () => fn());
}

/** `true` when the current async context authorized exactly this target+operation. */
export function isWriteAuthorized(target: string, operation: "put" | "delete"): boolean {
  const active = writeAuthorizations.getStore();
  if (active === undefined || active.length === 0) return false;
  const canonical = canonicalTarget(target);
  return active.some((entry) => entry.target === canonical && entry.operation === operation);
}

/**
 * Refuse an un-authorized write to a protected target.
 */
export function assertProtectedWriteAuthorized(
  target: string,
  operation: "put" | "delete",
  kind: ProtectedWriteKind,
): void {
  const canonical = canonicalTarget(target);
  if (isWriteAuthorized(canonical, operation)) return;
  throw new CoordinationError(
    "coordination.direct-write-refused",
    "Raw writes are refused for protected coordination documents. Use the operation that owns the artifact; inspect registered state with mstar status validate.",
    { path: canonical, operation, kind },
  );
}

/** Exact-key contract: unknown keys anywhere are rejected before mutation. */
export function assertExactKeys(value: Record<string, unknown>, allowed: readonly string[], what: string): void {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length > 0) {
    throw new CoordinationError(
      "coordination.forbidden-field",
      "Payload contains unexpected keys. See the allowed and unexpected key lists; inspect registered state with mstar status validate.",
      { what, unexpected: extra, allowed: [...allowed] },
    );
  }
}

/** Coordinator progress reported for the explicitly addressed row. */
export type PlanProgressStatus = "InProgress" | "InReview" | "Blocked";
export type PlanProgress = {
  status: PlanProgressStatus;
  summary: string;
  evidence_paths?: string[];
  track_branches?: string[];
};

/** Hash-pinned reference to a submitted evidence file. */
export type EvidenceRef = { path: string; sha256: string };
export type AcceptanceGate = "mandatory" | "pm-acceptance";
export type FindingsCleanupMode = "zero-residual" | "allow-residual";
export type PlanPrepareConfig = {
  worktreePath?: string;
  workingBranch?: string;
  acceptanceGate?: AcceptanceGate;
  findingsCleanup?: FindingsCleanupMode;
  /**
   * see packages/engine/src/domains/workflow/cleanup.ts (CleanupOperationClaims) - add or remove one
   * `metadata.cleanup_protective_worktree_paths` membership. This is the supported writer and clear path for the
   * cleanup keep claim, so it is admitted on a `Done` row, where the ordinary config members refuse. It is the only
   * config member a closed lifecycle never receives, which is why a closed workflow's claim is not a cleanup refusal.
   */
  protectWorktreePath?: string;
  unprotectWorktreePath?: string;
};
export type CompletionEvidence = {
  source_sha?: string;
  review_base?: string;
  review_head?: string;
  qc: { decision: "Approve" | "Approve with residuals"; reports: string[]; consolidated: string };
  acceptance: { gate: AcceptanceGate; decision: "pass"; report: string };
};
/** The delivery block a direct completion states: the performed serial merge and the layer ref that publishes it. */
export type DeliveryResultInput = { base_sha: string; result_sha: string; layer_ref: string };
export type CompletionRecord = {
  source_branch: string | null;
  source_sha: string | null;
  worktree_path: string | null;
  review_base: string | null;
  review_head: string | null;
  qc: { decision?: string; reports: EvidenceRef[]; consolidated?: EvidenceRef };
  // Absent acceptance members are omitted at runtime; the report type keeps
  // existing completion readers compiling while partial evidence is advisory.
  acceptance: { gate?: string; decision?: string; report: EvidenceRef };
  delivery?: { base_sha: string; result_sha: string; layer_ref: string };
  completed_by: string;
  completed_at: string;
  operation_id?: string;
  evidence_file?: string | null;
};
export type PreparedCoordination = {
  // see docs/adr/implemented/process/2026-11-11-acceptance-carrier-rename.md — historical stored field name retained for recorded rows
  qa_gate: AcceptanceGate;
  findings_cleanup: FindingsCleanupMode;
  prepared_by: string;
  prepared_at: string;
};
export type CoordinatorBinding = { session_id: string; session_file: string; bound_at: string };
/** Identity recovery record (`attested_at` records stop attestation time for interrupted integration recovery). */
export type CoordinationIdentityRecovery = {
  operation_id: string;
  request_hash: string;
  workflow_id: string;
  prior_session_id: string;
  session_id: string;
  authorization_ref: string;
  reason: string;
  stopped_session_ids: string[];
  snapshot_version_before: string;
  compass_version: string;
  recovered_at: string;
  attested_at?: string;
};
export type SnapshotCoordination = {
  coordinator: CoordinatorBinding;
  identity_recoveries?: CoordinationIdentityRecovery[];
};
export type RowCoordination = {
  revision: number;
  prepared?: PreparedCoordination;
  progress?: PlanProgress;
  completion?: CompletionRecord;
};
export const PLAN_PROGRESS_STATUSES: readonly PlanProgressStatus[] = ["InProgress", "InReview", "Blocked"];

const SHA256_HEX = /^[0-9a-f]{64}$/;
const GIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HASH_RE = /^sha256:[0-9a-f]{64}$/;

function invalid(code: string, message: string): ValidationResult {
  return { ok: false, severity: "high", code, message };
}

function validateBinding(value: unknown, what: string): ValidationResult[] {
  if (!isPlainObject(value)) return [invalid("coordination.row.binding-shape", `${what} must be an object`)];
  const violations: ValidationResult[] = [];
  const extra = Object.keys(value).filter((key) => !["session_id", "session_file", "bound_at"].includes(key));
  if (extra.length > 0) {
    violations.push(invalid("coordination.row.binding-field", `${what} has unexpected key(s): ${extra.join(", ")}`));
  }
  if (!isNonEmptyString(value.session_id)) {
    violations.push(invalid("coordination.row.binding-field", `${what}.session_id must be a non-empty string`));
  }
  if (!isNonEmptyString(value.session_file) || !isAbsolute(String(value.session_file))) {
    violations.push(invalid("coordination.row.binding-field", `${what}.session_file must be an absolute path`));
  }
  if (!isNonEmptyString(value.bound_at)) {
    violations.push(invalid("coordination.row.binding-field", `${what}.bound_at must be a timestamp`));
  }
  return violations;
}

function validateEvidenceRef(value: unknown, what: string): ValidationResult[] {
  if (!isPlainObject(value)) return [invalid("coordination.row.evidence-shape", `${what} must be a hash-pinned reference`)];
  const violations: ValidationResult[] = [];
  const extra = Object.keys(value).filter((key) => !["path", "sha256"].includes(key));
  if (extra.length > 0) {
    violations.push(invalid("coordination.row.evidence-field", `${what} has unexpected key(s): ${extra.join(", ")}`));
  }
  if (!isNonEmptyString(value.path) || !isAbsolute(String(value.path))) {
    violations.push(invalid("coordination.row.evidence-field", `${what}.path must be an absolute path`));
  }
  if (!isNonEmptyString(value.sha256) || !SHA256_HEX.test(String(value.sha256))) {
    violations.push(invalid("coordination.row.evidence-field", `${what}.sha256 must be 64 lowercase hex`));
  }
  return violations;
}

/** Validate a stored `PlanProgress` (`status`, `summary`, `evidence_paths`, `track_branches`). */
export function validatePlanProgress(value: unknown, what = "coordination.progress"): ValidationResult[] {
  if (!isPlainObject(value)) return [invalid("coordination.row.progress-shape", `${what} must be an object`)];
  const violations: ValidationResult[] = [];
  const extra = Object.keys(value).filter(
    (key) => !["status", "summary", "evidence_paths", "track_branches"].includes(key),
  );
  if (extra.length > 0) {
    violations.push(invalid("coordination.row.progress-field", `${what} has unexpected key(s): ${extra.join(", ")}`));
  }
  if (!PLAN_PROGRESS_STATUSES.includes(value.status as PlanProgressStatus)) {
    violations.push(
      invalid("coordination.row.progress-field", `${what}.status must be one of ${PLAN_PROGRESS_STATUSES.join(", ")}`),
    );
  }
  if (!isNonEmptyString(value.summary)) {
    violations.push(invalid("coordination.row.progress-field", `${what}.summary must be a non-empty string`));
  }
  if (
    value.evidence_paths !== undefined &&
    (!Array.isArray(value.evidence_paths) || !value.evidence_paths.every(isNonEmptyString))
  ) {
    violations.push(invalid("coordination.row.progress-field", `${what}.evidence_paths must be an array of paths`));
  }
  if (value.track_branches !== undefined) {
    if (!Array.isArray(value.track_branches) || !value.track_branches.every(isNonEmptyString)) {
      violations.push(
        invalid("coordination.row.progress-field", `${what}.track_branches must be an array of branch names`),
      );
    }
  }
  return violations;
}

export type RowValidationRoute = "integration" | "standalone-development" | "standalone-report-only";

export function validatePreparedCoordination(value: unknown, what = "coordination.prepared"): ValidationResult[] {
  if (!isPlainObject(value)) return [invalid("coordination.row.prepared-shape", `${what} must be an object`)];
  const allowed = ["qa_gate", "findings_cleanup", "prepared_by", "prepared_at"];
  const violations = Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => invalid("coordination.row.prepared-field", `${what} has unexpected key: ${key}`));
  if (value.qa_gate !== "mandatory" && value.qa_gate !== "pm-acceptance") {
    violations.push(invalid("coordination.row.prepared-field", `${what}.qa_gate is invalid`));
  }
  if (value.findings_cleanup !== "zero-residual" && value.findings_cleanup !== "allow-residual") {
    violations.push(invalid("coordination.row.prepared-field", `${what}.findings_cleanup is invalid`));
  }
  for (const key of ["prepared_by", "prepared_at"]) {
    if (!isNonEmptyString(value[key])) {
      violations.push(invalid("coordination.row.prepared-field", `${what}.${key} is required`));
    }
  }
  return violations;
}

/**
 * The acceptance member of one stored completion record, whichever spelling the
 * row carries (`acceptance` or legacy `qa`).
 */
export function storedAcceptanceOf(record: Record<string, unknown>): Record<string, unknown> | undefined {
  if (record.acceptance !== undefined && record.qa !== undefined) return undefined;
  const member = record.acceptance ?? record.qa;
  return isPlainObject(member) ? member : undefined;
}

function storedDeliveryOf(record: Record<string, unknown>): Record<string, unknown> | undefined {
  const member = record.delivery;
  return isPlainObject(member) ? member : undefined;
}

function validateCompletionRecord(value: unknown, what: string, route: RowValidationRoute): ValidationResult[] {
  if (!isPlainObject(value)) return [invalid("coordination.row.completion-shape", `${what} must be an object`)];
  const allowed = ["source_branch", "source_sha", "worktree_path", "review_base", "review_head", "qc", "acceptance", "qa", "delivery", "completed_by", "completed_at", "operation_id", "evidence_file"];
  const violations = Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => invalid("coordination.row.completion-field", `${what} has unexpected key: ${key}`));
  const reportOnly = route === "standalone-report-only";
  if (!(reportOnly && value.source_branch === null) && !isNonEmptyString(value.source_branch)) {
    violations.push(invalid("coordination.row.completion-field", `${what}.source_branch must identify the recorded source branch`));
  }
  if (value.operation_id !== undefined && !isNonEmptyString(value.operation_id)) {
    violations.push(invalid("coordination.row.completion-field", `${what}.operation_id must be a non-empty string`));
  }
  if (value.evidence_file !== undefined && value.evidence_file !== null && !isNonEmptyString(value.evidence_file)) {
    violations.push(invalid("coordination.row.completion-field", `${what}.evidence_file must be an absolute path or null`));
  }
  for (const key of ["completed_by", "completed_at"]) {
    if (!isNonEmptyString(value[key])) violations.push(invalid("coordination.row.completion-field", `${what}.${key} is required`));
  }
  for (const key of ["source_sha", "review_head"]) {
    const item = value[key];
    if (!(reportOnly && item === null) && (typeof item !== "string" || !GIT_SHA.test(item))) {
      violations.push(invalid("coordination.row.completion-field", `${what}.${key} must be a full Git object id${reportOnly ? " or null" : ""}`));
    }
  }
  if (
    value.review_base !== undefined &&
    value.review_base !== null &&
    (typeof value.review_base !== "string" || !GIT_SHA.test(value.review_base))
  ) {
    violations.push(invalid("coordination.row.completion-field", `${what}.review_base must be a full Git object id or null`));
  }
  if (!(reportOnly && value.worktree_path === null) && (!isNonEmptyString(value.worktree_path) || !isAbsolute(value.worktree_path))) {
    violations.push(invalid("coordination.row.completion-field", `${what}.worktree_path must be an absolute source checkout${reportOnly ? " or null" : ""}`));
  }
  if (!isPlainObject(value.qc)) {
    violations.push(invalid("coordination.row.completion-field", `${what}.qc must record QC evidence`));
  } else {
    for (const key of Object.keys(value.qc)) {
      if (!["decision", "reports", "consolidated"].includes(key)) {
        violations.push(invalid("coordination.row.completion-field", `${what}.qc has unexpected key: ${key}`));
      }
    }
    if (
      value.qc.decision !== undefined &&
      value.qc.decision !== "Approve" &&
      value.qc.decision !== "Approve with residuals"
    ) {
      violations.push(invalid("coordination.row.completion-field", `${what}.qc.decision must record an approving decision when present`));
    }
    if (!Array.isArray(value.qc.reports)) {
      violations.push(invalid("coordination.row.completion-field", `${what}.qc.reports must be an array`));
    } else {
      for (const [index, report] of value.qc.reports.entries()) violations.push(...validateEvidenceRef(report, `${what}.qc.reports[${index}]`));
    }
    if (value.qc.consolidated !== undefined) {
      violations.push(...validateEvidenceRef(value.qc.consolidated, `${what}.qc.consolidated`));
    }
  }
  const acceptance = storedAcceptanceOf(value);
  if (acceptance === undefined) {
    violations.push(invalid("coordination.row.completion-field", `${what}.acceptance must record passing acceptance evidence`));
  } else {
    for (const key of Object.keys(acceptance)) {
      if (!["gate", "decision", "report"].includes(key)) {
        violations.push(invalid("coordination.row.completion-field", `${what}.acceptance has unexpected key: ${key}`));
      }
    }
    if (acceptance.gate !== undefined && acceptance.gate !== "mandatory" && acceptance.gate !== "pm-acceptance") {
      violations.push(invalid("coordination.row.completion-field", `${what}.acceptance.gate must record an acceptance gate when present`));
    }
    if (acceptance.decision !== undefined && acceptance.decision !== "pass") {
      violations.push(invalid("coordination.row.completion-field", `${what}.acceptance.decision must record a passing decision when present`));
    }
    if (acceptance.report !== undefined) {
      violations.push(...validateEvidenceRef(acceptance.report, `${what}.acceptance.report`));
    }
  }
  const delivery = storedDeliveryOf(value);
  if (route !== "integration" && value.delivery !== undefined) {
    violations.push(invalid("coordination.row.completion-field", `${what}.delivery is only valid for integration delivery`));
  }
  if (route === "integration" && delivery === undefined) {
    violations.push(invalid("coordination.row.completion-field", `${what}.delivery is required for verified integration delivery`));
  }
  if (delivery !== undefined) {
    const fields = ["base_sha", "result_sha", "layer_ref"];
    for (const member of Object.keys(delivery)) {
      if (!fields.includes(member)) violations.push(invalid("coordination.row.completion-field", `${what}.delivery has unexpected key: ${member}`));
    }
    for (const member of fields) {
      if (!isNonEmptyString(delivery[member])) violations.push(invalid("coordination.row.completion-field", `${what}.delivery.${member} is required`));
    }
    for (const member of ["base_sha", "result_sha"]) {
      if (typeof delivery[member] !== "string" || !GIT_SHA.test(delivery[member])) {
        violations.push(invalid("coordination.row.completion-field", `${what}.delivery.${member} must be a full Git object id`));
      }
    }
  }
  return violations;
}

/** Validate a stored `RowCoordination` record. */
export function validateRowCoordination(value: unknown, what = "coordination", route: RowValidationRoute = "integration"): ValidationResult[] {
  if (!isPlainObject(value)) return [invalid("coordination.row.shape", `${what} must be an object`)];
  const allowed = ["revision", "prepared", "progress", "completion"];
  const violations: ValidationResult[] = Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => invalid("coordination.row.field", `${what} has unexpected key: ${key}`));
  if (!Number.isInteger(value.revision) || (value.revision as number) < 0) {
    violations.push(invalid("coordination.row.revision", `${what}.revision must be a non-negative integer`));
  }
  if (value.prepared !== undefined) violations.push(...validatePreparedCoordination(value.prepared, `${what}.prepared`));
  if (value.progress !== undefined) violations.push(...validatePlanProgress(value.progress, `${what}.progress`));
  if (value.completion !== undefined) violations.push(...validateCompletionRecord(value.completion, `${what}.completion`, route));
  return violations;
}

/** Validate one stored coordinator-identity recovery record. */
export function validateCoordinationIdentityRecovery(
  value: unknown,
  what = "coordination.identity_recoveries[]",
): ValidationResult[] {
  if (!isPlainObject(value)) return [invalid("coordination.recovery.shape", `${what} must be an object`)];
  const allowed = [
    "operation_id",
    "request_hash",
    "workflow_id",
    "prior_session_id",
    "session_id",
    "authorization_ref",
    "reason",
    "stopped_session_ids",
    "attested_at",
    "snapshot_version_before",
    "compass_version",
    "recovered_at",
  ];
  const violations: ValidationResult[] = [];
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length > 0) {
    violations.push(invalid("coordination.recovery.field", `${what} has unexpected key(s): ${extra.join(", ")}`));
  }
  for (const key of [
    "operation_id",
    "workflow_id",
    "prior_session_id",
    "session_id",
    "authorization_ref",
    "reason",
    "recovered_at",
  ]) {
    if (!isNonEmptyString(value[key])) {
      violations.push(invalid("coordination.recovery.field", `${what}.${key} must be a non-empty string`));
    }
  }
  if (typeof value.request_hash !== "string" || !SHA256_HEX.test(value.request_hash)) {
    violations.push(invalid("coordination.recovery.hash", `${what}.request_hash must be a bare sha256 hex digest`));
  }
  for (const key of ["snapshot_version_before", "compass_version"]) {
    if (typeof value[key] !== "string" || !HASH_RE.test(value[key])) {
      violations.push(invalid("coordination.recovery.version", `${what}.${key} must be a "sha256:<64 hex>" version`));
    }
  }
  if (
    value.attested_at !== undefined &&
    (typeof value.attested_at !== "string" ||
      !/^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?[Zz]$/.test(value.attested_at) ||
      !Number.isFinite(Date.parse(value.attested_at)) ||
      typeof value.recovered_at !== "string" ||
      !Number.isFinite(Date.parse(value.recovered_at)) ||
      Date.parse(value.attested_at) > Date.parse(value.recovered_at))
  ) {
    violations.push(invalid("coordination.recovery.attestation", `${what}.attested_at must be a UTC stop timestamp no later than recovered_at`));
  }
  const stopped = value.stopped_session_ids;
  if (!Array.isArray(stopped) || stopped.length === 0) {
    violations.push(invalid("coordination.recovery.stopped", `${what}.stopped_session_ids must be a non-empty array`));
  } else if (stopped.some((entry) => !isNonEmptyString(entry))) {
    violations.push(
      invalid("coordination.recovery.stopped", `${what}.stopped_session_ids entries must be non-empty strings`),
    );
  }
  return violations;
}

/** Validate a snapshot's top `coordination` block plus its recovery history. */
export function validateSnapshotCoordination(value: unknown, what = "coordination"): ValidationResult[] {
  if (!isPlainObject(value)) return [invalid("coordination.snapshot.shape", `${what} must be an object`)];
  const violations: ValidationResult[] = [];
  const allowed = ["coordinator", "identity_recoveries"];
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length > 0) {
    violations.push(invalid("coordination.snapshot.field", `${what} has unexpected key(s): ${extra.join(", ")}`));
  }
  if (value.coordinator === undefined) {
    violations.push(invalid("coordination.snapshot.field", `${what}.coordinator is required`));
  } else {
    violations.push(...validateBinding(value.coordinator, `${what}.coordinator`));
  }
  if (value.identity_recoveries !== undefined) {
    if (!Array.isArray(value.identity_recoveries)) {
      violations.push(invalid("coordination.snapshot.field", `${what}.identity_recoveries must be an array`));
    } else {
      value.identity_recoveries.forEach((entry, index) => {
        violations.push(...validateCoordinationIdentityRecovery(entry, `${what}.identity_recoveries[${String(index)}]`));
      });
    }
  }
  return violations;
}

/** Hash-pinned evidence reference for an absolute path, read from disk. */
export function evidenceRefOf(filePath: string): EvidenceRef {
  return { path: canonicalTarget(filePath), sha256: sha256Bytes(readFileSync(filePath)) };
}

/** Public field contract for `workflow.snapshot` persist payload discovery. */
export const WORKFLOW_SNAPSHOT_PAYLOAD_SCHEMA = {
  version: { required: true, type: "number", description: "Root artifact version." },
  schema_version: { required: true, type: "number", description: "Snapshot schema version; currently 1." },
  id: { required: true, type: "string", description: "Workflow id, equal to the persist key." },
  type: { required: true, type: "string", description: "Workflow lifecycle type: plan or iteration." },
  status: { required: true, type: "string", description: "Current lifecycle status." },
  started_at: { required: true, type: "string", description: "Workflow start timestamp." },
  updated_at: { required: true, type: "string", description: "Last snapshot update timestamp." },
  plans: { required: false, type: "array", description: "Plan rows, validated by the workflow engine." },
} as const;

/** Public field contract used by persist payload discovery; validation remains `validateStatusV2` (status.ts). */
export const STATUS_V2_PAYLOAD_SCHEMA = {
  version: { required: true, type: "number", description: "Root schema version; must be 2." },
  updated_at: { required: true, type: "string", description: "Last status-register update date." },
  workflows: { required: true, type: "array", description: "Active workflow entries." },
} as const;

/**
 * Persist payload validation contracts for `review` and `json` artifact kinds.
 */
export const PERSIST_PAYLOAD_CONTRACTS = {
  review: { schema: MSTAR_REVIEW_V1_PAYLOAD_SCHEMA, validation: "mstar.review/v1" },
  json: {
    schema: null,
    validation: "parse-only",
    reason: "Arbitrary JSON has no declared domain shape.",
    alternative: "Use review for governed artifacts.",
  },
} as const;

/** Return the persist payload validation contracts. */
export function persistPayloadContracts(): typeof PERSIST_PAYLOAD_CONTRACTS {
  return PERSIST_PAYLOAD_CONTRACTS;
}
