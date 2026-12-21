/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
 * execution-coordination.ts — the DB transport of the ordinary coordinator plan
 * operations (primary spec §3/§4.1; locked removal contract §Operation
 * semantics).
 *
 * One accepted plan operation is ONE transaction. `withExecutionPlanAuthority`
 * owns that transaction, the shared role/scope gates and the sealed witness
 * every DB plan verb starts from. The closed union is the five ordinary
 * coordinator operations — `prepare` (revisable execution configuration),
 * `progress`, the two residual verbs and direct `complete` — and nothing else:
 * there is no per-plan session, no handoff state machine, no integration
 * bookkeeping verb and no ownership transfer. A row is owned by the workflow's
 * coordinator; its CAS token, `BEGIN IMMEDIATE` and the operation receipt are
 * the whole write exclusion.
 *
 * Nothing here is a public surface: the package index publishes only
 * `mutateExecutionPlan`.
 */
import type { DeliveryRoute } from "../kernel/contracts.js";
export type { DeliveryRoute };
import { closeSync, constants, existsSync, fstatSync, openSync, readSync } from "node:fs";
import { dirname, isAbsolute, join, sep } from "node:path";
import { DocumentError, getDocument, type DocumentDetail, type DocumentRef, type DocumentRootKind } from "../kernel/documents.js";
import {
  CoordinationError,
  assertExactKeys,
  canonicalTarget,
  evidenceRefOf,
  isNonEmptyString,
  isPlainObject,
  validatePlanProgress,
  type CompletionRecord,
  type DeliveryResultInput,
  type FindingsCleanupMode,
  type PlanPrepareConfig,
  type PreparedCoordination,
} from "../kernel/coordination-primitives.js";
import { earlierLayerObligation } from "../domains/lint/lint.js";
import {
  assertEvidenceInsidePlanArea,
  assertExecutionInputPin,
  assertFeatureCheckout,
  assertDetachedDeliveryCheckout,
  assertViolationFree,
  canonicalLayerRef,
  captureGitProofWitness,
  gitIsAncestor,
  gitObjectExists,
  gitRead,
  localLayerRefCommit,
  planAreaRoots,
  revalidateGitProofWitness,
  type GitProofWitness,
} from "../domains/workflow/coordination.js";
import { freezeGitInputs, type GitInputPin } from "../domains/workflow/git-input-pin.js";
import { evaluateVerificationGate, readPlanVerificationCadence } from "../domains/workflow/verification.js";
import { checkoutRoot } from "../kernel/git-probe.js";
import {
  IMPLEMENTED_OPERATIONS,
  assertCompletionReviewDecision,
  assertNoDeliveryContamination,
  assertOperationRole,
  assertPrepareAdmission,
  assertTrackBranches,
  gitProof,
  deliveryAnchors,
  deliveryDiverged,
  deliveryLineTarget,
  deliveryUnresolved,
  readCompletionEvidence,
  requireProgressStatus,
  rowStatusOf,
  standaloneDeliveryAnchors,
  standaloneDeliveryBranches,
  storedCoordinationViolations,
  type CompletionAdvisoryWarning,
  type EvidencePathRef,
  type ValidatedCompletionEvidence,
} from "../domains/workflow/coordination-transitions.js";
import {
  ExecutionError,
  advancePlanOperationRevisions,
  assertActiveExecutionAuthority,
  assertExecutionToken,
  assertOperationId,
  readExecutionPlan,
  readExecutionPlanWitness,
  readExecutionSealedInput,
  readExecutionState,
  readLiveSessionIdentities,
  readPlanOperationReplay,
  readPlanOperationReplayBeforeProof,
  releaseIntegrationMergeLease,
  resolvePlanRead,
  resolveTokenFreshness,
  semanticRequestHash,
  serializeExecutionValue,
  withExecutionTransaction,
  writeExecutionInputPin,
  writePlanCoordinationRow,
  writePlanOperationReceipt,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionMutation,
  type ExecutionPlanView,
  type ExecutionPlanWitness,
  type ExecutionRead,
  type ExecutionReceipt,
  type ExecutionSessionRef,
  type ExecutionToken,
  type ExecutionTransaction,
  type ResolvedPlanRead,
  type TokenFreshness,
} from "../domains/workflow/execution-store.js";
import {
  assertIssueLinkedToPlanOn,
  assertIssueStoreActive,
  assertObservedMultiPlanAcceptance,
  assertTerminalDisposition,
  captureIssueOn,
  closeIssueOn,
  closedRemoteSubject,
  entryStoreRevisionOf,
  issueWriteSeat,
  linkIssueScopedOn,
  observedPlanTargets,
  residualGenesisSubject,
  resolveObservedCanonicalTarget,
  terminalTransitionRefusal,
  IssueError,
  type CaptureInput,
  type ComposedTransactionRevision,
} from "./issue-use-cases.js";
import { canonicalizeNearestExisting } from "../kernel/path.js";
import {
  openCollaborationStore,
  readRemoteCacheAuthority,
  type CollaborationStamp,
  type CollaborationStoreHandle,
} from "../kernel/collaboration-store.js";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { frozenIntent, prepareRemoteIssueWrite, type RemoteIntent } from "../domains/collaboration/collaboration-remote.js";
import {
  advanceCollaborationRevision,
  assertNoPendingCompositeReservation,
  hasPreparedCompositeIntent,
  noteOutstandingAcknowledgement,
  remoteCompositeEntryOperationId,
  remoteCompositeOperationId,
  remoteCompositePreparationPartial,
  repairCompositeAcknowledgement,
  reserveCompositeIntent,
  runCollaborationComposite,
  type CollaborationEffectReceipt,
  type CompositeIntent,
  type CompositeKey,
} from "./collaboration-operations.js";
import { parseWorkingBranchValue } from "../domains/workflow/dispatch.js";
import { assertPlanFindingsCurrent, findingsCleanupGate, type FindingsObservation } from "../domains/collaboration/collaboration-findings.js";
import { resumeExecutionSession } from "../domains/workflow/execution-session.js";
import { resolveCurrentAuthority } from "../kernel/uow.js";
import {
  PLAN_OPERATION_SEMANTICS,
  selectSemanticFields,
  unresolvedRecovery,
  type RecoveryDetails,
  type RecoveryProblem,
  type ResolutionSource,
} from "../kernel/recovery-intent.js";
import { storeDbPath, type StoreContext } from "../kernel/store-db.js";
import { parseIssuePayload } from "../domains/issue/issue-payload-schema.js";
import {
  isStandaloneDevelopmentWorkflow,
  isStandaloneReportOnlyWorkflow,
  rowValidationRoute,
  type IntegrationMergeLease,
  type WorkflowDeliveryEvidence,
  type WorkflowSnapshot,
} from "../domains/workflow/workflow.js";
import type { PlanCoordinationOperation } from "../domains/workflow/coordination.js";
import type { PlanRow } from "../domains/workflow/status.js";

/** The same closed direct-coordinator operation union is used on both routes. */
export type CoordinationOperation = PlanCoordinationOperation;

export type ExecutionPlanCall = {
  session?: ExecutionSessionRef;
  expected?: ExecutionToken;
  planId: string;
  operation: CoordinationOperation;
};

export type ExecutionMutationIntent = {
  operationId: string;
  session?: ExecutionSessionRef;
  expected?: ExecutionToken;
};

export type ExecutionPlanIntent<Operation extends CoordinationOperation = CoordinationOperation> =
  ExecutionMutationIntent & { planId: string; operation: Operation };

function resolvePlanAddress(stated: string | undefined, kind: string): string {
  if (isNonEmptyString(stated)) return stated;
  throw new CoordinationError("coordination.invalid-input", "Invalid coordination operation: the explicit planId it addresses is required; inspect plan rows with mstar plan status.", {
    operation_kind: kind,
    path: "planId",
  });
}

/** see docs/specs/architecture/store-authority.md
 * The control harness root of the store this call transacts on: the directory
 * that owns `store.db`. `StoreContext.harnessDir` is the anchor the store was
 * RESOLVED from, so the root is read back from the store's own path rather than
 * re-derived — the database's location decides where its harness, its plan area
 * and its checkouts are.
 */
function controlHarnessRoot(context: ExecutionContext): string {
  return canonicalizeNearestExisting(dirname(storeDbPath(context)));
}

function planCheckoutRoot(context: ExecutionContext, plan: PlanRow): string {
  const metadata = isPlainObject(plan.metadata) ? plan.metadata : {};
  const recorded = isNonEmptyString(metadata.worktree_path) ? canonicalTarget(metadata.worktree_path) : undefined;
  return recorded ?? context.checkoutRoot ?? controlHarnessRoot(context);
}

function declaredInputRefs(context: ExecutionContext, plan: PlanRow): DocumentRef[] {
  const refs: DocumentRef[] = [];
  const harnessRoot = controlHarnessRoot(context);
  const addHarness = (rootKind: DocumentRootKind, value: unknown): void => {
    if (isNonEmptyString(value)) refs.push({ rootKind, path: isAbsolute(value) ? value : join(harnessRoot, value) });
  };
  const add = (rootKind: DocumentRootKind, value: unknown): void => {
    if (isNonEmptyString(value)) refs.push({ rootKind, path: value });
  };
  const addAll = (rootKind: DocumentRootKind, value: unknown): void => {
    if (Array.isArray(value)) for (const entry of value) add(rootKind, entry);
  };
  const metadata = isPlainObject(plan.metadata) ? plan.metadata : {};
  addHarness("plans", plan.file);
  add("specs", metadata.primary_spec);
  addAll("specs", metadata.spec_refs);
  addHarness("iterations", metadata.iteration_compass);
  if (Array.isArray(metadata.iteration_refs)) for (const entry of metadata.iteration_refs) addHarness("iterations", entry);
  return refs;
}

// Process-local roots (docs/specs/architecture/document-corpus.md "Process-local artifacts"); the three corpora are Git inputs.
const PROCESS_INPUT_ROOTS: Record<DocumentRootKind, boolean> = {
  knowledge: false,
  specs: false,
  adr: false,
  plans: true,
  iterations: true,
};

function unpinnableInput(planId: string, ref: DocumentRef, reason: string): CoordinationError {
  return new CoordinationError(
    "coordination.invalid-input",
    `Prepare cannot pin the declared ${ref.rootKind} input ${ref.path}: ${reason}. A pin freezes one commit of the prepared checkout, ` +
      "so commit the document there or remove it from the plan's inputs.",
    { plan_id: planId, path: ref.path, root_kind: ref.rootKind },
  );
}

