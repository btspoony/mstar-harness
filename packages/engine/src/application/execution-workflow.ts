/**
 * execution-workflow.ts — the DB transport of WORKFLOW-LEVEL lifecycle
 * transitions and coordinator recovery. One accepted operation is one
 * transaction; plan-scoped operations live in the plan transport, which owns
 * every plan-scoped identity.
 *
 * Everything load-bearing is REUSED: the phase transition runs
 * `evaluatePhaseGate` over the lifecycle's own registered compass and committed
 * plan rows (never a caller verdict), the lifecycle transition runs the existing
 * terminal rules, and the delivery-worktree transition runs the existing
 * worktree validators: an existing checkout of THIS repository, distinct from
 * the main/control checkout, DETACHED (the delivery worktree has no branch
 * identity). Every external read happens BEFORE SQLite ownership; the
 * transaction re-checks only the facts it still stands on.
 *
 * Coordinator recovery is not a silent lease steal and not a second `bind`: the
 * workflow token is the CAS, the prior holder must be NAMED with operator stop
 * evidence, and revocation plus rebinding commit with an immutable receipt. A
 * terminal workflow is never reopened; only a crash-left integration merge lease
 * is releasable through that same call.
 *
 * Nothing here is a public arbitrary writer: the package index publishes exactly
 * `mutateExecutionWorkflow` and `recoverExecutionCoordinator`.
 *
 * Contract: see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
 */
import type {
  WorkflowExecutionOperation,
  WorkflowOperationCheckout,
  WorkflowOperationCheckoutPurpose,
  WorkflowOperationCheckoutState,
} from "../kernel/contracts.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import {
  CoordinationError,
  assertExactKeys,
  canonicalTarget,
  isNonEmptyString,
  isPlainObject,
  type CoordinationErrorCode,
} from "../kernel/coordination-primitives.js";
import {
  PLAN_PARALLELISM_VALUES,
  assertDetachedDeliveryCheckout,
  canonicalLayerRef,
  deliveryRef,
  gitIsAncestor,
  gitObjectExists,
  gitRead,
  localLayerRefCommit,
  prepareAmendmentComponent,
  proveLandedDelivery,
  shortBranchName,
  verifyDeliveryEvidence,
} from "../domains/workflow/coordination.js";
import { deliveryLineTarget, rowStatusOf, summarize } from "../domains/workflow/coordination-transitions.js";
import {
  deliveryRouteOf,
  releaseStoppedMergeClaim,
  resolveSparseOwnSession,
  type ExecutionMutationIntent,
} from "./execution-coordination.js";
import {
  ExecutionError,
  advanceWorkflowHeaderRevision,
  assertActiveExecutionAuthority,
  assertAuthorityGeneration,
  assertExecutionToken,
  assertOperationId,
  bindRecoveredSession,
  executionToken,
  insertExecutionPlanRow,
  nextExecutionPlanOrdinal,
  readExecutionState,
  readExecutionStateGraph,
  readExecutionWorkflowWitness,
  readOperationReplay,
  readWorkflowOperationReplayBeforeProof,
  readWorkflowSessionRows,
  recordRootMembershipLoss,
  releaseIntegrationMergeLease,
  requireWorkflowState,
  resolveTokenFreshness,
  resolveWorkflowSession,
  resolveWorkflowWrite,
  revokeSessionRow,
  semanticRequestHash,
  serializeExecutionValue,
  withExecutionTransaction,
  withRecoveryDetails,
  pruneWorkflowOperationReceipts,
  writeOperationReceipt,
  writeWorkflowState,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionMutation,
  type ExecutionReceipt,
  type ExecutionRead,
  type ExecutionSessionRef,
  type ExecutionState,
  type ExecutionToken,
  type ExecutionTransaction,
  type ExecutionWorkflowWitness,
  type HolderLiveWarning,
  type ResolvedWorkflowWrite,
  type SessionRow,
} from "../domains/workflow/execution-store.js";
import {
  evaluatePhaseGate,
  parseCompassFrontmatterText,
  validateCompassFrontmatter,
  type CompassDoc,
  type PhaseGateOptions,
} from "../domains/workflow/iteration.js";
import { canonicalizeNearestExisting } from "../kernel/path.js";
import { DocumentFrontmatterError } from "../kernel/document-frontmatter.js";
import { PlanPathError, resolveRegisteredPlanFile } from "../domains/workflow/plan-path.js";
import { assertPlanAdmission } from "../domains/workflow/execution-registration-request.js";
import { assertNoPendingCompositeForWorkflow } from "./collaboration-operations.js";
import { readExecutionAuthority } from "../domains/workflow/execution-read.js";
import {
  WORKFLOW_OPERATION_SEMANTICS,
  selectSemanticFields,
  unresolvedRecovery,
  type RecoveryDetails,
  type RecoveryProblem,
  type ResolutionSource,
  type ResolutionWarning,
} from "../kernel/recovery-intent.js";
import { validateRecoveryAttestation, type ActivationAttestation } from "./store-activation.js";
import { provisionRecoveryDocument } from "../kernel/activation-provisioning.js";
import { StoreError, storeDbPath } from "../kernel/store-db.js";
import {
  WORKFLOW_LIFECYCLE_STATUSES,
  WORKFLOW_OPERATION_CHECKOUT_PURPOSES,
  WORKFLOW_OPERATION_CHECKOUT_STATES,
  WORKFLOW_TERMINAL_STATUSES,
  deliveryEvidenceMembers,
  deliveryEvidenceViolations,
  isTerminalSnapshot,
  normalizeIterationCompassRef,
  validateWorkflowSnapshot,
  type WorkflowDeliveryEvidence,
  type IntegrationMergeLease,
  type WorkflowExecutionPolicy,
  type WorkflowSnapshot,
} from "../domains/workflow/workflow.js";
import { isDistinctCheckout, readMainWorktree, shellQuote } from "../domains/workflow/worktree.js";
import { checkoutRoot } from "../kernel/git-probe.js";
import { validateWorkflowEntry, type PlanRow } from "../domains/workflow/status.js";

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §3 the closed workflow-operation union
 * ------------------------------------------------------------------------ */

/**
 * §3 the whole workflow-level verb vocabulary of the DB authority, verbatim:
 * the phase machine, the lifecycle status, the execution policy, the delivery
 * worktree, the delivery evidence and the delivery anchors. Each member is a
 * real transition with one implementation below; there is no header-patch
 * member, because an arbitrary header replacement is exactly what this route
 * must not offer.
 *
 * `delivery-anchors` is deliberately NOT that arbitrary header patch: it names
 * exactly the branch anchors a plan's delivery names (`branch.base` /
 * `branch.work` / `branch.target`), it requires a non-empty reason so the
 * correction is auditable, every anchor it supplies must be a non-empty string,
 * and the anchors it writes commit under the SAME workflow CAS token as every
 * other member — so a competing writer still loses the revision race and a
 * re-read always sees a whole header. A registered workflow is REPAIRABLE rather
 * than re-registrable: without it a mistyped anchor could only be corrected by
 * abandoning the lifecycle. The delivery branch is written only as
 * `branch.work`; the retired `source` spelling is never an operation member.
 *
 * `compass-ref` is the same repairability for the OTHER registered pointer that
 * a live checkpoint compares: the lifecycle's reviewed delivery compass. It is
 * not a header patch either - it names one existing reviewed compass document,
 * requires a non-empty reason, stores the document's canonical harness-relative
 * pointer (never the caller's spelling), and commits under the same workflow CAS
 * token. Without it, a pointer stored in the wrong form left every later reader
 * comparing against a double-joined path with no public way back (I-000863).
 */
export type { WorkflowExecutionOperation };

/** §3 one DB workflow-operation request: the §3.1 envelope plus what it addresses. */
export type WorkflowOperationRequest<Operation extends WorkflowExecutionOperation = WorkflowExecutionOperation> =
  ExecutionMutation & { workflowId: string; operation: Operation };

/**
 * §3 one DB workflow-operation INTENT: the same request with the facts the
 * engine can derive left out (§ One resolver path, S2/E02). `operationId` and
 * the operation are always the caller's own intent; the coordinator session,
 * the workflow token and the addressed workflow id are optional, and an
 * explicitly supplied value is a CONSTRAINT rather than a prerequisite.
 */
export type ExecutionWorkflowIntent<Operation extends WorkflowExecutionOperation = WorkflowExecutionOperation> =
  ExecutionMutationIntent & { workflowId?: string; operation: Operation };

/** see docs/specs/architecture/store-authority.md - §3 one resolved workflow operation: the validated envelope plus the authorized address. */
type ResolvedWorkflowOperation<Operation extends WorkflowExecutionOperation> = {
  call: WorkflowOperationRequest<Operation>;
  read: ResolvedWorkflowWrite;
};

/** see docs/specs/architecture/store-authority.md - The caller-input refusal of this module (`coordination.invalid-input`). */
function invalidWorkflowInput(detail: string, details: Record<string, unknown> = {}): CoordinationError {
  return new CoordinationError("coordination.invalid-input", detail, details);
}

/** see docs/specs/architecture/store-authority.md - The one carrier of lifecycle-ordering refusals (`coordination.invalid-transition`). */
function invalidWorkflowTransition(detail: string, details: Record<string, unknown> = {}): CoordinationError {
  return new CoordinationError("coordination.invalid-transition", detail, details);
}

/** see docs/specs/architecture/store-authority.md
 * §3 the shape gate of one workflow operation: exact keys per member, each
 * value checked as the member declares it. An unknown key is an arbitrary
 * header-patch attempt, so it is refused rather than ignored.
 */
function assertWorkflowOperationShape(operation: unknown): asserts operation is WorkflowExecutionOperation {
  if (!isPlainObject(operation) || !isNonEmptyString(operation.kind)) {
    throw invalidWorkflowInput("Invalid workflow operation: an operation with a kind is required; inspect the operation contract with mstar schema.");
  }
  const op = operation as unknown as Record<string, unknown>;
  switch (operation.kind) {
    case "phase": {
      assertExactKeys(op, ["kind", "phase", "compassPath"], "a phase operation");
      if (!isNonEmptyString(op.phase)) throw invalidWorkflowInput("Invalid phase operation: a non-empty phase is required; recovery: mstar iteration next --iteration <iteration-id>.");
      if (!isNonEmptyString(op.compassPath) || !isAbsolute(op.compassPath)) {
        throw invalidWorkflowInput(
          "a phase operation needs the absolute compassPath of the lifecycle's registered compass \u2014 the gate is evaluated " +
            "against the canonical compass, never against a caller-supplied verdict",
        );
      }
      return;
    }
    case "lifecycle": {
      assertExactKeys(op, ["kind", "status", "reason"], "a lifecycle operation");
      if (typeof op.status !== "string" || !(WORKFLOW_LIFECYCLE_STATUSES as readonly string[]).includes(op.status)) {
        throw new CoordinationError("coordination.invalid-input", "Invalid lifecycle status: one of the supported statuses is required; recovery: mstar workflow resume.", {
          status: op.status,
          allowed_statuses: WORKFLOW_LIFECYCLE_STATUSES,
        });
      }
      if (!isNonEmptyString(op.reason)) throw invalidWorkflowInput("Invalid lifecycle operation: a non-empty reason is required; recovery: mstar workflow resume.");
      return;
    }
    case "execution-policy": {
      assertExactKeys(op, ["kind", "policy"], "an execution-policy operation");
      if (!isPlainObject(op.policy)) throw invalidWorkflowInput("Invalid execution-policy operation: a policy object is required; recovery: mstar workflow config --workflow <workflow-id> --branch-base <branch> --reason <text>.");
      return;
    }
    case "delivery-worktree": {
      assertExactKeys(op, ["kind", "path", "reason"], "a delivery-worktree operation");
      if (!isNonEmptyString(op.path) || !isAbsolute(op.path)) {
        throw invalidWorkflowInput("Invalid delivery-worktree operation: an absolute checkout path is required; recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.");
      }
      return;
    }
    case "checkout": {
      assertExactKeys(op, ["kind", "path", "purpose", "state", "reason"], "a checkout operation");
      if (!isNonEmptyString(op.path) || !isAbsolute(op.path)) {
        throw invalidWorkflowInput("Invalid checkout operation: the absolute path of the operation checkout is required; recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.");
      }
      if (op.purpose !== undefined && !(WORKFLOW_OPERATION_CHECKOUT_PURPOSES as readonly unknown[]).includes(op.purpose)) {
        // reachability: manual — the message interpolates the purpose enum, so the retry prose cannot be static; the operator retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
        throw invalidWorkflowInput(
          `Invalid checkout operation: purpose must be one of ${WORKFLOW_OPERATION_CHECKOUT_PURPOSES.join(" | ")}; recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
        );
      }
      if (op.state !== undefined && !(WORKFLOW_OPERATION_CHECKOUT_STATES as readonly unknown[]).includes(op.state)) {
        // reachability: manual — the message interpolates the state enum, so the retry prose cannot be static; the operator retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
        throw invalidWorkflowInput(
          `Invalid checkout operation: state must be one of ${WORKFLOW_OPERATION_CHECKOUT_STATES.join(" | ")}; recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
        );
      }
      if (!isNonEmptyString(op.reason)) {
        throw invalidWorkflowInput("Invalid checkout operation: a non-empty reason is required; recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.");
      }
      return;
    }
    case "delivery": {
      assertExactKeys(op, ["kind", "delivery"], "a delivery operation");
      if (!isPlainObject(op.delivery)) throw invalidWorkflowInput("Invalid delivery operation: a delivery evidence object is required; recovery: mstar workflow evidence.");
      if (Object.keys(op.delivery).length === 0) {
        throw invalidWorkflowInput("Invalid delivery operation: at least one evidence member (compound or merge) is required; recovery: mstar workflow evidence.");
      }
      return;
    }
    case "delivery-anchors": {
      assertExactKeys(op, ["kind", "branch", "reason", "compassPath"], "a delivery-anchors operation");
      if (!isPlainObject(op.branch)) {
        throw invalidWorkflowInput("Invalid delivery-anchors operation: a branch object naming the anchor(s) to record is required; recovery: mstar workflow config --workflow <workflow-id> --branch-base <branch> --reason <text>.");
      }
      // see docs/specs/architecture/store-authority.md - Exact keys on the object too: `branch` is the operation's own member, and
      // an undefined key inside it would be a partial header patch by another name.
      // The deprecated `source` spelling is deliberately NOT admitted here - one
      // delivery-branch key, so the operation can never write both.
      assertExactKeys(op.branch, ["base", "work", "target"], "a delivery-anchors branch");
      const { base, work, target } = op.branch;
      if (base === undefined && work === undefined && target === undefined) {
        throw invalidWorkflowInput("Invalid delivery-anchors operation: at least one anchor (branch is required.base, branch.work or branch.target); recovery: mstar workflow config --workflow <workflow-id> --branch-base <branch> --reason <text>.");
      }
      if (base !== undefined && !isNonEmptyString(base)) {
        throw invalidWorkflowInput("Invalid delivery-anchors operation: branch.base must be a non-empty string; recovery: mstar workflow config --workflow <workflow-id> --branch-base <branch> --reason <text>.");
      }
      if (work !== undefined && !isNonEmptyString(work)) {
        throw invalidWorkflowInput("Invalid delivery-anchors operation: branch.work must be a non-empty string; recovery: mstar workflow config --workflow <workflow-id> --branch-work <branch> --reason <text>.");
      }
      if (target !== undefined && !isNonEmptyString(target)) {
        throw invalidWorkflowInput("Invalid delivery-anchors operation: branch.target must be a non-empty string; recovery: mstar workflow config --workflow <workflow-id> --branch-target <branch> --reason <text>.");
      }
      if (op.compassPath !== undefined && !isNonEmptyString(op.compassPath)) {
        throw invalidWorkflowInput("Invalid delivery-anchors operation: compassPath, when present, must be a non-empty path inside the harness root or a harness-relative pointer; recovery: mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>.");
      }
      if (!isNonEmptyString(op.reason)) {
        throw invalidWorkflowInput("Invalid delivery-anchors operation: a non-empty reason is required; recovery: mstar workflow config --workflow <workflow-id> --branch-base <branch> --reason <text>.");
      }
      return;
    }
    case "delivery-snapshot": {
      assertExactKeys(op, ["kind", "head_ref", "head_sha", "reason", "accept_rewritten"], "a delivery-snapshot operation");
      if (op.accept_rewritten !== undefined && op.accept_rewritten !== true) {
        throw invalidWorkflowInput("Invalid delivery-snapshot operation: accept_rewritten, when present, must be the literal true; recovery: mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>.");
      }
      if (!isNonEmptyString(op.head_ref)) {
        throw invalidWorkflowInput("Invalid delivery-snapshot operation: the replacement layer ref is required as head_ref; recovery: mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>.");
      }
      if (typeof op.head_sha !== "string" || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(op.head_sha)) {
        throw invalidWorkflowInput("Invalid delivery-snapshot operation: head_sha must be a full lowercase 40- or 64-hex Git object id; recovery: mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>.");
      }
      if (!isNonEmptyString(op.reason)) {
        throw invalidWorkflowInput("Invalid delivery-snapshot operation: a non-empty reason is required; recovery: mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>.");
      }
      return;
    }
    case "plan-rows": {
      assertExactKeys(op, ["kind", "rows"], "a plan-rows operation");
      const rows = op.rows;
      if (!Array.isArray(rows) || rows.length === 0) {
        throw invalidWorkflowInput(
          "a plan-rows operation needs the reviewed rows the compass gained as a non-empty list; recovery: mstar iteration run --compass <path> --operation <id>.",
        );
      }
      const seen = new Set<string>();
      for (const row of rows as unknown[]) {
        if (!isPlainObject(row)) {
          throw invalidWorkflowInput(
            "each plan-rows entry must be a plain object with id, title and file; recovery: mstar iteration run --compass <path> --operation <id>.",
          );
        }
        assertExactKeys(row, ["id", "title", "file"], "a plan-rows entry");
        const { id, title, file } = row;
        if (!isNonEmptyString(id) || !isNonEmptyString(title) || !isNonEmptyString(file)) {
          throw invalidWorkflowInput(
            "each plan-rows entry needs non-empty id, title and file values; recovery: mstar iteration run --compass <path> --operation <id>.",
          );
        }
        if (seen.has(id)) {
          throw invalidWorkflowInput(
            "a plan-rows batch names the same plan id twice; every reviewed plan row appears once in the compass plans list, then recovery: mstar iteration run --compass <path> --operation <id>.",
            { plan_id: id },
          );
        }
        seen.add(id);
      }
      return;
    }
    case "compass-ref": {
      assertExactKeys(op, ["kind", "compassPath", "reason"], "a compass-ref operation");
      if (!isNonEmptyString(op.compassPath)) {
        throw invalidWorkflowInput(
          "a compass-ref operation needs the reviewed delivery compass as an absolute path inside the harness root or " +
            "as a harness-relative pointer; recovery: mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>",
        );
      }
      if (!isNonEmptyString(op.reason)) {
        throw invalidWorkflowInput("Invalid compass-ref operation: a non-empty reason is required; recovery: mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>.");
      }
      return;
    }
    default:
      throw new CoordinationError("coordination.unknown-operation", "Unknown workflow operation kind; inspect the operation contract with mstar schema.", {
        operation: op.kind,
      });
  }
}

/** see docs/specs/architecture/store-authority.md
 * §3 one resolved workflow operation: the validated envelope plus the address
 * the pure seat/reference gate already authorized. The reference gate runs
 * BEFORE the store is opened, so a malformed, plan-scoped or caller-mismatched
 * request is refused by itself, never by — or after — a store-open failure.
 */
function resolveWorkflowOperationRequest<Operation extends WorkflowExecutionOperation>(
  caller: ExecutionCaller,
  request: WorkflowOperationRequest<Operation>,
): ResolvedWorkflowOperation<Operation> {
  if (!isPlainObject(request)) throw invalidWorkflowInput("Invalid workflow operation: a request object is required; inspect the operation contract with mstar schema.");
  if (!isNonEmptyString(caller?.sessionId)) {
    throw invalidWorkflowInput("Invalid execution caller: a non-empty session identity is required; inspect the workflow with mstar status validate.");
  }
  const operationId = assertOperationId((request as { operationId?: unknown }).operationId);
  const workflowId = (request as { workflowId?: unknown }).workflowId;
  if (!isNonEmptyString(workflowId)) {
    throw invalidWorkflowInput("Invalid workflow operation: the non-empty workflow id is required; inspect registered workflows with mstar status validate.");
  }
  assertWorkflowOperationShape(request.operation);
  const read = resolveWorkflowWrite(caller, request.session, workflowId);
  return { call: { ...request, operationId, workflowId }, read };
}

/** see docs/specs/architecture/store-authority.md
 * §4.2 the field path one workflow operation addresses, as the intent names it:
 * the ONE field the operation writes, and therefore the field whose current
 * value decides whether its effect is already held (R6/R7/A09/A12) or
 * genuinely conflicts (A11).
 */
function workflowOperationField(operation: WorkflowExecutionOperation): string {
  switch (operation.kind) {
    case "phase":
      return "operation.phase";
    case "lifecycle":
      return "operation.status";
    case "execution-policy":
      return "operation.policy";
    case "delivery-worktree":
      return "operation.path";
    case "delivery":
      return "operation.delivery";
    case "delivery-anchors":
      return "operation.branch";
    case "delivery-snapshot":
      return "operation.head_sha";
    case "checkout":
      return "operation.path";
    case "compass-ref":
      return "operation.compassPath";
    case "plan-rows":
      return "operation.rows";
  }
}

/** see docs/specs/architecture/store-authority.md - The stored value the addressed field carries right now, as one comparable canonical value. */
function storedOperationValue(state: Record<string, unknown>, operation: WorkflowExecutionOperation): unknown {
  switch (operation.kind) {
    case "phase":
      return state.phase;
    case "lifecycle":
      return state.status;
    case "execution-policy":
      return state.execution_policy;
    case "delivery-worktree":
      return state.delivery_worktree_path;
    case "delivery":
      return state.delivery;
    case "delivery-anchors":
      return operation.compassPath === undefined
        ? state.branch
        : { branch: state.branch, compass_ref: state.compass_ref };
    case "delivery-snapshot":
      return isPlainObject(state.delivery) ? state.delivery.accepted_floor : undefined;
    // see docs/specs/architecture/store-authority.md - the stored value is the record this canonical path already holds.
    case "checkout":
      return operationCheckoutRecordAt(state.operation_checkouts, canonicalTarget(operation.path));
    case "compass-ref":
      return state.compass_ref;
    // see docs/specs/architecture/store-authority.md - the appended rows live in `execution_plans`, not in the header this state carries, so
    // the header holds no comparable value: `null` states that absence instead of an unrendered `undefined`.
    case "plan-rows":
      return null;
  }
}

/** see docs/specs/architecture/store-authority.md - The value this operation would store for its own field, in its stored form. */
function requestedOperationValue(operation: WorkflowExecutionOperation): unknown {
  switch (operation.kind) {
    case "phase":
      return operation.phase;
    case "lifecycle":
      return operation.status;
    case "execution-policy":
      return operation.policy;
    // see docs/specs/architecture/store-authority.md - The transition records the checkout's CANONICAL path, so a repeat of the
    // same checkout is the same effect however the caller spelled the path.
    case "delivery-worktree":
      return canonicalTarget(operation.path);
    case "delivery":
      return operation.delivery;
    case "delivery-anchors":
      return operation.compassPath === undefined
        ? operation.branch
        : { branch: operation.branch, compassPath: operation.compassPath };
    case "delivery-snapshot":
      return { head_ref: operation.head_ref, head_sha: operation.head_sha };
    case "checkout":
      return { state: operation.state ?? "active", purpose: operation.purpose ?? null, reason: operation.reason };
    // see docs/specs/architecture/store-authority.md - The caller's own spelling: the stored form is the document's canonical
    // harness-relative pointer, so a refusal reports both forms rather than
    // pretending the request asked for the relative one.
    case "compass-ref":
      return operation.compassPath;
    case "plan-rows":
      return operation.rows;
  }
}

/** see docs/specs/architecture/store-authority.md
 * §3.1/§4.2 the request fingerprint of one workflow operation: the operation
 * kind, the addressed workflow, the caller identity the receipt is bound to and
 * E01's semantic selection for that kind — never the transport freshness
 * (`expected` token, `session` reference, `operationId`) the caller happened to
 * present. A repeat after a lost response is the same intent even when the
 * caller re-read the state and re-presented a fresh token (design R6/R7), so the
 * fingerprint must not move with it; a different business payload still moves it
 * and stays an operation conflict (A13).
 */
function workflowOperationRequestHash(
  caller: ExecutionCaller,
  workflowId: string,
  operation: WorkflowExecutionOperation,
): string {
  return semanticRequestHash({
    operation: operation.kind,
    address: { workflow_id: workflowId },
    caller,
    intent: selectSemanticFields({ workflowId, operation }, WORKFLOW_OPERATION_SEMANTICS[operation.kind]),
  });
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the sidecar of one workflow-frame result: what this call did with the
 * intent, the workflow it addressed, the facts it reconciled and the commit
 * boundary the caller can rely on. It is the same object shape a refusal carries
 * under `error.details.recoveryFacts`, so one contract covers both paths.
 */
function workflowRecovery(input: {
  workflowId: string;
  outcome: RecoveryDetails["outcome"];
  applied: readonly string[];
  commitState: RecoveryDetails["commitState"];
  resolvedFrom?: readonly ResolutionSource[];
  warnings?: readonly ResolutionWarning[];
}): RecoveryDetails {
  return {
    outcome: input.outcome,
    target: { workflowId: input.workflowId },
    applied: [...input.applied],
    unresolved: [],
    resolvedFrom: [...(input.resolvedFrom ?? [])],
    warnings: [...(input.warnings ?? [])],
    commitState: input.commitState,
  };
}

/** see docs/specs/architecture/store-authority.md
 * §4.2 the transport-freshness warning of one accepted intent: a token whose
 * revision moved is recorded as provenance, not refused (A10).
 */
function workflowTokenDriftWarnings(
  workflowId: string,
  freshness: { readRevision: number; currentRevision: number; current: boolean },
): ResolutionWarning[] {
  if (freshness.current) return [];
  return [
    {
      code: "execution.token-drifted",
      path: "expected",
      message:
        `the token carries revision ${freshness.readRevision} while workflow ${workflowId} is at revision ` +
        `${freshness.currentRevision}: the revision is transport freshness, so the intent was recomputed against ` +
        `the current state instead of being refused`,
    },
  ];
}

/** see docs/specs/architecture/store-authority.md
 * §3.1 (R6/A09) the one shape of a served recorded receipt: the receipt itself
 * plus the `already-satisfied` sidecar. Both the before-proof read route and the
 * committing frame's own lookup return through here, so a replay looks the same
 * however it was reached.
 */
function replayedWorkflowReceipt(
  replayed: ExecutionReceipt<ExecutionState>,
  input: { workflowId: string; warnings: readonly ResolutionWarning[] },
): ExecutionReceipt<ExecutionState> {
  const { operationRecovery, ...recorded } = replayed;
  return {
    ...recorded,
    recovery: workflowRecovery({
      workflowId: input.workflowId,
      outcome: "already-satisfied",
      applied: [],
      commitState: "committed",
      resolvedFrom: [{ path: "operationId", source: "execution_operations receipt" }],
      warnings: [...input.warnings, {
        code: "execution.receipt-replayed",
        message: "the recorded receipt of this operation id is served; nothing was written and no further command is needed " +
          "\u2014 the served receipt is this operation's committed result.",
      }, ...(operationRecovery?.warnings ?? [])],
    }),
  };
}

/** see docs/specs/architecture/store-authority.md - One comparable value, as the typed causes quote it. */
function describeValue(value: unknown): string {
  if (value === undefined) return "absent";
  try {
    return serializeExecutionValue(value);
  } catch {
    return JSON.stringify(value) ?? String(value);
  }
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §2.1/§4.3 the control harness root this call transacts on
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md
 * The control harness root of the store this call transacts on: the directory
 * that owns `store.db`. `StoreContext.harnessDir` is the anchor the store was
 * RESOLVED from, so the root is read back from the store's own path rather than
 * re-derived — the database's location decides where its harness, its compasses
 * and its checkouts are.
 */
function controlHarnessRoot(context: ExecutionContext): string {
  return canonicalizeNearestExisting(dirname(storeDbPath(context)));
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §4.1 the pre-transaction evidence and its pinned witnesses
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md - The canonical compass a `phase` transition read, with the doc it parsed. */
type CompassEvidence = { path: string; doc: CompassDoc };

/** see docs/specs/architecture/store-authority.md - The checkout identity one `checkout` record writes: the record's own address plus the Git facts observed there. */
type OperationCheckoutEvidence = {
  path: string;
  purpose: WorkflowOperationCheckoutPurpose;
  state: WorkflowOperationCheckoutState;
  head: string;
  branch: string | null;
};

/** see docs/specs/architecture/store-authority.md
 * §4.1 everything the external half of one workflow transition observed before
 * SQLite ownership. Each group is read only by the transition that needs it.
 */
type WorkflowEvidence = {
  /** see docs/specs/architecture/store-authority.md - `phase`: the canonical compass, and the §3.5 probes the DB authority holds. */
  compass?: CompassEvidence;
  probes?: PhaseGateOptions;
  /** see docs/specs/architecture/store-authority.md - `plan-rows`: the registered compass the rows were checked against and the resolved documents to append. */
  planRows?: {
    compassPath: string;
    compassRef: string;
    rows: readonly { id: string; title: string; file: string }[];
    warnings?: readonly ResolutionWarning[];
  };
  worktree?: {
    path: string;
    branch: string | null;
    head?: string;
    checkoutCommit?: CheckoutCommit;
    baseAnchor?: string;
    baseRef?: string;
    baseName?: string;
  };
  /** see docs/specs/architecture/store-authority.md
   * `compass-ref`: the reviewed compass the repair names, as its canonical
   * absolute path plus the harness-relative pointer it is stored as. The pointer
   * form is decided here, before SQLite ownership, by the one registration
   * normalizer; the path fact is re-read at the commit boundary.
   */
  compassRef?: { path: string; relative: string };
  checkout?: OperationCheckoutEvidence;
  deliveryClose?: DeliveryCloseFacts;
  /** see docs/specs/architecture/store-authority.md - `delivery-snapshot`: the accepted-snapshot replacement this proof read, and whether the store already records it. */
  deliverySnapshot?: DeliverySnapshotFacts;
};

type DeliveryCloseFacts = {
  worktreePath: string;
  baseSha: string;
  resultSha: string;
  layerRef: string;
  previousHeadRef: string;
  previousHeadSha: string;
};

/** see docs/specs/architecture/store-authority.md - the accepted-snapshot repair's external proof: the recorded checkout, the snapshot being replaced and the replacement. */
type DeliverySnapshotFacts = {
  workflowId: string;
  worktreePath: string;
  headRef: string;
  headSha: string;
  previousHeadRef: string;
  previousHeadSha: string;
  deliveryHeadSha: string;
  /** see docs/specs/architecture/store-authority.md - the short target branch the close proof resolves, so the commit window re-resolves the SAME ref. */
  targetBranch: string;
  target: string;
  rewrite?: DeliveryRewriteFacts;
};

type DeliveryRewriteFacts = {
  previousFloor: boolean;
  deliveryHeadRef: string;
  baseSha?: string;
  branchBase?: string;
};

/** see docs/specs/architecture/store-authority.md
 * §E one workflow's stored header, read before the transaction for the anchors a
 * transition's external reads need. The header is the snapshot minus the plan
 * collection its own table owns, so the projection is the same one
 * `readExecutionState` serves.
 */
async function readWorkflowHeaderBefore(context: ExecutionContext, workflowId: string): Promise<WorkflowSnapshot> {
  const state = await readExecutionState(context);
  const workflow = state.data.workflows.find((candidate) => candidate.state.id === workflowId);
  if (workflow === undefined) {
    throw new CoordinationError(
      "coordination.workflow-not-found",
      "The requested workflow is not active in this store. Inspect registered workflows with mstar status validate.",
      { workflow_id: workflowId },
    );
  }
  return workflow.state as unknown as WorkflowSnapshot;
}

/** see docs/specs/architecture/store-authority.md - The canonical document of the lifecycle's REGISTERED compass pointer: resolved
 * under the control harness root, proven a readable compass whose frontmatter
 * validates. Ownership (which lifecycle the document belongs to) is each
 * caller's own rule.
 */
function readRegisteredCompassDocument(
  context: ExecutionContext,
  workflowId: string,
  registered: unknown,
): CompassEvidence {
  if (!isNonEmptyString(registered)) {
    throw invalidWorkflowTransition(
      "Workflow transition requires a registered compass; inspect workflow state with mstar status validate.",
      { workflow_id: workflowId, compass_ref: registered },
    );
  }
  const path = canonicalTarget(join(controlHarnessRoot(context), registered));
  if (!existsSync(path)) {
    throw invalidWorkflowTransition("The registered compass does not exist; repair it, then recovery: mstar iteration next --iteration <iteration-id>.", {
      workflow_id: workflowId,
      compass_path: path,
    });
  }
  const text = readFileSync(path, "utf8");
  const doc = parseCompassFrontmatterText(text, path);
  const validation = validateCompassFrontmatter(doc);
  if (!validation.ok) {
    throw invalidWorkflowInput("The registered compass is invalid; correct its validation findings, then recovery: mstar iteration next --iteration <iteration-id>.", {
      compass_path: path,
      violations: validation.violations,
    });
  }
  return { path, doc };
}

async function readPhaseEvidence(
  context: ExecutionContext,
  workflowId: string,
  operation: Extract<WorkflowExecutionOperation, { kind: "phase" }>,
): Promise<WorkflowEvidence> {
  const header = await readWorkflowHeaderBefore(context, workflowId);
  const registered = header.compass_ref;
  if (!isNonEmptyString(registered)) {
    throw invalidWorkflowTransition(
      "Workflow transition requires a registered compass; inspect workflow state with mstar status validate.",
      { workflow_id: workflowId, compass_ref: header.compass_ref },
    );
  }
  const canonical = canonicalTarget(operation.compassPath);
  const expected = canonicalTarget(join(controlHarnessRoot(context), registered));
  if (canonical !== expected) {
    throw new CoordinationError(
      "coordination.scope-mismatch",
      "Phase transition must use the workflow's registered compass; inspect the workflow with mstar status validate.",
      { workflow_id: workflowId, expected, actual: canonical },
    );
  }
  const { path, doc } = readRegisteredCompassDocument(context, workflowId, registered);

  const probes: PhaseGateOptions = {};
  // see docs/specs/architecture/store-authority.md - §4d the PR base branch IS the registered delivery target: the identity is
  // derived from the anchor, never read back from a recorded copy.
  const prTarget = header.branch?.target;
  if (isNonEmptyString(prTarget)) probes.prBaseBranch = prTarget;
  return { compass: { path, doc }, probes };
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the `plan-rows` proof: the lifecycle's registered compass must still own
 * every requested row id, and each row's document must be the one reviewed plan
 * registration would accept (§4 pointer proof plus the shared admission). All of
 * it is read before SQLite ownership.
 */
async function readPlanRowsEvidence(
  context: ExecutionContext,
  workflowId: string,
  operation: Extract<WorkflowExecutionOperation, { kind: "plan-rows" }>,
): Promise<WorkflowEvidence> {
  const header = await readWorkflowHeaderBefore(context, workflowId);
  if (header.type !== "iteration") {
    throw invalidWorkflowTransition(
      `workflow ${workflowId} records type ${JSON.stringify(header.type)}, which carries no reviewed compass plan set; ` +
        `plan rows are reconciled only on an iteration workflow`,
      { workflow_id: workflowId, type: header.type },
    );
  }
  const compass = readRegisteredCompassDocument(context, workflowId, header.compass_ref);
  if (compass.doc.iteration_id !== workflowId) {
    // see docs/specs/architecture/store-authority.md - The ids that disagreed are details, not prose: an interpolated id would
    // leave the repair verb unprovable to the reachability lint.
    throw new CoordinationError(
      "coordination.scope-mismatch",
      "the registered compass belongs to a different iteration than the addressed workflow; repair the pointer with mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>, then recovery: mstar iteration run --compass <path> --operation <id>.",
      { workflow_id: workflowId, compass_path: compass.path, compass_iteration_id: String(compass.doc.iteration_id) },
    );
  }
  const declared = Array.isArray(compass.doc.plans) ? compass.doc.plans : [];
  const harnessRoot = controlHarnessRoot(context);
  const warnings: ResolutionWarning[] = [];
  const rows = operation.rows.map((row) => {
    if (!declared.includes(row.id)) {
      // reachability: manual — the message names the runtime plan id, so the advertised mstar iteration run argv cannot be static; the operator adds the reviewed id to the compass plans list and reruns mstar iteration run --compass <path> --operation <id>
      throw invalidWorkflowInput(
        `plan ${JSON.stringify(row.id)} is not registered in the compass plans list; add the reviewed plan id to the compass frontmatter plans[], then rerun mstar iteration run --compass <path> --operation <id>.`,
        { plan_id: row.id, compass_path: compass.path },
      );
    }
    const registered = resolveRegisteredPlanFile({ harnessRoot, planId: row.id, file: row.file });
    for (const warning of assertPlanAdmission(readFileSync(registered.planPath, "utf8"), `plan row ${JSON.stringify(row.id)}`)) {
      warnings.push({
        code: warning.code,
        path: registered.planPath,
        message: warning.fix === undefined ? warning.message : `${warning.message} (fix: ${warning.fix})`,
      });
    }
    return { id: row.id, title: row.title, file: registered.planPath };
  });
  return {
    planRows: {
      compassPath: compass.path,
      compassRef: String(header.compass_ref),
      rows,
      ...(warnings.length === 0 ? {} : { warnings }),
    },
  };
}

type CheckoutCommit = Readonly<{ argument: string; source: string; resolveFirst?: string }>;

function deliveryCheckoutCommit(header: Record<string, unknown>, resolveFrom: string): CheckoutCommit {
  const delivery = isPlainObject(header.delivery) ? header.delivery : {};
  const headRef = isNonEmptyString(delivery.head_ref) ? delivery.head_ref : undefined;
  if (headRef !== undefined) {
    const tip = localLayerRefCommit(resolveFrom, headRef);
    return tip === undefined
      ? { argument: `"${headRef}"`, source: "the recorded delivery line", resolveFirst: `restore or fetch ${headRef} first` }
      : { argument: `"${tip}"`, source: "the recorded delivery line" };
  }
  if (isNonEmptyString(delivery.base_sha)) {
    return { argument: `"${delivery.base_sha}"`, source: "the pinned delivery base" };
  }
  const branchAnchors = isPlainObject(header.branch) ? header.branch : {};
  const registered = resolveRegisteredBase(resolveFrom, branchAnchors.base);
  return registered === undefined
    ? { argument: "<registered-branch-base-commit>", source: "the registered base", resolveFirst: "restore or fetch the registered branch.base first" }
    : { argument: `"${registered.commit}"`, source: "the registered base" };
}

function resolveRefCommit(worktreePath: string, ref: string): string | undefined {
  const commit = gitRead(worktreePath, ["rev-parse", "--verify", `${ref}^{commit}`]);
  return commit === undefined || commit === "" ? undefined : commit;
}

function resolveRegisteredBase(worktreePath: string, base: unknown): { ref: string; commit: string } | undefined {
  if (!isNonEmptyString(base)) return undefined;
  const short = base.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/origin\//, "");
  for (const ref of [`refs/heads/${short}`, `refs/remotes/origin/${short}`, base]) {
    const commit = resolveRefCommit(worktreePath, ref);
    if (commit !== undefined) return { ref, commit };
  }
  return undefined;
}

async function readDeliveryWorktreeEvidence(
  context: ExecutionContext,
  workflowId: string,
  operation: Extract<WorkflowExecutionOperation, { kind: "delivery-worktree" }>,
): Promise<WorkflowEvidence> {
  const header = await readWorkflowHeaderBefore(context, workflowId);
  const path = canonicalTarget(operation.path);
  const control = controlHarnessRoot(context);
  const main = readMainWorktree(control);
  if (main === null) {
    throw new CoordinationError(
      "coordination.not-in-git",
      `the control harness root ${control} has no readable Git main worktree, so the delivery worktree ${path} cannot be ` +
        `proven to belong to this repository`,
      { harness_root: control, path },
    );
  }
  const mainRoot = canonicalTarget(main.root);
  if (path === mainRoot || path === canonicalTarget(control)) {
    throw invalidWorkflowTransition(
      "The delivery worktree is the control checkout; a dedicated worktree is required, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.",
      { workflow_id: workflowId, path, expected: `a checkout distinct from ${mainRoot}` },
    );
  }
  if (!existsSync(path) || !statSync(path).isDirectory()) {
    const commit = deliveryCheckoutCommit(header, mainRoot);
    const resolveFirst = commit.resolveFirst === undefined ? "" : ` (${commit.resolveFirst})`;
    // reachability: manual — the message interpolates the runtime candidate path and the selected checkout commit, so the argv cannot be static; the operator creates a fresh detached checkout at that commit and retries mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>
    throw invalidWorkflowTransition(
      `The delivery worktree ${path} does not exist; create a fresh detached checkout at ${commit.source}${resolveFirst} ` +
        `with \`git worktree add --detach <fresh-path> ${commit.argument}\` rather than adding it over an existing path, ` +
        `then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.`,
      { workflow_id: workflowId, path, checkout_commit: commit.argument },
    );
  }
  // see docs/specs/architecture/store-authority.md - The repository a checkout belongs to is its MAIN worktree: a linked
  // worktree's own `--show-toplevel` is itself, so the main record is what
  // decides ("a checkout of the repository owning the control harness root").
  const owner = readMainWorktree(path);
  if (owner === null) {
    throw new CoordinationError(
      "coordination.not-in-git",
      "The delivery worktree is not a readable Git worktree; inspect it with mstar worktree verify.",
      { workflow_id: workflowId, path },
    );
  }
  const root = canonicalTarget(owner.root);
  if (root !== mainRoot) {
    throw new CoordinationError(
      "coordination.scope-mismatch",
      `the delivery worktree ${path} belongs to ${root}, not to the repository owning the control harness root ` +
        `(${mainRoot})`,
      { workflow_id: workflowId, path, expected: mainRoot, actual: root },
    );
  }
  if (!isDistinctCheckout(mainRoot, path)) {
    throw invalidWorkflowTransition(
      "The delivery worktree resolves to the control checkout; a distinct worktree is required, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.",
      {
        main_root: mainRoot,
        workflow_id: workflowId,
        path,
      },
    );
  }
  const branch = gitRead(path, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === undefined || branch === "") {
    // reachability: manual — the message interpolates the runtime checkout path; the operator inspects and repairs that checkout's HEAD, then retries mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `the delivery worktree ${path} has no readable HEAD; inspect it with \`git -C ${path} rev-parse --abbrev-ref HEAD\`, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.`,
      { workflow_id: workflowId, path },
    );
  }
  if (branch !== "HEAD") {
    const commit = deliveryCheckoutCommit(header, mainRoot);
    const resolveFirst = commit.resolveFirst === undefined ? "" : ` (${commit.resolveFirst})`;
    // reachability: manual — the message interpolates the runtime checkout path and the selected checkout commit; the operator detaches or replaces that checkout, then retries mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the delivery worktree ${shellQuote(path)} sits on branch "${branch}" \u2014 a delivery worktree is never branch-attached. ` +
        `Detach that clean checkout at ${commit.source}${resolveFirst} with \`git -C ${shellQuote(path)} checkout --detach ${commit.argument}\` ` +
        `or create a fresh checkout at it, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.`,
      { workflow_id: workflowId, path, branch, checkout_commit: commit.argument },
    );
  }
  const head = gitRead(path, ["rev-parse", "HEAD"]);
  if (head === undefined || head === "") {
    // reachability: manual — the message interpolates the runtime checkout path; the operator repairs the checkout's HEAD commit, then retries mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `the delivery worktree ${path} has no readable HEAD commit, so its delivery base cannot be pinned; repair the checkout, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.`,
      { workflow_id: workflowId, path },
    );
  }
  const storedDelivery = isPlainObject(header.delivery) ? header.delivery : {};
  if (isNonEmptyString(storedDelivery.base_sha)) {
    return { worktree: { path, branch: null, head, checkoutCommit: deliveryCheckoutCommit(header, mainRoot) } };
  }
  const branchAnchors = isPlainObject(header.branch) ? header.branch : {};
  const registered = resolveRegisteredBase(path, branchAnchors.base);
  if (registered === undefined) {
    // reachability: manual — the message interpolates the runtime workflow id and configured base anchor; the operator fetches or restores that ref, or corrects the anchor, then retries mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `workflow ${workflowId} records no resolvable branch.base (${String(branchAnchors.base)}), so the delivery base cannot be pinned; fetch the configured base ref again if that name is right, otherwise correct the anchor with mstar workflow config --workflow <workflow-id> --branch-base <branch> --reason <text>, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.`,
      { workflow_id: workflowId, branch_base: branchAnchors.base ?? null, path },
    );
  }
  if (head !== registered.commit) {
    // reachability: manual — the message interpolates the runtime checkout path, HEAD and registered base commit; the operator checks it out at that base commit, then retries mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the delivery worktree ${path} is detached at ${head}, not at the registered base ${registered.ref} (${registered.commit}); check it out at that base commit (\`git -C ${path} checkout --detach ${registered.commit}\`), then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>`,
      { workflow_id: workflowId, path, head, expected: registered.commit, base_ref: registered.ref },
    );
  }
  return {
    worktree: {
      path,
      branch: null,
      head,
      baseAnchor: registered.commit,
      baseRef: registered.ref,
      baseName: branchAnchors.base,
      checkoutCommit: deliveryCheckoutCommit(header, mainRoot),
    },
  };
}

/** see docs/specs/architecture/store-authority.md - The recorded operation checkout this canonical path already holds, if any. */
function operationCheckoutRecordAt(records: unknown, path: string): WorkflowOperationCheckout | undefined {
  if (!Array.isArray(records)) return undefined;
  for (const entry of records) {
    if (isPlainObject(entry) && isNonEmptyString(entry.path) && canonicalTarget(entry.path) === path) {
      return entry as unknown as WorkflowOperationCheckout;
    }
  }
  return undefined;
}

/** see docs/specs/architecture/store-authority.md - a released record may outlive its directory; an active one is refused when unprovable. */
async function readOperationCheckoutEvidence(
  context: ExecutionContext,
  workflowId: string,
  operation: Extract<WorkflowExecutionOperation, { kind: "checkout" }>,
): Promise<WorkflowEvidence> {
  const header = await readWorkflowHeaderBefore(context, workflowId);
  const path = canonicalTarget(operation.path);
  const control = controlHarnessRoot(context);
  const main = readMainWorktree(control);
  if (main === null) {
    throw new CoordinationError(
      "coordination.not-in-git",
      `the control harness root ${control} has no readable Git main worktree, so the operation checkout ${path} cannot be ` +
        `proven to belong to this repository`,
      { harness_root: control, path },
    );
  }
  const mainRoot = canonicalTarget(main.root);
  if (path === mainRoot || path === canonicalTarget(control)) {
    throw invalidWorkflowTransition(
      "The operation checkout is the control checkout; record a dedicated linked checkout of this repository, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.",
      { workflow_id: workflowId, path, expected: `a checkout distinct from ${mainRoot}` },
    );
  }
  if (isNonEmptyString(header.delivery_worktree_path) && canonicalTarget(header.delivery_worktree_path) === path) {
    // reachability: manual — the message interpolates the runtime path; the operator records the operation checkout at its own path, then retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw invalidWorkflowTransition(
      `The operation checkout ${path} is this workflow's recorded delivery checkout; record the operation checkout at its own path, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
      { workflow_id: workflowId, path },
    );
  }
  const record = operationCheckoutRecordAt(header.operation_checkouts, path);
  const state = operation.state ?? "active";
  if (record === undefined && state === "released") {
    // reachability: manual — the message interpolates the runtime workflow id and path; the operator records that checkout, then releases it through mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw invalidWorkflowTransition(
      `workflow ${workflowId} records no operation checkout at ${path}, so there is nothing to release; record it first with ` +
        `mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>, then release it.`,
      { workflow_id: workflowId, path },
    );
  }
  const purpose = operation.purpose ?? record?.purpose;
  if (purpose === undefined) {
    // reachability: manual — the message interpolates the runtime path and purpose enum; the operator retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text> with a purpose
    throw invalidWorkflowInput(
      `a first checkout record at ${path} needs its purpose: one of ${WORKFLOW_OPERATION_CHECKOUT_PURPOSES.join(" | ")}; ` +
        `recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
    );
  }
  if (record !== undefined && state === "released" && operation.purpose !== undefined && record.purpose !== operation.purpose) {
    // reachability: manual — the message interpolates the recorded and requested purposes; the operator reactivates it, then releases it through mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw invalidWorkflowTransition(
      `the operation checkout ${path} is recorded with purpose ${record.purpose}; omit --purpose to release it as recorded, ` +
        `or reactivate it under the new purpose first, then release it through mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
      { workflow_id: workflowId, path, recorded_purpose: record.purpose, requested_purpose: operation.purpose },
    );
  }
  const isDirectory = existsSync(path) && statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
  if (!isDirectory) {
    if (existsSync(path)) {
      // reachability: manual — the message interpolates the runtime path; the operator clears that entry, then retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
      throw invalidWorkflowTransition(
        `the operation checkout ${path} exists but is not a readable directory, so it is not a checkout and not an already-released ` +
          `absence; remove or relocate that entry, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
        { workflow_id: workflowId, path, expected: "a linked checkout directory" },
      );
    }
    if (state === "active") {
      // reachability: manual — the message interpolates the canonical checkout path; the operator creates a linked checkout of that repository at the commit the operation reviews, then retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
      throw invalidWorkflowTransition(
        `the operation checkout ${path} does not exist; create it as a linked checkout of ${mainRoot} at the commit the ` +
          `operation works on (\`git worktree add --detach ${shellQuote(path)} <commit>\`), then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
        { workflow_id: workflowId, path, expected: `a linked checkout of ${mainRoot}` },
      );
    }
    return {
      checkout: {
        path,
        purpose,
        state,
        head: record!.head,
        branch: record!.branch ?? null,
      },
    };
  }
  // see skills/mstar-branch-worktree/SKILL.md - a linked worktree's main worktree is the repository it belongs to.
  const owner = readMainWorktree(path);
  if (owner === null) {
    throw new CoordinationError(
      "coordination.not-in-git",
      "The operation checkout is not a readable Git worktree; inspect it with mstar worktree verify.",
      { workflow_id: workflowId, path },
    );
  }
  const root = canonicalTarget(owner.root);
  if (root !== mainRoot) {
    // reachability: manual — the message names the runtime foreign root and control repository, so no statically provable command can live in it; the details carry both roots
    throw new CoordinationError(
      "coordination.scope-mismatch",
      `the operation checkout ${path} belongs to ${root}, not to the repository owning the control harness root (${mainRoot})`,
      { workflow_id: workflowId, path, expected: mainRoot, actual: root },
    );
  }
  if (!isDistinctCheckout(mainRoot, path)) {
    throw invalidWorkflowTransition(
      "The operation checkout resolves to the control checkout; record a dedicated linked checkout, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.",
      { main_root: mainRoot, workflow_id: workflowId, path },
    );
  }
  const top = checkoutRoot(path);
  if (top === null) {
    // reachability: manual — the message interpolates the runtime path; the operator inspects that checkout's top level, then retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw new CoordinationError(
      "coordination.not-in-git",
      `the top level of the operation checkout ${path} is unreadable, so the path cannot be proven to BE a checkout; inspect it with \`git -C ${shellQuote(path)} rev-parse --show-toplevel\`, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
      { workflow_id: workflowId, path },
    );
  }
  const topRoot = canonicalTarget(top);
  if (topRoot !== path) {
    // reachability: manual — the message interpolates the runtime checkout top level; the operator records that checkout instead and retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw invalidWorkflowTransition(
      `the operation checkout ${path} is inside the checkout ${topRoot}, not its top level; record ${topRoot} as the operation checkout, ` +
        `then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
      { workflow_id: workflowId, path, expected: topRoot },
    );
  }
  const branch = gitRead(path, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === undefined || branch === "") {
    // reachability: manual — the message interpolates the runtime checkout path; the operator repairs that checkout's HEAD, then retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw new CoordinationError(
      "coordination.not-in-git",
      `the operation checkout ${path} has no readable HEAD; inspect it with \`git -C ${shellQuote(path)} status\`, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
      { workflow_id: workflowId, path },
    );
  }
  const head = gitRead(path, ["rev-parse", "HEAD"]);
  if (head === undefined || head === "") {
    // reachability: manual — the message interpolates the runtime checkout path; the operator repairs that checkout's HEAD commit, then retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw new CoordinationError(
      "coordination.not-in-git",
      `the operation checkout ${path} has no readable HEAD commit, so its identity cannot be recorded; repair the checkout, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
      { workflow_id: workflowId, path },
    );
  }
  const recordedBranch = record === undefined ? null : record.branch ?? null;
  if (record !== undefined && record.state === "released" && state === "released" && (record.head !== head || recordedBranch !== (branch === "HEAD" ? null : branch))) {
    // reachability: manual — the message interpolates the recorded and observed heads and branch; the operator reactivates the checkout, then releases it through mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw invalidWorkflowTransition(
      `the operation checkout ${path} was released at ${record.head} (${recordedBranch ?? "detached"}) and now stands at ` +
        `${head} (${branch === "HEAD" ? "detached" : branch}); reactivate it with mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text> ` +
        `--path <path> --status active --reason <text>, then release it again.`,
      { workflow_id: workflowId, path, released_head: record.head, actual: head },
    );
  }
  return {
    checkout: {
      path,
      purpose,
      state,
      head,
      branch: branch === "HEAD" ? null : branch,
    },
  };
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the external evidence of one `compass-ref` repair: the reviewed delivery
 * compass the operation names, proven here — before SQLite ownership — to be an
 * existing, non-empty, well-formed compass frontmatter belonging to THIS
 * lifecycle. The stored form is decided by the ONE registration normalizer, so a
 * repaired pointer can never carry a spelling that registration would have
 * refused (that is how a repository-relative pointer reached the store, I-000863).
 */