function freezePlanInputs(
  context: ExecutionContext,
  planId: string,
  plan: PlanRow,
  worktreePath: string | undefined,
): GitInputPin | null {
  const root = worktreePath ?? context.checkoutRoot ?? controlHarnessRoot(context);
  const refs = declaredInputRefs(context, plan);
  const repoRoot = checkoutRoot(root);
  const head = repoRoot === null ? undefined : gitRead(repoRoot, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (repoRoot === null || head === undefined) {
    const unpinnable = refs.find((ref) => !PROCESS_INPUT_ROOTS[ref.rootKind]);
    if (unpinnable === undefined) return null;
    throw unpinnableInput(planId, unpinnable, `${root} is not a Git worktree with a commit to pin against`);
  }
  const discovery = { harnessDir: context.harnessDir, checkoutRoot: root };
  const paths: string[] = [];
  for (const ref of refs) {
    const processLocal = PROCESS_INPUT_ROOTS[ref.rootKind];
    let document: DocumentDetail;
    try {
      document = getDocument(discovery, ref);
    } catch (error) {
      if (processLocal && error instanceof DocumentError && error.code === "document.missing") continue;
      throw error;
    }
    // docs/specs/architecture/document-corpus.md "Plan and workflow input pins": a pin has ONE commit root, so the
    // resolved document proves its own bytes only while it is tracked, clean and at that commit in the pin checkout.
    if (!isAbsolute(document.path) && document.commit === head) {
      paths.push(join(repoRoot, document.path));
      continue;
    }
    if (processLocal) continue;
    throw unpinnableInput(
      planId,
      ref,
      document.commit === null
        ? "it is not a tracked, clean file of the prepared checkout"
        : `it belongs to the Git checkout at commit ${document.commit}`,
    );
  }
  return paths.length === 0 ? null : freezeGitInputs(repoRoot, paths, head);
}

async function assertSparseExecutionAuthority(context: ExecutionContext, what: string): Promise<void> {
  const authority = await resolveCurrentAuthority(context);
  if (authority.route === "execution") return;
  throw new ExecutionError(
    "execution.not-active",
    `the control root ${context.harnessDir} answers on the ${authority.route} route, so it holds no ACTIVE execution authority for ${what} ` +
      `to resolve its session and CAS token from. A failed or absent execution authority never falls back to the file route: migrate and ` +
      `initialize the store, or address the same intent through the file route's own verb.`,
  );
}

/**
 * § One resolver path (E02/E03, R8/A09) for a sparse DB intent: the current
 * authority route first, then the trusted caller's OWN live binding
 * reconstructed from its durable session row. The route is read first because
 * it is what selects the authority, and a caller whose own binding is missing
 * gets that identity's own question instead of another holder's record.
 *
 * Shared by the plan and workflow entry frames of the ACTIVE route, so both
 * resolve the same two facts the same way.
 */
export async function resolveSparseOwnSession(context: ExecutionContext, what: string): Promise<ExecutionSessionRef> {
  await assertSparseExecutionAuthority(context, what);
  return (await resumeExecutionSession(context)).data;
}

/** see docs/specs/architecture/store-authority.md
 * § One resolver path (S2/E02) for the plan route: the plan address, then the
 * trusted caller's OWN live coordinator binding reconstructed from its durable
 * session row (E03/R8/A09 — a projection the caller had to keep is not
 * required), then the plan token that read returned. Every derived fact names a
 * source the engine actually read, and an explicitly supplied value is passed
 * through untouched.
 */
async function resolvePlanIntent<Operation extends CoordinationOperation>(
  context: ExecutionContext,
  request: ExecutionPlanIntent<Operation>,
  operation: Operation,
): Promise<ExecutionPlanRequest<Operation>> {
  const planId = resolvePlanAddress(request.planId, operation.kind);
  if (request.session !== undefined && request.expected !== undefined) {
    return { operationId: request.operationId, session: request.session, expected: request.expected, planId, operation };
  }
  const session = request.session ?? (await resolveSparseOwnSession(context, `a ${operation.kind} plan operation`));
  const expected = request.expected ?? (await readExecutionPlan(context, session, planId)).token;
  return { operationId: request.operationId, session, expected, planId, operation };
}

/** see docs/specs/architecture/store-authority.md
 * §3/§4.1 the accepted-kind gate shared by the boundary and the operation
 * entries, so no verb can be reached by a kind the closed union does not carry.
 */
function assertPlanOperationAdmissible(kind: string): void {
  if (IMPLEMENTED_OPERATIONS[kind] !== true) {
    throw new CoordinationError("coordination.unknown-operation", "Unknown coordination operation kind; inspect the operation contract with mstar schema.", {
      operation: kind,
    });
  }
}

/**
 * §3/§4.1 the authorization boundary of one DB plan operation.
 *
 * The operation's kind decides which seat may issue it — the SHARED pure rule,
 * so the DB route cannot drift from the file route. Inside one
 * `BEGIN IMMEDIATE` transaction the authority must be active, the trusted
 * caller's own coordinator row is revalidated at the current epoch, the
 * addressed plan is selected under that authority and the supplied token is
 * compared against the plan's exact CAS token. The addressed plan's sealed
 * witness is then handed to the operation's transition, which commits or rolls
 * back with everything above.
 *
 * § One resolver path (S2/E02) an omitted `session` is the trusted caller's OWN
 * live binding reconstructed from its durable row, and an omitted `expected` is
 * the plan token this transaction reads — the two facts the caller would
 * otherwise copy out of a previous read. An explicit value is passed through
 * untouched.
 *
 * A forged caller/role, a revoked or stale-epoch reference, a stale token and a
 * nested call all refuse with no row, revision or receipt change. The
 * transition body receives the owned transaction — the only handle a DB
 * operation may write through — and is synchronous for the same reason
 * `withExecutionTransaction` requires it: nothing awaits, launches, reads a file
 * or mutates Git between BEGIN and COMMIT (§4.1).
 */
export async function withExecutionPlanAuthority<T>(
  context: ExecutionContext,
  call: ExecutionPlanCall,
  transition: (witness: ExecutionPlanWitness, tx: ExecutionTransaction) => T,
): Promise<T> {
  const operation = call.operation;
  if (!isPlainObject(operation) || !isNonEmptyString(operation.kind)) {
    throw new CoordinationError("coordination.invalid-input", "Invalid plan operation: an operation with a kind is required; inspect the operation contract with mstar schema.");
  }
  const planId = resolvePlanAddress(call.planId, operation.kind);
  assertPlanOperationAdmissible(operation.kind);
  assertOperationRole(context.caller, operation.kind);
  const session = call.session ?? (await resolveSparseOwnSession(context, `a ${operation.kind} plan operation`));
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; a plan operation requires an active authority.`,
    );
    const witness = readExecutionPlanWitness(tx, resolvePlanRead(context.caller, session, planId));
    assertExecutionToken(call.expected ?? witness.token, {
      kind: "plan",
      storeId: tx.storeId,
      epoch: tx.epoch,
      key: [witness.workflowId, witness.planId],
      revision: witness.revision,
    });
    return transition(witness, tx);
  });
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §3 the operation envelope and the gates every plan operation runs
 * ------------------------------------------------------------------------ */

/** §3 the `prepare` member of the closed union. */
export type PrepareOperation = Extract<CoordinationOperation, { kind: "prepare" }>;

/** §3 the `progress` member of the closed union. */
export type ProgressOperation = Extract<CoordinationOperation, { kind: "progress" }>;

/** §3 the `residual-add` member of the closed union. */
export type ResidualAddOperation = Extract<CoordinationOperation, { kind: "residual-add" }>;

/** §3 the `residual-close` member of the closed union. */
export type ResidualCloseOperation = Extract<CoordinationOperation, { kind: "residual-close" }>;

/** §3 the `complete` member of the closed union. */
export type CompleteOperation = Extract<CoordinationOperation, { kind: "complete" }>;

/**
 * §3 one DB plan operation request: the §3.1 mutation envelope — operation id,
 * session reference and CAS token — plus the plan it addresses and the
 * operation itself. `Operation` narrows which member of the closed union this
 * call carries, so a verb takes exactly the operation it implements.
 */
export type ExecutionPlanRequest<Operation extends CoordinationOperation = CoordinationOperation> = ExecutionMutation & {
  planId: string;
  operation: Operation;
};

/** see docs/specs/architecture/store-authority.md
 * §3 one resolved plan operation: the validated envelope plus the address the
 * pure reference gate already authorized. Resolving the reference BEFORE the
 * store is opened preserves the precedence of `readExecutionPlan`: a malformed
 * or caller-mismatched reference is refused by itself, never by — or after — an
 * authority-state or store-open failure.
 */
type ResolvedPlanOperation<Operation extends CoordinationOperation> = {
  call: ExecutionPlanRequest<Operation>;
  read: ResolvedPlanRead;
};

function resolvePlanOperationRequest<Operation extends CoordinationOperation>(
  caller: ExecutionCaller,
  request: ExecutionPlanRequest<Operation>,
  kind: string,
): ResolvedPlanOperation<Operation> {
  if (!isPlainObject(request)) throw invalidPlanInput("Invalid plan operation: a request object is required; inspect the operation contract with mstar schema.");
  if (!isNonEmptyString(caller?.sessionId)) {
    throw invalidPlanInput("Invalid execution caller: a non-empty session identity is required; inspect the workflow with mstar status validate.");
  }
  const operationId = assertOperationId(request.operationId);
  const planId = request.planId;
  if (!isNonEmptyString(planId)) throw invalidPlanInput("Invalid plan operation: the non-empty plan id is required; inspect plan rows with mstar plan status.");
  assertPlanOperationAdmissible(kind);
  const read = resolvePlanRead(caller, request.session, planId);
  return { call: { ...request, operationId, planId }, read };
}

/** see docs/specs/architecture/store-authority.md - The caller-input refusal of this module (`coordination.invalid-input`). */
function invalidPlanInput(detail: string, details?: Record<string, unknown>): CoordinationError {
  return new CoordinationError("coordination.invalid-input", detail, details);
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the running-lifecycle admission of a plan operation, read from the
 * witness: a plan's transitions belong to a lifecycle that is still executing,
 * so a paused, failed, stopped or completed workflow refuses them. The row, its
 * revisions and the operation ledger are untouched by the refusal.
 */
function assertRunningWorkflow(witness: ExecutionPlanWitness): void {
  const status = witness.view.workflow.status;
  if (status !== "running") {
    throw new CoordinationError(
      "coordination.workflow-not-running",
      "The workflow is not running; plan operations require a running lifecycle. Inspect it with mstar status validate.",
      { workflow_id: witness.workflowId, plan_id: witness.planId, status },
    );
  }
}

/** see docs/specs/architecture/store-authority.md
 * §3.1/§4.2 the request fingerprint of one plan operation: the operation kind,
 * the addressed plan, the caller identity the receipt is bound to and E01's
 * PUBLISHED semantic selection for that kind (`PLAN_OPERATION_SEMANTICS`) —
 * never the transport freshness (`expected` token, `session` reference,
 * `operationId`) the caller happened to present. A repeat after a lost response
 * is the same intent even when the caller re-read the row and re-presented a
 * fresh token (design R6/R7), so the fingerprint must not move with it; reusing
 * an operation id for a different business payload still refuses
 * `execution.operation-conflict` instead of replaying a foreign receipt (A13),
 * and another actor cannot replay this one.
 */
function planOperationRequestHash(
  caller: ExecutionCaller,
  read: { workflowId: string; planId: string },
  operation: CoordinationOperation,
): string {
  return semanticRequestHash({
    operation: operation.kind,
    address: { workflow_id: read.workflowId, plan_id: read.planId },
    caller,
    intent: selectSemanticFields({ planId: read.planId, operation }, PLAN_OPERATION_SEMANTICS[operation.kind]),
  });
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the sidecar of one plan-frame result: what this call did with the intent,
 * the record it addressed and the commit boundary the caller can rely on — the
 * same object shape a refusal carries under `error.details.recoveryFacts`, so a
 * consumer reads one contract on both paths.
 */
function planRecovery(input: {
  witness: ExecutionPlanWitness;
  kind: string;
  outcome: "applied" | "already-satisfied";
  commitState: RecoveryDetails["commitState"];
  resolvedFrom: readonly ResolutionSource[];
  warnings?: RecoveryDetails["warnings"];
}): RecoveryDetails {
  return {
    outcome: input.outcome,
    target: { workflowId: input.witness.workflowId, planId: input.witness.planId },
    applied: input.outcome === "applied" ? [`${input.kind} on plan ${input.witness.planId}`] : [],
    unresolved: [],
    resolvedFrom: [...input.resolvedFrom],
    warnings: [...(input.warnings ?? [])],
    commitState: input.commitState,
  };
}

/** see docs/specs/architecture/store-authority.md
 * §4.1/§4.2 (A11) the refusal of one plan operation whose token is no longer the
 * addressed row's CAS. Unlike a workflow header — whose revision moves when any
 * child changes — a plan row's revision moves only when THAT row changes, so a
 * mismatch here is a relevant change to the very record this operation writes:
 * the requested effect is withheld, and the typed cause names the row, the
 * revisions and the current token that replaces the caller's.
 */
function stalePlanRowRefusal(
  witness: ExecutionPlanWitness,
  freshness: TokenFreshness,
  kind: string,
): ExecutionError {
  const problem: RecoveryProblem = {
    component: "plan-row",
    path: "expected",
    code: "execution.stale-token",
    sourcesTried: [
      `execution_plans(${witness.workflowId}, ${witness.planId}) as this transaction reads it`,
      "the caller's comparison token for that row",
    ],
    currentFacts: [
      `plan ${witness.planId} of workflow ${witness.workflowId} is at revision ${freshness.currentRevision} ` +
        `(status ${String(witness.view.plan.status ?? "none")})`,
      `the supplied token carries revision ${freshness.readRevision}`,
    ],
    needed:
      `re-read plan ${witness.planId} and retry the ${kind} operation with the token that read returns \u2014 the row's ` +
      `current token is ${witness.token}`,
    withheldEffect:
      `the ${kind} operation and its whole transaction: the row, its coordination block and every revision are exactly ` +
      `as they were`,
    availableWork: [
      `read plan ${witness.planId} and the workflow state`,
      `retry the ${kind} operation against the token of that read`,
      "operations on other rows and other workflows continue",
    ],
  };
  return new ExecutionError(
    "execution.stale-token",
    `the token carries revision ${freshness.readRevision}; plan ${witness.planId} of workflow ${witness.workflowId} is at ` +
      `revision ${freshness.currentRevision}. This is a relevant change to the addressed row: re-read it and retry.`,
    {
      component: problem.component,
      path: problem.path,
      workflow_id: witness.workflowId,
      plan_id: witness.planId,
      current_revision: freshness.currentRevision,
      presented_revision: freshness.readRevision,
      current_token: witness.token,
      sources_tried: problem.sourcesTried,
      current_facts: problem.currentFacts,
      available_work: problem.availableWork,
      recoveryFacts: unresolvedRecovery({
        target: { workflowId: witness.workflowId, planId: witness.planId },
        unresolved: [problem],
        resolvedFrom: [{ path: "planId", source: "intent.explicit" }],
      }),
    },
  );
}