async function readCompassRefEvidence(
  context: ExecutionContext,
  workflowId: string,
  compassPath: string,
): Promise<WorkflowEvidence> {
  const header = await readWorkflowHeaderBefore(context, workflowId);
  // see docs/specs/architecture/store-authority.md - An iteration owns the reviewed delivery compass; a plan workflow records no
  // `compass_ref` at all, so repairing one would write a field its own type never
  // reads.
  if (header.type !== "iteration") {
    throw invalidWorkflowTransition(
      `workflow ${workflowId} records type ${JSON.stringify(header.type)}, which carries no reviewed delivery compass; ` +
        `a compass_ref is repaired only on an iteration workflow`,
      { workflow_id: workflowId, type: header.type },
    );
  }
  const harnessRoot = controlHarnessRoot(context);
  // see docs/specs/architecture/store-authority.md - The ONE registration normalizer decides containment, existence and the
  // stored form: a pointer this route accepts is exactly a pointer registration
  // would have accepted.
  const relative = normalizeIterationCompassRef(compassPath, harnessRoot, (detail) => invalidWorkflowInput(detail));
  // see docs/specs/architecture/store-authority.md - Both accepted spellings resolve against the harness root — the base the
  // stored pointer is later read under — and the file itself is canonicalized
  // the same way the normalizer just did.
  const path = canonicalizeNearestExisting(
    isAbsolute(compassPath) ? compassPath : join(harnessRoot, compassPath),
  );
  const text = readFileSync(path, "utf8");
  if (text.trim() === "") {
    throw invalidWorkflowTransition("The named compass document is empty; name the reviewed delivery compass, then recovery: mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>.", {
      workflow_id: workflowId,
      compass_path: path,
    });
  }
  let doc: Record<string, unknown>;
  try {
    doc = parseCompassFrontmatterText(text, path);
  } catch (error) {
    // see docs/specs/architecture/store-authority.md - The parser's own report rides in the details, so this message can name the
    // repair verb as one statically provable literal.
    throw invalidWorkflowTransition(
      "The named compass document is not a readable compass frontmatter; correct the document, then recovery: mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>.",
      {
        workflow_id: workflowId,
        compass_path: path,
        reason: error instanceof Error ? error.message : String(error),
      },
    );
  }
  const validation = validateCompassFrontmatter(doc);
  if (!validation.ok) {
    throw invalidWorkflowInput("The named compass is invalid; correct its validation findings, then recovery: mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>.", {
      compass_path: path,
      violations: validation.violations,
    });
  }
  if (doc.iteration_id !== workflowId) {
    // see docs/specs/architecture/store-authority.md - The ids that disagreed are details, not prose: an interpolated id would
    // leave the repair verb unprovable to the reachability lint.
    throw new CoordinationError(
      "coordination.scope-mismatch",
      "the named compass belongs to a different iteration than the addressed workflow; name this workflow's own reviewed delivery compass, then recovery: mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>.",
      { workflow_id: workflowId, compass_path: path, compass_iteration_id: String(doc.iteration_id) },
    );
  }
  return { compassRef: { path, relative } };
}

function assertDeliveryCloseProof(facts: DeliveryCloseFacts): void {
  const { worktreePath, baseSha, resultSha, layerRef, previousHeadRef, previousHeadSha } = facts;
  assertDetachedDeliveryCheckout({ worktreePath }, "the close delta", resultSha);
  const layerCommit = localLayerRefCommit(worktreePath, layerRef);
  const predecessorNamed = layerRef === previousHeadRef;
  if (layerCommit === undefined) {
    // reachability: manual — the message interpolates the runtime layer ref and the recorded result; the operator recreates the missing ref at the tip it verified or names a successor, then resubmits mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-diverged",
      predecessorNamed
        ? `the close-delta layer ref ${layerRef} is the accepted head ref and missing as a local ref in ${shellQuote(worktreePath)}; recreate it only because it is missing, at the pre-close tip you ` +
          `verified independently (its last valid commit, for example from the reflog) (\`git -C ${shellQuote(worktreePath)} branch ${layerRef} <pre-close-tip>\`), then publish the close result ` +
          `on a distinct workflow-owned successor layer ref (\`git -C ${shellQuote(worktreePath)} branch <successor-layer-ref> ${resultSha}\`) and submit that successor name through mstar workflow evidence`
        : `the close-delta layer ref ${layerRef} does not exist as a local ref in ${shellQuote(worktreePath)}; create it create-only at the recorded result ` +
          `(\`git -C ${shellQuote(worktreePath)} branch ${layerRef} ${resultSha}\`), then resubmit through mstar workflow evidence`,
      { layer_ref: layerRef, path: worktreePath, predecessor: predecessorNamed },
    );
  }
  if (predecessorNamed) {
    const movedOntoResult = layerCommit === resultSha;
    // reachability: manual — the message interpolates the runtime layer ref and its observed tip; the operator preserves or restores the predecessor and publishes a successor, then resubmits mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-diverged",
      movedOntoResult
        ? `the close-delta layer ref ${layerRef} is the accepted head ref and already points at the submitted result ${resultSha}; a close delta never advances it. ` +
          `Put it back to the pre-close tip you verified independently, not to the recorded floor (expected current ${resultSha}; for example from the reflog) ` +
          `(\`git -C ${shellQuote(worktreePath)} update-ref refs/heads/${layerRef} <pre-close-tip> ${resultSha}\`), then publish ${resultSha} on a distinct workflow-owned successor ` +
          `layer ref (\`git -C ${shellQuote(worktreePath)} branch <successor-layer-ref> ${resultSha}\`) and submit that successor name with the pre-close tip as base_sha through mstar workflow evidence`
        : `the close-delta layer ref ${layerRef} is the accepted head ref; a close delta never advances it. Keep it at its current tip ${layerCommit} and submit that observed tip as base_sha ` +
          `(not the recorded floor), publish ${resultSha} on a distinct workflow-owned successor layer ref ` +
          `(\`git -C ${shellQuote(worktreePath)} branch <successor-layer-ref> ${resultSha}\`), and submit that successor name through mstar workflow evidence`,
      { layer_ref: layerRef, layer_commit: layerCommit, result: resultSha, path: worktreePath, predecessor: true, moved_onto_result: movedOntoResult },
    );
  }
  if (layerCommit !== resultSha) {
    // reachability: manual — the message interpolates the runtime layer ref, its commit and the recorded result; the operator advances a successor with its expected old OID, then resubmits mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the close-delta layer ref ${layerRef} resolves to ${layerCommit}, not the recorded result ${resultSha}; advance it only with its expected current OID ` +
        `(\`git -C ${shellQuote(worktreePath)} update-ref refs/heads/${layerRef} ${resultSha} ${layerCommit}\`), or name the ref that already publishes it, then resubmit through mstar workflow evidence`,
      { layer_ref: layerRef, layer_commit: layerCommit, result: resultSha, path: worktreePath, predecessor: false },
    );
  }
  if (!gitObjectExists(worktreePath, previousHeadSha)) {
    // reachability: manual — the message interpolates the accepted predecessor commit and the recorded checkout; the operator restores that commit before resubmitting mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `the previously accepted delivery result ${previousHeadSha} is not a commit of ${shellQuote(worktreePath)}; the accepted predecessor must be present in the recorded checkout (fetch it again) before recording a close delta, then use the recovery: mstar workflow evidence`,
      { head_sha: previousHeadSha, path: worktreePath },
    );
  }
  const tip = localLayerRefCommit(worktreePath, previousHeadRef);
  if (tip === undefined || !gitIsAncestor(worktreePath, previousHeadSha, tip)) {
    // reachability: manual — the message interpolates the recorded head ref and the accepted result; the operator restores the accepted predecessor on that ref, then resubmits mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the delivery head ref ${previousHeadRef} no longer contains the accepted result ${previousHeadSha}; restore the accepted predecessor on ${previousHeadRef} before recording a close delta, then resubmit through mstar workflow evidence`,
      { head_ref: previousHeadRef, head_sha: previousHeadSha, tip: tip ?? null, path: worktreePath },
    );
  }
  if (baseSha !== tip) {
    // reachability: manual — the message interpolates the submitted base and the current delivery tip; the operator rebuilds the delta on that tip, then resubmits mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the close-delta base ${baseSha} is not the current delivery tip ${tip}; rebuild the delta on the current tip in the recorded checkout, then resubmit through mstar workflow evidence`,
      { base: baseSha, tip, head_ref: previousHeadRef, path: worktreePath },
    );
  }
  if (!gitIsAncestor(worktreePath, baseSha, resultSha)) {
    // reachability: manual — the message interpolates the submitted base and result; the operator rebuilds the delta so the result contains its base, then resubmits mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the close-delta result ${resultSha} does not contain its base ${baseSha}; rebuild the delta on that base so the result contains it, then resubmit through mstar workflow evidence`,
      { base: baseSha, result: resultSha, path: worktreePath },
    );
  }
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a distinct same-tree successor is a
  // legitimate close delta: a fully landed iteration advances its delivery history
  // without changing the tree. It is only a record, never the landing proof — the
  // terminal close proves the landed chain on its own: an ancestor tip, the
  // target's exact-tree squash, or a reconciliation merge whose tip contains the
  // target with its exact tree.
  if (resultSha === baseSha) {
    // reachability: manual — the message interpolates the submitted base/result commits; an equal-base submission has no delta to publish, so the operator skips it rather than resubmitting mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the close-delta result ${resultSha} equals its base, so the ref switch publishes nothing; skip the close delta when the range is empty, otherwise rebuild one that names a forward result, then resubmit mstar workflow evidence`,
      { base: baseSha, result: resultSha, path: worktreePath },
    );
  }
}

function revalidateDeliveryClose(facts: DeliveryCloseFacts): void {
  assertDeliveryCloseProof(facts);
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the accepted-snapshot repair's proof: the replacement is a commit of
 * the recorded checkout, strictly descends from the recorded accepted
 * snapshot, and is already contained in both the current delivery line and the
 * resolved delivery target. Nothing is invented: every fact is answered by the
 * recorded checkout's own Git history.
 */
function assertDeliverySnapshotProof(facts: DeliverySnapshotFacts): void {
  const { worktreePath, headRef, headSha, previousHeadRef, previousHeadSha, deliveryHeadSha, target } = facts;
  const record = "mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>";
  if (!gitObjectExists(worktreePath, headSha)) {
    // reachability: manual — the message interpolates the runtime replacement commit and checkout; the operator fetches that layer into the recorded checkout and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `the replacement delivery snapshot ${headSha} is not a commit of ${shellQuote(worktreePath)}; fetch that layer into the recorded checkout, then retry ${record}`,
      { head_ref: headRef, head_sha: headSha, path: worktreePath },
    );
  }
  if (!gitObjectExists(worktreePath, previousHeadSha)) {
    // reachability: manual — the message interpolates the recorded accepted commit and checkout; the operator restores that commit and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `the recorded accepted snapshot ${previousHeadSha} is not a commit of ${shellQuote(worktreePath)}; restore it (fetch the delivery line), then retry ${record}`,
      { head_ref: previousHeadRef, head_sha: previousHeadSha, path: worktreePath },
    );
  }
  // see docs/specs/architecture/store-authority.md - the ref and the commit are ONE submitted pair: the
  // ref must publish the sha the repair records, or the accepted floor would name a ref that never did.
  // The exact local branch ref is read, never a namespace-ambiguous short name.
  const refCommit = localLayerRefCommit(worktreePath, headRef);
  if (refCommit === undefined) {
    // reachability: manual — the message interpolates the submitted layer ref and commit and the recorded checkout; the operator creates that ref at the verified commit and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the submitted head_ref ${headRef} does not exist in ${shellQuote(worktreePath)}, so it does not publish head_sha ${headSha}; create it at that commit ` +
        `(\`git -C ${shellQuote(worktreePath)} branch ${headRef} ${headSha}\`), then retry ${record}`,
      { head_ref: headRef, head_sha: headSha, path: worktreePath },
    );
  }
  if (refCommit !== headSha) {
    // reachability: manual — the message interpolates the submitted layer ref, its observed commit and the submitted sha; the operator names the ref that publishes the sha or advances this one with its expected old OID, then retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the submitted head_ref ${headRef} resolves to ${refCommit}, not the submitted head_sha ${headSha}; name the ref that already publishes ${headSha}, or advance it only with its observed ` +
        `commit as the expected old OID (\`git -C ${shellQuote(worktreePath)} update-ref refs/heads/${headRef} ${headSha} ${refCommit}\`), then retry ${record}`,
      { head_ref: headRef, head_sha: headSha, ref_commit: refCommit, path: worktreePath },
    );
  }
  if (previousHeadSha === headSha) {
    // reachability: manual — the message interpolates the runtime snapshot commits; the operator names an advancing layer ref and retries mstar workflow delivery-snapshot
    throw invalidWorkflowTransition(
      `the replacement delivery snapshot ${headSha} equals the recorded accepted snapshot, so it replaces nothing; name a layer ref that strictly advances the accepted floor, or retry ${record}`,
      { head_ref: headRef, head_sha: headSha, previous_head_sha: previousHeadSha },
    );
  }
  if (!gitIsAncestor(worktreePath, previousHeadSha, headSha)) {
    // reachability: manual — the message interpolates the runtime snapshot commits; the operator names a layer that contains the accepted floor and retries mstar workflow delivery-snapshot
    throw invalidWorkflowTransition(
      `the replacement delivery snapshot ${headSha} does not descend from the recorded accepted snapshot ${previousHeadSha}; the accepted floor only advances along its own history, so retry ${record} with a layer that contains it`,
      { head_ref: headRef, head_sha: headSha, previous_head_sha: previousHeadSha },
    );
  }
  if (!gitIsAncestor(worktreePath, headSha, deliveryHeadSha)) {
    // reachability: manual — the delivery-line membership is a runtime Git fact; the operator names a layer the line contains and retries mstar workflow delivery-snapshot
    throw invalidWorkflowTransition(
      `the replacement delivery snapshot ${headSha} is not on this iteration's recorded delivery line (not an ancestor of delivery.head_sha ${deliveryHeadSha}); retry ${record} with a layer the line already contains`,
      { head_ref: headRef, head_sha: headSha, delivery_head_sha: deliveryHeadSha },
    );
  }
  if (!gitIsAncestor(worktreePath, headSha, target)) {
    // reachability: manual — the target containment is a runtime Git fact; the operator lands the layer through the provider and retries mstar workflow delivery-snapshot
    throw invalidWorkflowTransition(
      `the replacement delivery snapshot ${headSha} is not contained in the recorded delivery target (${target}); land it through the provider first, then retry ${record}`,
      { head_ref: headRef, head_sha: headSha, target },
    );
  }
}

const REWRITE_SNAPSHOT_RECORD =
  "mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>";

/**
 * see docs/specs/architecture/store-authority.md - the rewrite recovery's proof:
 * the submitted workflow layer ref resolves to the submitted commit in the
 * recorded checkout, the commit advances past the previous accepted snapshot,
 * descends from a recorded base pin, and passes the shared section 4f landing
 * proof as the new accepted snapshot.
 */
function assertDeliveryRewriteProof(facts: DeliverySnapshotFacts): void {
  const rewrite = facts.rewrite;
  if (rewrite === undefined) {
    throw invalidWorkflowInput("The delivery-snapshot rewrite proof ran without rewrite facts; recovery: mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>.");
  }
  const { workflowId, worktreePath, headRef, headSha, previousHeadSha, targetBranch, target } = facts;
  const record = REWRITE_SNAPSHOT_RECORD;
  if (!gitObjectExists(worktreePath, headSha)) {
    // reachability: manual — the message interpolates the submitted commit and checkout; the operator fetches that layer into the recorded checkout and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `the replacement delivery snapshot ${headSha} is not a commit of ${shellQuote(worktreePath)}; fetch that layer into the recorded checkout, then retry ${record}`,
      { head_ref: headRef, head_sha: headSha, path: worktreePath },
    );
  }
  const refCommit = localLayerRefCommit(worktreePath, headRef);
  if (refCommit === undefined) {
    // reachability: manual — the message interpolates the submitted layer ref and checkout; the operator creates that ref at the verified commit and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the submitted head_ref ${headRef} does not exist in ${shellQuote(worktreePath)}, so it does not publish head_sha ${headSha}; create it at that commit, then retry ${record}`,
      { head_ref: headRef, head_sha: headSha, ref_commit: null, path: worktreePath },
    );
  }
  if (refCommit !== headSha) {
    // reachability: manual — the message interpolates the submitted layer ref and observed commit; the operator names the ref that publishes the sha or advances it to that commit, then retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the submitted head_ref ${headRef} resolves to ${refCommit}, not the submitted head_sha ${headSha}; name the ref that publishes ${headSha}, then retry ${record}`,
      { head_ref: headRef, head_sha: headSha, ref_commit: refCommit, path: worktreePath },
    );
  }
  if (previousHeadSha === headSha) {
    // reachability: manual — the message interpolates the previous accepted snapshot; the operator names the landed layer that replaced it and retries mstar workflow delivery-snapshot
    throw invalidWorkflowTransition(
      `the replacement delivery snapshot ${headSha} equals the previous accepted snapshot, so accepting it replaces nothing; name the rewritten landed layer, or retry ${record}`,
      { head_ref: headRef, head_sha: headSha, previous_head_sha: previousHeadSha },
    );
  }
  if (rewrite.baseSha !== undefined) {
    if (!gitObjectExists(worktreePath, rewrite.baseSha)) {
      // reachability: manual — the message interpolates the recorded base pin and checkout; the operator restores or fetches that base commit and retries mstar workflow delivery-snapshot
      throw new CoordinationError(
        "coordination.delivery-unresolved",
        `the recorded delivery.base_sha pin ${rewrite.baseSha} is not a commit of ${shellQuote(worktreePath)}, so the replacement's descent cannot be measured; fetch it into the recorded checkout, then retry ${record}`,
        { base_sha: rewrite.baseSha, path: worktreePath },
      );
    }
    if (rewrite.baseSha === headSha || !gitIsAncestor(worktreePath, rewrite.baseSha, headSha)) {
      // reachability: manual — the message interpolates the submitted commit and base pin; the operator submits a layer that strictly descends from the pin and retries mstar workflow delivery-snapshot
      throw new CoordinationError(
        "coordination.delivery-diverged",
        `the replacement delivery snapshot ${headSha} does not strictly descend from the recorded delivery.base_sha pin ${rewrite.baseSha}; submit a landed layer built on that base, then retry ${record}`,
        { head_ref: headRef, head_sha: headSha, base_sha: rewrite.baseSha, path: worktreePath },
      );
    }
  }
  const violations = proveLandedDelivery({
    workflowId,
    checkout: worktreePath,
    deliveryBranch: headRef,
    targetBranch,
    target,
    accepted: headSha,
    baseSha: rewrite.baseSha,
    branchBase: rewrite.branchBase,
  });
  if (violations.length > 0) {
    // reachability: manual — the violations interpolate the runtime delivery line and target; the operator lands that layer through the provider and retries mstar workflow delivery-snapshot
    throw invalidWorkflowTransition(
      `the replacement delivery snapshot ${headSha} does not prove the landed chain on ${targetBranch} (${target}): ${violations.map((entry) => entry.message).join("; ")}. Land the layer or submit a landed layer, then retry ${record}`,
      {
        code: "PHASE6_DELIVERY_MERGE_UNPROVEN",
        head_ref: headRef,
        head_sha: headSha,
        target,
        violations: violations.map((entry) => entry.message),
      },
    );
  }
}

function revalidateDeliveryRewriteProof(facts: DeliverySnapshotFacts): void {
  const rewrite = facts.rewrite;
  if (rewrite === undefined) {
    throw invalidWorkflowInput("The delivery-snapshot rewrite revalidation ran without rewrite facts; recovery: mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>.");
  }
  const record = REWRITE_SNAPSHOT_RECORD;
  const { workflowId, worktreePath, headRef, headSha, targetBranch, target } = facts;
  if (!existsSync(worktreePath) || !statSync(worktreePath).isDirectory()) {
    // reachability: manual — the message interpolates the recorded checkout path; the operator recreates that checkout and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `the recorded delivery checkout ${worktreePath} disappeared after the rewrite was proved; recreate that checkout at the accepted line, then retry ${record}.`,
      { path: worktreePath },
    );
  }
  const currentTarget = deliveryRef(worktreePath, targetBranch, true);
  if (currentTarget !== target) {
    const observed = currentTarget === undefined ? "is no longer readable" : `moved from ${target} to ${currentTarget}`;
    // reachability: manual — the message interpolates the observed target commit; the operator restores or fetches the target branch and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the delivery target ${targetBranch} ${observed} in ${shellQuote(worktreePath)} after the rewrite was proved; restore or fetch that target, then retry ${record}.`,
      { path: worktreePath, target_branch: targetBranch, proven_target: target, current_target: currentTarget ?? null },
    );
  }
  if (!gitObjectExists(worktreePath, headSha)) {
    // reachability: manual — the message interpolates the submitted commit and checkout; the operator fetches that layer back into the recorded checkout and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the submitted delivery snapshot ${headSha} is no longer a commit of ${shellQuote(worktreePath)} after the rewrite was proved; fetch that layer into the recorded checkout, then retry ${record}.`,
      { path: worktreePath, proven_head_sha: headSha, current_head_exists: false },
    );
  }
  const refCommit = localLayerRefCommit(worktreePath, headRef);
  if (refCommit !== headSha) {
    // reachability: manual — the message interpolates the observed layer ref commit; the operator restores that ref to the proved commit and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the submitted head_ref ${headRef} now resolves to ${refCommit ?? "nothing"}, not the proved head_sha ${headSha}; restore the layer ref to the proved commit, then retry ${record}.`,
      { path: worktreePath, head_ref: headRef, proven_head_sha: headSha, current_ref_commit: refCommit ?? null },
    );
  }
  if (rewrite.baseSha !== undefined) {
    if (!gitObjectExists(worktreePath, rewrite.baseSha)) {
      // reachability: manual — the message interpolates the recorded base pin and checkout; the operator restores or fetches that base commit and retries mstar workflow delivery-snapshot
      throw new CoordinationError(
        "coordination.delivery-diverged",
        `the recorded delivery.base_sha pin ${rewrite.baseSha} disappeared from ${shellQuote(worktreePath)} after the rewrite was proved; restore it, then retry ${record}.`,
        { path: worktreePath, proven_base_sha: rewrite.baseSha, current_base_exists: false },
      );
    }
    if (rewrite.baseSha === headSha || !gitIsAncestor(worktreePath, rewrite.baseSha, headSha)) {
      // reachability: manual — the message interpolates the base pin and proved head; the operator restores the proved layer history and retries mstar workflow delivery-snapshot
      throw new CoordinationError(
        "coordination.delivery-diverged",
        `the proved delivery snapshot ${headSha} no longer strictly descends from the recorded delivery.base_sha pin ${rewrite.baseSha}; restore that history, then retry ${record}.`,
        { path: worktreePath, proven_base_sha: rewrite.baseSha, proven_head_sha: headSha, current_base_sha: rewrite.baseSha, current_head_sha: headSha },
      );
    }
  }
  const violations = proveLandedDelivery({
    workflowId,
    checkout: worktreePath,
    deliveryBranch: headRef,
    targetBranch,
    target,
    accepted: headSha,
    baseSha: rewrite.baseSha,
    branchBase: rewrite.branchBase,
  });
  if (violations.length > 0) {
    // reachability: manual — the violations interpolate the runtime delivery line and target; the operator restores the proved landing and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `the candidate delivery snapshot ${headSha} no longer proves the landed chain on ${targetBranch} (${target}): ${violations.map((entry) => entry.message).join("; ")}; restore the proved landing, then retry ${record}.`,
      {
        code: "PHASE6_DELIVERY_MERGE_UNPROVEN",
        path: worktreePath,
        proven_head_sha: headSha,
        current_ref_commit: refCommit,
        current_target: currentTarget,
        violations: violations.map((entry) => entry.message),
      },
    );
  }
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the external evidence of one `delivery-snapshot` repair: an iteration
 * whose plans are all Done, a recorded accepted floor to replace, and a
 * replacement layer whose Git history proves it is a later snapshot of the SAME
 * accepted line and is already contained in the delivery target.
 */
async function readDeliverySnapshotEvidence(
  context: ExecutionContext,
  workflowId: string,
  operation: Extract<WorkflowExecutionOperation, { kind: "delivery-snapshot" }>,
): Promise<WorkflowEvidence> {
  const record = operation.accept_rewritten === true
    ? REWRITE_SNAPSHOT_RECORD
    : "mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>";
  const layerRef = canonicalLayerRef(workflowId, operation.head_ref);
  if (layerRef === undefined) {
    // reachability: manual — the message interpolates the submitted ref; the operator names this workflow's own iteration-stack ref and retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `head_ref ${JSON.stringify(operation.head_ref)} is not this workflow's layer ref: name iteration-stack/<workflow-id>/sNN, optionally with the refs/heads/ prefix, and nothing else; then retry ${record}`,
      { workflow_id: workflowId, head_ref: operation.head_ref },
    );
  }
  const state = await readExecutionState(context);
  const workflow = state.data.workflows.find((candidate) => candidate.state.id === workflowId);
  if (workflow === undefined) {
    throw new CoordinationError(
      "coordination.workflow-not-found",
      "The requested workflow is not active in this store. Inspect registered workflows with mstar status validate.",
      { workflow_id: workflowId },
    );
  }
  const header = workflow.state as unknown as Record<string, unknown>;
  if (header.type !== "iteration") {
    // reachability: manual — the message interpolates the recorded lifecycle type; the operator inspects it with mstar status validate
    throw invalidWorkflowTransition(
      `workflow ${workflowId} records type ${JSON.stringify(header.type)}, which carries no accepted delivery snapshot; a delivery-snapshot repair applies only to an iteration workflow. Inspect it with mstar status validate.`,
      { workflow_id: workflowId, type: header.type },
    );
  }
  if (header.status !== "running") {
    // reachability: manual — the message interpolates the recorded status; the operator resumes the running iteration and retries mstar workflow delivery-snapshot
    throw invalidWorkflowTransition(
      `workflow ${workflowId} is ${String(header.status)}; a delivery snapshot is repaired only while the iteration runs; recovery: mstar workflow resume --workflow <workflow-id> --reason <text>, then rerun the snapshot repair`,
      { workflow_id: workflowId, status: header.status },
    );
  }
  const notDone = workflow.plans
    .map((candidate) => candidate.plan)
    .filter((row) => rowStatusOf(row) !== "Done")
    .map((row) => String(row.id));
  if (notDone.length > 0) {
    // reachability: manual — the message interpolates the runtime workflow id and carries the unfinished ids in details.not_done_plan_ids; the operator finishes those plans, then retries mstar workflow delivery-snapshot
    throw invalidWorkflowTransition(
      `workflow ${workflowId} still has plans that are not Done, so no accepted snapshot is replaced; finish every plan, then retry ${record}`,
      { workflow_id: workflowId, not_done_plan_ids: notDone },
    );
  }
  const stored = isPlainObject(header.delivery) ? header.delivery : {};
  const floor = isPlainObject(stored.accepted_floor) ? stored.accepted_floor : undefined;
  let previousHeadRef: string | undefined = floor !== undefined && isNonEmptyString(floor.head_ref) ? floor.head_ref : undefined;
  let previousHeadSha: string | undefined = floor !== undefined && isNonEmptyString(floor.head_sha) ? floor.head_sha : undefined;
  let rewritePreviousFloor = false;
  const deliveryHeadRef = isNonEmptyString(stored.head_ref) ? stored.head_ref : undefined;
  const storedHeadSha = isNonEmptyString(stored.head_sha) ? stored.head_sha : undefined;
  if (operation.accept_rewritten === true) {
    const floorPresent = stored.accepted_floor !== undefined;
    const floorComplete = floor !== undefined && isNonEmptyString(floor.head_ref) && isNonEmptyString(floor.head_sha);
    if (floorPresent && !floorComplete) {
      // reachability: manual — the message interpolates the runtime workflow id; the operator inspects the recorded delivery state with mstar status validate
      throw invalidWorkflowTransition(
        `workflow ${workflowId} records no accepted delivery snapshot (delivery.accepted_floor), so there is nothing to replace; inspect the recorded delivery state with mstar status validate.`,
        { workflow_id: workflowId, accepted_floor: floor ?? null },
      );
    }
    if (!floorPresent) {
      previousHeadRef = deliveryHeadRef;
      previousHeadSha = storedHeadSha;
      if (previousHeadRef === undefined) {
        // reachability: manual — the message interpolates the runtime workflow id; the operator inspects the recorded delivery state with mstar status validate
        throw invalidWorkflowTransition(
          `workflow ${workflowId} records no accepted delivery snapshot (delivery.head_ref), so there is nothing to replace; inspect the recorded delivery state with mstar status validate.`,
          { workflow_id: workflowId, head_ref: null, head_sha: storedHeadSha ?? null },
        );
      }
      if (previousHeadSha === undefined) {
        // reachability: manual — the message interpolates the runtime workflow id; the operator inspects the recorded delivery state with mstar status validate
        throw invalidWorkflowTransition(
          `workflow ${workflowId} records no accepted delivery head (delivery.head_sha), so a replacement cannot be placed on its line; inspect the recorded delivery state with mstar status validate.`,
          { workflow_id: workflowId },
        );
      }
    } else {
      rewritePreviousFloor = true;
    }
    if (deliveryHeadRef === undefined) {
      // reachability: manual — the message interpolates the runtime workflow id; the operator inspects the recorded delivery state with mstar status validate
      throw invalidWorkflowTransition(
        `workflow ${workflowId} records no accepted delivery head (delivery.head_ref), so a rewrite acceptance cannot be placed on a line; inspect the recorded delivery state with mstar status validate.`,
        { workflow_id: workflowId },
      );
    }
    if (storedHeadSha === undefined) {
      // reachability: manual — the message interpolates the runtime workflow id; the operator inspects the recorded delivery state with mstar status validate
      throw invalidWorkflowTransition(
        `workflow ${workflowId} records no accepted delivery head (delivery.head_sha), so a replacement cannot be placed on its line; inspect the recorded delivery state with mstar status validate.`,
        { workflow_id: workflowId },
      );
    }
  } else {
    if (previousHeadRef === undefined || previousHeadSha === undefined) {
      // reachability: manual — the message interpolates the runtime workflow id; the operator inspects the recorded delivery state with mstar status validate
      throw invalidWorkflowTransition(
        `workflow ${workflowId} records no accepted delivery snapshot (delivery.accepted_floor), so there is nothing to replace; inspect the recorded delivery state with mstar status validate.`,
        { workflow_id: workflowId, accepted_floor: floor ?? null },
      );
    }
    if (storedHeadSha === undefined) {
      // reachability: manual — the message interpolates the runtime workflow id; the operator inspects the recorded delivery state with mstar status validate
      throw invalidWorkflowTransition(
        `workflow ${workflowId} records no accepted delivery head (delivery.head_sha), so a replacement cannot be placed on its line; inspect the recorded delivery state with mstar status validate.`,
        { workflow_id: workflowId },
      );
    }
  }
  const deliveryHeadSha = storedHeadSha;
  const worktreePath = isNonEmptyString(header.delivery_worktree_path) ? header.delivery_worktree_path : undefined;
  if (worktreePath === undefined || !existsSync(worktreePath) || !statSync(worktreePath).isDirectory()) {
    // reachability: manual — the message interpolates the runtime checkout path; the operator creates a fresh detached checkout at the recorded delivery tip and retries mstar worktree register
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `workflow ${workflowId} records no readable delivery checkout, so the replacement's Git history cannot be proven; create a fresh detached checkout at the recorded delivery tip, record it with mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>, then retry ${record}`,
      { workflow_id: workflowId, path: worktreePath ?? null },
    );
  }
  const branch = isPlainObject(header.branch) ? header.branch : {};
  const targetBranch = isNonEmptyString(branch.target) ? shortBranchName(branch.target) : undefined;
  // see docs/specs/architecture/store-authority.md - the target is the SAME remote-first ref the terminal close proves against:
  // a provider merge lands in the remote, so a stale local head must not shadow it.
  const target = targetBranch === undefined ? undefined : deliveryRef(worktreePath, targetBranch, true);
  if (targetBranch === undefined || target === undefined) {
    // reachability: manual — the message interpolates the runtime checkout path; the operator fetches the target branch or corrects the anchor with mstar workflow config, then retries mstar workflow delivery-snapshot
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `workflow ${workflowId} records no resolvable delivery target ${JSON.stringify(branch.target ?? null)} in the recorded checkout, so the replacement cannot be shown landed; fetch the target branch into the checkout or correct the anchor with mstar workflow config --workflow <workflow-id> --branch-target <branch> --reason <text>, then retry ${record}`,
      { workflow_id: workflowId, target: branch.target ?? null, path: worktreePath },
    );
  }
  const facts: DeliverySnapshotFacts = {
    workflowId,
    worktreePath,
    headRef: layerRef,
    headSha: operation.head_sha,
    previousHeadRef: previousHeadRef!,
    previousHeadSha: previousHeadSha!,
    deliveryHeadSha: deliveryHeadSha!,
    targetBranch,
    target,
    ...(operation.accept_rewritten === true
      ? {
          rewrite: {
            previousFloor: rewritePreviousFloor,
            deliveryHeadRef: deliveryHeadRef!,
            baseSha: isNonEmptyString(stored.base_sha) ? stored.base_sha : undefined,
            branchBase: isNonEmptyString(branch.base) ? branch.base : undefined,
          },
        }
      : {}),
  };
  if (operation.accept_rewritten === true) assertDeliveryRewriteProof(facts);
  else assertDeliverySnapshotProof(facts);
  return { deliverySnapshot: facts };
}

async function readDeliveryCloseEvidence(
  context: ExecutionContext,
  workflowId: string,
  delivery: WorkflowDeliveryEvidence,
): Promise<WorkflowEvidence> {
  const state = await readExecutionState(context);
  const workflow = state.data.workflows.find((candidate) => candidate.state.id === workflowId);
  if (workflow === undefined) {
    // reachability: manual — the message interpolates the runtime workflow id; finding the ACTIVE workflow at the right root is address discovery through mstar status validate, not a close-delta retry
    throw new CoordinationError(
      "coordination.workflow-not-found",
      `workflow ${workflowId} is not in the ACTIVE execution authority; inspect it with mstar status validate`,
      { workflow_id: workflowId },
    );
  }
  const header = workflow.state as unknown as Record<string, unknown>;
  if (header.type !== "iteration") return {};
  assertExactKeys(delivery as unknown as Record<string, unknown>, ["delivery_close"], "an iteration delivery operation");
  const shape = deliveryEvidenceViolations(delivery, "the delivery patch");
  if (shape.length > 0) {
    throw invalidWorkflowInput("The delivery patch does not validate; inspect the delivery contract with mstar schema.", {
      violations: shape.map((entry) => entry.message),
    });
  }
  const close = delivery.delivery_close!;
  const notDone = workflow.plans
    .map((candidate) => candidate.plan)
    .filter((row) => rowStatusOf(row) !== "Done")
    .map((row) => String(row.id));
  if (notDone.length > 0) {
    // reachability: manual — the message interpolates the runtime workflow id; the unfinished plan ids are in details.not_done_plan_ids; the operator finishes those plans, then resubmits mstar workflow evidence
    throw invalidWorkflowTransition(
      `workflow ${workflowId} still has plans that are not Done, so no close-delta advance is accepted; finish every plan, then recovery: mstar workflow evidence`,
      { workflow_id: workflowId, not_done_plan_ids: notDone },
    );
  }
  const worktreePath = isNonEmptyString(header.delivery_worktree_path) ? header.delivery_worktree_path : undefined;
  if (worktreePath === undefined) {
    // reachability: manual — the message interpolates the runtime workflow id; the operator selects the missing delivery workspace with mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>, then resubmits mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `workflow ${workflowId} records no delivery worktree, so the close delta has no workspace; select it first (\`mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>\`), then resubmit the close delta through mstar workflow evidence`,
      { workflow_id: workflowId },
    );
  }
  const stored = isPlainObject(header.delivery) ? header.delivery : {};
  const previousHeadRef = isNonEmptyString(stored.head_ref) ? stored.head_ref : undefined;
  const previousHeadSha = isNonEmptyString(stored.head_sha) ? stored.head_sha : undefined;
  if (previousHeadRef === undefined || previousHeadSha === undefined) {
    // reachability: manual — the message interpolates the runtime workflow id; the operator inspects the recorded delivery state and reports the missing accepted head, because the plans are already Done
    throw new CoordinationError(
      "coordination.delivery-unresolved",
      `workflow ${workflowId} records no accepted delivery head, so a close delta has no line to continue; inspect the recorded delivery state with mstar status validate and report the missing prerequisite \u2014 every plan is already Done, so rerunning them is not the repair`,
      { workflow_id: workflowId, head_ref: previousHeadRef ?? null, head_sha: previousHeadSha ?? null },
    );
  }
  const layerRef = canonicalLayerRef(workflowId, close.layer_ref);
  if (layerRef === undefined) {
    // reachability: manual — the message interpolates the submitted layer ref and the workflow id; the operator names this workflow's canonical layer ref, then resubmits mstar workflow evidence
    throw new CoordinationError(
      "coordination.delivery-diverged",
      `close-delta layer ref ${JSON.stringify(close.layer_ref)} is not this workflow's layer ref: name iteration-stack/${workflowId}/sNN, optionally with the refs/heads/ prefix, and nothing else; recovery: mstar workflow evidence`,
      { workflow_id: workflowId, layer_ref: close.layer_ref },
    );
  }
  const facts: DeliveryCloseFacts = {
    worktreePath,
    baseSha: close.base_sha,
    resultSha: close.result_sha,
    layerRef,
    previousHeadRef,
    previousHeadSha,
  };
  assertDeliveryCloseProof(facts);
  return { deliveryClose: facts };
}

/** see docs/specs/architecture/store-authority.md - §4.1 the external evidence of one workflow operation, read before SQLite ownership. */
async function readWorkflowEvidence(
  context: ExecutionContext,
  resolved: ResolvedWorkflowOperation<WorkflowExecutionOperation>,
): Promise<WorkflowEvidence> {
  const operation = resolved.call.operation;
  const workflowId = resolved.read.workflowId;
  switch (operation.kind) {
    case "phase":
      return readPhaseEvidence(context, workflowId, operation);
    case "delivery-worktree":
      return readDeliveryWorktreeEvidence(context, workflowId, operation);
    case "checkout":
      return readOperationCheckoutEvidence(context, workflowId, operation);
    case "delivery-snapshot":
      return readDeliverySnapshotEvidence(context, workflowId, operation);
    case "compass-ref":
      return readCompassRefEvidence(context, workflowId, operation.compassPath);
    case "delivery-anchors":
      return operation.compassPath === undefined
        ? {}
        : readCompassRefEvidence(context, workflowId, operation.compassPath);
    case "plan-rows":
      return readPlanRowsEvidence(context, workflowId, operation);
    case "lifecycle":
      // see docs/specs/architecture/store-authority.md - A terminal `completed` close synthesizes NOTHING: the delivery evidence
      // and the registered completion policy are facts the snapshot already
      // records, and a passing QA report never supplies them. The transaction
      // consults the delivery evidence the snapshot itself records.
      return {};
    case "delivery":
      return readDeliveryCloseEvidence(context, workflowId, operation.delivery);
    default:
      // see docs/specs/architecture/store-authority.md - The other stored transitions (phase-less lifecycle, execution-policy,
      // delivery, standalone delivery-anchors) read no external evidence: their
      // inputs are the store's own rows, which the transaction reads itself.
      return {};
  }
}