/** see docs/specs/architecture/store-authority.md - §2.2 one view's stored coordination block, minus the revision that lives in the row column. */
function storedCoordinationOf(view: ExecutionPlanView): Record<string, unknown> {
  const stored: Record<string, unknown> = { ...(view.coordination ?? {}) };
  delete stored.revision;
  return stored;
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the sidecar every accepted plan operation returns, naming the transaction
 * boundary the caller can rely on.
 */
function appliedRecovery(
  witness: ExecutionPlanWitness,
  kind: string,
  warnings?: RecoveryDetails["warnings"],
): RecoveryDetails {
  return planRecovery({
    witness,
    kind,
    outcome: "applied",
    commitState: "committed",
    resolvedFrom: [{ path: "planId", source: "intent.explicit" }],
    warnings,
  });
}

/** see docs/specs/architecture/store-authority.md
 * §2.2/§3 write the addressed plan's coordination block back in ONE statement
 * that also carries the row's state and advances the plan row's revision — the
 * plan token this operation spends its own on. The block is validated by the
 * SHARED stored-shape rules first, so no verb can persist a shape its own
 * validator refuses.
 */
function writeCoordinationBlock(
  tx: ExecutionTransaction,
  witness: ExecutionPlanWitness,
  input: { block: Record<string, unknown>; state?: Record<string, unknown>; what: string },
): void {
  const route = rowValidationRoute(witnessSnapshot(witness), witness.view.plan as unknown as PlanRow);
  assertViolationFree(
    storedCoordinationViolations(input.block, { revision: witness.revision + 1, route, what: input.what }),
    input.what,
  );
  writePlanCoordinationRow(tx, {
    workflowId: witness.workflowId,
    planId: witness.planId,
    state: input.state ?? (witness.view.plan as unknown as Record<string, unknown>),
    coordination: input.block,
    revision: witness.revision + 1,
  });
}

/** see docs/specs/architecture/store-authority.md
 * §3.1/§4.1 the transaction of ONE accepted plan operation. Inside one
 * `BEGIN IMMEDIATE` transaction: the authority is active, the caller's
 * reference is revalidated against the store's own rows (which also selects the
 * addressed plan), the supplied token's ADDRESS and generation are fenced, a
 * committed receipt is returned for an identical retry whose recorded effect
 * the row still holds, the workflow must still be running, and the supplied
 * token's revision must be the plan's exact CAS. Only then does `run` produce
 * the operation's read, and the transaction's one revision advance has already
 * run: the advance and the receipt are the frame's, so an operation cannot
 * forget either.
 *
 * The caller has already passed the accepted-kind gate and the operation-shape
 * checks; `run` is synchronous for the same reason `withExecutionTransaction`
 * requires it — nothing awaits, launches, reads Git or appends a file between
 * BEGIN and COMMIT.
 */
function withExecutionPlanOperation<T>(
  context: ExecutionContext,
  resolved: ResolvedPlanOperation<CoordinationOperation>,
  requestHash: string,
  preflight: ((witness: ExecutionPlanWitness, tx: ExecutionTransaction) => void) | undefined,
  run: (witness: ExecutionPlanWitness, tx: ExecutionTransaction, at: string) => ExecutionRead<T>,
  alreadySatisfied?: (witness: ExecutionPlanWitness, tx: ExecutionTransaction) => ExecutionRead<T> | undefined,
): Promise<ExecutionReceipt<T>> {
  const { call: request, read } = resolved;
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; a plan operation requires an active authority.`,
    );
    const witness = readExecutionPlanWitness(tx, read);
    // see docs/specs/architecture/store-authority.md - §4.1/§4.2 (R6/A09) a committed receipt is served BEFORE any external proof
    // or evidence hash: an identical retry returns the RECORDED receipt verbatim
    // — never re-derived, never with a rewritten timestamp — so a cleaned-up
    // checkout, a moved HEAD or an edited report cannot turn a success into a
    // failure. The caller's own semantic hash is the whole admission here; a
    // reused operation id with a different payload still refuses inside the
    // lookup.
    const replay = readPlanOperationReplay<T>(tx, {
      operationId: request.operationId,
      requestHash,
      workflowId: witness.workflowId,
      planId: witness.planId,
    });
    if (replay !== null) return replay;
    const freshness = resolveTokenFreshness(
      request.expected,
      {
        kind: "plan",
        storeId: tx.storeId,
        epoch: tx.epoch,
        key: [witness.workflowId, witness.planId],
        revision: witness.revision,
      },
      { target: { workflowId: witness.workflowId, planId: witness.planId } },
    );
    assertRunningWorkflow(witness);
    if (!freshness.current) throw stalePlanRowRefusal(witness, freshness, request.operation.kind);
    assertNoPendingCompositeReservation(tx, {
      workflowId: witness.workflowId,
      planId: witness.planId,
      operationId: request.operationId,
    });
    // see docs/specs/architecture/store-authority.md - §4.1 the verb's own preflight — prepare's admission and actual-checkout
    // validation, completion's captured-witness comparison — runs HERE, after the
    // witness, the receipt conflict, the freshness and the running-lifecycle
    // admission and BEFORE the equality decision and any shared revision or body
    // write. A served replay returns above and never reaches it, so a retry does
    // not re-run Git or re-hash evidence.
    preflight?.(witness, tx);
    if (request.operation.kind !== "prepare") {
      const pin = readExecutionSealedInput(tx, witness.workflowId, witness.planId).pin;
      if (pin !== null) assertExecutionInputPin(planCheckoutRoot(context, witness.view.plan as PlanRow), pin);
    }
    // see docs/specs/architecture/store-authority.md - §4.1 an operation whose requested state the row ALREADY holds is decided
    // HERE — after admission, receipt conflict and freshness, but BEFORE the
    // shared revision advance and before the body: nothing about the plan row,
    // the workflow header or the store revision moves for it. Its accepted
    // operation still records its own receipt (that bookkeeping is what makes a
    // later identical retry a replay), and the result carries the
    // `already-satisfied` recovery rather than `applied`.
    const satisfied = alreadySatisfied?.(witness, tx);
    if (satisfied !== undefined) {
      const { operationRecovery, ...receipt } = satisfied;
      const recovery = operationRecovery ?? planRecovery({
        witness,
        kind: request.operation.kind,
        outcome: "already-satisfied",
        commitState: "none",
        resolvedFrom: [{ path: "planId", source: "intent.explicit" }],
      });
      writePlanOperationReceipt(tx, {
        operationId: request.operationId,
        requestHash,
        workflowId: witness.workflowId,
        planId: witness.planId,
        receipt: { ...receipt, operationRecovery: recovery },
        now: new Date().toISOString(),
      });
      return { ...receipt, operationId: request.operationId, replayed: false, recovery };
    }
    const at = new Date().toISOString();
    // see docs/specs/architecture/store-authority.md - §3.1 the ONE revision advance of this accepted multi-domain transaction
    // runs BEFORE the body: a composed mutation (the residual verbs' issue work)
    // joins the shared advance instead of bumping the counter again, so the body
    // must be able to read the revision this transaction commits at.
    advancePlanOperationRevisions(tx, { workflowId: witness.workflowId, now: at });
    const { operationRecovery, ...receipt } = run(witness, tx, at);
    const recovery = operationRecovery ?? appliedRecovery(witness, request.operation.kind);
    writePlanOperationReceipt(tx, {
      operationId: request.operationId,
      requestHash,
      workflowId: witness.workflowId,
      planId: witness.planId,
      receipt: { ...receipt, operationRecovery: recovery },
      now: at,
    });
    return { ...receipt, operationId: request.operationId, replayed: false, recovery };
  });
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §3 `prepare` — ordinary revisable execution configuration
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md - Fully defaulted ordinary configuration accepted by coordinator prepare. */
type PreparedInputs = {
  config: Required<Pick<PlanPrepareConfig, "acceptanceGate" | "findingsCleanup">> & PlanPrepareConfig;
  findingsCleanupSupplied: boolean;
  /** see packages/engine/src/kernel/coordination-primitives.ts (PlanPrepareConfig) - the cleanup keep-claim membership edit this `prepare` asks for, when it asks for one. */
  protection?: { add?: string; remove?: string };
};

/**
 * The branch one `prepare` claim names. The Assignment's documented forms are a
 * plain branch name and `create <branch> from <base>`; the second is a CLAIM,
 * never a branch, so it is resolved to its branch here — the recorded
 * `metadata.working_branch` (and therefore every `source_branch` derived from
 * it) is a real ref. Any other multi-word value is refused instead of being
 * stored as the scope. The create-form grammar is the engine's single one
 * (`dispatch.ts`), read at the VALUE level: a claim is not a document, so the
 * front matter scope the Assignment reader applies cannot apply here.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function branchOfClaim(value: string): string {
  if (/[\r\n]/.test(value)) {
    throw invalidPlanInput(
      "Invalid prepare workingBranch: the claim must be a single line \u2014 a branch name or \"create <branch> from <base>\"; recovery: mstar plan prepare.",
      { field: "workingBranch", value },
    );
  }
  const parsed = parseWorkingBranchValue(value);
  if (parsed.createForm !== undefined) {
    // see docs/specs/architecture/store-authority.md - The documented create form carries BOTH tokens; an incomplete one names no
    // usable branch and no base, so it is refused rather than half-applied.
    if (parsed.createForm.name !== "" && parsed.createForm.base !== undefined && parsed.createForm.base !== "") {
      return parsed.createForm.name;
    }
  } else if (parsed.workingBranch !== undefined && !/\s/.test(value)) {
    // see docs/specs/architecture/store-authority.md - A branch name never carries whitespace, so whitespace is what distinguishes
    // a claim string from a branch.
    return value;
  }
  throw invalidPlanInput(
    "Invalid prepare workingBranch: record a branch name, or the Assignment's \"create <branch> from <base>\" form; recovery: mstar plan prepare.",
    { field: "workingBranch", value },
  );
}

/** see docs/specs/architecture/store-authority.md
 * Preparation configuration has no Assignment and no plan-body pin. Optional
 * checkout metadata is supplied by the coordinator or inherited from the row;
 * the omitted members keep the safe ordinary defaults.
 */
function readPrepareInputs(call: ExecutionPlanRequest<PrepareOperation>): PreparedInputs {
  const config = call.operation.config ?? {};
  assertExactKeys(
    config as Record<string, unknown>,
    ["worktreePath", "workingBranch", "acceptanceGate", "findingsCleanup", "protectWorktreePath", "unprotectWorktreePath"],
    "prepare config",
  );
  if (config.worktreePath !== undefined && (!isNonEmptyString(config.worktreePath) || !isAbsolute(config.worktreePath))) {
    throw invalidPlanInput("Invalid prepare worktreePath: an absolute path is required; recovery: mstar plan prepare.");
  }
  if (config.workingBranch !== undefined && !isNonEmptyString(config.workingBranch)) {
    throw invalidPlanInput("Invalid prepare workingBranch: a non-empty branch name is required; recovery: mstar plan prepare.");
  }
  if (config.acceptanceGate !== undefined && config.acceptanceGate !== "pm-acceptance") {
    throw invalidPlanInput("The mandatory acceptance gate is retired. Retry mstar plan prepare --workflow <workflow-id> --plan <plan-id>.");
  }
  if (config.findingsCleanup !== undefined && !["zero-residual", "allow-residual"].includes(config.findingsCleanup)) {
    throw invalidPlanInput("Invalid prepare findingsCleanup: choose zero-residual or allow-residual; recovery: mstar plan prepare.");
  }
  const protection = protectionEdit(config);
  const branch = config.workingBranch === undefined ? undefined : branchOfClaim(config.workingBranch);
  return {
    config: {
      ...config,
      ...(branch === undefined ? {} : { workingBranch: branch }),
      acceptanceGate: config.acceptanceGate ?? "pm-acceptance",
      findingsCleanup: config.findingsCleanup ?? "allow-residual",
    },
    findingsCleanupSupplied: config.findingsCleanup !== undefined,
    ...(protection === undefined ? {} : { protection }),
  };
}

/**
 * see docs/specs/architecture/store-authority.md - The cleanup keep-claim
 * membership edit one `prepare` asks for. It is one path per call and it never
 * travels with the scope/gate members: the claim is revisable independently of
 * them, and a `Done` row admits this edit alone. A closed lifecycle admits
 * neither, which is where the cleanup planner's `revisable` claim comes from.
 * see packages/engine/src/domains/workflow/cleanup.ts (CleanupOperationClaims)
 */
function protectionEdit(config: PlanPrepareConfig): { add?: string; remove?: string } | undefined {
  const add = config.protectWorktreePath;
  const remove = config.unprotectWorktreePath;
  if (add === undefined && remove === undefined) return undefined;
  if (add !== undefined && remove !== undefined) {
    throw invalidPlanInput(
      "A prepare protection edit names ONE membership change: reissue it with --protect-worktree-path or --unprotect-worktree-path, never both, then recovery: mstar plan prepare.",
    );
  }
  const value = add ?? remove!;
  if (!isNonEmptyString(value) || !isAbsolute(value)) {
    throw invalidPlanInput(
      "Invalid prepare protection path: an absolute worktree path is required. Retry mstar plan prepare --protect-worktree-path <absolute-path> or --unprotect-worktree-path <absolute-path>.",
    );
  }
  const others = ["worktreePath", "workingBranch", "acceptanceGate", "findingsCleanup"].filter((key) => config[key as keyof PlanPrepareConfig] !== undefined);
  if (others.length > 0) {
    throw invalidPlanInput(
      "A protection edit is its own prepare call: it never travels with --worktree-path, --working-branch, --acceptance-gate or --findings-cleanup. Reissue the protection edit alone, then retry the configuration edit through mstar plan prepare.",
    );
  }
  return add === undefined ? { remove: canonicalTarget(value) } : { add: canonicalTarget(value) };
}

/** see docs/specs/architecture/store-authority.md - Refuse assigning any plan row to the branch attached to the control checkout. */
function assertWorkingBranchIsFeature(context: ExecutionContext, workingBranch: string | undefined): void {
  if (workingBranch === undefined) return;
  const controlRoot = controlHarnessRoot(context);
  let repositoryRoot: string | undefined;
  let controlBranch: string | undefined;
  try {
    repositoryRoot = gitRead(controlRoot, ["rev-parse", "--show-toplevel"]);
    if (repositoryRoot !== undefined) controlBranch = gitRead(repositoryRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  } catch {
    // see docs/specs/architecture/store-authority.md - Bounded Git probe failures are converted below to the actionable refusal.
  }
  if (repositoryRoot === undefined || controlBranch === undefined || controlBranch === "" || controlBranch === "HEAD") {
    throw new CoordinationError(
      "plan.prepare.control-branch-unresolved",
      "Cannot resolve the control checkout branch; a valid Git control checkout is required, then recovery: mstar plan prepare.",
      { harness_root: controlRoot },
    );
  }
  if (workingBranch === controlBranch) {
    throw new CoordinationError(
      "plan.prepare.working-branch-control",
      "The working branch is the control checkout branch; record a feature branch, then recovery: mstar plan prepare.",
      { working_branch: workingBranch, control_branch: controlBranch },
    );
  }
}

/**
 * §3 `prepare` records the ordinary revisable execution configuration — the
 * explicit scope facts, the acceptance gate and the findings-cleanup mode — in
 * one transaction, and freezes that plan's Git-proven inputs. It is OPTIONAL: a
 * row with no prior record completes on the same defaults, so nothing
 * downstream requires a prepare first. A later prepare revises the recorded
 * configuration, including while the row is active; the row's status, progress
 * and completion are never reset.
 *
 * §4.1 the transaction preflight validates the EFFECTIVE scope — the row's
 * recorded worktree/branch with supplied members applied — against actual
 * filesystem and Git before equality or domain writes. Done rows refuse there.
 * An equal valid configuration is `already-satisfied`: plan/header/store
 * revisions do not advance, while its operation receipt is retained with the
 * actual transaction store/epoch so an identical retry can replay it.
 */
export async function prepareExecutionPlan(
  context: ExecutionContext,
  request: ExecutionPlanRequest<PrepareOperation>,
): Promise<ExecutionReceipt<ExecutionPlanView>> {
  const resolved = resolvePlanOperationRequest(context.caller, request, "prepare");
  const operation = resolved.call.operation;
  assertExactKeys(operation as unknown as Record<string, unknown>, ["kind", "config"], "prepare operation");
  const inputs = readPrepareInputs(resolved.call);
  const requestHash = planOperationRequestHash(context.caller, resolved.read, operation);
  const replayed = await readPlanOperationReplayBeforeProof<ExecutionPlanView>(context, resolved.read, {
    operationId: resolved.call.operationId,
    requestHash,
  });
  if (replayed !== null) return replayed;
  if (inputs.protection !== undefined) {
    const protection = inputs.protection;
    return await withExecutionPlanOperation<ExecutionPlanView>(
      context,
      resolved,
      requestHash,
      undefined,
      (witness, tx) => writeProtectivePath(resolved.read, protection, witness, tx),
      (witness, tx) => protectivePathAlreadySatisfied(witness, protection, tx),
    );
  }
  return await withExecutionPlanOperation<ExecutionPlanView>(
    context,
    resolved,
    requestHash,
    (witness) => {
      assertPrepareAdmission({ planId: witness.planId, row: witness.view.plan as PlanRow });
      const effective = effectiveScope(witness.view, inputs.config);
      assertWorkingBranchIsFeature(context, effective.workingBranch);
      if (effective.worktreePath !== undefined) {
        validateSuppliedCheckout(effective.worktreePath, effective.workingBranch, witness.planId);
      }
    },
    (witness, tx, at) => writePreparedConfig(context, resolved.read, inputs, witness, tx, at),
    (witness, tx) => {
      const satisfied = alreadyPrepared(context, witness.view, inputs, witness.token, tx, resolved.read);
      if (satisfied === undefined) return undefined;
      const warnings = planCadenceAdvisoryWarnings(context, witness.workflowId, witness.view);
      if (warnings.length === 0) return satisfied;
      return {
        ...satisfied,
        operationRecovery: planRecovery({
          witness,
          kind: "prepare",
          outcome: "already-satisfied",
          commitState: "none",
          resolvedFrom: [{ path: "planId", source: "intent.explicit" }],
          warnings,
        }),
      };
    },
  );
}

function planCadenceAdvisoryWarnings(
  context: ExecutionContext,
  workflowId: string,
  view: ExecutionPlanView,
): RecoveryDetails["warnings"] {
  const rawPlanFile = view.plan.file;
  if (!isNonEmptyString(rawPlanFile)) return [];
  const planFilePath = isAbsolute(rawPlanFile) ? rawPlanFile : join(controlHarnessRoot(context), rawPlanFile);
  const cadence = readPlanVerificationCadence(planFilePath);
  if (cadence !== "sync-checkpoint" && cadence !== "async-sidecar") return [];
  return [{
    code: "verification.cadence-active",
    path: planFilePath,
    message: `Plan declares verification cadence ${cadence}; initialize with mstar verify init --workflow ${workflowId} --plan ${view.plan.id} and inspect with mstar verify status --workflow ${workflowId}.`,
  }];
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the `already-satisfied` verdict of one `prepare`: the row ALREADY records
 * exactly this configuration and its requested checkout, so the frame decides it
 * before its shared revision advance — no row, header or store revision moves,
 * and the result expresses the no-op as `already-satisfied` rather than
 * `applied`. Its envelope is the REAL transaction identity (the same store and
 * epoch the frame commits the no-op receipt in), never a fabricated one.
 * Admission (a `Done` row) and the checkout validation are the caller's
 * preflight's, and both have already run by the time this is consulted.
 */
function alreadyPrepared(
  context: ExecutionContext,
  view: ExecutionPlanView,
  inputs: PreparedInputs,
  token: ExecutionToken,
  tx: ExecutionTransaction,
  read: ResolvedPlanRead,
): ExecutionRead<ExecutionPlanView> | undefined {
  const prior = view.coordination?.prepared;
  if (prior === undefined) return undefined;
  const pin = readExecutionSealedInput(tx, read.workflowId, read.planId).pin;
  if (pin !== null) {
    const checkout = effectiveScope(view, inputs.config).worktreePath ?? context.checkoutRoot ?? controlHarnessRoot(context);
    assertExecutionInputPin(checkout, pin);
  }
  if (prior.qa_gate !== inputs.config.acceptanceGate || (inputs.findingsCleanupSupplied && prior.findings_cleanup !== inputs.config.findingsCleanup)) {
    return undefined;
  }
  const effective = effectiveScope(view, inputs.config);
  const metadata = isPlainObject((view.plan as unknown as Record<string, unknown>).metadata)
    ? ((view.plan as unknown as Record<string, unknown>).metadata as Record<string, unknown>)
    : {};
  const recordedWorktree = isNonEmptyString(metadata.worktree_path) ? canonicalTarget(metadata.worktree_path) : undefined;
  const recordedBranch = isNonEmptyString(metadata.working_branch) ? metadata.working_branch : undefined;
  if (effective.worktreePath !== recordedWorktree || effective.workingBranch !== recordedBranch) return undefined;
  return { data: view, token, storeId: tx.storeId, epoch: tx.epoch };
}

/** see docs/specs/architecture/store-authority.md
 * The scope one `prepare` actually asks for: the row's recorded worktree/branch
 * with the supplied members applied. Omitted members fall back to the row, so
 * `workingBranch`-only and `worktreePath`-only edits are validated against the
 * same pair they commit.
 */
function effectiveScope(
  view: ExecutionPlanView,
  config: PlanPrepareConfig,
): { worktreePath: string | undefined; workingBranch: string | undefined } {
  const metadata = isPlainObject((view.plan as unknown as Record<string, unknown>).metadata)
    ? ((view.plan as unknown as Record<string, unknown>).metadata as Record<string, unknown>)
    : {};
  const recordedWorktree = isNonEmptyString(metadata.worktree_path) ? canonicalTarget(metadata.worktree_path) : undefined;
  const recordedBranch = isNonEmptyString(metadata.working_branch) ? metadata.working_branch : undefined;
  return {
    worktreePath: config.worktreePath === undefined ? recordedWorktree : canonicalTarget(config.worktreePath),
    workingBranch: config.workingBranch ?? recordedBranch,
  };
}

/** see docs/specs/architecture/store-authority.md - The writing half of `prepare`, once the preflight admitted it. */
function writePreparedConfig(
  context: ExecutionContext,
  read: ResolvedPlanRead,
  inputs: PreparedInputs,
  witness: ExecutionPlanWitness,
  tx: ExecutionTransaction,
  at: string,
): ExecutionRead<ExecutionPlanView> {
  const { planId, workflowId } = read;
  const plan = witness.view.plan as PlanRow;
  const storedMetadata = isPlainObject(plan.metadata) ? plan.metadata : {};
  const nextWorktree = inputs.config.worktreePath === undefined
    ? (isNonEmptyString(storedMetadata.worktree_path) ? canonicalTarget(storedMetadata.worktree_path) : undefined)
    : canonicalTarget(inputs.config.worktreePath);
  const nextBranch = inputs.config.workingBranch ??
    (isNonEmptyString(storedMetadata.working_branch) ? storedMetadata.working_branch : undefined);
  const pin = freezePlanInputs(context, planId, plan, nextWorktree);
  const metadata: Record<string, unknown> = { ...storedMetadata };
  if (nextWorktree !== undefined) metadata.worktree_path = nextWorktree;
  if (nextBranch !== undefined) metadata.working_branch = nextBranch;
  const prepared: PreparedCoordination = {
    qa_gate: inputs.config.acceptanceGate,
    findings_cleanup: inputs.findingsCleanupSupplied ? inputs.config.findingsCleanup : witness.view.coordination?.prepared?.findings_cleanup ?? inputs.config.findingsCleanup,
    prepared_by: witness.session.sessionId,
    prepared_at: at,
  };
  writeExecutionInputPin(tx, { workflowId, planId, pin });
  writeCoordinationBlock(tx, witness, {
    block: { ...storedCoordinationOf(witness.view), prepared },
    state: { ...(witness.view.plan as Record<string, unknown>), metadata },
    what: `plan ${planId} coordination`,
  });
  const committed = readExecutionPlanWitness(tx, read);
  const warnings = planCadenceAdvisoryWarnings(context, workflowId, committed.view);
  return {
    data: committed.view,
    token: committed.token,
    storeId: tx.storeId,
    epoch: tx.epoch,
    ...(warnings.length === 0 ? {} : { operationRecovery: appliedRecovery(witness, "prepare", warnings) }),
  };
}

/** see docs/specs/architecture/store-authority.md - The recorded keep-claims of one row, as stored. */
function protectivePathEntries(stored: Record<string, unknown>): string[] {
  const raw = stored.cleanup_protective_worktree_paths;
  return Array.isArray(raw) ? raw.filter((entry): entry is string => isNonEmptyString(entry)) : [];
}

/** see docs/specs/architecture/store-authority.md
 * The writing half of a protection-only `prepare`, once the frame admitted it.
 * It edits the cleanup keep-claim membership in the row's OWN metadata and
 * nothing else — no prepared block, no Git pin, no scope member — so the claim
 * stays revisable independently of the recorded configuration and today's
 * checkout state. This is the supported clear path the cleanup refusal names.
 */
function writeProtectivePath(
  read: ResolvedPlanRead,
  protection: { add?: string; remove?: string },
  witness: ExecutionPlanWitness,
  tx: ExecutionTransaction,
): ExecutionRead<ExecutionPlanView> {
  const stored = isPlainObject((witness.view.plan as unknown as Record<string, unknown>).metadata)
    ? ((witness.view.plan as unknown as Record<string, unknown>).metadata as Record<string, unknown>)
    : {};
  const target = (protection.add ?? protection.remove) as string;
  const current = protectivePathEntries(stored);
  const next = protection.add === undefined
    ? current.filter((entry) => canonicalTarget(entry) !== target)
    : [...current, target];
  const metadata: Record<string, unknown> = { ...stored };
  if (next.length === 0) delete metadata.cleanup_protective_worktree_paths;
  else metadata.cleanup_protective_worktree_paths = next;
  writeCoordinationBlock(tx, witness, {
    block: storedCoordinationOf(witness.view),
    state: { ...(witness.view.plan as Record<string, unknown>), metadata },
    what: `plan ${read.planId} cleanup protection`,
  });
  const committed = readExecutionPlanWitness(tx, read);
  return { data: committed.view, token: committed.token, storeId: tx.storeId, epoch: tx.epoch };
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 the `already-satisfied` verdict of one protection-only `prepare`: the row
 * already holds the membership it asks for, so no revision moves and the result
 * says so. A repeat of the same clear is therefore a no-op, not a second write.
 */
function protectivePathAlreadySatisfied(
  witness: ExecutionPlanWitness,
  protection: { add?: string; remove?: string },
  tx: ExecutionTransaction,
): ExecutionRead<ExecutionPlanView> | undefined {
  const stored = isPlainObject((witness.view.plan as unknown as Record<string, unknown>).metadata)
    ? ((witness.view.plan as unknown as Record<string, unknown>).metadata as Record<string, unknown>)
    : {};
  const target = (protection.add ?? protection.remove) as string;
  const holds = protectivePathEntries(stored).some((entry) => canonicalTarget(entry) === target);
  if (protection.add !== undefined ? !holds : holds) return undefined;
  return { data: witness.view, token: witness.token, storeId: tx.storeId, epoch: tx.epoch };
}

/** see docs/specs/architecture/store-authority.md
 * §4.1 validate the checkout and branch a `prepare` actually ASKS FOR, against
 * the filesystem and Git: the worktree must be a readable Git worktree, must
 * carry no unfinished Git operation and no uncommitted change, and — when a
 * branch is supplied — must be ON that branch. The stored metadata is then a
 * fact about a real checkout rather than a caller's string.
 */
function validateSuppliedCheckout(worktreePath: string, workingBranch: string | undefined, planId: string): void {
  const repository = canonicalTarget(worktreePath);
  const head = gitRead(repository, ["rev-parse", "HEAD"]);
  if (head === undefined) {
    throw new CoordinationError(
      "coordination.not-in-git",
      "Prepare requires the supplied worktreePath to be a readable Git worktree; inspect it with mstar worktree verify.",
      { plan_id: planId, worktree_path: worktreePath },
    );
  }
  const dirty = gitRead(repository, ["status", "--porcelain"]);
  if (dirty === undefined) {
    throw new CoordinationError(
      "coordination.not-in-git",
      "Prepare cannot read the Git state of the supplied worktreePath; inspect it with mstar worktree verify.",
      { plan_id: planId, worktree_path: worktreePath },
    );
  }
  if (dirty.length > 0) {
    throw gitProof(`prepare requires a clean supplied worktree \u2014 ${worktreePath} has uncommitted changes`, {
      plan_id: planId,
      worktree_path: worktreePath,
      head,
    });
  }
  if (workingBranch === undefined) return;
  const branch = gitRead(repository, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== workingBranch) {
    throw gitProof(
      `prepare requires the supplied worktreePath ${worktreePath} to be on the supplied workingBranch ${workingBranch} \u2014 got ` +
        `${branch || "a detached HEAD"}`,
      { plan_id: planId, expected: workingBranch, actual: branch },
    );
  }
  if (gitRead(repository, ["rev-parse", `refs/heads/${workingBranch}`]) === undefined) {
    throw gitProof(`prepare requires refs/heads/${workingBranch} to exist in ${worktreePath}`, {
      plan_id: planId,
      working_branch: workingBranch,
      worktree_path: worktreePath,
    });
  }
}

/** see docs/specs/architecture/store-authority.md
 * §3 the ordinary execution configuration one plan completes on: its own
 * recorded configuration, or the safe defaults for a row that was never
 * prepared. Prepare is optional and defaults apply, so no completion requires a
 * prior prepare record.
 */
function effectivePrepareConfig(view: ExecutionPlanView): PreparedCoordination {
  return view.coordination?.prepared ?? {
    qa_gate: "pm-acceptance",
    findings_cleanup: "allow-residual",
    prepared_by: "",
    prepared_at: "",
  };
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §3 `progress` — the row's status, summary, evidence and track branches
 * ------------------------------------------------------------------------ */

/**
 * §3 `progress` on the DB authority: the workflow's coordinator moves the
 * addressed row's status, summary and reported branches against the plan token
 * it read. There is no plan session and no holder proof: the coordinator
 * binding and the row CAS are the whole admission. The shared rules decide the
 * status transition and the track-branch scope, so the DB route refuses exactly
 * what the file route refuses, and no progress copies a newer catalog title,
 * path or reference into the plan's sealed input.
 */
export async function progressExecutionPlan(
  context: ExecutionContext,
  request: ExecutionPlanRequest<ProgressOperation>,
): Promise<ExecutionReceipt<ExecutionPlanView>> {
  const resolved = resolvePlanOperationRequest(context.caller, request, "progress");
  const operation = resolved.call.operation;
  assertExactKeys(operation as unknown as Record<string, unknown>, ["kind", "progress"], "progress operation");
  const rawProgress: unknown = operation.progress;
  const progress = isPlainObject(rawProgress) && rawProgress.evidence_paths === undefined
    ? ({ ...rawProgress, evidence_paths: [] } as unknown as typeof operation.progress)
    : (rawProgress as typeof operation.progress);
  assertViolationFree(validatePlanProgress(progress), "progress");
  const requestHash = planOperationRequestHash(context.caller, resolved.read, operation);
  const { planId } = resolved.read;
  // see docs/specs/architecture/store-authority.md - §D the areas a plan's own evidence may live in: derived from the harness
  // root this store lives in, never from a caller-supplied path.
  const planAreas = planAreaRoots(controlHarnessRoot(context), planId);
  return withExecutionPlanOperation<ExecutionPlanView>(context, resolved, requestHash, undefined, (witness, tx) => {
    const state = witness.view.plan as Record<string, unknown>;
    const plan = state as PlanRow;
    requireProgressStatus(plan, progress.status, planId);
    if (progress.track_branches !== undefined) {
      assertTrackBranches(
        {
          planId,
          branch: witness.view.workflow.branch,
          plans: [plan, ...witness.siblings.map((sibling) => sibling.plan as PlanRow)],
        },
        progress.track_branches,
      );
    }
    const evidencePaths = progress.evidence_paths ?? [];
    assertEvidenceInsidePlanArea(
      planAreas,
      evidencePaths.map((path, index) => ({ field: `progress.evidence_paths[${index}]`, path })),
    );

    const metadata = { ...(isPlainObject(plan.metadata) ? plan.metadata : {}) };
    const nextMetadata =
      progress.track_branches !== undefined ? { ...metadata, track_branches: [...progress.track_branches] } : metadata;
    const nextState: Record<string, unknown> = { ...state, status: progress.status };
    if (nextMetadata !== plan.metadata) nextState.metadata = nextMetadata;
    writeCoordinationBlock(tx, witness, {
      block: {
        ...storedCoordinationOf(witness.view),
        progress: {
          status: progress.status,
          summary: progress.summary,
          evidence_paths: [...evidencePaths],
          ...(progress.track_branches !== undefined ? { track_branches: [...progress.track_branches] } : {}),
        },
      },
      state: nextState,
      what: `plan ${planId} coordination`,
    });
    const committed = readExecutionPlanWitness(tx, resolved.read);
    return { data: committed.view, token: committed.token, storeId: tx.storeId, epoch: tx.epoch };
  });
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §3 `residual-add` / `residual-close` — the issue authority inside this
 * transaction
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md
 * §3.1 the plan-revision advance of one accepted plan operation whose body does
 * not otherwise write the addressed row. The plan row's revision IS the plan
 * CAS, so an operation with domain work in another authority (the residual
 * verbs' issue work) advances it exactly once, in this transaction, before the
 * receipt's read.
 */
function advancePlanRowRevision(tx: ExecutionTransaction, witness: ExecutionPlanWitness): void {
  writePlanCoordinationRow(tx, {
    workflowId: witness.workflowId,
    planId: witness.planId,
    state: witness.view.plan as unknown as Record<string, unknown>,
    coordination: storedCoordinationOf(witness.view),
    revision: witness.revision + 1,
  });
}

/** see docs/specs/architecture/store-authority.md
 * The deterministic issue operation ids of one residual mutation: one logical
 * mutation per session / plan / key, so an explicit retry converges on the same
 * issue rows instead of duplicating them. The shape is the file route's
 * (`coordination.ts`), because both routes journal into the SAME
 * `store_operations` ledger of the same store.
 */
function residualCaptureOperationId(sessionId: string, planId: string, occurrenceKey: string): string {
  return `residual-add:${sessionId}:${planId}:${occurrenceKey}`;
}

function residualLinkOperationId(sessionId: string, planId: string, occurrenceKey: string): string {
  return `residual-add-link:${sessionId}:${planId}:${occurrenceKey}`;
}

function residualCloseOperationId(sessionId: string, planId: string, issueId: string): string {
  return `residual-close:${sessionId}:${planId}:${issueId}`;
}

/** Derive plan-owned fields and report every independently invalid entry before writing. */
export function deriveResidualEntries(entries: readonly unknown[]): CaptureInput[] {
  const derived: CaptureInput[] = [];
  const problems: Array<{ path: string; code: string; message: string; causes?: unknown[] }> = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!isPlainObject(entry)) {
      problems.push({ path: `entries[${index}]`, code: "coordination.invalid-input", message: "expected an issue observation object" });
      continue;
    }
    const input = { ...entry } as CaptureInput;
    try {
      parseIssuePayload("CaptureInput", input);
      derived.push(input);
    } catch (error) {
      if (!(error instanceof IssueError)) throw error;
      const path = `entries[${index}]`;
      const causes = Array.isArray(error.details.errors)
        ? error.details.errors.flatMap((entryError) =>
            isPlainObject(entryError) && typeof entryError.path === "string"
              ? [{ path: entryError.path === "" ? path : `${path}.${entryError.path}`, code: error.code, message: String(entryError.message ?? "") }]
              : [],
          )
        : undefined;
      problems.push({ path, code: error.code, message: error.message, ...(causes === undefined ? {} : { causes }) });
    }
  }
  if (problems.length > 0) {
    throw new CoordinationError(
      "coordination.invalid-input",
      "Invalid residual-add entries; correct each reported problem, then recovery: mstar plan issue-add.",
      { problems },
    );
  }
  return derived;
}

async function collaborationTarget(context: ExecutionContext): Promise<CollaborationStamp> {
  if (resolveCollaborationLocation(context).mode === "remote") {
    const authority = await readRemoteCacheAuthority(context);
    return { repoKey: authority.repoKey, mode: "remote", storeId: authority.storeId, epoch: authority.epoch };
  }
  const handle = await openCollaborationStore(context, "write");
  try {
    return {
      repoKey: handle.authority.repoKey,
      mode: handle.authority.mode,
      storeId: handle.authority.storeId,
      epoch: handle.authority.epoch,
    };
  } finally {
    handle.close();
  }
}

type ResidualComposite = {
  kind: "residual-add" | "residual-close";
  actor: string;
  freeze(witness: ExecutionPlanWitness): string;
  apply(handle: CollaborationStoreHandle): string;
  remote?(context: StoreContext, intent: CompositeIntent): Promise<RemoteIntent | readonly RemoteIntent[]>;
  remoteIds?(intent: CompositeIntent): readonly string[];
};

function residualPartialRefusal(input: {
  intent: CompositeIntent;
  kind: ResidualComposite["kind"];
  witness: ExecutionPlanWitness;
  reservedRevision: number;
  cause: string;
  receipt: CollaborationEffectReceipt;
}): ExecutionError {
  const verb = input.kind === "residual-add" ? "mstar plan issue-add" : "mstar plan issue-close";
  return new ExecutionError(
    "collaboration.operation-partial",
    `The collaboration effect of operation ${JSON.stringify(input.intent.key.operationId)} is committed ` +
      `(collaboration revision ${input.receipt.collaborationRevision}), but its execution finalization is withheld: ` +
      `${input.cause}. Do not re-run a different operation id. Re-read the plan row and reissue ${verb} with the same ` +
      `--operation id and the same payload; the reservation refreshes and the recorded effect replays, so only the ` +
      `execution delta is committed.`,
    {
      operation_id: input.intent.key.operationId,
      phase: "collaboration-confirmed",
      confirmed_components: [`collaboration:${input.kind}`, `collaboration_revision:${input.receipt.collaborationRevision}`],
      cause: input.cause,
      workflow_id: input.witness.workflowId,
      plan_id: input.witness.planId,
      reserved_revision: input.reservedRevision,
      current_revision: input.witness.revision,
      recovery:
        `Re-read this plan row with mstar plan status --workflow ${input.witness.workflowId} --plan ${input.witness.planId}, ` +
        `then reissue ${verb} with the same --operation id and payload. The committed collaboration effect is never ` +
        `re-applied, no second issue is allocated, and the reservation refresh is recorded.`,
    },
  );
}

async function runResidualComposite(
  context: ExecutionContext,
  resolved: ResolvedPlanOperation<ResidualAddOperation | ResidualCloseOperation>,
  requestHash: string,
  composite: ResidualComposite,
): Promise<ExecutionReceipt<ExecutionPlanView>> {
  const operationId = resolved.call.operationId;
  const keyOf = (storeId: string, epoch: number): CompositeKey => ({
    executionStoreId: storeId,
    executionEpoch: epoch,
    operationId,
  });
  const replayWithRepair = async (receipt: ExecutionReceipt<ExecutionPlanView>): Promise<ExecutionReceipt<ExecutionPlanView>> => {
    const outstanding = await repairCompositeAcknowledgement(context, keyOf(receipt.storeId, receipt.epoch));
    return noteOutstandingAcknowledgement(receipt, outstanding);
  };

  const preflight = await readPlanOperationReplayBeforeProof<ExecutionPlanView>(context, resolved.read, {
    operationId,
    requestHash,
  });
  if (preflight !== null) return replayWithRepair(preflight);

  const target = await collaborationTarget(context);
  const prepared = await withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; a residual plan operation requires an active authority.`,
    );
    const witness = readExecutionPlanWitness(tx, resolved.read);
    const replay = readPlanOperationReplay<ExecutionPlanView>(tx, {
      operationId,
      requestHash,
      workflowId: witness.workflowId,
      planId: witness.planId,
    });
    if (replay !== null) return { kind: "replay" as const, receipt: replay };
    const freshness = resolveTokenFreshness(
      resolved.call.expected,
      {
        kind: "plan",
        storeId: tx.storeId,
        epoch: tx.epoch,
        key: [witness.workflowId, witness.planId],
        revision: witness.revision,
      },
      { target: { workflowId: witness.workflowId, planId: witness.planId } },
    );
    const key = keyOf(tx.storeId, tx.epoch);
    const resuming = hasPreparedCompositeIntent(tx, key);
    if (!resuming) assertRunningWorkflow(witness);
    if (!freshness.current) throw stalePlanRowRefusal(witness, freshness, composite.kind);
    const pin = readExecutionSealedInput(tx, witness.workflowId, witness.planId).pin;
    let pinProof: { root: string; pin: GitInputPin } | null = null;
    if (pin !== null) {
      const root = planCheckoutRoot(context, witness.view.plan as PlanRow);
      if (resuming) pinProof = { root, pin };
      else assertExecutionInputPin(root, pin);
    }
    const intent: CompositeIntent = {
      key,
      kind: composite.kind,
      requestHash,
      target,
      scope: { workflowId: witness.workflowId, planId: witness.planId },
      actor: composite.actor,
      expectedExecution: resolved.call.expected ?? witness.token,
      frozenPayload: composite.freeze(witness),
    };
    const reservation = reserveCompositeIntent(tx, intent, { revision: witness.revision });
    return {
      kind: "reserved" as const,
      intent: { ...intent, requestHash: reservation.requestHash },
      reservedRevision: reservation.reservedRevision,
      pinProof,
    };
  });
  if (prepared.kind === "replay") return replayWithRepair(prepared.receipt);
  const pinProof = prepared.pinProof;
  return runCollaborationComposite<ExecutionReceipt<ExecutionPlanView>>(context, prepared.intent, {
    apply: composite.apply,
    ...(pinProof === null ? {} : { verify: () => assertExecutionInputPin(pinProof.root, pinProof.pin) }),
    ...(composite.remote === undefined ? {} : { remote: composite.remote }),
    ...(composite.remoteIds === undefined ? {} : { remoteIds: composite.remoteIds }),
    finalize: (tx, receipt) =>
      finalizeResidualComposite(tx, resolved, prepared.intent, prepared.reservedRevision, requestHash, composite.kind, receipt),
  });
}