function revalidateWorkflowEvidence(evidence: WorkflowEvidence): void {
  // see docs/specs/architecture/store-authority.md - A `compass-ref` repair records a DOCUMENT: the file it names must still be
  // there at the commit boundary. Its bytes are not a witness (an edit moved the
  // record on), but a vanished or non-file target is not a pointer worth storing.
  const compassRef = evidence.compassRef;
  if (compassRef !== undefined && (!existsSync(compassRef.path) || !statSync(compassRef.path).isFile())) {
    throw invalidWorkflowTransition(
      `the named compass ${compassRef.path} disappeared after it was validated; restore the reviewed delivery compass ` +
        `and retry the workflow transition`,
      { path: compassRef.path },
    );
  }
  // see docs/specs/architecture/store-authority.md - The appended rows are proven DOCUMENTS: the compass that named them and every
  // plan file must still be there when the append commits, or the rows would
  // point at evidence the transaction never saw.
  const planRows = evidence.planRows;
  if (planRows !== undefined) {
    for (const path of [planRows.compassPath, ...planRows.rows.map((row) => row.file)]) {
      if (!existsSync(path) || !statSync(path).isFile()) {
        // reachability: manual — the message names the runtime vanished document path, so no statically provable argv can be interpolated; the operator restores the reviewed compass and plan documents and retries mstar iteration run --compass <path> --operation <id>
        throw invalidWorkflowTransition(
          `the plan row evidence ${path} disappeared after it was validated; restore the reviewed compass and plan documents, then retry the workflow transition`,
          { path },
        );
      }
    }
  }
  const snapshot = evidence.deliverySnapshot;
  if (snapshot !== undefined && snapshot.rewrite !== undefined) {
    revalidateDeliveryRewriteProof(snapshot);
  } else if (snapshot !== undefined) {
    const record = "mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>";
    // see docs/specs/architecture/store-authority.md - the proof's external facts are re-read in the commit window: the
    // recorded checkout must still exist and the target ref must still name the commit it proved against.
    if (!existsSync(snapshot.worktreePath) || !statSync(snapshot.worktreePath).isDirectory()) {
      // reachability: manual — the message interpolates the runtime checkout path; the operator recreates the recorded checkout and retries mstar workflow delivery-snapshot
      throw new CoordinationError(
        "coordination.delivery-unresolved",
        `the recorded delivery checkout ${snapshot.worktreePath} disappeared after the replacement was proved; recreate that checkout at the accepted line, then retry ${record}.`,
        { path: snapshot.worktreePath },
      );
    }
    const target = deliveryRef(snapshot.worktreePath, snapshot.targetBranch, true);
    if (target !== snapshot.target) {
      const observed = target === undefined ? "is no longer readable" : `moved from ${snapshot.target} to ${target}`;
      // reachability: manual — the message interpolates the runtime checkout path and the observed target commit; the operator restores or fetches the target branch and retries mstar workflow delivery-snapshot
      throw new CoordinationError(
        "coordination.delivery-diverged",
        `the delivery target ${snapshot.targetBranch} ${observed} in ${shellQuote(snapshot.worktreePath)} after the replacement was proved; restore or fetch that target, then retry ${record}.`,
        { path: snapshot.worktreePath, target_branch: snapshot.targetBranch, witnessed: snapshot.target, actual: target ?? null },
      );
    }
    assertDeliverySnapshotProof(snapshot);
  }
  const worktree = evidence.worktree;
  if (worktree?.head !== undefined) {
    if (!existsSync(worktree.path) || !statSync(worktree.path).isDirectory()) {
      const commit = worktree.checkoutCommit ?? { argument: "<recorded-checkout-commit>", source: "the recorded checkout commit" };
      const resolveFirst = commit.resolveFirst === undefined ? "" : ` (${commit.resolveFirst})`;
      // reachability: manual — the message interpolates the runtime checkout path and the recorded checkout commit, so the argv cannot be static; the operator recreates it at that commit or detaches an existing clean checkout there, and the base pin is retained
      throw new CoordinationError(
        "coordination.delivery-unresolved",
        `the delivery worktree ${worktree.path} disappeared after it was validated; recreate a fresh detached checkout at ` +
          `${commit.source}${resolveFirst} with \`git worktree add --detach <fresh-path> ${commit.argument}\` or detach an ` +
          `existing clean checkout there, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>; an existing delivery.base_sha pin is retained`,
        { path: worktree.path, checkout_commit: commit.argument },
      );
    }
    const head = gitRead(worktree.path, ["rev-parse", "HEAD"]);
    if (head !== worktree.head) {
      // reachability: manual — the message interpolates the runtime checkout path and the witnessed HEAD; the operator realigns or reselects the checkout, and the base pin is retained
      throw new CoordinationError(
        "coordination.delivery-diverged",
        `the delivery worktree ${shellQuote(worktree.path)} HEAD changed after the selection witnessed ${worktree.head} ` +
          `(now ${String(head)}); realign it to the witnessed commit (\`git -C ${shellQuote(worktree.path)} checkout --detach ${worktree.head}\`) ` +
          `or reselect a checkout at that commit, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>; an existing delivery.base_sha pin is retained`,
        { path: worktree.path, witnessed_head: worktree.head, actual: head ?? null },
      );
    }
    if (worktree.baseAnchor !== undefined) {
      const anchor = worktree.baseRef === undefined
        ? undefined
        : resolveRefCommit(worktree.path, worktree.baseRef);
      if (anchor !== worktree.baseAnchor) {
        if (anchor === undefined) {
          // reachability: manual — the message interpolates the registered base ref and the commit the selection witnessed; the operator restores or fetches that ref, then retries mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>
          throw new CoordinationError(
            "coordination.delivery-diverged",
            `the registered base ref ${String(worktree.baseRef)} is no longer readable (the selection witnessed ${worktree.baseAnchor}); ` +
              `that ref must be fetched again, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>`,
            { path: worktree.path, base_ref: worktree.baseRef ?? null, witnessed: worktree.baseAnchor, actual: null },
          );
        }
        // reachability: manual — the message interpolates the registered base ref and both the witnessed and current commits; the operator realigns the checkout to that base commit, then retries mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>
        throw new CoordinationError(
          "coordination.delivery-diverged",
          `the registered base ref ${String(worktree.baseRef)} moved after the delivery base was resolved ` +
            `(witness ${worktree.baseAnchor} -> ${anchor}); the first layer must start at the base the workflow registers, ` +
            `so check the checkout out at that base commit (\`git -C ${shellQuote(worktree.path)} checkout --detach ${anchor}\`) ` +
            `and recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>`,
          { path: worktree.path, base_ref: worktree.baseRef ?? null, witnessed: worktree.baseAnchor, actual: anchor },
        );
      }
    }
  }
  if (evidence.deliveryClose !== undefined) revalidateDeliveryClose(evidence.deliveryClose);
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §4.1 the typed causes of a withheld workflow effect
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md
 * §4.1 the stable code of a refusal this frame is about to report: the domain
 * classes carry theirs (`CoordinationError`, `ExecutionError`, `StoreError`), and
 * anything else is reported as an unclassified cause rather than guessed.
 */
function refusalCodeOf(error: unknown): string | undefined {
  if (error instanceof CoordinationError || error instanceof ExecutionError || error instanceof StoreError) {
    return error.code;
  }
  // see docs/specs/architecture/store-authority.md - the pointer proof's own plan-path.* refusal keeps its code.
  if (error instanceof PlanPathError) return error.code;
  // see docs/specs/architecture/store-authority.md - the shared frontmatter reader names no code of its own; an unreadable
  // document is the caller's input to correct, so it reports the admission code.
  if (error instanceof DocumentFrontmatterError) return "coordination.invalid-input";
  return undefined;
}

/** see docs/specs/architecture/store-authority.md
 * §R5/§6.2 the report a refusal declared for ITSELF, when it carries one. A
 * transition that names the ONE decision it cannot supply (the §6.2 shape both
 * transports emit) is not relabelled by the frames around it: they add their own
 * boundary facts and leave the report intact.
 */
function declaredRecoveryOf(error: unknown): RecoveryDetails | undefined {
  if (!(error instanceof Error) || !("details" in error)) return undefined;
  const details: unknown = error.details;
  const recovery = isPlainObject(details) ? details.recoveryFacts : undefined;
  if (!isPlainObject(recovery)) return undefined;
  // see docs/specs/architecture/store-authority.md - Boundary cast: the sidecar is written by this engine's own recovery helpers
  // (`unresolvedRecovery` / `withRecoveryDetails`), and the guard above proves it
  // is the object shape they emit.
  return recovery as unknown as RecoveryDetails;
}

/** see docs/specs/architecture/store-authority.md
 * §4.1/§4.2 (A25) the typed cause of a transition whose external prerequisite is
 * unavailable: the refusal the evidence produced, unchanged, with the recovery
 * sidecar that states the stage it failed at, the known commit boundary (none —
 * the evidence is read before the store is written, and an in-transaction
 * mismatch rolls the whole transaction back) and what remains possible without
 * it. The cause is reported, never invented: no field is added to the refusal
 * and no substitute fact is fabricated.
 */
function prerequisiteCause(
  error: unknown,
  input: { workflowId: string; operation: WorkflowExecutionOperation; stage: "read" | "revalidate" },
): unknown {
  const code = refusalCodeOf(error);
  // see docs/specs/architecture/store-authority.md - An ADDRESS verdict ("this store holds no such active lifecycle") is not an
  // unavailable prerequisite: it is reported by its own precise refusal, never
  // relabelled as a capability the transition could not read.
  if (code === "coordination.workflow-not-found") return error;
  const message = error instanceof Error ? error.message : String(error);
  // see docs/specs/architecture/store-authority.md - §R5/§6.2 a refusal that DECLARED its own report — the ONE decision a
  // transition cannot supply, in the §6.2 shape both transports emit — keeps it:
  // the frame adds only its own read stage and the known commit boundary,
  // instead of replacing the decision the caller must obtain with a generic
  // prerequisite problem (the same rule the file route's row frame applies).
  const declared = declaredRecoveryOf(error);
  if (declared !== undefined) {
    return withRecoveryDetails(error, { workflow_id: input.workflowId, stage: input.stage, commit_state: "none" });
  }
  const prerequisiteRead =
    input.operation.kind === "phase" || input.operation.kind === "delivery-worktree"
      ? "the lifecycle's registered compass and the Git probes its checkouts answer"
      : input.operation.kind === "checkout"
        ? "the Git identity of the checkout this operation records"
        : input.operation.kind === "compass-ref" ||
            (input.operation.kind === "delivery-anchors" && input.operation.compassPath !== undefined)
          ? "the reviewed delivery compass document this repair names"
          : input.operation.kind === "plan-rows"
            ? "the registered delivery compass and the reviewed plan documents of the rows this reconciliation appends"
            : input.operation.kind === "delivery-snapshot"
            ? "the Git ancestry of the recorded delivery checkout this repair reads"
            : "the recorded completion evidence of the rows this transition composes (and the Git proof a completion needs)";
  const problem: RecoveryProblem = {
    component: "operation-prerequisite",
    path: workflowOperationField(input.operation),
    code: code ?? "execution.prerequisite-unavailable",
    sourcesTried: [
      `the workflow ${input.workflowId} header and rows this store owns`,
      prerequisiteRead,
    ],
    currentFacts: [
      input.stage === "read"
        ? `the ${input.operation.kind} transition reads ${prerequisiteRead} before it can decide, and this call did ` +
          `not get past that read`
        : `the ${input.operation.kind} transition re-read its external evidence in the commit window, and it no longer ` +
          `matches what the transition decided against`,
      `the refusal reports: ${message}`,
    ],
    needed: message,
    withheldEffect: "the whole transition: nothing was written, no revision advanced and no receipt was recorded",
    availableWork: [
      `read workflow ${input.workflowId}, its plan rows and its current phase`,
      "transitions whose inputs are stored rows only (lifecycle, execution-policy, delivery) remain available",
      "retry once the named prerequisite is readable again",
    ],
  };
  return withRecoveryDetails(error, {
    component: problem.component,
    path: problem.path,
    workflow_id: input.workflowId,
    stage: input.stage,
    sources_tried: problem.sourcesTried,
    current_facts: problem.currentFacts,
    needed: problem.needed,
    available_work: problem.availableWork,
    commit_state: "none",
    recoveryFacts: unresolvedRecovery({
      target: { workflowId: input.workflowId },
      unresolved: [problem],
    }),
  });
}

/** see docs/specs/architecture/store-authority.md
 * §4.1/§4.2 (A11) the typed cause of a transition the current state refuses: the
 * refusal the transition produced — code, message and its own details untouched —
 * plus the exact conflicting field, the value it holds now, the value the request
 * asks for, the ONE decision the caller must make and what still works. This is
 * the grouped decision of a relevant conflict, not a bare refusal.
 */
function workflowConflictCause(
  error: unknown,
  input: { workflowId: string; operation: WorkflowExecutionOperation; state: Record<string, unknown> },
): unknown {
  const code = refusalCodeOf(error);
  const message = error instanceof Error ? error.message : String(error);
  const field = workflowOperationField(input.operation);
  const stored = describeValue(storedOperationValue(input.state, input.operation));
  const requested = describeValue(requestedOperationValue(input.operation));
  const problem: RecoveryProblem = {
    component: "workflow-header",
    path: field,
    code: code ?? "coordination.invalid-transition",
    sourcesTried: [
      `workflow ${input.workflowId} as this transaction reads it`,
      `the ${input.operation.kind} transition's own rules for ${field}`,
    ],
    currentFacts: [`${field} holds ${stored}`, `the request asks for ${requested}`, `the refusal reports: ${message}`],
    needed: message,
    withheldEffect:
      `the ${input.operation.kind} transition: ${field} was not overwritten, no revision advanced and no receipt ` +
      `was recorded`,
    availableWork: [
      `read the current state of workflow ${input.workflowId}`,
      `retry the ${input.operation.kind} transition once the conflicting fact is resolved`,
      "independent operations on other workflows and plans continue",
    ],
  };
  return withRecoveryDetails(error, {
    component: problem.component,
    path: problem.path,
    workflow_id: input.workflowId,
    current_value: stored,
    requested_value: requested,
    sources_tried: problem.sourcesTried,
    current_facts: problem.currentFacts,
    needed: problem.needed,
    available_work: problem.availableWork,
    recoveryFacts: unresolvedRecovery({
      target: { workflowId: input.workflowId },
      unresolved: [problem],
    }),
  });
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §3 `mutateExecutionWorkflow` — the published workflow verb surface
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md - Test-only hook to observe the preflight→commit gap of a workflow transition. */
let workflowWitnessGapForTest: (() => void) | undefined;
export function setWorkflowWitnessGapForTest(callback: (() => void) | undefined): void {
  workflowWitnessGapForTest = callback;
}

function amendmentComponentOf(operation: WorkflowExecutionOperation): string | undefined {
  if (operation.kind === "delivery-worktree") {
    return prepareAmendmentComponent("delivery-worktree", canonicalTarget(operation.path));
  }
  if (operation.kind === "execution-policy") {
    const parallelism = isPlainObject(operation.policy) ? operation.policy.plan_parallelism : undefined;
    return typeof parallelism === "string" && parallelism !== ""
      ? prepareAmendmentComponent("execution-policy", parallelism)
      : undefined;
  }
  return undefined;
}

/** see docs/specs/architecture/store-authority.md
 * § One resolver path: no workflow was stated and the trusted caller's own
 * identity names none. The refusal is the caller's question — the one
 * selection that would release the addressed transition — in the frozen
 * problem shape, never a guess at the only or most recent workflow.
 */
function unresolvedWorkflowAddress(caller: ExecutionCaller): CoordinationError {
  const bound = isNonEmptyString(caller?.sessionId)
    ? `the trusted caller is a ${String(caller.role)} session ${JSON.stringify(caller.sessionId)}`
    : "the trusted caller carries no usable session identity";
  const code: CoordinationErrorCode = "coordination.invalid-input";
  const problem: RecoveryProblem = {
    component: "target",
    path: "workflowId",
    code,
    sourcesTried: ["workflowId (intent.explicit)", "the trusted caller identity (association)"],
    currentFacts: [bound, "no workflow id was stated by this transition intent"],
    needed: "which workflow this transition addresses",
    withheldEffect:
      "the addressed workflow transition - no target was guessed, so no workflow row, session or CAS token was read for it",
    availableWork: ["address the workflow explicitly (workflowId)", "coordinate the lifecycle this transition belongs to"],
  };
  return new CoordinationError(code, "This transition addresses no workflow; inspect registered workflows with mstar status validate.", {
    needed: problem.needed,
    component: problem.component,
    path: problem.path,
    sources_tried: problem.sourcesTried,
    current_facts: problem.currentFacts,
    available_work: problem.availableWork,
    recoveryFacts: unresolvedRecovery({ target: {}, unresolved: [problem] }),
  });
}

/** see docs/specs/architecture/store-authority.md
 * § One resolver path (S2/E02) for the workflow route: the addressed workflow
 * (the explicit id, else the trusted coordinator's OWN workflow), the current
 * authority route that selects the DB, the caller's OWN live coordinator
 * binding reconstructed from its durable session row (E03/R8/A09) and the
 * workflow token the authority read returned. An explicitly supplied value is
 * passed through untouched, so a fully specified call keeps the strict frame's
 * exact behavior; a caller that omits all three still resolves to the same
 * strict request shape, and its resolved inputs stay strict.
 */
async function resolveWorkflowIntent<Operation extends WorkflowExecutionOperation>(
  context: ExecutionContext,
  request: ExecutionWorkflowIntent<Operation>,
): Promise<WorkflowOperationRequest<Operation>> {
  const workflowId = isNonEmptyString(request.workflowId) ? request.workflowId : context.caller?.workflowId;
  if (!isNonEmptyString(workflowId)) throw unresolvedWorkflowAddress(context.caller);
  if (request.session !== undefined && request.expected !== undefined) {
    return { operationId: request.operationId, session: request.session, expected: request.expected, workflowId, operation: request.operation };
  }
  const session = request.session ?? (await resolveSparseOwnSession(context, "a workflow transition"));
  const expected = request.expected ?? (await readExecutionAuthority(context, { workflowId })).token;
  return { operationId: request.operationId, session, expected, workflowId, operation: request.operation };
}

/**
 * §3 the workflow-level transition surface of the DB authority: one coordinator
 * call carrying the §3.1 mutation envelope (operation id, coordinator session
 * reference, workflow token) and the operation itself, whose member of the closed
 * union selects the transition.
 *
 * § One resolver path (S2/E02) the entry point accepts the SPARSE intent: the
 * coordinator session reference, the workflow token and even the addressed
 * workflow id may be omitted and are resolved here before the strict frame
 * below — the caller states only the intent it owns. A `workflowId` the token
 * cannot be derived for (a terminal or unregistered lifecycle, whose history
 * the ACTIVE read does not serve) is refused instead of invented: present the
 * token the recorded operation returned.
 *
 * The frame is the plan frame's sibling and enforces the same rules: an active
 * authority, the caller's own live coordinator binding, the authority generation
 * the caller's reference and token were read under, ONE revision advance for an
 * accepted operation and a committed receipt that makes an identical retry a
 * replay. The supplied token's ADDRESS and generation are strict; its REVISION is
 * transport freshness, so the frame recomputes the intent against the state it
 * reads now: the SAME operation id replays its recorded receipt, a DISTINCT
 * operation id acts on the current state (R6/A09/A12), a relevant conflict is
 * refused with the exact field (A11), and a superseded authority
 * generation is re-resolved before anything is replayed (A26). It adds nothing a
 * caller can turn into permission: no gate verdict is read from the request, no
 * header field outside the operation's own member is writable, and identity
 * anchors are refused by the shape gate before the store is opened.
 *
 * §R11/A21 an explicit `failed`/`stopped` intent additionally settles the
 * lifecycle's OWN claims whose holder session has stopped, inside this
 * transaction and BEFORE the whole-view witness — the state a stopped holder
 * leaves is exactly what that reader refuses, so settling it first is what makes
 * the terminal outcome reachable. A live holder's claim is never released.
 */
export async function mutateExecutionWorkflow(
  context: ExecutionContext,
  request: ExecutionWorkflowIntent,
): Promise<ExecutionReceipt<ExecutionState>> {
  // see docs/specs/architecture/store-authority.md - The shape gate runs BEFORE the sparse resolver: `operation` is the
  // caller's own intent and needs no store fact, while the resolver may open
  // the authority to derive the omitted session/token — a malformed payload
  // must be an input-shape refusal, never a store-side diagnostic. A null or
  // non-object request takes the same typed path (assertWorkflowOperationShape
  // reads through the optional chain), never a raw TypeError.
  assertWorkflowOperationShape(request == null ? request : (request as { operation?: unknown }).operation);
  const strictRequest = await resolveWorkflowIntent(context, request);
  const resolved = resolveWorkflowOperationRequest(context.caller, strictRequest);
  const operation = resolved.call.operation;
  const workflowId = resolved.read.workflowId;
  const requestHash = workflowOperationRequestHash(context.caller, workflowId, operation);
  const closeDelta = operation.kind === "delivery" && isPlainObject(operation.delivery) && operation.delivery.delivery_close !== undefined;
  const replayed = operation.kind === "compass-ref" ||
    (operation.kind === "delivery-anchors" && operation.compassPath !== undefined) ||
    operation.kind === "plan-rows" || operation.kind === "delivery-snapshot" || closeDelta
    ? await readWorkflowOperationReplayBeforeProof<ExecutionState>(context, resolved.read, {
        operationId: resolved.call.operationId,
        requestHash,
      })
    : null;
  if (replayed !== null) {
    // see docs/specs/architecture/store-authority.md - The replay is bound to the CURRENT authority the read transaction just
    // revalidated; the token's revision remains transport freshness (A10), so a
    // receipt served against a header that moved is still the recorded receipt.
    const freshness = resolveTokenFreshness(
      resolved.call.expected,
      { kind: "workflow", storeId: replayed.storeId, epoch: replayed.epoch, key: [workflowId], revision: replayed.revision },
      { target: { workflowId } },
    );
    return replayedWorkflowReceipt(replayed.replay, {
      workflowId,
      warnings: workflowTokenDriftWarnings(workflowId, freshness),
    });
  }
  let evidence: WorkflowEvidence;
  try {
    evidence = await readWorkflowEvidence(context, resolved);
  } catch (error) {
    throw prerequisiteCause(error, { workflowId, operation, stage: "read" });
  }
  workflowWitnessGapForTest?.();
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; a workflow transition requires an active authority.`,
    );
    // see docs/specs/architecture/store-authority.md - §2.1/§4.1 (A26) the generation fences run FIRST: a reference or token from
    // a superseded epoch is re-resolved, never answered from a receipt recorded
    // under a generation that no longer exists.
    assertAuthorityGeneration(tx, {
      referenceStoreId: resolved.read.referenceStoreId,
      referenceEpoch: resolved.read.referenceEpoch,
      target: { workflowId },
    });
    const stored = requireWorkflowState(tx, workflowId);
    const freshness = resolveTokenFreshness(
      resolved.call.expected,
      { kind: "workflow", storeId: tx.storeId, epoch: tx.epoch, key: [workflowId], revision: stored.revision },
      { target: { workflowId } },
    );
    // see docs/specs/architecture/store-authority.md - §4.2 the supplied token's ADDRESS and generation are fenced above; its
    // revision is transport freshness. A token whose revision moved is recorded
    // as provenance, not refused (A10): the intent below is recomputed against
    // the state this transaction reads.
    const warnings: readonly ResolutionWarning[] = workflowTokenDriftWarnings(workflowId, freshness);
    // see docs/specs/architecture/store-authority.md - §3.1 (R6/A09) an identical retry returns its recorded receipt — but only
    // while the receipt is retained and after CURRENT authority is revalidated.
    // A close that loses registry membership prunes the workflow's OTHER receipts
    // and keeps this operation's current-epoch receipt as its replay anchor: the
    // identical terminal retry replays here, and only a different operation id
    // falls through to the registry witness for actionable read-back guidance.
    // A `compass-ref` retry normally replays on the before-proof read route
    // above; this lookup also covers a receipt committed in the gap between that
    // read and this write transaction.
    const replay = readOperationReplay<ExecutionState>(tx, {
      operationId: resolved.call.operationId,
      requestHash,
      workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
    if (replay !== null) {
      resolveWorkflowSession(tx, resolved.read);
      return replayedWorkflowReceipt(replay, { workflowId, warnings });
    }
    // see docs/specs/architecture/store-authority.md - `at` is the ONE timestamp of this accepted operation: the header, the
    // settled claim and the receipt all carry the same instant.
    const at = new Date().toISOString();
    const witness = readExecutionWorkflowWitness(tx, resolved.read);
    // see docs/specs/architecture/store-authority.md - §4.2 retry semantics are two cases and only two: the SAME operation id
    // replays its recorded receipt above, and any OTHER operation id is a fresh
    // operation acting on the state this transaction reads. A header that
    // already holds the requested value is simply re-applied by that fresh
    // operation — there is no effect-held comparison that could refuse it.
    try {
      revalidateWorkflowEvidence(evidence);
    } catch (error) {
      throw prerequisiteCause(error, { workflowId, operation, stage: "revalidate" });
    }
    // see docs/specs/architecture/store-authority.md - §3.1 the ONE revision advance of this accepted multi-domain transaction:
    // header changes advance the addressed workflow once and the store once; a
    // registry membership loss adds the ROOT advance without a second store
    // bump, so the accepted operation advances the store revision exactly once.
    advanceWorkflowHeaderRevision(tx, { workflowId: witness.workflowId, now: at });
    let applied: AppliedWorkflowOperation;
    try {
      applied = applyWorkflowOperation({
        tx,
        witness,
        read: resolved.read,
        operation,
        evidence,
        at,
        operationId: resolved.call.operationId,
        controlCheckout: dirname(controlHarnessRoot(context)),
      });
    } catch (error) {
      throw workflowConflictCause(error, { workflowId, operation, state: stored.state });
    }
    // see docs/specs/architecture/store-authority.md - A lifecycle receipt is attributed to the session that moved it and the
    // reason it stated. A terminal close additionally carries forward the
    // holder-live warning of the recovery that created this binding: it prunes
    // that recover receipt below, so the closing receipt is where the fact
    // survives.
    const carried = operation.kind === "lifecycle" && applied.membershipLost
      ? recoveredHolderLiveWarning(tx, witness.workflowId, witness.session.sessionId)
      : undefined;
    const receipt: ExecutionRead<ExecutionState> = {
      ...applied.receipt,
      ...(operation.kind === "lifecycle" ? { actor_session_id: witness.session.sessionId, reason: operation.reason, operation_kind: "lifecycle" } : {}),
      ...(operation.kind === "delivery-worktree" && operation.reason !== undefined ? { reason: operation.reason } : {}),
      ...(carried === undefined ? {} : { holder_live_warning: carried }),
    };
    const recovery = workflowRecovery({
      workflowId,
      outcome: "applied",
      applied: [amendmentComponentOf(operation) ?? `${operation.kind} on workflow ${workflowId}`],
      commitState: "committed",
      resolvedFrom: [{ path: workflowOperationField(operation), source: "intent.request" }],
      warnings: [...warnings, ...applied.warnings],
    });
    // see docs/specs/architecture/store-authority.md - Persist operationRecovery only when warnings are present so zero-warning slim receipts stay bounded and warning-bearing closes replay their advisories.
    writeOperationReceipt(tx, {
      operationId: resolved.call.operationId,
      requestHash,
      workflowId: witness.workflowId,
      planId: null,
      receipt: { ...receipt, ...(recovery.warnings.length === 0 ? {} : { operationRecovery: recovery }) },
      now: at,
      slim: true,
    });
    if (applied.membershipLost)
      pruneWorkflowOperationReceipts(tx, witness.workflowId, resolved.call.operationId);
    return {
      ...receipt,
      // see docs/specs/architecture/store-authority.md - The terminal projection serves the receipt this close just wrote, so the
      // returned graph is read AFTER the prune: a caller that stores the close
      // receipt sees the same attribution and warning a replay serves.
      ...(applied.membershipLost ? { data: readExecutionStateGraph(tx).data } : {}),
      operationId: resolved.call.operationId,
      replayed: false,
      recovery,
    };
  });
}

/** see docs/specs/architecture/store-authority.md
 * §3 the one accepted workflow transition, applied inside the frame's
 * transaction: the candidate header is built from the operation's own member
 * only, validated by the existing snapshot validator, and stored; a terminal
 * lifecycle additionally loses its registry membership in the SAME transaction,
 * so a close that refuses leaves both the routing and the terminal state
 * exactly where they were.
 *
 * §R5/§R10 a terminal `completed` close composes no row work: every row must
 * already be `Done`. The plan's own `complete` is the single place a row
 * completes, so this close never completes a row in a sibling step, and a
 * report-only workflow owes no separate fulfilment payload — its registered
 * `completion_policy` is a registration-time declaration.
 * Everything therefore commits on ONE handle in ONE transaction: a crash leaves
 * either the whole close or none of it.
 *
 * §R11/A21 a `failed`/`stopped` close composes no row bookkeeping at all (no
 * successful-delivery precondition): it settles the workflow's own stopped
 * integration claim here, and the terminal decision then judges exactly the
 * ownership this transaction leaves behind.
 */
/** see docs/specs/architecture/store-authority.md - one physical checkout has one owner, read inside the write transaction. */
function assertCheckoutClaimAvailable(input: {
  tx: ExecutionTransaction;
  workflowId: string;
  path: string;
  branch: string | null;
  state: WorkflowOperationCheckoutState;
  rows: readonly PlanRow[];
  ownDeliveryPath: unknown;
}): void {
  const { tx, workflowId, path } = input;
  if (isNonEmptyString(input.ownDeliveryPath) && canonicalTarget(input.ownDeliveryPath) === path) {
    // reachability: manual — the message interpolates the runtime path; the operator records the operation checkout at its own path, then retries mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw invalidWorkflowTransition(
      `The operation checkout ${path} is this workflow's recorded delivery checkout; record the operation checkout at its own path, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
      { workflow_id: workflowId, path },
    );
  }
  const own = input.rows.map((row) => ({ planId: String(row.id), status: rowStatusOf(row), metadata: row.metadata, workflowId }));
  const graph = readExecutionStateGraph(tx).data;
  const siblings = graph.workflows
    .filter((sibling) => String(sibling.state.id) !== workflowId)
    .flatMap((sibling) => {
      const siblingId = String(sibling.state.id);
      const siblingDelivery = sibling.state.delivery_worktree_path;
      if (isNonEmptyString(siblingDelivery) && canonicalTarget(siblingDelivery) === path) {
        // reachability: manual — the message interpolates the runtime sibling id and path; the operator releases that claim there or records a different path through mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
        throw invalidWorkflowTransition(
          `workflow ${siblingId} records ${path} as its delivery checkout, so it is not an operation checkout; record the ` +
            `operation checkout at its own path, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
          { workflow_id: workflowId, path, owner_workflow_id: siblingId, owner: "delivery_worktree_path" },
        );
      }
      const claim = operationCheckoutRecordAt(sibling.state.operation_checkouts, path);
      if (claim !== undefined && claim.state === "active") {
        // reachability: manual — the message interpolates the runtime sibling id and path; the operator releases that claim in its own workflow through mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
        throw invalidWorkflowTransition(
          `workflow ${siblingId} holds an active operation checkout at ${path}; release it there ` +
            `(mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text> or record a ` +
            `different path, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
          { workflow_id: workflowId, path, owner_workflow_id: siblingId },
        );
      }
      return sibling.plans.map((plan) => ({
        planId: String(plan.plan.id),
        status: rowStatusOf(plan.plan),
        metadata: plan.plan.metadata,
        workflowId: siblingId,
      }));
    });
  for (const row of [...own, ...siblings]) {
    const metadata = isPlainObject(row.metadata) ? row.metadata : {};
    const recorded = metadata.worktree_path;
    if (isNonEmptyString(recorded) && canonicalTarget(recorded) === path) {
      // reachability: manual — the message interpolates the runtime plan, workflow and path; the operator records the operation checkout at its own path through mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
      throw invalidWorkflowTransition(
        `plan ${row.planId} of workflow ${row.workflowId} records ${path} as its own checkout ` +
          `(metadata.worktree_path), so it is not an operation checkout; record the operation checkout at its own path, ` +
          `then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
        { workflow_id: workflowId, path, owner_workflow_id: row.workflowId, plan_id: row.planId },
      );
    }
  }
  // see skills/mstar-branch-worktree/SKILL.md - an unfinished plan's branch claim outlives the checkout it runs in.
  if (input.state !== "active" || input.branch === null) return;
  const branch = input.branch;
  for (const row of [...own, ...siblings]) {
    if (row.status === "Done") continue;
    const metadata = isPlainObject(row.metadata) ? row.metadata : {};
    const tracks = Array.isArray(metadata.track_branches) ? metadata.track_branches : [];
    if (metadata.working_branch !== branch && !tracks.includes(branch)) continue;
    const protective: string[] = [];
    if (isNonEmptyString(metadata.worktree_path)) protective.push(metadata.worktree_path);
    // reachability: manual — the message interpolates the observed branch and the claiming plan; the operator records an unclaimed checkout through mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>
    throw invalidWorkflowTransition(
      `the operation checkout ${path} has ${branch} checked out, but plan ${row.planId} of workflow ${row.workflowId} is ` +
        `unfinished and records that branch as its own (${protective.length === 0 ? "no checkout recorded yet" : `checkout ${protective[0]}`}); ` +
        `record the operation checkout on a detached HEAD or an unclaimed branch, then recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.`,
      { workflow_id: workflowId, path, branch, owner_workflow_id: row.workflowId, plan_id: row.planId, protective_paths: protective },
    );
  }
}

/** see docs/specs/architecture/store-authority.md
 * §3 the `plan-rows` append, inside the frame's transaction: the compass the
 * rows were proven against is re-checked, every requested id is still absent
 * from this workflow and unowned by an ACTIVE plan lifecycle, and the rows are
 * inserted in request order through the shared registration helper. Any refusal
 * throws before the first insert, so the batch is all-or-nothing.
 */
function reconcilePlanRows(input: {
  tx: ExecutionTransaction;
  workflowId: string;
  header: Record<string, unknown>;
  evidence: WorkflowEvidence;
}): void {
  const { tx, workflowId, header, evidence } = input;
  const planRows = evidence.planRows;
  if (planRows === undefined) {
    throw invalidWorkflowInput("The plan-rows transition ran without its pinned compass evidence; recovery: mstar iteration run --compass <path> --operation <id>.");
  }
  if (header.type !== "iteration") {
    // reachability: manual — the message names the runtime workflow id, so the advertised mstar status validate argv cannot be static; the operator inspects that workflow with mstar status validate
    throw invalidWorkflowTransition(
      `workflow ${workflowId} is no longer an iteration workflow, so it carries no reviewed compass plan set; inspect it with mstar status validate.`,
      { workflow_id: workflowId, type: header.type },
    );
  }
  if (header.compass_ref !== planRows.compassRef) {
    // reachability: manual — the message names the runtime workflow id, so the advertised mstar iteration run argv cannot be static; the operator repairs the pointer with mstar workflow config and reruns mstar iteration run --compass <path> --operation <id>
    throw invalidWorkflowTransition(
      `the registered compass of workflow ${workflowId} changed between this reconciliation's proof and its commit; rerun mstar iteration run --compass <path> with a new --operation.`,
      { workflow_id: workflowId, proven_compass_ref: planRows.compassRef, current_compass_ref: header.compass_ref ?? null },
    );
  }
  const recorded = tx.db.prepare("select plan_id from execution_plans where workflow_id = ? and plan_id = ?");
  const existingPlanIds = planRows.rows.filter((row) => recorded.get(workflowId, row.id) !== undefined).map((row) => row.id);
  if (existingPlanIds.length > 0) {
    // reachability: manual — the message interpolates the existing plan ids into details.existing_plan_ids; the operator inspects the current rows with mstar status validate and reruns mstar iteration run with a new --operation
    throw invalidWorkflowInput(
      `workflow ${workflowId} already carries plan row(s) ${existingPlanIds.map((id) => JSON.stringify(id)).join(", ")}; inspect the current rows with mstar status validate, then rerun mstar iteration run --compass <path> with a new --operation.`,
      { workflow_id: workflowId, existing_plan_ids: existingPlanIds },
    );
  }
  // see packages/engine/src/domains/workflow/execution-registration.ts - the target-ownership rule is one rule read from the
  // HOLDER side: only a PLAN lifecycle owns an executable plan target, so two
  // iterations may still carry the same reviewed plan row.
  const owner = tx.db.prepare(
    "select p.workflow_id as workflow_id from execution_plans p " +
      "join execution_registry r on r.workflow_id = p.workflow_id " +
      "where p.plan_id = ? and p.workflow_id != ? and json_extract(r.entry_json, '$.type') = 'plan' limit 1",
  );
  for (const row of planRows.rows) {
    const holder = owner.get(row.id, workflowId) as { workflow_id?: unknown } | undefined;
    if (holder === undefined || typeof holder.workflow_id !== "string") continue;
    // reachability: manual — the message interpolates the holding workflow id; the operator continues that workflow or removes the plan id from the batch and reruns mstar iteration run
    throw new ExecutionError(
      "execution.plan-target-conflict",
      `plan ${JSON.stringify(row.id)} is already executed by ACTIVE workflow ${JSON.stringify(holder.workflow_id)}. ` +
        "One plan target has one executing workflow; continue that workflow, or remove the plan id from the batch and retry mstar iteration run --compass <path> --operation <id>.",
      // see docs/specs/architecture/store-authority.md - `owner_workflow_id` is this frame's holder key, so the conflict sidecar's `workflow_id`
      // stays the addressed workflow.
      { plan_id: row.id, owner_workflow_id: holder.workflow_id },
    );
  }
  let ordinal = nextExecutionPlanOrdinal(tx.db, workflowId);
  for (const row of planRows.rows) {
    insertExecutionPlanRow(tx.db, {
      workflowId,
      planId: row.id,
      ordinal: ordinal++,
      // see skills/mstar-iteration/references/phase-1-prepare.md - an appended row starts Todo: reconciliation registers reviewed
      // work, it never infers completion from the compass.
      row: { id: row.id, title: row.title, file: row.file, status: "Todo", metadata: { iteration_refs: [planRows.compassRef] } },
    });
  }
}

type AppliedWorkflowOperation = {
  receipt: ExecutionRead<ExecutionState>;
  membershipLost: boolean;
  /** see docs/specs/architecture/store-authority.md - Scoped advisories this transition recorded, carried by the result's `recovery.warnings`. */
  warnings: readonly ResolutionWarning[];
};
function applyWorkflowOperation(input: {
  tx: ExecutionTransaction;
  witness: ExecutionWorkflowWitness;
  read: ResolvedWorkflowWrite;
  operation: WorkflowExecutionOperation;
  evidence: WorkflowEvidence;
  at: string;
  operationId: string;
  controlCheckout?: string;
}): AppliedWorkflowOperation {
  const { tx, witness, read, operation, evidence, at, operationId, controlCheckout } = input;
  const workflowId = witness.workflowId;
  const current = witness.view.state as unknown as WorkflowSnapshot;
  // see docs/specs/architecture/store-authority.md - §R10/A20 a RESTATEMENT of the status a terminal lifecycle already records is
  // its own membership repair: the outcome and its `ended_at` stay exactly as
  // they were recorded, and only the outstanding ACTIVE registry row is cleaned
  // up in this transaction. Every other request against a closed lifecycle is
  // refused — a terminal outcome is never rewritten.
  const residueRepair = isTerminalSnapshot(current) && operation.kind === "lifecycle" && operation.status === current.status;
  if (isTerminalSnapshot(current) && !residueRepair) {
    throw invalidWorkflowTransition(
      `workflow ${workflowId} is ${current.status} \u2014 a closed lifecycle is never amended, and its history stays exactly as ` +
        `it was recorded`,
      { workflow_id: workflowId, status: current.status },
    );
  }
  if (
    operation.kind === "lifecycle" &&
    (operation.status === "completed" || operation.status === "stopped" || operation.status === "failed")
  ) {
    assertNoPendingCompositeForWorkflow(tx, workflowId);
  }
  // see docs/specs/architecture/store-authority.md - a completed lifecycle is never amended, so an active record there is unreleasable.
  if (operation.kind === "lifecycle" && operation.status === "completed") {
    const held = (Array.isArray(current.operation_checkouts) ? current.operation_checkouts : []).filter(
      (entry) => isPlainObject(entry) && entry.state === "active",
    );
    if (held.length > 0) {
      const paths = held.map((entry) => String((entry as { path?: unknown }).path));
      // reachability: manual — the refusal names the runtime checkout paths; the operator releases each one through mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text> and retries the close
      throw invalidWorkflowTransition(
        `workflow ${workflowId} still records ${String(held.length)} active operation checkout(s) (${paths.join(", ")}), and a ` +
          `completed lifecycle is never amended, so each would be left unreleasable; release each one with the recovery: mstar worktree register --workflow <workflow-id> --purpose <purpose> --path <path> --status released --reason <text>, then the close recovery: mstar workflow close --workflow <workflow-id> --reason <text>.`,
        { workflow_id: workflowId, active_checkout_paths: paths },
      );
    }
  }
  // see docs/specs/architecture/store-authority.md - §R11/A21 the failed/stopped close settles the workflow's OWN merge claim:
  // it goes when its holder's session is not active at this epoch, and stays
  // when that holder is live. It reads the claim from the witness this
  // transaction already holds (the whole-view reader carries a merge claim
  // whatever its holder's state), so a settled claim re-reads the witness below.
  const claim = operation.kind === "lifecycle" && (operation.status === "failed" || operation.status === "stopped")
    ? witness.view.integrationLease
    : null;
  const settledClaim =
    claim !== null && releaseStoppedMergeClaim(tx, { workflowId, claim, releasedBy: witness.session.sessionId, at });
  // see docs/specs/architecture/store-authority.md - §R5 the ownership the terminal decision reads is the ownership this
  // transaction just released, so a settled claim re-reads the witness from the
  // handle the transaction owns. A `completed` close synthesizes NOTHING: the
  // delivery evidence and the registered completion policy are facts the
  // snapshot already records, never values this close derives from a QA report.
  const effective = settledClaim ? readExecutionWorkflowWitness(tx, read) : witness;
  const rows = effective.view.plans.map((plan) => plan.plan as unknown as PlanRow);
  const header = { ...(effective.view.state as unknown as Record<string, unknown>) };
  let membershipLost = false;
  let warnings: readonly ResolutionWarning[] = [];
  switch (operation.kind) {
    case "phase":
      applyPhaseTransition({ header, rows, workflowId, operation, evidence });
      break;
    case "lifecycle": {
      const transition = applyLifecycleTransition({ header, rows, witness: effective, workflowId, operation, at, controlCheckout });
      membershipLost = transition.membershipLost;
      warnings = transition.warnings;
      break;
    }
    case "execution-policy":
      header.execution_policy = applyExecutionPolicy(workflowId, operation.policy);
      break;
    case "delivery-worktree": {
      const { worktree } = requireWorktreeEvidence(evidence);
      header.delivery_worktree_path = worktree.path;
      const storedDelivery = isPlainObject(header.delivery) ? header.delivery : {};
      if (!isNonEmptyString(storedDelivery.base_sha)) {
        if (worktree.baseAnchor === undefined || worktree.baseName === undefined) {
          throw invalidWorkflowInput("The delivery worktree selection carried no registered base to pin; recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.");
        }
        const witnessBranch = isPlainObject(header.branch) ? header.branch : {};
        if (witnessBranch.base !== worktree.baseName) {
          throw new CoordinationError(
            "coordination.delivery-diverged",
            "The workflow's registered branch.base changed between the delivery-worktree selection and its commit, so no base was pinned; check the checkout out at the current base commit and recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>. An existing delivery.base_sha pin is retained.",
            {
              workflow_id: workflowId,
              proven_base: worktree.baseName,
              current_base: witnessBranch.base ?? null,
              base_ref: worktree.baseRef ?? null,
            },
          );
        }
        header.delivery = { ...storedDelivery, base_sha: worktree.baseAnchor };
      }
      break;
    }
    case "checkout": {
      const checkout = requireCheckoutEvidence(evidence);
      assertCheckoutClaimAvailable({
        tx,
        workflowId,
        path: checkout.path,
        branch: checkout.branch,
        state: checkout.state,
        rows,
        ownDeliveryPath: header.delivery_worktree_path,
      });
      const recorded = Array.isArray(header.operation_checkouts) ? header.operation_checkouts : [];
      const previous = operationCheckoutRecordAt(recorded, checkout.path);
      const retained = recorded.filter(
        (entry) => !(isPlainObject(entry) && isNonEmptyString(entry.path) && canonicalTarget(entry.path) === checkout.path),
      );
      // A superseded holder repeating its own release without reactivation observes
      // the tuple it already released: keeping its cohort position stops cleanup
      // ownership moving back to it (see packages/commands/src/families/process.ts
      // `currentCheckoutRecords`).
      const unchangedRelease =
        checkout.state === "released" && previous !== undefined && previous.state === "released" &&
        previous.head === checkout.head && (previous.branch ?? null) === checkout.branch;
      const releasedAt =
        checkout.state === "released"
          ? previous !== undefined && previous.state === "released" && isNonEmptyString(previous.released_at)
            ? previous.released_at
            : at
          : undefined;
      const record: WorkflowOperationCheckout = {
        path: checkout.path,
        purpose: checkout.purpose,
        state: checkout.state,
        head: checkout.head,
        branch: checkout.branch,
        reason: operation.reason,
        recorded_at: unchangedRelease ? previous.recorded_at : at,
        ...(releasedAt === undefined ? {} : { released_at: releasedAt }),
      };
      header.operation_checkouts = [...retained, record];
      break;
    }
    case "compass-ref":
      // see docs/specs/architecture/store-authority.md - The evidence reader decided the STORED form; this step stores exactly
      // that canonical harness-relative pointer, so a repair cannot reintroduce
      // the spelling registration refuses.
      header.compass_ref = requireCompassRefEvidence(evidence).compassRef.relative;
      break;
    case "plan-rows":
      reconcilePlanRows({ tx, workflowId, header, evidence });
      warnings = evidence.planRows?.warnings ?? [];
      break;
    case "delivery": {
      if (header.type === "iteration") {
        const close = evidence.deliveryClose;
        if (close === undefined) {
          throw invalidWorkflowInput("An iteration advances its delivery line with a delivery_close block; retry mstar workflow evidence with the verified close delta.");
        }
        const unfinished = rows.filter((row) => rowStatusOf(row) !== "Done").map((row) => String(row.id));
        if (unfinished.length > 0) {
          // reachability: manual — the message interpolates the runtime workflow id; the unfinished plan ids are in details.not_done_plan_ids; the operator finishes those plans, then resubmits mstar workflow evidence
          throw invalidWorkflowTransition(
            `workflow ${workflowId} still has plans that are not Done, so the close-delta advance is refused; finish every plan, then recovery: mstar workflow evidence`,
            { workflow_id: workflowId, not_done_plan_ids: unfinished },
          );
        }
        const stored = isPlainObject(header.delivery) ? header.delivery : {};
        if (stored.head_ref !== close.previousHeadRef || stored.head_sha !== close.previousHeadSha) {
          throw new CoordinationError(
            "coordination.delivery-diverged",
            "The delivery line moved between the close-delta proof and its commit; re-read the recorded head, rebuild the delta on that tip in the recorded checkout, then resubmit the close delta through mstar workflow evidence.",
            {
              workflow_id: workflowId,
              proven_head_ref: close.previousHeadRef,
              proven_head_sha: close.previousHeadSha,
              current_head_ref: stored.head_ref ?? null,
              current_head_sha: stored.head_sha ?? null,
            },
          );
        }
        const recordedWorktree = isNonEmptyString(header.delivery_worktree_path) ? canonicalTarget(header.delivery_worktree_path) : undefined;
        if (recordedWorktree !== canonicalTarget(close.worktreePath)) {
          throw new CoordinationError(
            "coordination.delivery-diverged",
            "The delivery worktree was reselected between the close-delta proof and its commit; rebuild the close delta in the recorded checkout, then resubmit it through mstar workflow evidence.",
            { workflow_id: workflowId, proven_worktree: close.worktreePath, current_worktree: recordedWorktree ?? null },
          );
        }
        // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the
        // FIRST close delta preserves the pre-delta accepted head; later deltas never
        // overwrite it, so the terminal close proves the accepted snapshot itself.
        const acceptedFloor = isPlainObject(stored.accepted_floor)
          ? stored.accepted_floor
          : { head_ref: close.previousHeadRef, head_sha: close.previousHeadSha };
        header.delivery = { ...stored, accepted_floor: acceptedFloor, head_ref: close.layerRef, head_sha: close.resultSha };
        break;
      }
      header.delivery = applyDeliveryEvidence({ header, workflowId, delivery: operation.delivery });
      break;
    }
    case "delivery-snapshot": {
      const facts = requireDeliverySnapshotEvidence(evidence);
      // see docs/specs/architecture/store-authority.md - every mutable fact the proof leaned on is re-read in this
      // transaction: the lifecycle still runs as an iteration, its rows are still Done, and
      // the checkout and target anchor it proved against are still the recorded ones.
      if (header.type !== "iteration" || header.status !== "running") {
        // reachability: manual — the message interpolates the recorded type and status; the operator resumes the running iteration and retries mstar workflow delivery-snapshot
        throw invalidWorkflowTransition(
          `workflow ${workflowId} is ${JSON.stringify(header.type)}/${String(header.status)} now, not a RUNNING iteration whose accepted snapshot may be replaced; re-read it with mstar status validate, then retry mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>.`,
          { workflow_id: workflowId, type: header.type, status: header.status },
        );
      }
      const unfinished = rows.filter((row) => rowStatusOf(row) !== "Done").map((row) => String(row.id));
      if (unfinished.length > 0) {
        // reachability: manual — the message interpolates the runtime plan ids into details.not_done_plan_ids; the operator finishes those plans and retries mstar workflow delivery-snapshot
        throw invalidWorkflowTransition(
          `workflow ${workflowId} has plans that are no longer Done, so no accepted snapshot is replaced; finish every plan, then retry mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>.`,
          { workflow_id: workflowId, not_done_plan_ids: unfinished },
        );
      }
      const recordedWorktree = isNonEmptyString(header.delivery_worktree_path) ? canonicalTarget(header.delivery_worktree_path) : undefined;
      if (recordedWorktree !== canonicalTarget(facts.worktreePath)) {
        throw new CoordinationError(
          "coordination.delivery-diverged",
          "The delivery worktree was reselected between this repair's proof and its commit; re-read the recorded delivery state with mstar status validate, then retry mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>.",
          { workflow_id: workflowId, proven_worktree: facts.worktreePath, current_worktree: recordedWorktree ?? null },
        );
      }
      const storedBranch = isPlainObject(header.branch) ? header.branch : {};
      const currentTarget = isNonEmptyString(storedBranch.target) ? shortBranchName(storedBranch.target) : undefined;
      if (currentTarget !== facts.targetBranch) {
        throw new CoordinationError(
          "coordination.delivery-diverged",
          "The delivery target anchor changed between this repair's proof and its commit; re-read the recorded delivery state with mstar status validate, then retry mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>.",
          { workflow_id: workflowId, proven_target: facts.targetBranch, current_target: currentTarget ?? null },
        );
      }
      const stored = isPlainObject(header.delivery) ? header.delivery : {};
      if (facts.rewrite !== undefined) {
        const floor = isPlainObject(stored.accepted_floor) ? stored.accepted_floor : undefined;
        const floorPresent = stored.accepted_floor !== undefined;
        const floorComplete = floor !== undefined && isNonEmptyString(floor.head_ref) && isNonEmptyString(floor.head_sha);
        const currentPreviousRef = floorComplete
          ? floor.head_ref
          : floorPresent
            ? undefined
            : isNonEmptyString(stored.head_ref)
              ? stored.head_ref
              : undefined;
        const currentPreviousSha = floorComplete
          ? floor.head_sha
          : floorPresent
            ? undefined
            : isNonEmptyString(stored.head_sha)
              ? stored.head_sha
              : undefined;
        if (
          stored.head_ref !== facts.rewrite.deliveryHeadRef ||
          stored.head_sha !== facts.deliveryHeadSha ||
          stored.base_sha !== facts.rewrite.baseSha ||
          storedBranch.base !== facts.rewrite.branchBase ||
          floorPresent !== facts.rewrite.previousFloor ||
          currentPreviousRef !== facts.previousHeadRef ||
          currentPreviousSha !== facts.previousHeadSha
        ) {
          throw new CoordinationError(
            "coordination.delivery-diverged",
            "The delivery snapshot or its base pin moved between the rewrite proof and its commit; re-read the recorded delivery state with mstar status validate, then retry mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>.",
            {
              workflow_id: workflowId,
              proven_previous_head_ref: facts.previousHeadRef,
              proven_previous_head_sha: facts.previousHeadSha,
              current_previous_head_ref: currentPreviousRef ?? null,
              current_previous_head_sha: currentPreviousSha ?? null,
              proven_previous_floor: facts.rewrite.previousFloor,
              current_accepted_floor_present: floorPresent,
              proven_delivery_head_ref: facts.rewrite.deliveryHeadRef,
              proven_delivery_head_sha: facts.deliveryHeadSha,
              current_delivery_head_ref: stored.head_ref ?? null,
              current_delivery_head_sha: stored.head_sha ?? null,
              proven_base_sha: facts.rewrite.baseSha ?? null,
              current_base_sha: stored.base_sha ?? null,
              proven_branch_base: facts.rewrite.branchBase ?? null,
              current_branch_base: storedBranch.base ?? null,
            },
          );
        }
        header.delivery = {
          ...stored,
          head_ref: facts.headRef,
          head_sha: facts.headSha,
          accepted_floor: { head_ref: facts.headRef, head_sha: facts.headSha },
          snapshot_rewrite: {
            previous_head_ref: facts.previousHeadRef,
            previous_head_sha: facts.previousHeadSha,
            previous_floor: facts.rewrite.previousFloor,
            reason: operation.reason,
            operation_id: operationId,
          },
        };
        break;
      }
      const floor = isPlainObject(stored.accepted_floor) ? stored.accepted_floor : {};
      if (
        floor.head_ref !== facts.previousHeadRef ||
        floor.head_sha !== facts.previousHeadSha ||
        stored.head_sha !== facts.deliveryHeadSha
      ) {
        throw new CoordinationError(
          "coordination.delivery-diverged",
          "The delivery snapshot moved between this repair's proof and its commit; re-read the recorded delivery state with mstar status validate, then retry mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>.",
          {
            workflow_id: workflowId,
            proven_accepted_floor: { head_ref: facts.previousHeadRef, head_sha: facts.previousHeadSha },
            current_accepted_floor: floor.head_ref === undefined && floor.head_sha === undefined ? null : floor,
            proven_delivery_head_sha: facts.deliveryHeadSha,
            current_delivery_head_sha: stored.head_sha ?? null,
          },
        );
      }
      // see docs/specs/architecture/store-authority.md - ONLY the accepted floor moves: the branch anchors, the delivery head and every plan row stay exactly as recorded.
      header.delivery = { ...stored, accepted_floor: { head_ref: facts.headRef, head_sha: facts.headSha } };
      break;
    }
    case "delivery-anchors": {
      const allowed = header.type === "iteration" ? ["base", "target"] : ["base", "work", "target"];
      const refused = (["base", "work", "target"] as const).filter(
        (member) => isNonEmptyString(operation.branch[member]) && !allowed.includes(member),
      );
      if (refused.length > 0) {
        // see docs/specs/architecture/store-authority.md - One template literal, and the recovery sentence names the verb path
        // itself rather than an `mstar` invocation: the reachability lint can
        // only prove an advertised command statically when no runtime value is
        // interpolated into it, so the example uses placeholders (this message's
        // own first clause states the real workflow id).
        throw invalidWorkflowTransition(
          `workflow ${workflowId} records type ${JSON.stringify(header.type)}, whose delivery anchors are ${allowed.map((member) => `branch.${member}`).join(" | ")}: this repair names ${refused.map((member) => `branch.${member}`).join(", ")}, which that type does not carry. Retry workflow config --workflow <workflow-id> --branch-base <branch> --reason <why>. Every member the addressed type carries stays revisable.`,
          { workflow_id: workflowId, type: header.type, refused_members: refused, allowed_members: allowed },
        );
      }
      const registered: Record<string, unknown> = isPlainObject(header.branch) ? { ...header.branch } : {};
      header.branch = {
        ...registered,
        ...(isNonEmptyString(operation.branch.base) ? { base: operation.branch.base } : {}),
        ...(isNonEmptyString(operation.branch.work) ? { work: operation.branch.work } : {}),
        ...(isNonEmptyString(operation.branch.target) ? { target: operation.branch.target } : {}),
      };
      if (operation.compassPath !== undefined) {
        header.compass_ref = requireCompassRefEvidence(evidence).compassRef.relative;
      }
      break;
    }
  }
  header.updated_at = at;
  assertHeaderValid(workflowId, header);
  writeWorkflowState(tx, { workflowId, state: header });
  if (membershipLost) recordRootMembershipLoss(tx, { workflowId, now: at });
  return { receipt: readExecutionStateGraph(tx), membershipLost, warnings };
}

/** see docs/specs/architecture/store-authority.md - The pre-transaction evidence a transition must have read (an internal invariant). */
function requireCompassEvidence(evidence: WorkflowEvidence): { compass: CompassEvidence; probes: PhaseGateOptions } {
  if (evidence.compass === undefined) {
    throw invalidWorkflowInput("The phase transition ran without its pinned compass evidence; recovery: mstar iteration next --iteration <iteration-id>.");
  }
  return { compass: evidence.compass, probes: evidence.probes ?? {} };
}

function requireWorktreeEvidence(evidence: WorkflowEvidence): {
  worktree: {
    path: string;
    branch: string | null;
    head?: string;
    baseAnchor?: string;
    baseRef?: string;
    baseName?: string;
  };
} {
  if (evidence.worktree === undefined) {
    throw invalidWorkflowInput("The delivery-worktree transition ran without a validated checkout; recovery: mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>.");
  }
  return { worktree: evidence.worktree };
}

function requireCheckoutEvidence(evidence: WorkflowEvidence): OperationCheckoutEvidence {
  if (evidence.checkout === undefined) {
    throw invalidWorkflowInput("The checkout transition ran without a validated operation checkout; recovery: mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.");
  }
  return evidence.checkout;
}

function requireCompassRefEvidence(evidence: WorkflowEvidence): { compassRef: { path: string; relative: string } } {
  if (evidence.compassRef === undefined) {
    throw invalidWorkflowInput("The compass-ref transition ran without its validated compass; recovery: mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>.");
  }
  return { compassRef: evidence.compassRef };
}

function requireDeliverySnapshotEvidence(evidence: WorkflowEvidence): DeliverySnapshotFacts {
  if (evidence.deliverySnapshot === undefined) {
    throw invalidWorkflowInput("The delivery-snapshot transition ran without its validated replacement; recovery: mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>.");
  }
  return evidence.deliverySnapshot;
}

/** see docs/specs/architecture/store-authority.md - The candidate header must be a valid snapshot before it is stored. */
function assertHeaderValid(workflowId: string, header: Record<string, unknown>): void {
  const gate = validateWorkflowSnapshot({ ...header, plans: [] });
  if (!gate.ok) {
    throw invalidWorkflowTransition(
      "The workflow header this transition would store is invalid; inspect the workflow with mstar status validate.",
      {
        violations: gate.violations,
        workflow_id: workflowId,
      },
    );
  }
}

function applyPhaseTransition(input: {
  header: Record<string, unknown>;
  rows: readonly PlanRow[];
  workflowId: string;
  operation: Extract<WorkflowExecutionOperation, { kind: "phase" }>;
  evidence: WorkflowEvidence;
}): void {
  const { header, rows, workflowId, operation, evidence } = input;
  const { compass, probes } = requireCompassEvidence(evidence);
  const gate = evaluatePhaseGate(
    { ...(header as unknown as WorkflowSnapshot), plans: [...rows] },
    compass.doc,
    probes,
  );
  if (gate.transition !== operation.phase) {
    // see docs/specs/architecture/store-authority.md - `gate.violations` carries the blocking items only once every plan is
    // Done; before that the entry checklist is what the gate is still reading,
    // and the refusal names it so the caller sees the evidence, not just the verdict.
    const blocking = gate.violations.length > 0 ? gate.violations : gate.entry.violations;
    throw invalidWorkflowTransition(
      `workflow ${workflowId} cannot move to ${operation.phase}: the registered compass and the accepted plan rows give ` +
        `${gate.transition}${blocking.length === 0 ? "" : ` (${summarize(blocking)})`}. A phase the gate does not produce ` +
        `is a skipped phase, and this route never jumps it`,
      { workflow_id: workflowId, requested: operation.phase, gate: gate.transition },
    );
  }
  header.phase = operation.phase;
}

/** see docs/specs/architecture/store-authority.md
 * §3/§7 the `lifecycle` transition. A non-terminal status (running ⇄ paused) is
 * a header fact and touches NO lease — the leases stay exactly where they are,
 * released only by the explicit completion/reconcile transitions. A terminal
 * status additionally runs the existing rules: `completed` needs every owned row
 * `Done` and the existing delivery-evidence consultation to be clean, every
 * terminal status needs the lifecycle to own no lease a LIVE holder still holds
 * (the snapshot validator's terminal invariant, read from the rows that own
 * them), and the loss of registry membership commits with the terminal state.
 *
 * §R11/A21 `failed`/`stopped` demands NO successful-delivery evidence, and the
 * workflow's own integration merge claim is settled before this decision runs
 * when its holder has stopped (`releaseStoppedMergeClaim`), so what is left
 * dangling here is exactly a live holder's claim — which this route refuses on
 * rather than releasing a claim that is another session's.
 *
 * A restatement of the status the lifecycle is already in is ACCEPTED as an
 * ordinary operation (it changes only `updated_at`): the state machine has no
 * "already there" branch, and the committed receipt is what makes the retry
 * idempotent.
 *
 * Returns true when this transition removed the workflow from the ACTIVE
 * registry.
 */
function applyLifecycleTransition(input: {
  header: Record<string, unknown>;
  rows: readonly PlanRow[];
  witness: ExecutionWorkflowWitness;
  workflowId: string;
  operation: Extract<WorkflowExecutionOperation, { kind: "lifecycle" }>;
  at: string;
  controlCheckout?: string;
}): { membershipLost: boolean; warnings: readonly ResolutionWarning[] } {
  const { header, rows, witness, workflowId, operation, at, controlCheckout } = input;
  const status = operation.status;
  if (header.status === status) {
    // see docs/specs/architecture/store-authority.md - §R10/A20 a RESTATEMENT of the status a terminal lifecycle already records
    // is its own cleanup: the recorded outcome and its `ended_at` stay exactly
    // as they were, and losing the outstanding ACTIVE registry row is the whole
    // effect — the residue a crash or a foreign writer left behind. A running
    // restatement remains the ordinary no-op it was.
    return { membershipLost: (WORKFLOW_TERMINAL_STATUSES as readonly string[]).includes(status), warnings: [] };
  }
  if (!(WORKFLOW_TERMINAL_STATUSES as readonly string[]).includes(status)) {
    header.status = status;
    delete header.ended_at;
    return { membershipLost: false, warnings: [] };
  }
  let warnings: readonly ResolutionWarning[] = [];
  if (status === "completed") {
    const notDone = rows.filter((row) => rowStatusOf(row) !== "Done");
    if (notDone.length > 0) {
      throw invalidWorkflowTransition(
        "The workflow cannot complete while plan rows are not Done; inspect the rows with mstar plan status.",
        {
          not_done: notDone.map((row) => `${String(row.id)} (${rowStatusOf(row) || "no status"})`),
          workflow_id: workflowId,
        },
      );
    }
    const verified = verifyDeliveryEvidence(
      { ...(header as unknown as WorkflowSnapshot), plans: [...rows] },
      controlCheckout === undefined ? undefined : { controlCheckout },
    );
    const violations = verified.violations;
    if (violations.length > 0) {
      const primary = violations[0];
      throw invalidWorkflowTransition(
        "The workflow cannot complete; inspect the workflow with mstar status validate.",
        {
          violations: violations.map((entry) => entry.message),
          // see docs/specs/architecture/store-authority.md - The recovery each violation named, in the same order, so a caller
          // reads the instruction beside the cause it belongs to.
          recovery: violations.flatMap((entry) => (entry.fix === undefined ? [] : [entry.fix])),
          // see docs/specs/architecture/store-authority.md - The FIRST violation's machine code. The close is the only consumer
          // of the delivery proof, so this code originates here.
          code: primary?.code,
          // see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence publishes the missing members)
          ...(primary?.missing === undefined ? {} : { missing: primary.missing }),
          // see packages/engine/src/domains/workflow/coordination.ts (snapshotRepairSupported) - the engine decides whether the
          // accepted-snapshot repair applies; a command never re-derives it from the header.
          ...(primary?.snapshot_repair_supported === undefined ? {} : { snapshot_repair_supported: primary.snapshot_repair_supported }),
          ...(primary?.snapshot_rewrite_supported === undefined ? {} : { snapshot_rewrite_supported: primary.snapshot_rewrite_supported }),
          workflow_id: workflowId,
        },
      );
    }
    warnings = verified.warnings;
  }
  const dangling = danglingOwnership(witness);
  if (dangling.length > 0) {
    throw invalidWorkflowTransition(
      status === "completed"
        ? `workflow ${workflowId} cannot become ${status} while it still owns ${dangling.join(", ")} \u2014 a terminal lifecycle ` +
          `carries no dangling lease, and this route never deletes one: release it through the ordinary completion that ` +
          `owns the claim first`
        : `workflow ${workflowId} cannot become ${status} while it still owns ${dangling.join(", ")} \u2014 this close settles only a ` +
          `claim whose holder has stopped, and a LIVE holder's claim needs that holder's own stop or the ordinary completion ` +
          `that releases it`,
      { workflow_id: workflowId, status },
    );
  }
  header.status = status;
  header.ended_at = at;
  return { membershipLost: true, warnings };
}

/** see docs/specs/architecture/store-authority.md
 * The outstanding ownership a terminal lifecycle may not carry, as named facts.
 * A failed/stopped close reaches it only after its own stopped merge claim was
 * settled (`releaseStoppedMergeClaim`), so what remains here is a claim a live
 * holder still holds. The removed per-plan write lease is gone with the plan-PM
 * seat, so the workflow's integration merge claim is the whole remaining
 * ownership this close may not leave dangling.
 */
function danglingOwnership(witness: ExecutionWorkflowWitness): string[] {
  const dangling: string[] = [];
  if (witness.view.integrationLease !== null) {
    dangling.push(`the integration merge lease (holder ${witness.view.integrationLease.holder})`);
  }
  return dangling;
}

/**
 * §3 the `execution-policy` transition: the closed policy object the snapshot
 * schema defines. `plan_parallelism` is the ONE key the approved concurrency
 * contract names values for — the SAME closed set `coordination.ts` exports
 * (`PLAN_PARALLELISM_VALUES`) and the file route's Prepare amendment applies, so
 * the two authority routes share one rule instead of two lists that can drift
 * (E08); `worktree_mode` / `push_policy` stay the accepted-but-opaque keys the
 * snapshot validator declares them to be, and an unknown key is refused instead
 * of stored.
 *
 * The operation REPLACES the block: the union member is the whole policy, so a
 * key the payload omits is removed rather than retained. There is no partial
 * policy patch here, because a header patch is exactly what this route must not
 * offer.
 */
export function workflowExecutionPolicyViolations(value: unknown, workflowId = "workflow"): string[] {
  if (!isPlainObject(value)) return ["execution_policy must be an object"];
  const unknown = Object.keys(value).filter((key) => !["plan_parallelism", "worktree_mode", "push_policy"].includes(key));
  const violations = unknown.length === 0 ? [] : [`workflow ${workflowId} execution_policy has unknown key(s) ${unknown.join(", ")}`];
  const parallelism = value.plan_parallelism;
  // see docs/specs/architecture/store-authority.md - The tuple's members are a literal union; the value under test is an
  // arbitrary `string`, so the closed set widens only at this lookup.
  if (parallelism !== undefined && (typeof parallelism !== "string" || !(PLAN_PARALLELISM_VALUES as readonly string[]).includes(parallelism))) {
    violations.push(`workflow ${workflowId} execution_policy.plan_parallelism must be one of ${PLAN_PARALLELISM_VALUES.join(" | ")}`);
  }
  return violations;
}

function applyExecutionPolicy(workflowId: string, policy: WorkflowExecutionPolicy): WorkflowExecutionPolicy {
  // see docs/specs/architecture/store-authority.md - The unknown-key refusal is the closed-vocabulary guard (`forbidden-field`,
  // the same class the operation's own exact-keys gate raises), while a KNOWN
  // key carrying a malformed value is an input-shape refusal.
  if (isPlainObject(policy)) {
    const unknown = Object.keys(policy).filter((key) => !["plan_parallelism", "worktree_mode", "push_policy"].includes(key));
    if (unknown.length > 0) {
      throw new CoordinationError(
        "coordination.forbidden-field",
        `workflow ${workflowId} execution_policy accepts only plan_parallelism, worktree_mode, push_policy ` +
          `\u2014 unexpected key(s): ${unknown.join(", ")}`,
        { unexpected: unknown, allowed: ["plan_parallelism", "worktree_mode", "push_policy"] },
      );
    }
  }
  const violations = workflowExecutionPolicyViolations(policy, workflowId);
  if (violations.length > 0) throw invalidWorkflowInput(violations.join("; "));
  return { ...policy };
}

/** see docs/specs/architecture/store-authority.md
 * §3 the `delivery` transition: the declared kind decides which members exist
 * (one shared member map) and the structural validator decides their shape.
 * Re-recording a delivery (the compound disposition, the optional provider merge
 * commit) is a revisable mutation under a new operation id; a tampered replay of
 * the SAME operation id is refused by the request-hash conflict. An identical
 * re-record is a no-op. A `verification/report-only` workflow has no recordable
 * member: its registered `completion_policy` is a registration-time
 * declaration, never a runtime artifact.
 *
 * Nothing here compares the evidence with the delivery anchors: the PR identity
 * IS those anchors (§4d), and the merge is proven from Git at the close
 * (`verifyDeliveryEvidence`), so a repaired anchor cannot strand a frozen copy.
 */
function applyDeliveryEvidence(input: {
  header: Record<string, unknown>;
  workflowId: string;
  delivery: WorkflowDeliveryEvidence;
}): WorkflowDeliveryEvidence {
  const { header, workflowId, delivery } = input;
  const kind = header.delivery_kind;
  if (header.type !== "plan" || (kind !== "development" && kind !== "verification/report-only")) {
    throw invalidWorkflowTransition(
      `workflow ${workflowId} cannot record delivery evidence: only a type: plan lifecycle with a registered delivery_kind ` +
        `carries one (got type ${JSON.stringify(header.type)} / delivery_kind ${JSON.stringify(kind ?? null)}) \u2014 the kind is ` +
        `declared at registration and never inferred (contract \u00A71)`,
      { workflow_id: workflowId },
    );
  }
  const members = Object.keys(delivery);
  const allowed = deliveryEvidenceMembers(kind);
  const unused = members.filter((member) => !allowed.includes(member));
  if (unused.length > 0) {
    throw invalidWorkflowTransition(
      allowed.length === 0
        ? `workflow ${workflowId} cannot record member(s) ${unused.join(", ")}: a '${kind}' workflow records no delivery evidence \u2014 ` +
          `its registered completion_policy is a registration-time declaration, not a fulfilment payload`
        : `workflow ${workflowId} cannot record member(s) ${unused.join(", ")}: the declared delivery_kind '${kind}' uses ` +
          `${allowed.join(" | ")}`,
      { workflow_id: workflowId },
    );
  }
  const shape = deliveryEvidenceViolations(delivery, "the delivery patch");
  if (shape.length > 0) {
    throw invalidWorkflowInput("The delivery patch does not validate; inspect the delivery contract with mstar schema.", {
      violations: shape.map((entry) => entry.message),
    });
  }
  // see docs/specs/architecture/store-authority.md - A stored block that predates §4f is history; merged snapshots carrying retired delivery members are refused by snapshot validation rather than rewritten.
  const stored = isPlainObject(header.delivery) ? header.delivery : {};
  return { ...(isPlainObject(stored) ? stored : {}), ...delivery } as WorkflowDeliveryEvidence;
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §2.3/§4.2 `recoverExecutionCoordinator` — the explicit recovery bootstrap
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md - §3.1: the operation kind a recovery request hashes its request under. */
const RECOVER_COORDINATOR_OPERATION = "recoverExecutionCoordinator";

/** see docs/specs/architecture/store-authority.md
 * §3.1 the request hash of one recovery: operation kind, the addressed
 * workflow, the exact token, the trusted caller, the named prior holder, the
 * reason and the attestation that authorizes it.
 */
function recoverCoordinatorRequestHash(
  caller: ExecutionCaller,
  workflowId: string,
  input: { expected?: ExecutionToken; priorSessionId: string | null; reason: string; attestation?: ActivationAttestation },
): string {
  return createHash("sha256")
    .update(
      serializeExecutionValue({
        operation: RECOVER_COORDINATOR_OPERATION,
        workflow_id: workflowId,
        expected: input.expected ?? "current",
        caller: {
          session_id: caller.sessionId,
          role: caller.role,
          workflow_id: caller.workflowId,
        },
        prior_session_id: input.priorSessionId,
        reason: input.reason,
        // see docs/specs/architecture/store-authority.md - An omitted attestation hashes as its absence: the generated document
        // is transaction fact, not request input, so an identical generated
        // retry keeps the same hash and replays.
        ...(input.attestation === undefined ? {} : { attestation: input.attestation }),
      }),
      "utf8",
    )
    .digest("hex");
}

/**
 * §2.3/§4.2 the explicit coordinator recovery bootstrap: the ONE transition that
 * replaces a crashed, imported or revoked coordinator identity, and the only
 * lawful way back for a revoked/suspended/epoch-invalidated binding (a normal
 * bind never replaces a recorded owner).
 *
 * Requirements, in order — every one of them is refused before a byte is
 * written:
 *
 * 1. the trusted caller is the workflow's COORDINATOR: the recovery identity is
 *    never taken from request JSON;
 * 2. the exact workflow token is the CAS, and the lifecycle is still an active
 *    one (running/paused); a terminal lifecycle is never reopened — the ONE
 *    exception is a terminal workflow that still carries a HELD integration
 *    merge lease, whose release is the whole of that call (no rebind, no
 *    revoke, no header revision) once the request names the lease's recorded
 *    holder and the attestation names it stopped/reloaded. Every other
 *    terminal request keeps the closed-lifecycle refusal;
 * 3. the named prior holder exists in this workflow's records, and `null` is
 *    only admissible when the workflow records no coordinator row at all — an
 *    unnamed holder is refused rather than guessed;
 * 4. if the workflow holds a LIVE coordinator at this epoch, that session is the
 *    only one recovery may replace: naming any other identity is refused
 *    (`coordination.duplicate-holder`), because ownership is not replaceable by
 *    another identity;
 * 5. the operator attestation is a valid RECOVERY-scope attestation (a
 *    well-formed operator authorization reference plus attested stops; the
 *    store is already active, so the barrier's installed-consumer obligation
 *    does not apply) AND it names the prior holder as stopped/reloaded. A
 *    named holder with no stop evidence is refused — the engine cannot observe
 *    a dead process, so the attested stop IS the trust boundary, and without it
 *    this transition would be the silent takeover it must never be.
 *
 * Initial recovery revokes the predecessor and binds the caller atomically.
 * A claim continuation preserves the current binding and requires the receipt
 * that created its current epoch/revision/bound_at, the revoked predecessor and
 * the exact registered held attempt with applicable renewed stop evidence.
 * Both record a fresh workflow operation; only that predecessor's claim may be
 * settled. Operator evidence does not establish observed process termination.
 *
 * The CAS is the addressed header revision. An omitted `expected` resolves to
 * the current revision's token inside the transaction — the same derivation
 * `workflow.reopen` and `workflow.adopt-terminal` apply — so only the CALLER's
 * explicit token enters the request hash and an identical retry still replays.
 */
export async function recoverExecutionCoordinator(
  context: ExecutionContext,
  input: { expected?: ExecutionToken; operationId: string; priorSessionId: string | null; reason: string; attestation?: ActivationAttestation },
): Promise<ExecutionReceipt<ExecutionSessionRef>> {
  const caller = context.caller;
  if (caller?.role !== "coordinator") {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `recovering a coordinator identity is a coordinator operation; the supplied caller is a ${String(caller?.role)} session. ` +
        `The caller identity is never taken from request JSON.`,
    );
  }
  const workflowId = caller.workflowId;
  if (!isNonEmptyString(workflowId) || !isNonEmptyString(caller.sessionId)) {
    throw invalidWorkflowInput("Coordinator recovery requires caller session and workflow identities; inspect the workflow with mstar status validate.");
  }
  const operationId = assertOperationId(input?.operationId);
  const reason = input?.reason;
  if (!isNonEmptyString(reason)) {
    throw invalidWorkflowInput("Coordinator recovery requires a non-empty reason; the supported coordinator-recovery renewal needs that reason with its attestation, then inspect the workflow with mstar status validate.");
  }
  const priorSessionId = input?.priorSessionId;
  if (priorSessionId !== null && !isNonEmptyString(priorSessionId)) {
    throw invalidWorkflowInput(
      "Coordinator recovery requires the prior session id to name the holder it replaces, or null only when no coordinator is recorded; inspect the workflow with mstar status validate.",
    );
  }
  // see docs/specs/architecture/store-authority.md - A recovery replaces a DIFFERENT recorded session, on BOTH the supplied and
  // the generated document branches. A caller naming itself as its prior holder
  // would generate stop evidence for the identity making the call (and would
  // attest its own replacement), so the refusal is ENGINE-level: a transport
  // that never runs the CLI's own usage gate (MCP, a host tool) cannot bypass
  // it. The recovery names the supported route — run the recovery from a
  // distinct acquired replacement identity.
  if (priorSessionId !== null && priorSessionId === caller.sessionId) {
    throw new CoordinationError(
      "coordination.recovery-self-settlement",
      `the caller ${JSON.stringify(caller.sessionId)} names itself as the prior holder this recovery replaces; a recovery replaces ` +
        `a DIFFERENT recorded session, so no recovery may settle the identity making the call. Recovery: acquire a distinct ` +
        `replacement session and rerun this recovery from it \u2014 pass a different --session-id, or set MSTAR_HOST_SESSION_ID to it; ` +
        `first stop or reload the recorded holder and obtain explicit operator authorization before the audited recovery; ` +
        `the prior holder stays the session being replaced.`,
      {
        workflow_id: workflowId,
        session_id: caller.sessionId,
        prior_session_id: priorSessionId,
        recovery_refusal: "self-settlement",
        recovery:
          `Acquire a distinct replacement session, then after the recorded holder is stopped or reloaded and with explicit ` +
          `operator authorization for the audited recovery, run the recovery from it: mstar workflow resume --workflow ${workflowId} ` +
          `--prior-session ${priorSessionId} --reason <text> --session-id <new-session-id> --operation <id> (or set ` +
          `MSTAR_HOST_SESSION_ID to the new session). The prior holder stays named as the session this recovery replaces.`,
      },
    );
  }
  // see docs/specs/architecture/store-authority.md - The operator's authorization is a DOCUMENT here, exactly as at the
  // activation barrier, but the scope is RECOVERY: the store is already
  // active, so the installed-consumer obligation of the barrier does not
  // apply and the document only has to be a well-formed operator
  // authorization with attested stops. A credential-bearing or incomplete
  // attestation never reaches the store. A SUPPLIED document is validated
  // here; an omitted one is generated inside the transaction below from the
  // recovery's own recorded facts and runs through the same validator there.
  const supplied = input?.attestation === undefined ? undefined : validateRecoveryAttestation(input.attestation);
  // see docs/specs/architecture/store-authority.md - The replacement identity must be a genuinely acquired, CURRENT session: an
  // attestation that names it as stopped/reloaded means the operator is asking
  // this recovery to resurrect a stopped identity, which it never does. The
  // refusal happens BEFORE any mutation, so every session row, claim and business
  // fact is left exactly as it was; the supported retry uses a real acquired
  // replacement and an attestation whose stop list covers only the prior holder.
  if (supplied !== undefined && supplied.stoppedSessions.some((session) => session.sessionId === caller.sessionId)) {
    throw invalidWorkflowTransition(
      `the replacement coordinator ${JSON.stringify(caller.sessionId)} is named as stopped/reloaded in this attestation; a recovery ` +
          `binds a genuinely acquired CURRENT session and never resurrects a stopped one. Rerun with the replacement's own acquired session id ` +
          `and an attestation whose stop list covers only the prior holder ${JSON.stringify(priorSessionId ?? "<none>")}.`,
      { workflow_id: workflowId, session_id: caller.sessionId },
    );
  }
  const requestHash = recoverCoordinatorRequestHash(caller, workflowId, {
    expected: input.expected,
    priorSessionId,
    reason,
    attestation: supplied,
  });
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; recovering a coordinator requires an active authority.`,
    );
    const header = requireWorkflowState(tx, workflowId);
    // see docs/specs/architecture/store-authority.md - The omitted expectation is the current revision's token, resolved under
    // the same lock that checks it.
    const expected = input.expected ?? executionToken("workflow", tx.storeId, tx.epoch, [workflowId], header.revision);
    // see docs/specs/architecture/store-authority.md - The transaction's own clock: the generated document's `attestedAt` and
    // every row stamp this recovery writes are the SAME instant.
    const now = new Date().toISOString();
    // see docs/specs/architecture/store-authority.md - The generated authorization document, assembled inside the same
    // transaction from this operation's own recorded facts: the caller is the
    // operator (actor), the replay id is the durable authorizationRef, and the
    // stop list names exactly the prior holder row this transaction revokes.
    // `--unowned` (priorSessionId null) revokes no prior row, so the generated
    // document intentionally carries `stoppedSessions: []` — the recovery
    // validator accepts an empty stop list. The builder never validates: the
    // existing validator stays the acceptance authority.
    const attestation = supplied ?? validateRecoveryAttestation(provisionRecoveryDocument({
      actor: caller.sessionId,
      authorizationRef: operationId,
      attestedAt: now,
      stoppedSessions: priorSessionId === null
        ? []
        : [{ sessionId: priorSessionId, host: "local", state: "stopped" }],
    }));
    const status = String(header.state.status ?? "");
    if ((WORKFLOW_TERMINAL_STATUSES as readonly string[]).includes(status)) {
      return releaseTerminalHeldLease(tx, {
        workflowId,
        callerId: caller.sessionId,
        priorSessionId,
        reason,
        attestation,
        operationId,
        requestHash,
        expected,
        status,
        revision: header.revision,
      });
    }
    const sessionKey = [workflowId, "coordinator", caller.sessionId] as const;
    const replay = readOperationReplay<ExecutionSessionRef>(tx, {
      operationId,
      requestHash,
      workflowId,
      planId: null,
      token: { kind: "session", key: sessionKey },
    });
    if (replay !== null) {
      // see docs/specs/architecture/store-authority.md - §3.1 a replay revalidates current authority: the recovery that is
      // replayed must still be the binding this workflow holds.
      requireLiveCoordinator(tx, workflowId, caller.sessionId);
      return replay;
    }
    assertExecutionToken(expected, {
      kind: "workflow",
      storeId: tx.storeId,
      epoch: tx.epoch,
      key: [workflowId],
      revision: header.revision,
    });
    const rows = readCoordinatorRows(tx, workflowId);
    const live = rows.find((row) => row.state === "active" && row.ref.epoch === tx.epoch);
    // see docs/specs/architecture/store-authority.md - The named predecessor IS the still-live row: the operator's attested stop
    // is the only evidence this call has, so the receipt records what the engine
    // observed, never that the process was seen dead or the authorization
    // host-verified.
    const holderWasLive = priorSessionId !== null && live !== undefined && live.ref.sessionId === priorSessionId;
    let continuation = false;
    if (priorSessionId === null) {
      if (rows.length > 0) {
        throw invalidWorkflowTransition(
          `workflow ${workflowId} records coordinator session(s) ${rows.map((row) => `${row.ref.sessionId} (${row.state})`).join(", ")} \u2014 ` +
            `recovery must NAME the holder it replaces instead of claiming there is none`,
          { workflow_id: workflowId },
        );
      }
    } else {
      const prior = rows.find((row) => row.ref.sessionId === priorSessionId);
      if (prior === undefined) {
        throw new CoordinationError(
          "coordination.session-not-found",
          "The workflow records no coordinator session to recover from; inspect the workflow with mstar status validate.",
          {
            prior_session_id: priorSessionId,
            workflow_id: workflowId,
          },
        );
      }
      // see docs/specs/architecture/store-authority.md - A LIVE holder is never replaced by another name: the recovery identity
      // is the holder the stop evidence was given for, or nothing. The ONE
      // exception is the recovery-continuation path below: the caller IS the
      // live coordinator, its binding was created by an immutable successful
      // recovery receipt from the named predecessor, and a held integration
      // claim still names that predecessor — so the continuation settles the
      // claim without rebinding.
      if (live !== undefined && live.ref.sessionId !== priorSessionId) {
        continuation =
          live.ref.sessionId === caller.sessionId &&
          prior.state === "revoked" &&
          hasCoordinatorRecoveryChain(tx, workflowId, live, priorSessionId);
        if (!continuation) {
          // reachability: manual — the message names the ACTIVE holder and the named prior holder it refuses, so the ids it states are runtime facts; its `mstar workflow resume --workflow` text keeps the literal argv with placeholders and the refusal details publish the concrete workflow/holder/named targets.
          throw new CoordinationError(
            "coordination.invalid-transition",
            `workflow ${workflowId} holds the ACTIVE coordinator session ${live.ref.sessionId} at epoch ${tx.epoch}; the named ` +
              `prior holder ${priorSessionId} is not the live holder \u2014 the live holder resumes through its own reference; to ` +
              `replace it, first stop or reload the recorded holder and obtain explicit operator authorization before the audited ` +
              `recovery (the recovery asserts the stop on the operator's authorization), then from a distinct replacement session ` +
              `run mstar workflow resume --workflow <workflow-id> --prior-session <holder-session-id> --reason <text> ` +
              `--operation <id> --session-id <new-session-id>.`,
            {
              workflow_id: workflowId,
              holder: live.ref.sessionId,
              named: priorSessionId,
              note:
                `a recovery replaces only the holder it names: ownership is not replaceable by another identity, a live holder ` +
                `resumes through its own reference, and nothing was recovered`,
            },
          );
        }
        // see docs/specs/architecture/store-authority.md - Qualification for the exact remaining claim is checked below before
        // any mutation; this path never rebinds the current coordinator.
      }
      // see docs/specs/architecture/store-authority.md - The stop evidence is the trust boundary: the engine cannot observe a
      // dead process, so a named holder that nobody attested stopped is
      // refused — that is exactly the silent takeover this transition must not
      // perform.
      if (!attestation.stoppedSessions.some((session) => session.sessionId === priorSessionId)) {
        throw invalidWorkflowTransition(
          `the attestation does not name the prior coordinator ${priorSessionId} as stopped/reloaded \u2014 recovery requires ` +
            `stop evidence for the holder it replaces, so it can never take over a session nobody observed to be gone`,
          { workflow_id: workflowId, session_id: priorSessionId },
        );
      }
    }

    const claim = recoverableIntegrationClaim(tx, {
      workflowId,
      priorSessionId,
      callerId: caller.sessionId,
      attestedAt: attestation.attestedAt,
      at: now,
      required: continuation,
    });
    let revision: number;
    if (continuation) {
      revision = live!.revision;
    } else {
      if (priorSessionId !== null && priorSessionId !== caller.sessionId) {
        revokeSessionRow(tx, { workflowId, role: "coordinator", sessionId: priorSessionId });
      }
      revision = bindRecoveredSession(tx, {
        workflowId,
        role: "coordinator",
        sessionId: caller.sessionId,
        epoch: tx.epoch,
        now,
      });
    }
    if (claim !== null) {
      releaseStoppedMergeClaim(tx, { workflowId, claim, releasedBy: caller.sessionId, at: now });
    }
    advanceWorkflowHeaderRevision(tx, { workflowId, now });
    const receipt: ExecutionRead<ExecutionSessionRef> = {
      data: {
        storeId: tx.storeId,
        epoch: tx.epoch,
        workflowId,
        role: "coordinator",
        sessionId: caller.sessionId,
      },
      token: executionToken("session", tx.storeId, tx.epoch, sessionKey, revision),
      storeId: tx.storeId,
      epoch: tx.epoch,
    };
    // see docs/specs/architecture/store-authority.md - The immutable recovery receipt: the session the store now holds, plus the
    // provenance of the replacement (prior holder, reason, attestation), which
    // only a committed operation row can carry.
    const holderLiveWarning: HolderLiveWarning | undefined = holderWasLive
      ? {
          code: "recovery.holder-live",
          holder: priorSessionId,
          epoch: tx.epoch,
          observed_state: "active",
          attested_at: attestation.attestedAt,
        }
      : undefined;
    writeOperationReceipt(tx, {
      operationId,
      requestHash,
      workflowId,
      planId: null,
      receipt: {
        ...receipt,
        recovery: {
          prior_session_id: priorSessionId,
          reason,
          attested_at: attestation.attestedAt,
          operator: attestation.operator,
          stopped_sessions: attestation.stoppedSessions.map((session) => session.sessionId),
          // see docs/specs/architecture/store-authority.md - Self-reported: the attested stop is the reason this recovery was
          // admissible, not proof that the holder had died.
          ...(holderLiveWarning === undefined ? {} : { holder_live_warning: holderLiveWarning }),
        },
      } as ExecutionRead<ExecutionSessionRef>,
      now,
    });
    return {
      ...receipt,
      operationId,
      replayed: false,
      ...(holderLiveWarning === undefined ? {} : { holder_live_warning: holderLiveWarning }),
    };
  });
}

/** see docs/specs/architecture/store-authority.md - §3.1: the operation kind a reopen request hashes its request under. */
const REOPEN_WORKFLOW_OPERATION = "reopenExecutionWorkflow";

/** see docs/specs/architecture/store-authority.md
 * §3.1 the request hash of one reopen: operation kind, the addressed workflow,
 * the exact terminal CAS (or the explicit "current"), the trusted caller, the
 * reason and the operator document that authorizes it.
 */
function reopenWorkflowRequestHash(
  caller: ExecutionCaller,
  workflowId: string,
  input: { expected: ExecutionToken | undefined; reason: string; attestation: ActivationAttestation | undefined },
): string {
  return createHash("sha256")
    .update(
      serializeExecutionValue({
        operation: REOPEN_WORKFLOW_OPERATION,
        workflow_id: workflowId,
        expected: input.expected ?? "current",
        caller: {
          session_id: caller.sessionId,
          role: caller.role,
          workflow_id: caller.workflowId,
        },
        reason: input.reason,
        // see docs/specs/architecture/store-authority.md - An omitted document hashes as its absence: the generated document is
        // transaction fact, not request input, so an identical generated retry
        // keeps the same hash and replays.
        ...(input.attestation === undefined ? {} : { attestation: input.attestation }),
      }),
      "utf8",
    )
    .digest("hex");
}