function finalizeResidualComposite(
  tx: ExecutionTransaction,
  resolved: ResolvedPlanOperation<ResidualAddOperation | ResidualCloseOperation>,
  intent: CompositeIntent,
  reservedRevision: number,
  requestHash: string,
  kind: ResidualComposite["kind"],
  receipt: CollaborationEffectReceipt,
): ExecutionReceipt<ExecutionPlanView> {
  const witness = readExecutionPlanWitness(tx, resolved.read);
  const cause =
    reservedRevision !== witness.revision
      ? `the plan row moved from the reserved revision ${reservedRevision} to ${witness.revision}`
      : intent.scope.workflowId !== witness.workflowId || intent.scope.planId !== witness.planId
        ? "the admitted plan address is no longer the addressed row's"
        : intent.actor !== issueWriteSeat(witness.session.role)
          ? "the admitted actor no longer holds this row's issue-write seat"
          : null;
  if (cause !== null) throw residualPartialRefusal({ intent, kind, witness, reservedRevision, cause, receipt });
  const at = new Date().toISOString();
  advancePlanOperationRevisions(tx, { workflowId: witness.workflowId, now: at });
  advancePlanRowRevision(tx, witness);
  const committed = readExecutionPlanWitness(tx, resolved.read);
  const recovery = appliedRecovery(witness, kind);
  const read: ExecutionRead<ExecutionPlanView> = {
    data: committed.view,
    token: committed.token,
    storeId: tx.storeId,
    epoch: tx.epoch,
  };
  writePlanOperationReceipt(tx, {
    operationId: intent.key.operationId,
    requestHash,
    workflowId: witness.workflowId,
    planId: witness.planId,
    receipt: { ...read, operationRecovery: recovery },
    now: at,
    allowReservedIntent: true,
  });
  return { ...read, operationId: intent.key.operationId, replayed: false, recovery };
}