/**
 * §4.2 `workflow.reopen`: the ONE transition that returns a `failed` or
 * `stopped` lifecycle to `running` on the SAME id.
 *
 * It is not a second create and not a rewrite of history: the header keeps its
 * identity anchors and its `started_at`, every plan row and every retained
 * operation receipt stay exactly where the close left them, and the closed
 * lifecycle simply re-enters the ACTIVE registry. Eligibility is the header's
 * own `failed`/`stopped` status — `completed` is never reopened (no override
 * flag exists) and a lifecycle that is still running/paused is not "terminal",
 * so both are named refusals. A terminal header that still carries an ACTIVE
 * registry row (the residue a crashed close leaves) is repaired through the
 * existing restatement edge in the same transaction instead of failing on a
 * duplicate membership.
 *
 * Authorization is EXPLICIT: the trusted caller is a coordinator addressing the
 * workflow, a non-empty reason is recorded, and the operator document is the
 * recovery-scope attestation (the store is already active, so the barrier's
 * installed-consumer obligation does not apply and an empty `stoppedSessions`
 * is valid — the authorization record is operator + reason, never a stop claim).
 * Reopening binds NO coordinator: the session rows stay as they are, and the
 * ordinary `bind`/`recover` routes resume ownership afterwards.
 *
 * The CAS is the terminal header revision's token — `status validate` publishes
 * that header as an identity row (id, status, revision) only, so the token is
 * derived here when the caller omits it — and it is checked BEFORE any
 * write, so a stale token leaves no footprint. An omitted `expected` resolves to
 * the current revision inside the transaction, so only the CALLER's explicit
 * token enters the request hash: an identical retry after a committed reopen
 * still replays instead of conflicting on the revision that reopen advanced.
 */