/**
 * §3 `residual-add` on the DB authority: the coordinator captures each residual
 * and links it to this plan in ONE collaboration effect, correlated to this
 * admitted execution operation by a durable intent and effect receipt.
 *
 * The issue work is composed, never re-entered: `captureIssueOn` /
 * `linkIssueScopedOn` take the effect transaction's own handle, so there is no
 * nested `BEGIN`. Any refusal anywhere in the loop rolls back every entry and
 * the effect receipt together, and the execution delta is committed only after
 * that effect is durable. The plan row's state is untouched (a residual lives in
 * the issue authority) while its REVISION still advances once, at finalization.
 */
export async function residualAddExecutionPlan(
  context: ExecutionContext,
  request: ExecutionPlanRequest<ResidualAddOperation>,
): Promise<ExecutionReceipt<ExecutionPlanView>> {
  const resolved = resolvePlanOperationRequest(context.caller, request, "residual-add");
  const operation = resolved.call.operation;
  assertExactKeys(operation as unknown as Record<string, unknown>, ["kind", "entries"], "residual-add operation");
  const entries = operation.entries;
  if (!Array.isArray(entries) || entries.length === 0) {
    throw invalidPlanInput("Invalid residual-add request: at least one entry is required; recovery: mstar plan issue-add.");
  }
  const requestHash = planOperationRequestHash(context.caller, resolved.read, operation);
  const actor = issueWriteSeat(context.caller.role);
  let address: { sessionId: string; planId: string } = { sessionId: "", planId: "" };
  let derived: CaptureInput[] = [];
  return runResidualComposite(context, resolved, requestHash, {
    kind: "residual-add",
    actor,
    freeze(witness) {
      derived = deriveResidualEntries(entries);
      address = { sessionId: witness.session.sessionId, planId: witness.planId };
      return serializeExecutionValue({ entries: derived });
    },
    apply(handle) {
      assertIssueStoreActive(handle.db);
      const { planId, sessionId } = address;
      const composed: ComposedTransactionRevision = {
        entryStoreRevision: entryStoreRevisionOf(handle.db),
        committedStoreRevision: advanceCollaborationRevision(handle),
      };
      const captured: Array<{ issueId: string; occurrenceId?: number | string; revision: number; created: boolean }> = [];
      for (const [entryIndex, input] of derived.entries()) {
        const occurrenceKey = input.occurrenceKey;
        let childOperation: "capture" | "plan-link" = "capture";
        try {
          const capture = captureIssueOn(
            handle.db,
            input,
            { operationId: residualCaptureOperationId(sessionId, planId, occurrenceKey), actor },
            composed,
          );
          captured.push({
            issueId: capture.issueId,
            ...(capture.occurrenceId === undefined ? {} : { occurrenceId: capture.occurrenceId }),
            revision: capture.revision,
            created: capture.created,
          });
          childOperation = "plan-link";
          linkIssueScopedOn(
            handle.db,
            capture.issueId,
            { kind: "plan", target: planId },
            { operationId: residualLinkOperationId(sessionId, planId, occurrenceKey), actor, expectedRevision: capture.revision },
            composed,
          );
        } catch (error) {
          if (!(error instanceof IssueError) || error.code !== "store.operation-conflict") throw error;
          const contextual = new IssueError(
            error.code,
            `residual-add entry ${entryIndex} ${childOperation} child operation conflicts: ${error.message}`,
          );
          contextual.details = {
            entryIndex,
            entryPath: `entries[${entryIndex}].occurrenceKey`,
            childOperation,
            childOperationIdOrigin: "session + plan + entry occurrenceKey",
            causeCode: error.code,
            correction: "Give each observation within this session and plan a distinct occurrenceKey; the child operation id derives from session + plan + occurrenceKey, so changing only the outer operationId repeats the conflict.",
          };
          throw contextual;
        }
      }
      return serializeExecutionValue({ planId, issues: captured });
    },
    async remote(context, intent) {
      const at = new Date().toISOString();
      const planId = address.planId;
      const intents: RemoteIntent[] = [];
      try {
        for (const [index, input] of derived.entries()) {
          const operationId = remoteCompositeEntryOperationId(intent.key, index);
          const frozen = frozenIntent(
            await prepareRemoteIssueWrite(context, {
              operationId,
              kind: "issue-create",
              executionKey: { ...intent.key, operationId },
              reservation: intent.key,
              next: () => residualGenesisSubject(input, planId, at),
              origin: { verb: "residual-add", request: { planId, input } },
            }),
          );
          intents.push(frozen);
        }
      } catch (error) {
        if (intents.length > 0) throw remoteCompositePreparationPartial(intent, intents, error);
        throw error;
      }
      return intents;
    },
    remoteIds: (intent) => derived.map((_, index) => remoteCompositeEntryOperationId(intent.key, index)),
  });
}

/**
 * §3 `residual-close` on the DB authority: the coordinator closes ONE finding
 * linked to this plan, under the issue revision the caller read, in one
 * collaboration effect correlated to this admitted execution operation. The plan
 * row's own CAS revision advances at finalization, exactly as a residual-add
 * advances it.
 *
 * Two refusals protect the scope and the CAS: an issue that is not linked to
 * THIS plan refuses `issue.scope-refused`, and an `expectedIssueRevision` that
 * is not the issue's current revision refuses `issue.revision-conflict`. Both
 * are decided inside the effect transaction, before any issue row changes, and
 * leave the issue, its history, the plan token and the operation ledger
 * untouched.
 */
export async function residualCloseExecutionPlan(
  context: ExecutionContext,
  request: ExecutionPlanRequest<ResidualCloseOperation>,
): Promise<ExecutionReceipt<ExecutionPlanView>> {
  const resolved = resolvePlanOperationRequest(context.caller, request, "residual-close");
  const operation = resolved.call.operation;
  assertExactKeys(
    operation as unknown as Record<string, unknown>,
    ["kind", "issueId", "disposition", "evidence", "expectedIssueRevision"],
    "residual-close operation",
  );
  if (!isNonEmptyString(operation.issueId)) {
    throw invalidPlanInput("Invalid residual-close request: a non-empty issueId is required; recovery: mstar plan issue-close.");
  }
  if (!Number.isInteger(operation.expectedIssueRevision) || operation.expectedIssueRevision < 0) {
    throw invalidPlanInput(
      "Invalid expectedIssueRevision: it must match the observed issue revision. Read current revision with mstar issue show --id issue-id.",
      { expected_issue_revision: operation.expectedIssueRevision },
    );
  }
  assertTerminalDisposition(operation.disposition);
  parseIssuePayload("ClosureEvidence", operation.evidence, operation.disposition);
  const requestHash = planOperationRequestHash(context.caller, resolved.read, operation);
  const actor = issueWriteSeat(context.caller.role);
  let planId = "";
  let sessionId = "";
  return runResidualComposite(context, resolved, requestHash, {
    kind: "residual-close",
    actor,
    freeze(witness) {
      planId = witness.planId;
      sessionId = witness.session.sessionId;
      return serializeExecutionValue({
        issueId: operation.issueId,
        disposition: operation.disposition,
        expectedIssueRevision: operation.expectedIssueRevision,
        evidence: operation.evidence,
      });
    },
    apply(handle) {
      assertIssueStoreActive(handle.db);
      assertIssueLinkedToPlanOn(handle.db, operation.issueId, planId);
      const closed = closeIssueOn(handle.db, operation.issueId, operation.disposition, operation.evidence, {
        operationId: residualCloseOperationId(sessionId, planId, operation.issueId),
        actor,
        expectedRevision: operation.expectedIssueRevision,
      });
      return serializeExecutionValue({ issueId: operation.issueId, revision: closed.revision });
    },
    async remote(context, intent) {
      const at = new Date().toISOString();
      return frozenIntent(
        await prepareRemoteIssueWrite(context, {
          operationId: remoteCompositeOperationId(intent.key),
          kind: "issue-replace",
          issueId: operation.issueId,
          executionKey: { ...intent.key, operationId: remoteCompositeOperationId(intent.key) },
          reservation: intent.key,
          next: (current, observed) => {
            const subject = current as Record<string, unknown>;
            const fields = subject.fields as Record<string, unknown>;
            const linked = (subject.provenance as Array<Record<string, unknown>>).some(
              (row) => row.kind === "plan" && row.target === intent.scope.planId && row.origin === "scoped",
            );
            if (!linked) {
              throw new IssueError(
                "issue.scope-refused",
                `Issue ${operation.issueId} is not linked to plan ${String(intent.scope.planId)} in the observed project, ` +
                  `so a residual-close never addresses it. Nothing was enqueued.`,
              );
            }
            if (fields.revision !== operation.expectedIssueRevision) {
              throw new IssueError(
                "issue.revision-conflict",
                `Issue ${operation.issueId} is observed at revision ${String(fields.revision)}, not the admitted ` +
                  `${operation.expectedIssueRevision}; nothing was enqueued.`,
              );
            }
            if (fields.disposition !== "open") {
              throw terminalTransitionRefusal(String(fields.disposition), operation.disposition, {
                issueId: operation.issueId,
              });
            }
            const canonicalRef = resolveObservedCanonicalTarget(
              observed,
              operation.issueId,
              operation.disposition,
              operation.evidence,
            );
            if (operation.disposition === "resolved") {
              assertObservedMultiPlanAcceptance(observedPlanTargets(subject), operation.evidence);
            }
            return closedRemoteSubject(
              subject,
              operation.disposition,
              canonicalRef === null ? operation.evidence : { ...operation.evidence, canonicalIssueId: canonicalRef },
              actor,
              at,
            );
          },
          origin: {
            verb: "residual-close",
            request: {
              issueId: operation.issueId,
              disposition: operation.disposition,
              evidence: operation.evidence,
              expectedIssueRevision: operation.expectedIssueRevision,
              planId: intent.scope.planId,
              actor,
            },
          },
        }),
      );
    },
    remoteIds: (intent) => [remoteCompositeOperationId(intent.key)],
  });
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §E the delivery route and completion proof rules
 * ------------------------------------------------------------------------ */

/**
 * §E the delivery route one workflow snapshot declares, as the shared
 * classifiers read it. `report-only` and `development` are the single-row
 * standalone shapes; everything else is an iteration row that delivers through
 * the workflow's own integration merge.
 */
export function deliveryRouteOf(snapshot: WorkflowSnapshot): DeliveryRoute {
  if (isStandaloneReportOnlyWorkflow(snapshot)) return "report-only";
  if (isStandaloneDevelopmentWorkflow(snapshot)) return "development";
  return "integration";
}

/**
 * The largest compass this repository has produced is 20.5 KB, so a megabyte is
 * fifty times the recorded maximum: only a corrupted or substituted path exceeds it.
 * see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
 */
const COMPASS_READ_LIMIT_BYTES = 1 << 20;

/**
 * The compass text a bounded read may hand the layer reminder, or `undefined`
 * for every path the reminder treats as unreadable: absent, not a regular file,
 * above `COMPASS_READ_LIMIT_BYTES`, or unreadable. The descriptor is opened
 * `O_NONBLOCK` and the type/size are read from THAT descriptor, so a FIFO or a
 * path swapped after the check can neither block the completion nor be read
 * past the ceiling, and only the bytes the check covered are returned.
 * see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
 */
function readCompassBounded(path: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > COMPASS_READ_LIMIT_BYTES) return undefined;
    const bytes = Buffer.alloc(info.size + 1);
    let filled = 0;
    while (filled < bytes.length) {
      const read = readSync(fd, bytes, filled, bytes.length - filled, null);
      if (read === 0) break;
      filled += read;
    }
    // A document that changed under the check is not the checked document.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    if (filled !== info.size) return undefined;
    return bytes.toString("utf8", 0, filled);
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

/** see skills/mstar-iteration/references/pr-stack.md — Accept both `Accountable plan` and short `Plan` column headers in `## PR stack`. */
function normalizePrStackPlanHeader(text: string): string {
  const lines = text.split("\n");
  let inSection = false;
  let headerSeen = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (/^##\s+PR stack\s*$/.test(line.trim())) {
      inSection = true;
      headerSeen = false;
      continue;
    }
    if (inSection && /^#{1,2}\s+/.test(line.trim())) {
      inSection = false;
      continue;
    }
    if (!inSection || headerSeen || !line.trim().startsWith("|")) continue;
    headerSeen = true;
    lines[index] = line
      .split("|")
      .map((cell) => (cell.trim().toLowerCase() === "plan" ? " Accountable plan " : cell))
      .join("|");
  }
  return lines.join("\n");
}

/**
 * The iteration layer-publication advisory (`pr-stack.md` § Records): the
 * plans registered EARLIER in this workflow and already `Done` with no
 * `## PR stack` row return a `completion.layer-advisory` warning. The
 * completing plan is never judged - its own layer is published after compound,
 * so a self-check would deadlock.
 *
 * The earlier window comes from the workflow snapshot's plan rows - their
 * registration order and stored status - because that is the execution
 * authority. An unset pointer or a document this check cannot read skips the
 * check: locating the compass is the registration/compass checks' business.
 * see skills/mstar-iteration/references/pr-stack.md
 */
function earlierLayerAdvisories(
  context: ExecutionContext,
  snapshot: WorkflowSnapshot,
  planId: string,
): Array<RecoveryDetails["warnings"][number]> {
  const ref = snapshot.compass_ref;
  if (!isNonEmptyString(ref)) return [];
  const text = readCompassBounded(join(controlHarnessRoot(context), ref));
  if (text === undefined) return [];
  const earlierPlanIds: string[] = [];
  for (const row of snapshot.plans) {
    const id = row.id;
    if (id === planId) break;
    if (typeof id === "string" && id !== "" && row.status === "Done") earlierPlanIds.push(id);
  }
  const obligation = earlierLayerObligation(normalizePrStackPlanHeader(text), { earlierPlanIds });
  if (obligation.ok) return [];
  const blocking = earlierPlanIds.map((id) => `"${id}"`).join(", ");
  let message: string;
  if (obligation.reason === "header-missing") {
    message = `The compass \`## PR stack\` table carries no \`Accountable plan\` or \`Plan\` column, so no row records a plan layer; the earlier Done plans left unrecorded are ${blocking}. Add that column and one row per plan.`;
  } else if (obligation.reason === "section-missing") {
    message = `The compass carries no \`## PR stack\` section, so no layer record names any plan's publication; the earlier Done plans left unrecorded are ${blocking}. Add that section and one row per plan.`;
  } else if (obligation.reason === "build-unproven") {
    const unproven = obligation.planIds.map((id) => `"${id}"`).join(", ");
    message = `An earlier Done plan of this iteration has a \`## PR stack\` row naming a real layer PR whose \`Build\` cell records no passing build; fill that row's \`Build\` cell with \`pass (<command>)\` after the layer's build succeeds. The plans with an unproven build are ${unproven}.`;
  } else {
    const unrecorded = obligation.planIds.map((id) => `"${id}"`).join(", ");
    message = `An earlier Done plan of this iteration has no PR stack row, so no layer record names its publication; add that row to the compass \`## PR stack\` table. The unrecorded plans are ${unrecorded}. The row names a real layer PR, or an empty-range marker, or the iteration's already-open aggregate PR; a compass without that section needs it added first, with one row per Done plan.`;
  }
  return [{ code: "completion.layer-advisory", path: ref, message }];
}

/** see docs/specs/architecture/store-authority.md
 * §D/§E one plan's own scope as the addressed ROW records it: the plan worktree
 * and branch an authorized `prepare` recorded into `metadata`. The DB route has
 * no resolved file scope — the row IS the scope — so every Git proof below is
 * taken against what this plan recorded, never against a caller-supplied path.
 */
type PlanScope = { worktreePath: string; workingBranch: string };

function hasNoRecordedPlanScope(view: ExecutionPlanView): boolean {
  const metadata = isPlainObject((view.plan as Record<string, unknown>).metadata)
    ? ((view.plan as Record<string, unknown>).metadata as Record<string, unknown>)
    : {};
  return !isNonEmptyString(metadata.worktree_path) && !isNonEmptyString(metadata.working_branch);
}

function planScopeOf(view: ExecutionPlanView, planId: string): PlanScope {
  const metadata = isPlainObject((view.plan as Record<string, unknown>).metadata)
    ? ((view.plan as Record<string, unknown>).metadata as Record<string, unknown>)
    : {};
  const worktree = metadata.worktree_path;
  const branch = metadata.working_branch;
  if (!isNonEmptyString(worktree) || !isAbsolute(worktree) || !isNonEmptyString(branch)) {
    throw new CoordinationError(
      "coordination.scope-mismatch",
      `plan ${planId} records no plan worktree/branch scope (metadata.worktree_path must be an absolute path and ` +
        `metadata.working_branch a non-empty branch); record it with plan prepare, then retry`,
      { plan_id: planId, worktree_path: worktree ?? null, working_branch: branch ?? null },
    );
  }
  return { worktreePath: canonicalTarget(worktree), workingBranch: branch };
}

/** see docs/specs/architecture/store-authority.md
 * §E the workflow snapshot the SHARED pure rules read: the header, the plan rows
 * of the addressed workflow and the merge lease — which this authority stores in
 * `execution_plans` and `execution_integration_leases`, never in the header. One
 * reconstruction, so `isStandaloneDevelopmentWorkflow`, `rowValidationRoute`,
 * the integration anchors and the contamination gate stay the shared rules
 * instead of a DB-only second derivation.
 */
function workflowSnapshotOf(input: {
  state: ExecutionPlanView["workflow"];
  plans: readonly ExecutionPlanView[];
  integrationLease: IntegrationMergeLease | null;
}): WorkflowSnapshot {
  return {
    ...(input.state as unknown as Record<string, unknown>),
    plans: input.plans.map((plan) => plan.plan as unknown as PlanRow),
    ...(input.integrationLease === null ? {} : { integration_merge_lease: input.integrationLease }),
  } as unknown as WorkflowSnapshot;
}

/** see docs/specs/architecture/store-authority.md - The same snapshot for the addressed plan's own transaction witness. */
function witnessSnapshot(witness: ExecutionPlanWitness): WorkflowSnapshot {
  return workflowSnapshotOf({
    state: witness.view.workflow,
    plans: [witness.view, ...witness.siblings],
    integrationLease: witness.view.integrationLease,
  });
}

/** see docs/specs/architecture/store-authority.md
 * §E the workflow snapshot of one addressed plan, read BEFORE SQLite ownership:
 * the same projection from `readExecutionState`, which is how the
 * pre-transaction Git proofs and the route decision see the plan rows and the
 * merge lease.
 */
async function readWorkflowSnapshot(context: ExecutionContext, workflowId: string): Promise<WorkflowSnapshot> {
  const state = await readExecutionState(context);
  const workflow = state.data.workflows.find((candidate) => candidate.state.id === workflowId);
  if (workflow === undefined) {
    throw new CoordinationError("coordination.plan-not-found", "The workflow is not registered; inspect registered workflows with mstar status validate.", {
      workflow_id: workflowId,
    });
  }
  return workflowSnapshotOf({
    state: workflow.state,
    plans: workflow.plans,
    integrationLease: workflow.integrationLease,
  });
}

type CompletionEvidenceRefs = {
  qc: CompletionRecord["qc"];
  acceptance: CompletionRecord["acceptance"];
};