export async function reopenExecutionWorkflow(
  context: ExecutionContext,
  input: {
    workflowId: string;
    reason: string;
    /** see docs/specs/architecture/store-authority.md
     * The optional explicit override. When omitted the reopen generates its
     * own recovery-scope document inside the transaction (I-000297): reopening
     * binds no coordinator and disposes no session row, so the generated
     * document's truthful stop list is empty and the authorization record is
     * operator + reason.
     */
    attestation?: ActivationAttestation;
    expected?: ExecutionToken;
    operationId: string;
  },
): Promise<ExecutionReceipt<ExecutionState>> {
  const caller = context.caller;
  if (caller?.role !== "coordinator" || caller.workflowId !== input?.workflowId || !isNonEmptyString(caller.sessionId)) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `reopening a workflow is a coordinator operation addressed by the caller's own workflow; the supplied caller is a ` +
        `${String(caller?.role)} session of ${JSON.stringify(caller?.workflowId)}.`,
    );
  }
  const workflowId = input.workflowId;
  if (!isNonEmptyString(workflowId) || !isNonEmptyString(input.reason)) {
    throw invalidWorkflowInput(
      "Reopening a workflow requires its id and a non-empty reason; inspect the closed lifecycle with mstar status validate.",
    );
  }
  const operationId = assertOperationId(input.operationId);
  // see docs/specs/architecture/store-authority.md - The operator's authorization is a DOCUMENT, validated projectively BEFORE
  // any store access — the same recovery-scope rule the coordinator recovery
  // applies, so a credential-bearing or incomplete attestation never reaches
  // the store. An OMITTED document is generated inside the transaction below
  // and passes the same validator there.
  const supplied = input.attestation === undefined ? undefined : validateRecoveryAttestation(input.attestation);
  const requestHash = reopenWorkflowRequestHash(caller, workflowId, {
    expected: input.expected,
    reason: input.reason,
    attestation: supplied,
  });
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; reopening a workflow requires an active authority.`,
    );
    // see docs/specs/architecture/store-authority.md - `coordination.workflow-not-found` for a header this store does not hold.
    const header = requireWorkflowState(tx, workflowId);
    // see docs/specs/architecture/store-authority.md - §3.1 an identical retry replays its recorded receipt — and it is checked
    // BEFORE eligibility precisely because the successful reopen leaves the
    // workflow `running`: a retry must not be answered with "not terminal".
    const replay = readOperationReplay<ExecutionState>(tx, {
      operationId,
      requestHash,
      workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
    if (replay !== null) {
      const { operationRecovery, ...recorded } = replay;
      return { ...recorded, ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }) };
    }
    const status = String(header.state.status ?? "");
    if (status === "completed") {
      throw new ExecutionError(
        "workflow.reopen-completed",
        `workflow ${workflowId} is completed \u2014 a completed lifecycle is never reopened, and this route has no override. ` +
          `Register a new lifecycle for further work; the completed history stays exactly as it was recorded.`,
        { workflow_id: workflowId, status },
      );
    }
    if (status !== "failed" && status !== "stopped") {
      throw new ExecutionError(
        "workflow.reopen-not-terminal",
        `workflow ${workflowId} is ${JSON.stringify(status)}; only a failed or stopped lifecycle is reopened, and a ` +
          `running/paused one is already active. Nothing was written.`,
        { workflow_id: workflowId, status },
      );
    }
    const retiredBranch = isPlainObject(header.state.branch) ? header.state.branch : {};
    if (retiredBranch.integration !== undefined) {
      throw Object.assign(
        new ExecutionError(
          "workflow.reopen-retired-anchor",
          `workflow ${workflowId} was registered under the retired integration model (branch.integration) and cannot be ` +
            `reopened \u2014 reopening would resurrect the retired anchor as a live delivery line. Nothing was written; ` +
            `the terminal row stays exactly as it was recorded.`,
          {
            workflow_id: workflowId,
            status,
            recovery:
              "register a replacement workflow under the new shape (`branch base` + `branch target`) for further work; " +
              "the stopped history stays as provenance, and the schema-25 upgrade gate no longer applies to it",
          },
        ),
      );
    }
    // see docs/specs/architecture/store-authority.md - The CAS addresses the terminal header revision the caller read; an omitted
    // token resolves to the revision this transaction locked, so the request hash
    // ("current") stays stable across a post-success retry while every write is
    // still token-checked.
    assertExecutionToken(input.expected ?? executionToken("workflow", tx.storeId, tx.epoch, [workflowId], header.revision), {
      kind: "workflow",
      storeId: tx.storeId,
      epoch: tx.epoch,
      key: [workflowId],
      revision: header.revision,
    });
    // see docs/specs/architecture/store-authority.md - The registry row is DERIVED from the closed header, never from request
    // JSON, and the existing entry gate validates the result.
    const entry = {
      id: workflowId,
      type: header.state.type,
      started_at: header.state.started_at,
      dir: `workflows/${workflowId}`,
    };
    const entryGate = validateWorkflowEntry(entry);
    if (!entryGate.ok) {
      // reachability: manual — the message names the runtime workflow id, so no single statically provable command can be interpolated
      throw new CoordinationError(
        "coordination.invalid-input",
        `workflow ${workflowId} cannot be restored to the ACTIVE registry: its header does not carry the entry identity ` +
          `anchors (id, type, started_at). Inspect it with mstar status validate.`,
        { workflow_id: workflowId, violations: entryGate.violations.map(({ code, message }) => ({ code, message })) },
      );
    }
    const now = new Date().toISOString();
    // see docs/specs/architecture/store-authority.md - The generated authorization document: this transaction's own clock, the
    // caller as operator, the replay id as the durable authorizationRef, and an
    // EMPTY stop list — reopening binds no coordinator and revokes no session
    // row, so it claims no stop. The builder never validates; the recovery
    // validator above is the acceptance authority for both branches.
    const attestation = supplied ?? validateRecoveryAttestation(provisionRecoveryDocument({
      actor: caller.sessionId,
      authorizationRef: operationId,
      attestedAt: now,
      stoppedSessions: [],
    }));
    advanceWorkflowHeaderRevision(tx, { workflowId, now });
    // see docs/specs/architecture/store-authority.md - Registry membership changes DIRECTION here. A residue row a crashed close
    // left is the existing restatement edge's cleanup, so it is removed through
    // that same edge; a clean closed header instead records the membership gain.
    // Either way the ROOT advances exactly once, without a second store bump.
    const residue = tx.db.prepare("select 1 as present from execution_registry where workflow_id = ?").get(workflowId);
    if (residue !== undefined) {
      recordRootMembershipLoss(tx, { workflowId, now });
    } else {
      tx.db.prepare("update execution_meta set revision = revision + 1, root_updated_at = ? where id = 1").run(now);
    }
    tx.db
      .prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)")
      .run(workflowId, JSON.stringify(entry));
    const nextState: Record<string, unknown> = { ...header.state, status: "running", updated_at: now };
    delete nextState.ended_at;
    assertHeaderValid(workflowId, nextState);
    writeWorkflowState(tx, { workflowId, state: nextState });
    // see docs/specs/architecture/store-authority.md - The attributed receipt: the session that reopened it, its stated reason,
    // and the operator provenance the authorization came from. The coordinator
    // binding is NOT touched and nothing here claims a stop.
    const provenance: RecoveryDetails = {
      outcome: "applied",
      target: { workflowId },
      applied: [
        `execution_workflows(${workflowId}) status ${status} \u2192 running`,
        `execution_registry(${workflowId}) restored`,
      ],
      unresolved: [],
      resolvedFrom: [
        { path: "attestation.operator", source: `${attestation.operator.actor} (${attestation.operator.authorizationRef})` },
        { path: "attestation.attestedAt", source: attestation.attestedAt },
        // see docs/specs/architecture/store-authority.md - The recorded stop list. A reopen binds no coordinator and revokes no
        // session row, so a generated document truthfully names none.
        { path: "attestation.stoppedSessions", source: attestation.stoppedSessions.length === 0 ? "none" : attestation.stoppedSessions.map((session) => session.sessionId).join(", ") },
      ],
      warnings: [],
      commitState: "committed",
    };
    const receipt: ExecutionRead<ExecutionState> = {
      ...readExecutionStateGraph(tx),
      actor_session_id: caller.sessionId,
      reason: input.reason,
      operation_kind: "reopen",
      operationRecovery: provenance,
    };
    writeOperationReceipt(tx, {
      operationId,
      requestHash,
      workflowId,
      planId: null,
      receipt,
      now,
      slim: true,
    });
    const { operationRecovery, ...publicReceipt } = receipt;
    return {
      ...publicReceipt,
      operationId,
      replayed: false,
      ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }),
    };
  });
}

/** see docs/specs/architecture/store-authority.md - §2.2 the coordinator rows of one workflow, including the non-active ones. */
function readCoordinatorRows(tx: ExecutionTransaction, workflowId: string): SessionRow[] {
  return readWorkflowSessionRows(tx, workflowId, "coordinator");
}

/** see docs/specs/architecture/store-authority.md
 * Select only the named predecessor's actual registered attempt, with an
 * applicable operator stop instant. An initial replacement can leave a newer
 * claim intact; a continuation must have a selected claim before any writes.
 */
function recoverableIntegrationClaim(
  tx: ExecutionTransaction,
  input: { workflowId: string; priorSessionId: string | null; callerId: string; attestedAt: string; at: string; required: boolean },
): IntegrationMergeLease | null {
  const { workflowId, priorSessionId, callerId, attestedAt, at } = input;
  const workflow = readExecutionStateGraph(tx).data.workflows.find((candidate) => candidate.state.id === workflowId);
  const claim = workflow?.integrationLease ?? null;
  const row = claim === null ? undefined : workflow?.plans.find((candidate) => candidate.plan.id === claim.plan_id);
  const metadata = row?.plan.metadata;
  const snapshot = workflow === undefined ? undefined : {
    ...workflow.state,
    plans: workflow.plans.map((candidate) => candidate.plan),
  } as WorkflowSnapshot;
  const target = snapshot === undefined ? undefined :
    deliveryRouteOf(snapshot) === "integration" ? deliveryLineTarget(snapshot) : snapshot.branch?.target;
  const claimedAt = claim === null ? NaN : Date.parse(claim.claimed_at);
  const stopAt = Date.parse(attestedAt);
  const recoveryAt = Date.parse(at);
  const cause =
    claim === null ? "no held integration claim remains" :
    priorSessionId === null || priorSessionId === callerId || claim.holder !== priorSessionId ? `the claim belongs to ${claim.holder}, not the named predecessor` :
    row === undefined ? `claim plan ${claim.plan_id} is not registered in this workflow` :
    !isPlainObject(metadata) || metadata.working_branch !== claim.source_branch ? `claim source ${claim.source_branch} does not match its registered row scope` :
    !isNonEmptyString(target) || target !== claim.target_branch ? `claim target ${claim.target_branch} does not match the registered target ${String(target)}` :
    !Number.isFinite(claimedAt) || !Number.isFinite(stopAt) || !Number.isFinite(recoveryAt) ? "claim or stop time is not a finite instant" :
    claimedAt > stopAt ? "the claim was taken after the attested stop" :
    stopAt > recoveryAt ? "the attested stop is in the future" : null;
  if (cause === null) return claim;
  if (!input.required) return null;
  throw invalidWorkflowTransition(
    "The workflow cannot renew predecessor recovery; the current binding and claim are unchanged. A renewal requires a fresh operation id and complete stop evidence whose instant covers the named predecessor's claim and is not in the future. Inspect the claim and scope with mstar status validate.",
    {
      workflow_id: workflowId, session_id: callerId, prior_session_id: priorSessionId,
      claim: claim ?? null, registered_source: isPlainObject(metadata) ? metadata.working_branch ?? null : null,
      registered_target: target ?? null, attested_at: attestedAt, recovered_at: at, cause,
    },
  );
}

/** see docs/specs/architecture/store-authority.md
 * §4.2 a terminal lifecycle's ONE admissible repair: the integration merge lease
 * a crash (or a foreign writer) left held is released by the same recovery call,
 * and nothing else about the closed lifecycle moves. The header keeps its bytes
 * and revision, every coordinator row stays as recorded, registry membership
 * stays removed and no binding is created — a closed lifecycle is never
 * reopened.
 *
 * The guards are the recovery guards, narrowed: the workflow token is still the
 * CAS, the request must NAME the lease's recorded holder, and the attestation
 * must name that holder as stopped/reloaded. Without stop evidence this would
 * release a claim a LIVE session still holds — the silent takeover the recovery
 * route must never perform. A terminal workflow with no held lease keeps the
 * closed-lifecycle refusal.
 */
function releaseTerminalHeldLease(
  tx: ExecutionTransaction,
  input: {
    workflowId: string;
    callerId: string;
    priorSessionId: string | null;
    reason: string;
    attestation: ActivationAttestation;
    operationId: string;
    requestHash: string;
    expected: ExecutionToken;
    status: string;
    revision: number;
  },
): ExecutionReceipt<ExecutionSessionRef> {
  const { workflowId, status } = input;
  // see docs/specs/architecture/store-authority.md - The receipt addresses the workflow header, not a session: no binding is
  // created or advanced here.
  const replay = readOperationReplay<ExecutionSessionRef>(tx, {
    operationId: input.operationId,
    requestHash: input.requestHash,
    workflowId,
    planId: null,
    token: { kind: "workflow", key: [workflowId] },
  });
  if (replay !== null) return replay;
  assertExecutionToken(input.expected, {
    kind: "workflow",
    storeId: tx.storeId,
    epoch: tx.epoch,
    key: [workflowId],
    revision: input.revision,
  });
  const claim = readHeldIntegrationLease(tx, workflowId);
  if (claim === null) {
    throw invalidWorkflowTransition(
      `workflow ${workflowId} is ${status} \u2014 recovery binds an ACTIVE lifecycle's coordinator, and a closed ` +
        `lifecycle is never reopened`,
      { workflow_id: workflowId, status },
    );
  }
  if (input.priorSessionId === null || input.priorSessionId !== claim.holder) {
    throw invalidWorkflowTransition(
      `workflow ${workflowId} is ${status} and its held integration merge lease belongs to ${claim.holder} \u2014 a terminal ` +
        `release must name that exact holder as the prior session, and no other identity can release its claim`,
      { workflow_id: workflowId, status, holder: claim.holder, named: input.priorSessionId },
    );
  }
  if (!input.attestation.stoppedSessions.some((session) => session.sessionId === claim.holder)) {
    throw invalidWorkflowTransition(
      `the attestation does not name the held lease's holder ${claim.holder} as stopped/reloaded \u2014 a terminal release ` +
        `requires stop evidence for that holder, so it can never release a live session's claim`,
      { workflow_id: workflowId, status, session_id: claim.holder },
    );
  }
  const now = new Date().toISOString();
  // see docs/specs/architecture/store-authority.md - The attested stop must cover the claim it releases: a claim taken after the
  // stop means its holder was still working then, and a future stop is no
  // evidence at all. Same trust boundary the ACTIVE claim settlement applies.
  const claimedAt = Date.parse(claim.claimed_at);
  const stopAt = Date.parse(input.attestation.attestedAt);
  const releaseAt = Date.parse(now);
  const uncovered =
    !Number.isFinite(claimedAt) || !Number.isFinite(stopAt) || !Number.isFinite(releaseAt) ? "the claim or stop time is not a finite instant" :
    claimedAt > stopAt ? "the claim was taken after the attested stop" :
    stopAt > releaseAt ? "the attested stop is in the future" : null;
  if (uncovered !== null) {
    throw invalidWorkflowTransition(
      `the attestation does not cover the held integration merge lease of ${claim.holder} \u2014 ${uncovered}; a terminal release ` +
        `needs stop evidence at or after the claim's own instant, so it can never release a claim its stopped holder did not take`,
      {
        workflow_id: workflowId,
        status,
        session_id: claim.holder,
        claimed_at: claim.claimed_at,
        attested_at: input.attestation.attestedAt,
        cause: uncovered,
      },
    );
  }
  releaseIntegrationMergeLease(tx, {
    workflowId,
    claim,
    releasedBy: input.callerId,
    reason: `terminal-release:${claim.holder}`,
    now,
  });
  // see docs/specs/architecture/store-authority.md - The header revision is deliberately NOT advanced: the release is a fact
  // about the lease row, and a closed lifecycle's header stays frozen.
  const receipt: ExecutionRead<ExecutionSessionRef> = {
    data: { storeId: tx.storeId, epoch: tx.epoch, workflowId, role: "coordinator", sessionId: input.callerId },
    token: executionToken("workflow", tx.storeId, tx.epoch, [workflowId], input.revision),
    storeId: tx.storeId,
    epoch: tx.epoch,
  };
  writeOperationReceipt(tx, {
    operationId: input.operationId,
    requestHash: input.requestHash,
    workflowId,
    planId: null,
    receipt: {
      ...receipt,
      recovery: {
        prior_session_id: input.priorSessionId,
        reason: input.reason,
        attested_at: input.attestation.attestedAt,
        operator: input.attestation.operator,
        stopped_sessions: input.attestation.stoppedSessions.map((session) => session.sessionId),
        terminal_release: true,
      },
    } as ExecutionRead<ExecutionSessionRef>,
    now,
  });
  return { ...receipt, operationId: input.operationId, replayed: false };
}

/** see docs/specs/architecture/store-authority.md
 * The workflow's held integration lease read from its own row: a terminal
 * workflow is out of the ACTIVE registry, so no witness reader covers it. A
 * released tombstone reads as no held lease; an unreadable row refuses.
 */
function readHeldIntegrationLease(tx: ExecutionTransaction, workflowId: string): IntegrationMergeLease | null {
  const row = tx.db
    .prepare("select lease_json from execution_integration_leases where workflow_id = ?")
    .get(workflowId) as { lease_json?: unknown } | undefined;
  if (row === undefined) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(String(row.lease_json));
  } catch {
    throw new StoreError("store.corrupt", `execution_integration_leases(${workflowId}).lease_json is not valid JSON`);
  }
  if (!isPlainObject(raw)) {
    throw new StoreError("store.corrupt", `execution_integration_leases(${workflowId}).lease_json is not an object`);
  }
  if (raw.status !== undefined && raw.status !== "held" && raw.status !== "released") {
    throw new StoreError(
      "store.corrupt",
      `execution_integration_leases(${workflowId}).lease_json carries status ${JSON.stringify(raw.status)}, which is neither held nor released`,
    );
  }
  if (raw.status === "released") return null;
  if (!isNonEmptyString(raw.holder)) {
    throw new StoreError("store.corrupt", `execution_integration_leases(${workflowId}).lease_json records no holder`);
  }
  return raw as unknown as IntegrationMergeLease;
}

/** see docs/specs/architecture/store-authority.md
 * The recovered bindings' provenance: every successful recovery receipt that
 * created this exact current binding (same session, epoch, revision and
 * `bound_at`), as the `recovery` blocks they recorded. Empty when the binding
 * was created by an ordinary bind rather than a recovery.
 */
function bindingRecoveryBlocks(
  tx: ExecutionTransaction,
  workflowId: string,
  current: SessionRow,
): Array<Record<string, unknown>> {
  const binding = tx.db.prepare(
    "select bound_at from execution_sessions where workflow_id = ? and role = 'coordinator' and session_id = ? and epoch = ?",
  ).get(workflowId, current.ref.sessionId, tx.epoch) as { bound_at: string } | undefined;
  if (binding === undefined) return [];
  const token = executionToken("session", tx.storeId, tx.epoch, [workflowId, "coordinator", current.ref.sessionId], current.revision);
  const receipts = tx.db.prepare(
    "select result_json from execution_operations where workflow_id = ? and plan_id is null and store_id = ? and epoch = ? and committed_at = ?",
  ).all(workflowId, tx.storeId, tx.epoch, binding.bound_at) as Array<{ result_json: string }>;
  const blocks: Array<Record<string, unknown>> = [];
  for (const receipt of receipts) {
    const raw: unknown = JSON.parse(receipt.result_json);
    if (!isPlainObject(raw) || raw.token !== token || raw.storeId !== tx.storeId || raw.epoch !== tx.epoch) continue;
    const data = raw.data;
    const recovery = raw.recovery;
    if (!isPlainObject(data) || !isPlainObject(recovery)) continue;
    if (
      data.storeId === tx.storeId && data.epoch === tx.epoch && data.workflowId === workflowId &&
      data.sessionId === current.ref.sessionId && data.role === "coordinator"
    ) blocks.push(recovery);
  }
  return blocks;
}

/** see docs/specs/architecture/store-authority.md - The successful receipt must have created this exact current binding from that predecessor. */
function hasCoordinatorRecoveryChain(
  tx: ExecutionTransaction,
  workflowId: string,
  current: SessionRow,
  priorSessionId: string,
): boolean {
  return bindingRecoveryBlocks(tx, workflowId, current).some((recovery) => recovery.prior_session_id === priorSessionId);
}

/** see docs/specs/architecture/store-authority.md
 * The holder-live warning the close of a recovered binding carries forward: the
 * recover receipt that created the caller's current binding recorded it, and the
 * terminal close prunes that receipt, so the surviving receipt keeps the fact.
 * Absent when this binding was not created by a recovery, or the recovery it
 * came from replaced a holder that was already revoked.
 */
function recoveredHolderLiveWarning(
  tx: ExecutionTransaction,
  workflowId: string,
  sessionId: string,
): HolderLiveWarning | undefined {
  const current = readCoordinatorRows(tx, workflowId).find(
    (row) => row.ref.sessionId === sessionId && row.state === "active" && row.ref.epoch === tx.epoch,
  );
  if (current === undefined) return undefined;
  for (const recovery of bindingRecoveryBlocks(tx, workflowId, current)) {
    if (isPlainObject(recovery.holder_live_warning)) return recovery.holder_live_warning as HolderLiveWarning;
  }
  return undefined;
}

/** see docs/specs/architecture/store-authority.md - §2.3 a replay's authority revalidation: the caller must still hold its binding. */
function requireLiveCoordinator(tx: ExecutionTransaction, workflowId: string, sessionId: string): void {
  const rows = readCoordinatorRows(tx, workflowId);
  const live = rows.find(
    (row) => row.ref.sessionId === sessionId && row.state === "active" && row.ref.epoch === tx.epoch,
  );
  if (live === undefined) {
    const recorded = rows.find((row) => row.state === "active" && row.ref.epoch === tx.epoch) ??
      rows.find((row) => row.ref.sessionId === sessionId) ?? rows[0];
    throw new ExecutionError(
      "execution.session-unavailable",
      `workflow ${workflowId} holds no ACTIVE coordinator session ${sessionId} in epoch ${tx.epoch}; the recovery this call ` +
        `replays is no longer the binding the store records \u2014 ` +
        (recorded === undefined
          ? `no coordinator session is recorded, so there is no held session to stop or reload and the audited recovery is ` +
            `the only route: with explicit operator authorization, from a distinct replacement session, run mstar workflow ` +
            `resume --workflow ${workflowId} --unowned --reason <text> --operation <id> --session-id <new-session-id>.`
          : `first stop or reload the held session ${JSON.stringify(recorded.ref.sessionId)} and obtain explicit operator ` +
            `authorization before the audited recovery (the recovery asserts the stop on that authorization), then from a ` +
            `distinct replacement session run mstar workflow resume --workflow ${workflowId} --prior-session ` +
            `${JSON.stringify(recorded.ref.sessionId)} --reason <text> --operation <id> --session-id <new-session-id>.`),
    );
  }
}

/** see docs/specs/architecture/store-authority.md - §2.2 the coordinator rows of one workflow, including the non-active ones. */