function pathIsWithin(root: string, child: string): boolean {
  return child === root || child.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

/**
 * see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md —
 * evidence paths stay absolute and contained; missing files warn instead of failing.
 */
function auditCompletionEvidencePaths(
  roots: readonly string[],
  refs: readonly EvidencePathRef[],
): { existing: EvidencePathRef[]; warnings: CompletionAdvisoryWarning[] } {
  const allowed = roots.join(" or ");
  const existing: EvidencePathRef[] = [];
  const warnings: CompletionAdvisoryWarning[] = [];
  for (const { field, path } of refs) {
    const details = { field, value: path, allowed: roots };
    if (!isAbsolute(path)) {
      // reachability: manual — the message names the runtime field, value and roots, so no statically provable command can live in it; the transport recovery channel names plan show
      throw new CoordinationError(
        "coordination.invalid-input",
        `Evidence value in ${field} is not an absolute path: ${JSON.stringify(path)}; evidence must be an absolute path inside ${allowed}`,
        details,
      );
    }
    const abs = canonicalizeNearestExisting(path);
    if (!roots.some((root) => pathIsWithin(root, abs))) {
      // reachability: manual — the message names the runtime field, value and roots, so no statically provable command can live in it; the transport recovery channel names plan show
      throw new CoordinationError(
        "coordination.path-mismatch",
        `Evidence value in ${field} is outside the plan area: ${JSON.stringify(abs)}; evidence must be an absolute path inside ${allowed}`,
        { ...details, value: abs },
      );
    }
    if (existsSync(abs)) existing.push({ field, path });
    else {
      warnings.push({
        code: "completion.evidence-advisory",
        path: abs,
        message: `Evidence value in ${field} does not exist: ${JSON.stringify(abs)}; completion omits that unhashed file from the record.`,
      });
    }
  }
  return { existing, warnings };
}

/** see docs/specs/architecture/store-authority.md
 * §E the recorded evidence of one completion, hashed from disk. It runs BEFORE
 * SQLite ownership because hashing reads files (§4.1), and the returned refs are
 * the provenance the completion record commits.
 */
function completionEvidenceRefs(evidence: ValidatedCompletionEvidence, existing: readonly EvidencePathRef[]): CompletionEvidenceRefs {
  const present = new Set(existing.map((ref) => ref.field));
  return {
    qc: {
      ...(evidence.qc_decision === null ? {} : { decision: evidence.qc_decision }),
      reports: evidence.qc_reports.flatMap((path, index) =>
        present.has(`qc.reports[${index}]`) ? [evidenceRefOf(path)] : [],
      ),
      ...(evidence.qc_consolidated === null || !present.has("qc.consolidated")
        ? {}
        : { consolidated: evidenceRefOf(evidence.qc_consolidated) }),
    },
    acceptance: {
      ...(evidence.acceptance_gate === null ? {} : { gate: evidence.acceptance_gate }),
      ...(evidence.acceptance_decision === null ? {} : { decision: evidence.acceptance_decision }),
      ...(evidence.acceptance_report === null || !present.has("acceptance.report")
        ? {}
        : { report: evidenceRefOf(evidence.acceptance_report) }),
    },
  };
}

/**
 * §4.3 the workflow half of one accepted iteration completion: the delivery
 * line advances to the layer ref the completion published, in the SAME
 * transaction as the plan row, so no window exists in which a completed layer is
 * not the recorded head ref.
 * see docs/specs/architecture/store-authority.md
 */
function recordDeliveryHeadRef(
  tx: ExecutionTransaction,
  witness: ExecutionPlanWitness,
  advance: { layerRef: string; resultSha: string },
): void {
  const header = witness.view.workflow as unknown as Record<string, unknown>;
  const stored = isPlainObject(header.delivery) ? header.delivery : {};
  const next = {
    ...header,
    delivery: { ...stored, head_ref: advance.layerRef, head_sha: advance.resultSha },
  };
  tx.db
    .prepare("update execution_workflows set state_json = ? where workflow_id = ?")
    .run(JSON.stringify(next), witness.workflowId);
}

/** see docs/specs/architecture/store-authority.md
 * §E the completion delta of one direct coordinator completion: `Done`, the
 * retained branch/worktree metadata, the completion record and the release of
 * this attempt's own merge claim — in the SAME transaction, because a
 * half-applied completion is exactly the state a crash must never leave.
 *
 * No registry or catalog row is deleted or rewritten here: the plan stays a
 * member of its workflow (its own terminal close is the workflow transition's),
 * and completion only changes membership in the PLAN's lifecycle.
 */
function applyCompletion(input: {
  tx: ExecutionTransaction;
  witness: ExecutionPlanWitness;
  planId: string;
  record: CompletionRecord;
  scope: PlanScope | null;
  at: string;
  findings: FindingsObservation & { mode: FindingsCleanupMode };
  what: string;
}): void {
  const { tx, witness, planId, record, at, what } = input;
  const plan = witness.view.plan as unknown as Record<string, unknown>;
  const metadata = { ...(isPlainObject(plan.metadata) ? plan.metadata : {}) };
  // see docs/specs/architecture/store-authority.md - The retained metadata is what authorizes cleanup afterwards.
  if (input.scope !== null) {
    metadata.worktree_path = input.scope.worktreePath;
    metadata.working_branch = input.scope.workingBranch;
  }
  metadata.completion_findings = input.findings;
  writeCoordinationBlock(tx, witness, {
    block: { ...storedCoordinationOf(witness.view), completion: record },
    state: { ...plan, status: "Done", metadata },
    what,
  });
  // see docs/specs/architecture/store-authority.md - Only this attempt's own claim is released: a merge lease naming another plan
  // or another source branch is not this completion's to drop (spec §E).
  const lease = witness.view.integrationLease;
  const claim =
    lease !== null && lease.plan_id === planId && lease.source_branch === (record.source_branch ?? "") ? lease : undefined;
  if (claim !== undefined) {
    releaseIntegrationMergeLease(tx, {
      workflowId: witness.workflowId,
      claim,
      releasedBy: witness.session.sessionId,
      reason: what,
      now: at,
    });
  }
}

/** see docs/specs/architecture/store-authority.md
 * §E the recorded source proof of one plan's own delivery, from the ROW's
 * recorded scope: the checkout is a clean Git worktree whose HEAD is the source
 * commit, it is on the recorded/registered source branch, that branch's tip is
 * the same commit, and a SUPPLIED reviewed base is an ancestry of it. Used by
 * BOTH the standalone development route and the iteration (integration) route,
 * so a row can never complete against a merge of a commit unrelated to its own
 * feature branch or its reviewed commit. `worktreePath` is always the row's own
 * recorded scope — never a caller-supplied path.
 *
 * The source commit and the review head are one fact: the reviewed tree is the
 * checked-out commit, so an omitted pair is derived from HEAD and a supplied
 * value is only accepted when it agrees. `review_base` is optional provenance —
 * the engine does not invent a merge-base, because after the target is merged
 * into the branch that merge-base is not the reviewed base.
 */
function assertSourceReviewProof(
  worktreePath: string,
  shas: { source_sha: string | null; review_base: string | null; review_head: string | null },
  sourceBranch: string,
  planId: string,
): { source_sha: string; review_base: string | null; review_head: string } {
  const checkout = assertFeatureCheckout(worktreePath, shas.source_sha, "complete", planId);
  const sourceSha = checkout.head;
  const reviewBase = shas.review_base;
  const reviewHead = shas.review_head ?? sourceSha;
  if (reviewHead !== sourceSha) {
    throw gitProof(`complete requires review_head to be the checked-out source ${sourceSha} \u2014 got ${reviewHead}`, {
      plan_id: planId,
      source_sha: sourceSha,
      review_head: reviewHead,
    });
  }
  const branch = gitRead(worktreePath, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== sourceBranch) {
    throw gitProof(
      `complete requires the plan worktree ${worktreePath} to be on ${sourceBranch} \u2014 got ${branch || "a detached HEAD"}`,
      { plan_id: planId, expected: sourceBranch, actual: branch },
    );
  }
  const refTip = gitRead(worktreePath, ["rev-parse", `refs/heads/${sourceBranch}`]);
  if (refTip !== sourceSha) {
    throw gitProof(
      `complete requires refs/heads/${sourceBranch} to resolve to the checked-out source ${sourceSha} \u2014 got ${refTip || "missing"}`,
      { plan_id: planId, expected: sourceSha, actual: refTip },
    );
  }
  if (reviewBase !== null) {
    if (!gitObjectExists(worktreePath, reviewBase)) {
      throw gitProof(`complete review base ${reviewBase} is not a commit of ${worktreePath}`, {
        plan_id: planId,
        review_base: reviewBase,
      });
    }
    const ancestry = gitRead(worktreePath, ["merge-base", "--is-ancestor", reviewBase, reviewHead]);
    if (ancestry === undefined) {
      throw gitProof(`complete review range ${reviewBase}..${reviewHead} is not an ancestry`, {
        plan_id: planId,
        review_base: reviewBase,
        review_head: reviewHead,
      });
    }
  }
  return { source_sha: sourceSha, review_base: reviewBase, review_head: reviewHead };
}

/**
 * §E the EXACT delivery proof of one iteration completion: the result commit
 * exists in the recorded delivery repository, its two parents are exactly
 * `[base_sha, source_sha]` in that order, and the supplied layer ref is the
 * workflow-owned local `iteration-stack/<workflow-id>/sNN` resolving to that
 * same commit.
 * see docs/specs/architecture/store-authority.md
 */
function assertDeliveryMergeResult(
  path: string,
  workflowId: string,
  planId: string,
  requested: DeliveryResultInput,
  sourceSha: string,
  delivery: WorkflowDeliveryEvidence,
): { resultSha: string; layerRef: string } {
  const { base_sha: baseSha, result_sha: result } = requested;
  if (!gitObjectExists(path, result) || !gitObjectExists(path, baseSha) || !gitObjectExists(path, sourceSha)) {
    throw deliveryDiverged(
      `plan ${planId} recorded result ${result} is not an object of ${path} together with its base ${baseSha} and source ${sourceSha}`,
      { plan_id: planId, result, base: baseSha, source: sourceSha, path },
    );
  }
  const layerRef = canonicalLayerRef(workflowId, requested.layer_ref);
  if (layerRef === undefined) {
    throw deliveryDiverged(
      `plan ${planId} layer ref ${JSON.stringify(requested.layer_ref)} is not this workflow's layer ref: name ` +
        `iteration-stack/${workflowId}/sNN, optionally with the refs/heads/ prefix, and nothing else`,
      { plan_id: planId, workflow_id: workflowId, layer_ref: requested.layer_ref, path },
    );
  }
  const layerCommit = localLayerRefCommit(path, layerRef);
  if (layerCommit === undefined) {
    throw deliveryDiverged(
      `plan ${planId} layer ref ${layerRef} does not exist as a local ref in ${path} \u2014 create or advance it before the completion`,
      { plan_id: planId, workflow_id: workflowId, layer_ref: layerRef, path },
    );
  }
  if (layerCommit !== result) {
    throw deliveryDiverged(
      `plan ${planId} layer ref ${layerRef} resolves to ${layerCommit}, not the recorded result ${result}`,
      { plan_id: planId, layer_ref: layerRef, layer_commit: layerCommit, result, path },
    );
  }
  const parentsLine = gitRead(path, ["rev-list", "--parents", "-n", "1", result]);
  const parents =
    parentsLine === undefined
      ? undefined
      : parentsLine
          .trim()
          .split(/\s+/)
          .slice(1);
  if (parents === undefined || parents.length !== 2 || parents[0] !== baseSha || parents[1] !== sourceSha) {
    throw deliveryDiverged(
      `plan ${planId} recorded result ${result} carries parents ${JSON.stringify(parents ?? null)}, expected the exact two-parent merge [${baseSha}, ${sourceSha}] \u2014 ` +
        `a direct completion names the serial merge that was performed, so a no-merge base is refused`,
      { plan_id: planId, result, base: baseSha, source: sourceSha, parents: parents ?? null },
    );
  }
  const previousHeadRef = isNonEmptyString(delivery.head_ref) ? delivery.head_ref : undefined;
  const previousHeadSha = isNonEmptyString(delivery.head_sha) ? delivery.head_sha : undefined;
  if (previousHeadRef === undefined) {
    if (!isNonEmptyString(delivery.base_sha)) {
      throw deliveryUnresolved(
        `workflow ${workflowId} records no delivery base commit, so plan ${planId}'s first layer has no authoritative starting point; select the delivery worktree again to pin delivery.base_sha`,
        { plan_id: planId, workflow_id: workflowId, delivery_worktree: path },
      );
    }
    if (baseSha !== delivery.base_sha) {
      throw deliveryDiverged(
        `plan ${planId} first-layer base ${baseSha} is not the workflow's pinned delivery base ${delivery.base_sha} \u2014 the first layer starts at the selected delivery worktree`,
        { plan_id: planId, workflow_id: workflowId, base: baseSha, expected: delivery.base_sha, path },
      );
    }
    return { resultSha: result, layerRef };
  }
  if (previousHeadSha === undefined) {
    throw deliveryUnresolved(
      `workflow ${workflowId} records delivery.head_ref ${previousHeadRef} but no accepted delivery result, so plan ${planId} cannot prove it builds on the delivery line`,
      { plan_id: planId, workflow_id: workflowId, head_ref: previousHeadRef, path },
    );
  }
  const tip = localLayerRefCommit(path, previousHeadRef);
  if (tip === undefined) {
    throw deliveryDiverged(
      `the recorded delivery head ref ${previousHeadRef} does not resolve as a local ref in ${path}, so the serial merge cannot be placed on the delivery line`,
      { plan_id: planId, workflow_id: workflowId, head_ref: previousHeadRef, path },
    );
  }
  if (!gitIsAncestor(path, previousHeadSha, tip)) {
    throw deliveryDiverged(
      `the delivery head ref ${previousHeadRef} tip ${tip} no longer contains the accepted result ${previousHeadSha} \u2014 a rewound head ref cannot drop an accepted layer`,
      { plan_id: planId, workflow_id: workflowId, head_ref: previousHeadRef, head_sha: previousHeadSha, tip, path },
    );
  }
  if (baseSha !== tip) {
    throw deliveryDiverged(
      `plan ${planId} merge base ${baseSha} is not the current delivery tip ${tip} \u2014 a serial layer starts at the observed line, so forward compound work cannot be skipped`,
      { plan_id: planId, workflow_id: workflowId, base: baseSha, tip, head_ref: previousHeadRef, path },
    );
  }
  return { resultSha: result, layerRef };
}

/** see docs/specs/architecture/store-authority.md
 * §E the completion admission of one row (contract §Operation semantics
 * `complete`): a direct completion admits `Todo`, `InProgress` and `InReview`
 * rows in the same transaction. `Blocked` and `Done` stay refused.
 */
function requireCompletableStatus(row: PlanRow, planId: string): void {
  const status = rowStatusOf(row);
  if (status === "Todo" || status === "InProgress" || status === "InReview") return;
  throw new CoordinationError(
    "coordination.plan-status",
    "complete requires the plan in Todo, InProgress or InReview; details name plan_id, status and allowed. " +
      "Inspect it with mstar plan status --workflow <workflow-id> --plan <plan-id>.",
    { plan_id: planId, status, allowed: ["Todo", "InProgress", "InReview"] },
  );
}

type CompletionFindingsProof = {
  observation: FindingsObservation;
  mode: FindingsCleanupMode;
};

function findingsOpenRefusal(planId: string, proof: CompletionFindingsProof): CoordinationError {
  const blocking = proof.observation.open.filter(
    (row) => row.severity === "critical" || proof.mode === "zero-residual",
  );
  return new CoordinationError(
    "coordination.findings-open",
    "The plan cannot proceed while findings are open; close them with mstar plan issue-close.",
    {
      blocking: blocking.map((row) => `${row.id} (${row.severity})`),
      plan_id: planId,
      findings_cleanup: proof.mode,
      findings: blocking.map((row) => row.id),
    },
  );
}

/** see docs/specs/architecture/store-authority.md - Test-only hook to observe the preflight→commit gap of a DB completion. */
let completeWitnessGapForTest: (() => void) | undefined;
export function setCompleteWitnessGapForTest(callback: (() => void) | undefined): void {
  completeWitnessGapForTest = callback;
}

/**
 * §3 `complete` on the DB authority: a single direct coordinator operation. It
 * re-proves the pinned evidence, the recorded result and the route, then applies
 * the completion delta as ONE transaction — `Done`, the completion record and
 * the released own merge claim commit together or not at all.
 *
 * §4.1 RECEIPT REPLAY runs FIRST, before any Git command or evidence hash: the
 * frame's request fingerprint (published semantic selection, which excludes
 * transport freshness) is compared against the committed operation ledger inside
 * the write transaction, and an identical retry returns the RECORDED receipt
 * verbatim — Git never re-runs, the reports are never re-hashed and
 * `completed_at` is never rewritten, so a cleaned-up checkout or a moved HEAD
 * cannot turn a success into a failure. Only a first attempt reaches the
 * preflight below; the `completeWitnessGapForTest` seam still observes that
 * preflight→commit gap.
 *
 * The route selects which proof is REQUIRED, and both the route/policy pair and
 * the actual anchors are re-derived from the transaction's own snapshot so a
 * workflow-header write in the window cannot leave completion judged against
 * obsolete anchors:
 *
 * - a single-row `verification/report-only` workflow completes on its QC and
 *   evidence under the completion policy declared at registration, needs no
 *   source, integration or merge, records no fulfilment payload, and rejects
 *   integration input;
 * - a single-row `development` workflow completes on its QC and acceptance
 *   evidence and its registered source branch: the row worktree is clean, on
 *   that branch and at the pinned source commit, with the review range an
 *   ancestry;
 * - every other route additionally requires `delivery: { base_sha, result_sha,
 *   layer_ref }` naming the serial merge the coordinator ACTUALLY performed,
 *   proven as the exact two-parent merge of base+source whose layer ref
 *   resolves to the result in the recorded detached delivery worktree — and the
 *   row's OWN feature checkout, ref and reviewed ancestry are proven in the
 *   same operation.
 *
 * §4.1/§7 every external Git read and every evidence hash happens before SQLite
 * ownership, and the Git witnesses they produced are re-read immediately before
 * the commit. The findings decision is a complete collaboration observation
 * taken before that transaction and re-sampled for a changed stamp/scope/
 * revision just before it; the transaction itself reads no collaboration SQL and
 * records the accepted proof on the completion row.
 */
export async function completeExecutionPlan(
  context: ExecutionContext,
  request: ExecutionPlanRequest<CompleteOperation>,
): Promise<ExecutionReceipt<ExecutionPlanView>> {
  const resolved = resolvePlanOperationRequest(context.caller, request, "complete");
  const operation = resolved.call.operation;
  assertExactKeys(operation as unknown as Record<string, unknown>, ["kind", "evidence", "delivery", "evidence_file"], "complete operation");
  const requestHash = planOperationRequestHash(context.caller, resolved.read, operation);
  // see docs/specs/architecture/store-authority.md - §4.1/§4.2 (R6/A09/A12) RECEIPT-FIRST: a committed receipt for this exact
  // semantic request is served on the READ route, before any Git command or
  // evidence hash. An identical retry therefore never re-runs Git and never
  // fails because the committed checkout, HEAD or report moved in the meantime.
  const replayed = await readPlanOperationReplayBeforeProof<ExecutionPlanView>(context, resolved.read, {
    operationId: resolved.call.operationId,
    requestHash,
  });
  if (replayed !== null) return replayed;
  const witnesses = await captureCompletionWitnesses(context, resolved.read, operation);
  completeWitnessGapForTest?.();
  await assertPlanFindingsCurrent(context, witnesses.findings.observation);
  return withExecutionPlanOperation<ExecutionPlanView>(
    context,
    resolved,
    requestHash,
    () => {
      // see docs/specs/architecture/store-authority.md - §4.1 the commit-boundary re-check: every Git witness captured before the
      // race seam is re-read here, inside the write transaction, so a checkout,
      // ref or HEAD that moved in the gap refuses instead of committing a stale
      // proof.
      for (const captured of witnesses.git) revalidateGitProofWitness(captured);
    },
    (witness, tx, at) => completeInTransaction(witness, tx, at, resolved.read, operation, witnesses, resolved.call.operationId),
  );
}

/** see docs/specs/architecture/store-authority.md - External proof and evidence observations reused by the first-attempt commit. */
type CompletionWitnesses = {
  git: readonly GitProofWitness[];
  planAreas: readonly string[];
  evidenceRefs: CompletionEvidenceRefs;
  findings: CompletionFindingsProof;
  warnings: RecoveryDetails["warnings"];
};

/** see docs/specs/architecture/store-authority.md
 * §4.1 the pre-transaction half of `complete`: the route/policy pair, the actual
 * anchors and the Git witnesses, all read before SQLite ownership. Nothing here
 * is authority on its own — the transaction re-derives the route and anchors from
 * its own snapshot and re-validates each witness immediately before the commit,
 * so a header write or a moved checkout in the window refuses rather than
 * committing a stale proof.
 */
async function captureCompletionWitnesses(
  context: ExecutionContext,
  read: ResolvedPlanRead,
  operation: CompleteOperation,
): Promise<CompletionWitnesses> {
  const before = await readExecutionPlan(context, read.planId);
  const snapshot = await readWorkflowSnapshot(context, read.workflowId);
  const route = deliveryRouteOf(snapshot);
  if (route === "integration" && operation.delivery === undefined) {
    throw invalidPlanInput(
      "Complete on the integration route requires delivery.base_sha, delivery.result_sha and delivery.layer_ref for the performed serial merge; inspect the workflow with mstar status validate.",
      { plan_id: read.planId, missing: "delivery" },
    );
  }
  assertNoDeliveryContamination({ snapshot, planId: read.planId, delivery: operation.delivery, what: "complete" });
  const warnings: Array<RecoveryDetails["warnings"][number]> = [];
  // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
  if (snapshot.type === "iteration" && route === "integration") {
    warnings.push(...earlierLayerAdvisories(context, snapshot, read.planId));
  }
  const evidence = readCompletionEvidence(operation.evidence);
  warnings.push(...evidence.warnings);
  const prepared = effectivePrepareConfig(before.data);
  assertCompletionReviewDecision(read.planId, prepared.qa_gate);
  const gate = await findingsCleanupGate(context, read.planId, { mode: prepared.findings_cleanup });
  const findings: CompletionFindingsProof = { observation: gate.collaboration, mode: prepared.findings_cleanup };
  if (!gate.ok) throw findingsOpenRefusal(read.planId, findings);
  const rawPlanFile = before.data.plan.file;
  const planFilePath =
    isNonEmptyString(rawPlanFile)
      ? isAbsolute(rawPlanFile)
        ? rawPlanFile
        : join(controlHarnessRoot(context), rawPlanFile)
      : undefined;
  const verifyGate = evaluateVerificationGate({
    harnessRoot: controlHarnessRoot(context),
    workflowId: snapshot.id,
    planId: read.planId,
    planFilePath,
  });
  if (verifyGate.open_memos.length > 0) {
    throw new CoordinationError(
      "coordination.steering-unresolved",
      "The plan cannot complete while Steering Memos remain open. Resolve each memo with mstar verify resolve-memo --workflow <workflow-id> --plan <plan-id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>, then retry plan done.",
      {
        workflow_id: snapshot.id,
        plan_id: read.planId,
        open_memos: verifyGate.open_memos,
        manifest_path: verifyGate.manifest_path,
      },
    );
  }
  if (verifyGate.applicable && !verifyGate.ok) {
    const planFlag = read.planId !== snapshot.id ? ` --plan ${read.planId}` : "";
    warnings.push({
      code: "verification.incomplete",
      path: verifyGate.manifest_path,
      message: `Plan declares verification cadence ${verifyGate.cadence ?? "unspecified"} with unresolved gaps (${verifyGate.missing_checkpoints.join(", ") || "manifest missing"}); inspect with mstar verify status --workflow ${snapshot.id}${planFlag}.`,
    });
  }
  const planAreas = planAreaRoots(controlHarnessRoot(context), read.planId);
  const audit = auditCompletionEvidencePaths(planAreas, evidence.evidence_refs);
  warnings.push(...audit.warnings);
  const evidenceRefs = completionEvidenceRefs(evidence, audit.existing);
  // see docs/specs/architecture/store-authority.md - A report-only row consults no Git and records no fulfilment payload: its
  // registered completion_policy is a registration-time declaration (§1).
  if (route === "report-only") return { git: [], planAreas, evidenceRefs, findings, warnings };
  if (route === "development" && hasNoRecordedPlanScope(before.data)) {
    const anchors = standaloneDeliveryBranches(snapshot, read.planId);
    warnings.push({
      code: "plan.scope-advisory",
      path: controlHarnessRoot(context),
      message: `plan ${read.planId} completed without a recorded worktree/branch prepare scope; registered delivery source is ${anchors.sourceBranch}.`,
    });
    return { git: [], planAreas, evidenceRefs, findings, warnings };
  }
  const scope = planScopeOf(before.data, read.planId);
  if (route === "development") {
    const anchors = standaloneDeliveryAnchors(snapshot, read.planId);
    if (scope.workingBranch !== anchors.sourceBranch) {
      throw new CoordinationError(
        "coordination.scope-mismatch",
        // see docs/specs/architecture/store-authority.md - Literal by contract (Rule #341 class 4): a message advertising a command cannot interpolate values.
        "The plan's recorded working branch must match the workflow's registered delivery source. This refusal's details name the two values as expected and actual. " +
        "Correct the registered anchor with mstar workflow config --workflow <workflow-id> --branch-work <branch> --reason <text>, or re-record the row scope with mstar plan prepare. Inspect the plan with mstar plan status.",
        { plan_id: read.planId, expected: anchors.sourceBranch, actual: scope.workingBranch },
      );
    }
    assertSourceReviewProof(scope.worktreePath, evidence, anchors.sourceBranch, read.planId);
    return { git: [captureGitProofWitness(scope.worktreePath)], planAreas, evidenceRefs, findings, warnings };
  }
  const anchors = deliveryAnchors(snapshot, read.planId);
  const requested = operation.delivery!;
  assertDetachedDeliveryCheckout(anchors, `plan ${read.planId}`, requested.result_sha);
  const proven = assertSourceReviewProof(scope.worktreePath, evidence, scope.workingBranch, read.planId);
  assertDeliveryMergeResult(anchors.worktreePath, snapshot.id, read.planId, requested, proven.source_sha, snapshot.delivery ?? {});
  return {
    planAreas,
    evidenceRefs,
    findings,
    warnings,
    git: [
      captureGitProofWitness(scope.worktreePath),
      captureGitProofWitness(anchors.worktreePath, "coordination.delivery-diverged"),
    ],
  };
}

/** see docs/specs/architecture/store-authority.md - The first-attempt body of `complete`: the frame has already replayed a committed receipt. */
function completeInTransaction(
  witness: ExecutionPlanWitness,
  tx: ExecutionTransaction,
  at: string,
  read: ResolvedPlanRead,
  operation: CompleteOperation,
  witnesses: CompletionWitnesses,
  operationId: string,
): ExecutionRead<ExecutionPlanView> {
  const planId = witness.planId;
  // see docs/specs/architecture/store-authority.md - §E admission: a direct completion admits `Todo`, `InProgress` and `InReview`
  // rows in the same transaction; `Blocked` and `Done` remain refused.
  requireCompletableStatus(witness.view.plan as unknown as PlanRow, planId);
  const snapshot = witnessSnapshot(witness);
  const route = deliveryRouteOf(snapshot);
  if (route === "integration" && operation.delivery === undefined) {
    throw invalidPlanInput(
      "Complete on the integration route requires delivery.base_sha, delivery.result_sha and delivery.layer_ref for the performed serial merge; inspect the workflow with mstar status validate.",
      { plan_id: planId, missing: "delivery" },
    );
  }
  assertNoDeliveryContamination({ snapshot, planId, delivery: operation.delivery, what: "complete" });
  const evidence = readCompletionEvidence(operation.evidence);
  const prepared = effectivePrepareConfig(witness.view);
  assertCompletionReviewDecision(planId, prepared.qa_gate);
  // see docs/specs/architecture/store-authority.md - Revalidate aliases and containment after the proof gap, before committing
  // captured evidence. Body hashes stay outside SQLite ownership and committed replays.
  auditCompletionEvidencePaths(witnesses.planAreas, evidence.evidence_refs);
  const refs = witnesses.evidenceRefs;
  const scope = route === "report-only" || (route === "development" && hasNoRecordedPlanScope(witness.view))
    ? null
    : planScopeOf(witness.view, planId);
  const record: CompletionRecord = {
    source_branch: scope === null ? null : scope.workingBranch,
    source_sha: evidence.source_sha,
    worktree_path: scope === null ? null : scope.worktreePath,
    review_base: evidence.review_base,
    review_head: evidence.review_head,
    qc: refs.qc,
    acceptance: refs.acceptance,
    completed_by: witness.session.sessionId,
    completed_at: at,
    operation_id: operationId,
    evidence_file: typeof operation.evidence_file === "string" ? operation.evidence_file : null,
  };
  if (route === "development") {
    if (scope === null) {
      const anchors = standaloneDeliveryBranches(snapshot, planId);
      record.source_branch = anchors.sourceBranch;
    } else {
      const anchors = standaloneDeliveryAnchors(snapshot, planId);
      if (scope.workingBranch !== anchors.sourceBranch) {
        throw new CoordinationError(
          "coordination.scope-mismatch",
          // see docs/specs/architecture/store-authority.md - Literal by contract (Rule #341 class 4): a message advertising a command cannot interpolate values.
          "The plan's recorded working branch must match the workflow's registered delivery source. This refusal's details name the two values as expected and actual. " +
          "Correct the registered anchor with mstar workflow config --workflow <workflow-id> --branch-work <branch> --reason <text>, or re-record the row scope with mstar plan prepare. Inspect the plan with mstar plan status.",
          { plan_id: planId, expected: anchors.sourceBranch, actual: scope.workingBranch },
        );
      }
      const proven = assertSourceReviewProof(scope.worktreePath, evidence, anchors.sourceBranch, planId);
      record.source_sha = proven.source_sha;
      record.review_base = proven.review_base;
      record.review_head = proven.review_head;
    }
  } else if (route === "integration") {
    const anchors = deliveryAnchors(snapshot, planId);
    const requested = operation.delivery!;
    assertDetachedDeliveryCheckout(anchors, `plan ${planId}`, requested.result_sha);
    const proven = assertSourceReviewProof(scope!.worktreePath, evidence, scope!.workingBranch, planId);
    const advance = assertDeliveryMergeResult(
      anchors.worktreePath,
      witness.workflowId,
      planId,
      requested,
      proven.source_sha,
      snapshot.delivery ?? {},
    );
    record.source_sha = proven.source_sha;
    record.review_base = proven.review_base;
    record.review_head = proven.review_head;
    record.delivery = { base_sha: requested.base_sha, result_sha: advance.resultSha, layer_ref: advance.layerRef };
    recordDeliveryHeadRef(tx, witness, { layerRef: advance.layerRef, resultSha: advance.resultSha });
    // see docs/specs/architecture/store-authority.md - This completion releases only its current coordinator's matching attempt.
    // A stopped predecessor's claim is settled by ordinary coordinator recovery,
    // never inferred or discarded by completion.
    requireOwnMergeClaim(tx, witness, planId, scope!.workingBranch, deliveryLineTarget(snapshot) ?? requested.layer_ref);
  }
  if (prepared.findings_cleanup !== witnesses.findings.mode) {
    throw new CoordinationError(
      "coordination.version-conflict",
      "The plan's findings-cleanup mode changed before the completion transaction; repeat the same completion with the same semantic id so it is judged against the current policy: mstar plan done --workflow <workflow-id> --plan <plan-id> --file <absolute-evidence.json> --operation <operation-id>.",
      {
        plan_id: planId,
        observed: witnesses.findings.mode,
        current: prepared.findings_cleanup,
        as_of: witnesses.findings.observation.asOf,
        collaboration_revision: witnesses.findings.observation.revision,
      },
    );
  }
  applyCompletion({
    tx,
    witness,
    planId,
    record,
    scope,
    at,
    findings: { ...witnesses.findings.observation, mode: witnesses.findings.mode },
    what: `plan ${planId} coordination`,
  });
  const settled = readExecutionPlanWitness(tx, read);
  return {
    data: settled.view,
    token: settled.token,
    storeId: tx.storeId,
    epoch: tx.epoch,
    ...(witnesses.warnings.length === 0 ? {} : { operationRecovery: appliedRecovery(witness, "complete", witnesses.warnings) }),
  };
}

/** see docs/specs/architecture/store-authority.md
 * Merge-mutex admission: only the current coordinator's exact attempt is this
 * completion's to release. The recorded holder completes another active attempt;
 * applicable explicit stop evidence goes through ordinary coordinator recovery.
 */
function requireOwnMergeClaim(
  tx: ExecutionTransaction,
  witness: ExecutionPlanWitness,
  planId: string,
  sourceBranch: string,
  targetBranch: string,
): void {
  const lease = witness.view.integrationLease;
  if (lease === null) return;
  if (lease.plan_id !== planId || lease.source_branch !== sourceBranch || lease.target_branch !== targetBranch) {
    throw new CoordinationError(
      "coordination.merge-lease-foreign",
      "The merge lease is held by another plan's attempt; this operation cannot release a foreign claim. Its holder finishes it and inspects the plan with mstar plan status, then corrects recorded scope with mstar plan prepare.",
      {
        plan_id: planId,
        workflow_id: witness.workflowId,
        holder: lease.holder,
        holder_plan_id: lease.plan_id,
        holder_source_branch: lease.source_branch,
        holder_target_branch: lease.target_branch,
        source_branch: sourceBranch,
        target_branch: targetBranch,
      },
    );
  }
  if (lease.holder === witness.session.sessionId) return;
  if (readLiveSessionIdentities(tx, witness.workflowId).has(lease.holder)) {
    // see docs/specs/architecture/store-authority.md - §4.2 a LIVE foreign holder is not this completion's to release: the claim
    // belongs to the attempt its holder is executing, and only the holder's own
    // session (or an authorized recovery that attests its stop) may move it. A
    // completing caller can never eliminate another session's foreign ownership
    // by completing a different row.
    throw new CoordinationError(
      "coordination.identity-mismatch",
      "The merge lease is held by a live foreign coordinator; a live claim is never released. Its holder finishes that attempt and inspects the plan with mstar plan status.",
      {
        holder_plan_id: lease.plan_id,
        holder_source_branch: lease.source_branch,
        holder_target_branch: lease.target_branch,
        plan_id: planId,
        holder: lease.holder,
        session_id: witness.session.sessionId,
      },
    );
  }
  // see docs/specs/architecture/store-authority.md - §4.2 the claim matches this attempt but names a session this epoch does NOT
  // hold active. A merely non-active row is NOT authority to take it: the only
  // recorded linkage that authorises replacing that holder is the workflow-wide
  // recovery RENEWAL over this workflow's own history — the immutable previous
  // recovery receipt (which records `prior_session_id`/`stopped_sessions`), the
  // revoked prior session row, the exact held claim row, and a FRESH full stop
  // document in which the CURRENT binding is not the stopped session, with
  // `claimed_at <= stop <= now`. The current binding is not transferred; it is
  // re-recognised as the replacement the recorded history already produced, and
  // the recovery then settles the claim row it left behind.
  throw new CoordinationError(
    "coordination.merge-lease-stopped-owner",
    "The merge lease belongs to a stopped coordinator; this completion does not take over another holder's claim. The supported renewal covers the recorded predecessor relationship, then inspect the workflow with mstar status validate.",
    {
      authority_epoch: tx.epoch,
      plan_id: planId,
      session_id: witness.session.sessionId,
      claim_plan_id: lease.plan_id,
      claim_source_branch: lease.source_branch,
      claim_target_branch: lease.target_branch,
      claim_holder: lease.holder,
      claim_taken_at: lease.claimed_at ?? null,
      supported_route: "mstar workflow resume (--workflow, --prior-session, --reason, --attestation, --expect, --operation)",
    },
  );
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §R11/A21 the owned-claim cleanup of a failed/stopped close
 * ------------------------------------------------------------------------ */

/**
 * §R11/A21 the integration-claim half of a failed/stopped close's cleanup: this
 * workflow's OWN merge claim is released when its holder's session is not active
 * at this epoch, and left exactly where it is when that holder IS live — the
 * terminal decision then refuses on it, because a running holder's claim needs
 * that holder's own recovery. It reports whether the claim was released, which
 * is the caller's cue that the ownership it is about to judge changed.
 */
export function releaseStoppedMergeClaim(
  tx: ExecutionTransaction,
  input: { workflowId: string; claim: IntegrationMergeLease; releasedBy: string; at: string },
): boolean {
  const holder = input.claim.holder;
  if (readLiveSessionIdentities(tx, input.workflowId).has(holder)) return false;
  releaseIntegrationMergeLease(tx, {
    workflowId: input.workflowId,
    claim: input.claim,
    releasedBy: input.releasedBy,
    reason: `stopped-owner:${holder}`,
    now: input.at,
  });
  return true;
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §3 `mutateExecutionPlan` — the published coordinator plan verb surface
 * ------------------------------------------------------------------------ */

/**
 * §3 the whole plan-operation surface of the DB authority: one entry point
 * carrying the §3.1 mutation envelope (operation id, session reference, plan
 * token) and the operation itself, whose member of the closed union selects the
 * verb.
 *
 * § One resolver path (S2/E02) the entry point accepts the SPARSE intent: a
 * caller may omit the session reference, the plan token and the addressed plan
 * id it cannot derive, and the engine resolves them here — current authority,
 * the trusted caller's own binding, the plan's own token — before any verb's
 * strict frame sees the request. An explicitly supplied value is a constraint,
 * never a prerequisite.
 *
 * It is published HERE and only here, because the union is complete: every
 * implemented member has exactly one DB transition, and a kind outside it is
 * refused rather than stubbed. The dispatcher adds no permission of its own:
 * each verb re-runs the shared seat gate, and the frame re-runs the CAS, the
 * running-lifecycle admission and the receipt bookkeeping.
 */
export async function mutateExecutionPlan(
  context: ExecutionContext,
  request: ExecutionPlanIntent,
): Promise<ExecutionReceipt<ExecutionPlanView>> {
  const operation = request?.operation;
  if (!isPlainObject(operation) || !isNonEmptyString(operation.kind)) {
    throw invalidPlanInput("Invalid plan operation: an operation with a kind is required; inspect the operation contract with mstar schema.");
  }
  const resolved = await resolvePlanIntent(context, request, operation);
  const strict = resolved.operation;
  switch (strict.kind) {
    case "prepare":
      return prepareExecutionPlan(context, { ...resolved, operation: strict });
    case "progress":
      return progressExecutionPlan(context, { ...resolved, operation: strict });
    case "residual-add":
      return residualAddExecutionPlan(context, { ...resolved, operation: strict });
    case "residual-close":
      return residualCloseExecutionPlan(context, { ...resolved, operation: strict });
    case "complete":
      return completeExecutionPlan(context, { ...resolved, operation: strict });
    default:
      throw new CoordinationError(
        "coordination.unknown-operation",
        "Unknown coordination operation kind; inspect the operation contract with mstar schema.",
        { operation: String(operation.kind) },
      );
  }
}
