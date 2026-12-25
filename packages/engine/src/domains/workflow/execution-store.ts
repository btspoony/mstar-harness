/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
 * execution-store.ts — the execution authority's canonical value form, version
 * token grammar, one-transaction ownership boundary, its read/initialize verbs
 * and the workflow-creation verb (primary spec §3, §3.1, §4.1; authority
 * states §2.1).
 *
 * Task ownership: C1 owns the migration-4 schema in `store-db.ts`; C2 owns the
 * canonicalizer, the `exec-v1` token grammar, the internal transaction
 * primitive and the real create-only empty-execution initializer. C3 owns
 * `createExecutionWorkflow`: it writes the registry/workflow/plan/sealed-input
 * records of ONE new, unbound, unleased lifecycle against an exact root CAS
 * token, and it seals each plan's frozen execution input with the unchanged
 * `executionInputHash` selection (`coordination.ts`). C4 owns the session
 * surface — `bindExecutionSession` (trusted-caller coordinator binding) and the
 * session-authorized `readExecutionPlan`. The coordination-mutation verbs and
 * the public
 * prepare transition (W2), historical import (R1) and coordinator recovery are
 * NOT defined or stubbed here: an unprepared plan is refused, never admitted.
 *
 * Token/key machinery (`executionToken`, `parseExecutionToken`,
 * `assertExecutionToken`) and the transaction primitive are module-level
 * exports for those domain modules and for the ownership proofs in
 * `execution-store.test.ts`; they are deliberately NOT re-exported from the
 * package index, so no consumer of `@mstar-harness/engine` reaches them and the
 * transaction body never becomes a public arbitrary writer (§4.1).
 *
 * The `node:sqlite` driver is acquired lazily inside `store-db.ts`: importing
 * this module neither loads the driver nor opens a database.
 *
 * Types: `PlanCoordination` in §3 is the existing row-level coordination block
 * `RowCoordination` (coordination-write.ts); its `session` member is the file
 * envelope binding, which the DB authority never stores (§2.3), so the DTO
 * carries the block minus `session` while the stored column carries it minus
 * `revision` (projected back from the row column, §2.2).
 */
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, type Dirent } from "node:fs";
import { dirname, join } from "node:path";
import {
  executionInputHash,
  executionInputSelection,
  readExecutionInputPin,
} from "./coordination.js";
import type { GitInputPin } from "./git-input-pin.js";
import {
  CoordinationError,
  isNonEmptyString,
  isPlainObject,
  type CoordinationErrorCode,
  type RowCoordination,
} from "../../kernel/coordination-primitives.js";
import {
  ExecutionError,
  executionToken,
  parseExecutionToken,
  serializeExecutionValue,
  type DeliveryRoute,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionErrorCode,
  type ExecutionKind,
  type ExecutionMutation,
  type ExecutionSessionRef,
  type ExecutionToken,
  type ExecutionTokenExpectation,
  type ExecutionTransaction,
  type ParsedExecutionToken,
} from "../../kernel/contracts.js";
import { storedCoordinationViolations } from "./coordination-transitions.js";
import { resolveWorkflowDir } from "../../kernel/path.js";
import {
  unresolvedRecovery,
  type RecoveryDetails,
  type RecoveryProblem,
  type ResolutionSource,
} from "../../kernel/recovery-intent.js";
import {
  rowPlanId,
  rowPlanIds,
  validatePlanRow,
  validateWorkflowEntry,
  type PlanRow,
  type StatusV2Doc,
  type WorkflowEntry,
} from "./status.js";
import {
  validateActivationAttestation,
  validateRecoveryAttestation,
  type ActivationAttestation,
} from "../../kernel/attestation.js";
import { provisionRecoveryDocument } from "../../kernel/activation-provisioning.js";
import {
  MIGRATIONS,
  readStoreAuthority,
  StoreError,
  storeDbPath,
  tableNamesOn,
  type ExecutionMeta,
  type StoreContext,
  type StoreDb,
} from "../../kernel/store-db.js";
import {
  assertActiveExecutionAuthority,
  assertOperationId,
  declinedReservationCause,
  executionRootTokenOf,
  readExecution as withExecutionReadTransaction,
  readExecutionMetaRow,
  runExecution as withExecutionTransaction,
} from "../../kernel/uow.js";
import {
  isTerminalSnapshot,
  rowValidationRoute,
  validateIntegrationMergeLease,
  validateWorkflowSnapshot,
  WORKFLOW_SNAPSHOT_FILE,
  type IntegrationMergeLease,
  type WorkflowSnapshot,
} from "./workflow.js";

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Refusals (§5)
// ---------------------------------------------------------------------------

/**
 * Stable refusal codes of the execution authority. `store.not-active` and
 * `store.stale-epoch` are the shared store-level codes (§5 assigns them to the
 * wrong-authority-store and stale-epoch cases); the `execution.*` codes are this
 * domain's own namespace.
 */
export {
  ExecutionError,
  assertActiveExecutionAuthority,
  assertOperationId,
  declinedReservationCause,
  executionRootTokenOf,
  executionToken,
  parseExecutionToken,
  serializeExecutionValue,
  withExecutionTransaction,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionErrorCode,
  type ExecutionKind,
  type ExecutionMutation,
  type ExecutionSessionRef,
  type ExecutionToken,
  type ExecutionTokenExpectation,
  type ExecutionTransaction,
  type ParsedExecutionToken,
};

/** Recovery outcome and commit boundary carried by an execution action. */
export type ExecutionReceiptRecovery = RecoveryDetails;

/**
 * The recover receipt's self-reported fact that the prior holder it revoked was
 * still the live row: the operator's attestation is the whole evidence, so this
 * records what the engine saw and the stop instant, never that the process was
 * observed dead or that the authorization was host-verified.
 */
export type HolderLiveWarning = Readonly<{
  code: "recovery.holder-live";
  holder: string;
  epoch: number;
  observed_state: "active";
  attested_at: string;
}>;

/** §3: one consistent authority read, optionally carrying a committed action's sidecar. */
export type ExecutionRead<T> = {
  data: T;
  token: ExecutionToken;
  storeId: string;
  epoch: number;
  operationRecovery?: ExecutionReceiptRecovery;
  /** see docs/specs/architecture/store-authority.md - Lifecycle attribution: the session that moved the lifecycle and the reason it stated. */
  actor_session_id?: string;
  reason?: string;
  /** see docs/specs/architecture/store-authority.md - the engine-recorded transition kind (`lifecycle` or `reopen`) a resume replay trusts; a suffix alone is never proof. */
  operation_kind?: string;
  /** see docs/specs/architecture/store-authority.md - A recover receipt's holder-live warning, carried onto the close of that same binding. */
  holder_live_warning?: HolderLiveWarning;
};

/** One coordinator view of an explicitly addressed plan. */
export type ExecutionPlanView = {
  workflow: Omit<WorkflowSnapshot, "plans" | "coordinator_session" | "integration_merge_lease">;
  plan: Omit<PlanRow, "coordination" | "execution_lease">;
  coordination: RowCoordination | null;
  integrationLease: IntegrationMergeLease | null;
  frozenInput: GitInputPin | null;
  // see packages/engine/src/domains/workflow/workflow.ts (rowValidationRoute)
  deliveryRoute: DeliveryRoute;
};

/** §3: the authoritative execution state — root register plus its active lifecycles. */
export type ExecutionState = {
  root: StatusV2Doc;
  workflows: Array<{
    workflowToken: ExecutionToken;
    planTokens: Record<string, ExecutionToken>;
    state: Omit<WorkflowSnapshot, "plans" | "coordinator_session" | "integration_merge_lease">;
    plans: ExecutionPlanView[];
    coordinator: ExecutionSessionRef | null;
    integrationLease: IntegrationMergeLease | null;
  }>;
  /** see docs/specs/architecture/store-authority.md
   * Terminal headers outside ACTIVE registry membership, including their CAS
   * revision and the workflow token that revision addresses: the registry row a
   * live workflow's token is read from is gone, so this is the address a
   * terminal-only write (the held-lease release, an explicit reopen token)
   * takes. Command surfaces publish the header as an identity row only.
   */
  terminalUnregistered?: Array<{
    id: string;
    status: "completed" | "stopped" | "failed";
    revision: number;
    token: ExecutionToken;
    /** see docs/specs/architecture/store-authority.md - Attribution of the surviving terminal receipt; absent when none survived. */
    actor_session_id?: string;
    reason?: string;
    /** see docs/specs/architecture/store-authority.md - The warnings that surviving receipt carries forward (a recovered binding's holder-live fact). */
    warnings?: HolderLiveWarning[];
    /** see docs/specs/architecture/store-authority.md - The plan rows the close left behind: the file baseline a later move is measured against. */
    plans?: Array<{ id: string; file: string; status: string }>;
  }>;
  terminalAdoptions?: Array<{ id: string; status: "completed" | "stopped" | "failed"; revision: number; token: ExecutionToken; lifecycle_adopted_at: string; adopt_reason: string; actor_session_id: string; operation_id: string }>;
};

/** see docs/specs/architecture/store-authority.md
 * §3: the trusted caller a domain verb authorizes against. It comes only from
 * the adapter's trusted host identity (or the engine-owned local CLI identity
 * acquisition), NEVER from model request JSON — a caller-written role string
 * authorizes nothing.
 */
/** see docs/specs/architecture/store-authority.md
 * §3 the per-call envelope of ONE domain mutation: the operation id that makes
 * an identical retry a replay, the session reference the caller claims (an
 * identity the store revalidates, never a bearer credential) and the CAS token
 * the caller read. The addressed record is added by the verb that takes it.
 */

/**
 * §3: the committed result of a domain operation. `data`/`token` describe the
 * state the operation produced (a replay returns the RECORDED receipt, not a
 * re-read), and `replayed` distinguishes the idempotent retry from the commit.
 */
export type ExecutionReceipt<T> = ExecutionRead<T> & {
  operationId: string;
  replayed: boolean;
  /** see docs/specs/architecture/store-authority.md
   * §4.1 the sidecar of this call's outcome: what was applied, what was
   * already satisfied, the provenance it was resolved from, scoped warnings and
   * the known commit boundary (`RecoveryDetails`). Present on every frame
   * result; a refusal carries the same object under `error.details.recoveryFacts`.
   */
  recovery?: ExecutionReceiptRecovery;
};

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Canonical value form (§3.1)
// ---------------------------------------------------------------------------

/**
 * §3.1 CAS check: parse, then compare the current store identity, epoch, kind
 * and key, and (when given) the expected revision. A wrong kind, a foreign
 * store or another address is `execution.token-kind` / `execution.scope-mismatch`,
 * a superseded epoch is the shared `store.stale-epoch` and a superseded revision
 * is `execution.stale-token` — never silently coerced.
 */
export function assertExecutionToken(value: unknown, expected: ExecutionTokenExpectation): ParsedExecutionToken {
  const parsed = parseTokenForAddress(value, expected);
  if (parsed.epoch !== expected.epoch) {
    throw authorityEpochRefusal({
      source: "the token",
      presentedEpoch: parsed.epoch,
      currentEpoch: expected.epoch,
      detail: `the token carries epoch ${parsed.epoch}; the current epoch is ${expected.epoch}. Reopen the store and re-read before retrying.`,
    });
  }
  if (expected.revision !== undefined && parsed.revision !== expected.revision) {
    throw new ExecutionError(
      "execution.stale-token",
      `the token carries revision ${parsed.revision}; the current revision is ${expected.revision}. Re-read and retry with the current token.`,
      {
        component: "revision",
        path: "expected",
        current_revision: expected.revision,
        presented_revision: parsed.revision,
      },
    );
  }
  return parsed;
}

/** see docs/specs/architecture/store-authority.md
 * §3.1 the address half of one token comparison: exact kind, store and key. A
 * wrong kind, a foreign store or another address is `execution.token-kind` /
 * `execution.scope-mismatch` — the address a supplied token names is never
 * inferred, normalized or guessed. Epoch and revision stay with the caller,
 * so the two comparisons below share exactly this gate.
 *
 * The wrong-kind refusal names the omitted-token recovery for the three kinds
 * a CLI `--expect` carries: omitting `--expect` derives the current token
 * internally; internal kinds have no CLI read path and stay pointer-free.
 */
function tokenKindReadPointer(expected: Omit<ExecutionTokenExpectation, "revision">): string {
  if (expected.kind === "root") {
    return " Omit the expected token to derive the current root token internally.";
  }
  if (expected.kind === "workflow") {
    return ` Omit the expected token to derive workflow ${JSON.stringify(expected.key[0] ?? "")}'s current token internally.`;
  }
  if (expected.kind === "plan") {
    return ` Omit the expected token to derive plan ${JSON.stringify(expected.key[1] ?? "")} of workflow ${JSON.stringify(expected.key[0] ?? "")}'s current token internally.`;
  }
  return "";
}

function parseTokenForAddress(
  value: unknown,
  expected: Omit<ExecutionTokenExpectation, "revision">,
): ParsedExecutionToken {
  const parsed = parseExecutionToken(value);
  if (parsed.kind !== expected.kind) {
    throw new ExecutionError(
      "execution.token-kind",
      `expected a ${expected.kind} token \u2014 got a ${parsed.kind} token. The address kind is never inferred from a supplied token.${tokenKindReadPointer(expected)}`,
    );
  }
  const sameKey =
    parsed.key.length === expected.key.length && parsed.key.every((part, index) => part === expected.key[index]);
  if (parsed.storeId !== expected.storeId || !sameKey) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      (parsed.storeId !== expected.storeId
        ? `the token belongs to store ${parsed.storeId}, not to ${expected.storeId}`
        : `the token addresses ${JSON.stringify(parsed.key)}, not ${JSON.stringify(expected.key)}`) +
        `.${tokenKindReadPointer(expected) || " Re-read the correct token of the addressed record before retrying."}`,
      { expected: expected.key, actual: parsed.key },
    );
  }
  return parsed;
}

/** see docs/specs/architecture/store-authority.md
 * §2.1/§4.1 (A26) the refusal of a superseded authority GENERATION, shared by
 * every fence that compares a caller-supplied epoch: a session reference and a
 * comparison token carry the same fact, so they get the same report. The
 * contract's recovery sidecar names what re-resolution the caller must perform
 * and that nothing was written or replayed from the old generation — a caller
 * that only saw the code would otherwise retry blindly against a store that
 * renumbered itself.
 */
function authorityEpochRefusal(input: {
  source: string;
  presentedEpoch: number;
  currentEpoch: number;
  detail: string;
  target?: RecoveryDetails["target"];
}): ExecutionError {
  const problem: RecoveryProblem = {
    component: "authority",
    path: "epoch",
    code: "store.stale-epoch",
    sourcesTried: [input.source, "store_meta.authority_epoch, read in this transaction"],
    currentFacts: [
      `${input.source} carries epoch ${input.presentedEpoch}`,
      `the store's current authority epoch is ${input.currentEpoch}`,
    ],
    needed:
      `re-resolve the current authority generation and re-acquire your own identity at epoch ${input.currentEpoch} ` +
      `(resume or rebind the session row of that epoch), then retry against the current token`,
    withheldEffect:
      `only the addressed effect: nothing was written, no revision advanced and no receipt was replayed from epoch ` +
      `${input.presentedEpoch}`,
    availableWork: [
      `read the current state at epoch ${input.currentEpoch}`,
      `resume or rebind your own execution session at epoch ${input.currentEpoch}`,
      "retry the operation with the token and reference of the current epoch",
    ],
  };
  return new ExecutionError("store.stale-epoch", input.detail, {
    component: problem.component,
    path: problem.path,
    current_epoch: input.currentEpoch,
    presented_epoch: input.presentedEpoch,
    sources_tried: problem.sourcesTried,
    current_facts: problem.currentFacts,
    needed: problem.needed,
    available_work: problem.availableWork,
    recoveryFacts: unresolvedRecovery({
      target: input.target ?? {},
      unresolved: [problem],
      resolvedFrom: [{ path: "epoch", source: input.source }],
    }),
  });
}

/**
 * §2.1/§4.1 (A26) the authority-generation fence of one frame: the reference a
 * caller presents must belong to THIS store and THIS epoch. A store mismatch is
 * a scope mismatch; a superseded epoch is the typed re-resolution report above,
 * so an authority that reactivated mid-call is re-resolved instead of being
 * written to (or replayed) under a generation that no longer exists.
 */
export function assertAuthorityGeneration(
  tx: ExecutionTransaction,
  input: { referenceStoreId: string; referenceEpoch: number; target?: RecoveryDetails["target"] },
): void {
  if (input.referenceStoreId !== tx.storeId) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `the session reference belongs to store ${input.referenceStoreId}, not to ${tx.storeId} \u2014 point the operation at ` +
        `${input.referenceStoreId}, or re-acquire the session reference from ${tx.storeId} before retrying`,
    );
  }
  if (input.referenceEpoch !== tx.epoch) {
    throw authorityEpochRefusal({
      source: "the session reference",
      presentedEpoch: input.referenceEpoch,
      currentEpoch: tx.epoch,
      target: input.target,
      detail: `the session reference carries epoch ${input.referenceEpoch}; the current epoch is ${tx.epoch}. Rebind the session and retry.`,
    });
  }
}

/**
 * §4.2 (R6/R7) the freshness verdict of one supplied comparison token for a
 * state intent. The token's ADDRESS (kind, store, key) and the authority
 * generation it was read under are strict: a token of another record, another
 * store or a superseded epoch authorizes nothing. Its REVISION is not a
 * constraint — it is the state the caller had read, and a revision that moved
 * says nothing about whether the requested effect is still valid. The frame
 * therefore recomputes the intent against the state it holds now and decides
 * semantically (already satisfied, genuinely conflicting, or applicable)
 * instead of refusing a stale number.
 *
 * `current` is the addressed record as this transaction reads it, so the
 * revision it carries is the one a caller must have read to be exactly current.
 */
export function resolveTokenFreshness(
  value: unknown,
  current: ExecutionTokenExpectation & { revision: number },
  options: { target?: RecoveryDetails["target"] } = {},
): TokenFreshness {
  const parsed = parseTokenForAddress(value, current);
  if (parsed.epoch !== current.epoch) {
    throw authorityEpochRefusal({
      source: "the comparison token",
      presentedEpoch: parsed.epoch,
      currentEpoch: current.epoch,
      target: options.target,
      detail: `the token carries epoch ${parsed.epoch}; the current epoch is ${current.epoch}. Reopen the store and re-read before retrying.`,
    });
  }
  return {
    readRevision: parsed.revision,
    currentRevision: current.revision,
    current: parsed.revision === current.revision,
  };
}

/**
 * §3.1/§4.2 the request fingerprint of one state intent: the operation kind, the
 * record it addresses, the caller identity the receipt is bound to and the
 * operation's own SEMANTIC SELECTION — never the transport freshness (`expected`
 * revision, `session` reference, `operationId`) the caller happened to present.
 *
 * A repeat after a lost response is the same intent even when the caller
 * re-read the state and re-presented a fresh token (design R6/R7: "reuse receipt
 * provenance without demanding its historical revision still equal the current
 * revision"), so the fingerprint must not move with that token; a different
 * business payload still moves it and stays an operation conflict (A13).
 */
export function semanticRequestHash(input: {
  operation: string;
  address: Readonly<Record<string, string>>;
  caller: ExecutionCaller;
  intent: Readonly<Record<string, unknown>>;
}): string {
  return createHash("sha256")
    .update(
      serializeExecutionValue({
        operation: input.operation,
        address: input.address,
        caller: {
          session_id: input.caller.sessionId,
          role: input.caller.role,
          workflow_id: input.caller.workflowId,
        },
        intent: input.intent,
      }),
      "utf8",
    )
    .digest("hex");
}

/**
 * §4.1 the typed cause of one refusal a frame produced: the SAME error — code,
 * class and message unchanged — with the contract's `recovery` sidecar (and the
 * field facts beside it) merged into whatever details it already carried, so
 * `error.details.recoveryFacts` is the report and the prose is never the whole of
 * it. A value that is not an `Error` is returned untouched: no sidecar is ever
 * fabricated for a foreign value.
 */
export function withRecoveryDetails<T>(error: T, details: Record<string, unknown>): T {
  if (!(error instanceof Error)) return error;
  const target = error as { details?: Record<string, unknown> };
  target.details = { ...(target.details ?? {}), ...details };
  return error;
}

/** §4.2 the revision half of one state intent's freshness, as the frames report it. */
export type TokenFreshness = Readonly<{
  /** see docs/specs/architecture/store-authority.md - The record revision the caller's token carries (the state it had read). */
  readRevision: number;
  /** see docs/specs/architecture/store-authority.md - The record revision this transaction holds. */
  currentRevision: number;
  /** see docs/specs/architecture/store-authority.md - `false` when an accepted operation advanced the record since that read. */
  current: boolean;
}>;

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Store-side helpers
// ---------------------------------------------------------------------------

function corrupt(detail: string): StoreError {
  return new StoreError("store.corrupt", `${detail}; the execution authority cannot be verified`);
}

function storedJsonObject(text: unknown, what: string): Record<string, unknown> {
  if (typeof text !== "string") throw corrupt(`${what} is not a JSON string`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw corrupt(`${what} is not valid JSON (${(error as Error).message})`);
  }
  if (!isPlainObject(parsed)) throw corrupt(`${what} is not a JSON object`);
  return parsed;
}

function storedRevision(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw corrupt(`${what} is not a positive safe integer`);
  }
  return value;
}

function storedText(value: unknown, what: string): string {
  if (typeof value !== "string") throw corrupt(`${what} is not a string`);
  return value;
}

function validationRefusal(what: string, violations: Array<{ code: string; message: string }>): StoreError {
  return corrupt(`${what} does not validate (${violations.map((entry) => `${entry.code}: ${entry.message}`).join("; ")})`);
}

function readFrozenInput(json: unknown, what: string): GitInputPin | null {
  if (json === null || json === undefined) return null;
  if (typeof json !== "string") throw corrupt(`${what} is not a JSON string`);
  try {
    return readExecutionInputPin(json);
  } catch (error) {
    throw corrupt(`${what} is not a readable Git input pin (${(error as Error).message})`);
  }
}

type StoreIdentity = { storeId: string; epoch: number };

function sessionRef(store: StoreIdentity, workflowId: string, row: Record<string, unknown>): ExecutionSessionRef {
  if (row.role !== "coordinator") throw corrupt(`execution_sessions(${workflowId}) carries a non-coordinator role`);
  if (!isNonEmptyString(row.session_id)) throw corrupt(`execution_sessions(${workflowId}) carries an empty session identity`);
  if (typeof row.epoch !== "number" || !Number.isSafeInteger(row.epoch) || row.epoch < 0) {
    throw corrupt(`execution_sessions(${workflowId},${row.session_id}) carries a non-integer epoch`);
  }
  return {
    storeId: store.storeId,
    epoch: row.epoch,
    workflowId,
    role: "coordinator",
    sessionId: row.session_id,
  };
}
/** see docs/specs/architecture/store-authority.md
 * §2.2/§3.1 the workflow's integration merge lease as the DB holds it: ONE row
 * per workflow (the merge is workflow-wide and exclusive) carrying the claim
 * plus the tombstone a release leaves behind. A released row keeps its
 * revision, owner epoch and identity — the §3.1 ABA guard, because deleting it
 * would let a later claim reuse the same revision — and is not a claim: the
 * view reports `null` for it, exactly as the file route deletes the key on
 * release. A row that carries no `status` is a claim.
 */
type StoredIntegrationLease = {
  lease: IntegrationMergeLease;
  status: "held" | "released";
  revision: number;
  ownerEpoch: number;
};

function readIntegrationLease(json: unknown, what: string): IntegrationMergeLease {
  const lease = storedJsonObject(json, what);
  const validation = validateIntegrationMergeLease(lease);
  if (!validation.ok) throw validationRefusal(what, validation.violations);
  return lease as unknown as IntegrationMergeLease;
}

function readIntegrationLeaseRow(db: StoreDb, workflowId: string): StoredIntegrationLease | null {
  const row = db
    .prepare("select revision, owner_epoch, lease_json from execution_integration_leases where workflow_id = ?")
    .get(workflowId) as { revision?: unknown; owner_epoch?: unknown; lease_json?: unknown } | undefined;
  if (row === undefined) return null;
  const what = `execution_integration_leases(${workflowId}).lease_json`;
  const lease = readIntegrationLease(row.lease_json, what);
  const status = lease.status;
  if (status !== undefined && status !== "held" && status !== "released") {
    throw corrupt(`${what} carries status ${JSON.stringify(status)}, which is neither held nor released`);
  }
  return {
    lease,
    status: status === "released" ? "released" : "held",
    revision: storedRevision(row.revision, `execution_integration_leases(${workflowId}).revision`),
    ownerEpoch: storedRevision(row.owner_epoch, `execution_integration_leases(${workflowId}).owner_epoch`),
  };
}

/** see docs/specs/architecture/store-authority.md
 * §2.2 the workflow header's `state_json` guards, in refusal order: the row must
 * describe its own key, the blocks another table owns stay refused rather than
 * silently dropped, and the remainder must validate as a snapshot. Both readers
 * of the graph — `readWorkflowView` and the branch-ownership projection — run
 * exactly this chain.
 */
function refuseWorkflowStateJson(state: Record<string, unknown>, workflowId: string): void {
  if (state.id !== workflowId) {
    throw corrupt(
      `execution_workflows(${workflowId}).state_json carries id ${JSON.stringify(state.id)} and does not describe its own key`,
    );
  }
  if (state.plans !== undefined || state.integration_merge_lease !== undefined || state.coordinator_session !== undefined) {
    throw corrupt(
      `execution_workflows(${workflowId}).state_json carries plans/integration_merge_lease/coordinator_session, which are owned by ` +
        `execution_plans/execution_integration_leases/execution_sessions`,
    );
  }
  const validation = validateWorkflowSnapshot({ ...state, plans: [] });
  if (!validation.ok) {
    throw validationRefusal(`execution_workflows(${workflowId}).state_json`, validation.violations);
  }
}

/** see docs/specs/architecture/store-authority.md
 * §2.2 the plan row's `state_json` guards, in refusal order: `coordination` and
 * `execution_lease` are owned by `coordination_json`, then the row must describe
 * its own key, then the remainder must validate. `readWorkflowView` reads the
 * coordination column on top of this; the branch-ownership projection does not.
 */
function refusePlanStateJson(planState: Record<string, unknown>, workflowId: string, planId: string): void {
  if (planState.coordination !== undefined || planState.execution_lease !== undefined) {
    throw corrupt(
      `execution_plans(${workflowId},${planId}).state_json carries coordination/execution_lease, which are owned ` +
        `by coordination_json, not by the row state`,
    );
  }
  if (planState.id !== planId) {
    throw corrupt(
      `execution_plans(${workflowId},${planId}).state_json carries id ${JSON.stringify(planState.id)} and does not describe its own key`,
    );
  }
  const validation = validatePlanRow(planState);
  if (!validation.ok) {
    throw validationRefusal(`execution_plans(${workflowId},${planId}).state_json`, validation.violations);
  }
}

/** see docs/specs/architecture/store-authority.md - Assemble one workflow's view (workflow row, plans, sessions, leases, inputs). */
function readWorkflowView(
  db: StoreDb,
  store: StoreIdentity,
  workflowId: string,
): ExecutionState["workflows"][number] {
  const workflowRow = db
    .prepare("select revision, state_json from execution_workflows where workflow_id = ?")
    .get(workflowId) as { revision?: unknown; state_json?: unknown } | undefined;
  if (!workflowRow) {
    throw corrupt(`execution_registry lists workflow ${workflowId} without an execution_workflows row`);
  }
  const revision = storedRevision(workflowRow.revision, `execution_workflows(${workflowId}).revision`);
  const state = storedJsonObject(workflowRow.state_json, `execution_workflows(${workflowId}).state_json`);
  refuseWorkflowStateJson(state, workflowId);

  const sessions = db
    .prepare("select role, session_id, epoch, state from execution_sessions where workflow_id = ? and role = 'coordinator'")
    .all(workflowId) as Array<Record<string, unknown>>;
  const activeSessions = sessions.filter((entry) => entry.state === "active");
  const inputs = db
    .prepare("select plan_id, input_pin_json from execution_inputs where workflow_id = ?")
    .all(workflowId) as Array<Record<string, unknown>>;
  const integrationRow = readIntegrationLeaseRow(db, workflowId);
  const coordinatorRow = activeSessions.find((row) => row.role === "coordinator");
  const integrationLease = integrationRow === null || integrationRow.status === "released" ? null : integrationRow.lease;

  const planRows = db
    .prepare(
      "select plan_id, revision, ordinal, state_json, coordination_json from execution_plans " +
        "where workflow_id = ? order by ordinal",
    )
    .all(workflowId) as Array<{
    plan_id?: unknown;
    revision?: unknown;
    ordinal?: unknown;
    state_json?: unknown;
    coordination_json?: unknown;
  }>;

  const planTokens: Record<string, ExecutionToken> = {};
  const plans: ExecutionPlanView[] = [];
  const planIds = planRows.map((entry) => storedText(entry.plan_id, `execution_plans(${workflowId}).plan_id`));
  // see docs/specs/architecture/store-authority.md - §D/§A1 the snapshot shape the SHARED route rules read: the workflow header
  // owns no plans (they are `execution_plans` rows), so the row identities are
  // projected in here once and whether a plan is the single row of a standalone
  // development workflow stays exactly the shared rule's decision.
  const routeSnapshot = {
    ...(state as unknown as WorkflowSnapshot),
    plans: planIds.map((planId) => ({ id: planId }) as PlanRow),
  } as WorkflowSnapshot;
  for (const row of planRows) {
    const planId = storedText(row.plan_id, `execution_plans(${workflowId}).plan_id`);
    const planRevision = storedRevision(row.revision, `execution_plans(${workflowId},${planId}).revision`);
    const planState = storedJsonObject(row.state_json, `execution_plans(${workflowId},${planId}).state_json`);
    const storedCoordination = storedJsonObject(
      row.coordination_json,
      `execution_plans(${workflowId},${planId}).coordination_json`,
    );
    // see docs/specs/architecture/store-authority.md - §2.2: the plan state is the row minus `coordination`/`execution_lease`, and
    // the stored coordination block is the block minus `revision`/`session`.
    // Anything else is a second authority or a session credential in the DB and
    // refuses instead of being merged.
    refusePlanStateJson(planState, workflowId, planId);
    if (storedCoordination.revision !== undefined || storedCoordination.session !== undefined) {
      throw corrupt(
        `execution_plans(${workflowId},${planId}).coordination_json carries revision/session, which live in the ` +
          `revision column and in execution_sessions; the DB authority stores neither`,
      );
    }
    // The row column is the revision; the stored block carries the rest (§2.2).
    // see packages/engine/src/domains/workflow/workflow.ts (rowValidationRoute: the same rule decides the route the view publishes)
    const route = rowValidationRoute(routeSnapshot, planState as PlanRow);
    const coordinationViolations = storedCoordinationViolations(storedCoordination, {
      revision: planRevision,
      route,
      what: `execution_plans(${workflowId},${planId}).coordination_json`,
    });
    if (coordinationViolations.length > 0) {
      throw validationRefusal(`execution_plans(${workflowId},${planId}).coordination_json`, coordinationViolations);
    }
    const hasCoordination = Object.keys(storedCoordination).length > 0;
    const inputRow = inputs.find((entry) => entry.plan_id === planId);
    const projectedCoordination = { revision: planRevision, ...storedCoordination };
    planTokens[planId] = executionToken("plan", store.storeId, store.epoch, [workflowId, planId], planRevision);
    plans.push({
      workflow: state as unknown as ExecutionPlanView["workflow"],
      plan: planState as unknown as ExecutionPlanView["plan"],
      coordination: hasCoordination ? (projectedCoordination as unknown as RowCoordination) : null,
      integrationLease,
      frozenInput: inputRow
        ? readFrozenInput(inputRow.input_pin_json, `execution_inputs(${workflowId},${planId}).input_pin_json`)
        : null,
      deliveryRoute: route === "integration" ? "integration" : route === "standalone-development" ? "development" : "report-only",
    });
  }

  return {
    workflowToken: executionToken("workflow", store.storeId, store.epoch, [workflowId], revision),
    planTokens,
    state: state as unknown as ExecutionState["workflows"][number]["state"],
    plans,
    coordinator: coordinatorRow ? sessionRef(store, workflowId, coordinatorRow) : null,
    integrationLease,
  };
}

/** see docs/specs/architecture/store-authority.md
 * The facts a closed lifecycle still serves about itself: the attribution its
 * surviving terminal receipt recorded (the prune keeps exactly that one) and
 * the plan-row inventory the close left behind — the baseline a later plan-file
 * move is detectable against. A header with no surviving receipt serves none of
 * them: an absent fact is never invented from the header.
 *
 * The source is the TERMINAL MUTATION's receipt, not the newest workflow row: a
 * later terminal-era write (the attested lease release) adds its own receipt,
 * and taking that one would serve a takeover as if the close never happened.
 * The terminal mutation is the lifecycle close, and it is the one workflow-level
 * receipt that records the lifecycle attribution — so the projection binds to
 * the newest receipt that carries `actor_session_id`.
 */
function terminalProjection(
  db: StoreDb,
  store: StoreIdentity,
  workflowId: string,
): Pick<NonNullable<ExecutionState["terminalUnregistered"]>[number], "actor_session_id" | "reason" | "warnings" | "plans"> {
  const facts: Partial<Pick<ExecutionRead<unknown>, "actor_session_id" | "reason" | "holder_live_warning">> = (db
    .prepare("select result_json from execution_operations where workflow_id = ? and epoch = ? and plan_id is null order by rowid desc")
    .all(workflowId, store.epoch) as Array<{ result_json?: unknown }>)
    .map((row) => storedReceiptFacts(storedJsonObject(row.result_json, `execution_operations(${workflowId}).result_json`)))
    .find((candidate) => candidate.actor_session_id !== undefined) ?? {};
  const warning = holderLiveWarningOf(facts.holder_live_warning);
  const plans = (db
    .prepare("select plan_id, state_json from execution_plans where workflow_id = ? order by ordinal")
    .all(workflowId) as Array<{ plan_id?: unknown; state_json?: unknown }>)
    .map((row) => {
      const planId = storedText(row.plan_id, `execution_plans(${workflowId}).plan_id`);
      const state = storedJsonObject(row.state_json, `execution_plans(${workflowId},${planId}).state_json`);
      const validation = validatePlanRow(state);
      if (!validation.ok) throw validationRefusal(`execution_plans(${workflowId},${planId}).state_json`, validation.violations);
      return { id: planId, file: state.file as string, status: state.status as string };
    });
  return {
    ...(facts.actor_session_id === undefined ? {} : { actor_session_id: facts.actor_session_id }),
    ...(facts.reason === undefined ? {} : { reason: facts.reason }),
    ...(warning === undefined ? {} : { warnings: [warning] }),
    ...(plans.length === 0 ? {} : { plans }),
  };
}

/** see docs/specs/architecture/store-authority.md - The whole graph in the caller's transaction: registry order is creation order. */
function readExecutionGraph(db: StoreDb, store: StoreIdentity, meta: ExecutionMeta, includeTerminal = true): ExecutionState {
  const registry = db
    .prepare("select workflow_id, entry_json from execution_registry order by rowid")
    .all() as Array<{ workflow_id?: unknown; entry_json?: unknown }>;
  const entries: WorkflowEntry[] = [];
  const workflows: ExecutionState["workflows"] = [];
  const registeredIds = new Set<string>();
  for (const row of registry) {
    const workflowId = storedText(row.workflow_id, "execution_registry.workflow_id");
    const entry = storedJsonObject(row.entry_json, `execution_registry(${workflowId}).entry_json`);
    const validation = validateWorkflowEntry(entry);
    if (!validation.ok) throw validationRefusal(`execution_registry(${workflowId}).entry_json`, validation.violations);
    if (entry.id !== workflowId) {
      throw corrupt(`execution_registry(${workflowId}).entry_json carries id ${JSON.stringify(entry.id)}`);
    }
    registeredIds.add(workflowId);
    entries.push(entry as unknown as WorkflowEntry);
    workflows.push(readWorkflowView(db, store, workflowId));
  }
  if (!includeTerminal) {
    return {
      root: { version: 2, updated_at: meta.rootUpdatedAt, workflows: entries },
      workflows,
    };
  }
  const terminalUnregistered: NonNullable<ExecutionState["terminalUnregistered"]> = [];
  const terminalAdoptions: NonNullable<ExecutionState["terminalAdoptions"]> = [];
  const headers = db.prepare("select workflow_id, revision, state_json from execution_workflows order by rowid")
    .all() as Array<{ workflow_id?: unknown; revision?: unknown; state_json?: unknown }>;
  for (const row of headers) {
    const id = storedText(row.workflow_id, "execution_workflows.workflow_id");
    if (registeredIds.has(id)) continue;
    const state = storedJsonObject(row.state_json, `execution_workflows(${id}).state_json`);
    if (state.status !== "completed" && state.status !== "stopped" && state.status !== "failed") continue;
    const revision = storedRevision(row.revision, `execution_workflows(${id}).revision`);
    if (isNonEmptyString(state.lifecycle_adopted_at) && isNonEmptyString(state.adopt_reason) &&
        isNonEmptyString(state.adoption_actor_session_id) && isNonEmptyString(state.adoption_operation_id)) {
      terminalAdoptions.push({
        id, status: state.status, revision,
        token: executionToken("workflow", store.storeId, store.epoch, [id], revision),
        lifecycle_adopted_at: state.lifecycle_adopted_at,
        adopt_reason: state.adopt_reason,
        actor_session_id: state.adoption_actor_session_id,
        operation_id: state.adoption_operation_id,
      });
    } else {
      terminalUnregistered.push({
        id, status: state.status, revision,
        token: executionToken("workflow", store.storeId, store.epoch, [id], revision),
        ...terminalProjection(db, store, id),
      });
    }
  }
  return {
    root: { version: 2, updated_at: meta.rootUpdatedAt, workflows: entries },
    workflows,
    ...(terminalUnregistered.length === 0 ? {} : { terminalUnregistered }),
    ...(terminalAdoptions.length === 0 ? {} : { terminalAdoptions }),
  };
}

/** The committed receipt identity of one operation id, or null — a READ, never a probe write. */
export async function readOperationReceipt(
  context: StoreContext,
  operationId: string,
): Promise<{ operationId: string; workflowId: string; requestHash: string; result: unknown } | null> {
  if (!isNonEmptyString(operationId)) throw invalidInput("Invalid operation id: a non-empty value is required; inspect registered workflows with mstar status validate.");
  return withExecutionReadTransaction(context, (tx) => {
    const row = readCommittedOperation(tx.db, tx.epoch, operationId);
    if (row === null) return null;
    if (row.storeId !== tx.storeId) {
      throw new ExecutionError(
        "store.corrupt",
        `operation ${JSON.stringify(operationId)} carries store ${JSON.stringify(row.storeId)} but this authority is ${JSON.stringify(tx.storeId)}; the row is not served.`,
      );
    }
    let result: unknown;
    try {
      result = JSON.parse(row.resultJson);
    } catch {
      throw new ExecutionError("store.corrupt", `operation ${JSON.stringify(operationId)} has an unreadable recorded result; restore the store before replaying.`);
    }
    return { operationId, workflowId: row.workflowId, requestHash: row.requestHash, result };
  });
}

/** The newest workflow-level receipt whose operation id carries one of `suffixes`, or null — read-only. */
export async function readLatestTransitionReceipt(
  context: StoreContext,
  workflowId: string,
): Promise<{ operationId: string; workflowId: string; requestHash: string; kind: "lifecycle" | "reopen"; result: unknown } | null> {
  return withExecutionReadTransaction(context, (tx) => {
    const rows = tx.db
      .prepare("select operation_id, request_hash, store_id, workflow_id, result_json from execution_operations where workflow_id = ? and epoch = ? and plan_id is null order by rowid desc")
      .all(workflowId, tx.epoch) as Array<{ operation_id: string; request_hash: string; store_id: string; workflow_id: string; result_json: string }>;
    const row = rows.find((candidate) => {
      try {
        const receipt = JSON.parse(candidate.result_json) as { operation_kind?: unknown };
        return receipt.operation_kind === "lifecycle" || receipt.operation_kind === "reopen";
      } catch {
        return false;
      }
    });
    if (row === undefined) return null;
    if (row.store_id !== tx.storeId) {
      throw new ExecutionError("store.corrupt", `operation ${JSON.stringify(row.operation_id)} carries store ${JSON.stringify(row.store_id)} but this authority is ${JSON.stringify(tx.storeId)}; the row is not served.`);
    }
    let result: unknown;
    try {
      result = JSON.parse(row.result_json);
    } catch {
      throw new ExecutionError("store.corrupt", `operation ${JSON.stringify(row.operation_id)} has an unreadable recorded result; restore the store before replaying.`);
    }
    const kind = (JSON.parse(row.result_json) as { operation_kind?: unknown }).operation_kind;
    return { operationId: row.operation_id, workflowId: row.workflow_id, requestHash: row.request_hash, kind: kind === "lifecycle" ? "lifecycle" : "reopen", result };
  });
}

export async function readExecutionState(context: StoreContext): Promise<ExecutionRead<ExecutionState>> {
  return withExecutionReadTransaction(context, (tx) => ({
    data: readExecutionGraph(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, tx.execution),
    token: executionToken("root", tx.storeId, tx.epoch, [], tx.execution.revision),
    storeId: tx.storeId,
    epoch: tx.epoch,
  }));
}

/** Read registered active workflows only, skipping closed terminal history scans. */
export async function readActiveExecutionState(context: StoreContext): Promise<ExecutionRead<ExecutionState>> {
  return withExecutionReadTransaction(context, (tx) => ({
    data: readExecutionGraph(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, tx.execution, false),
    token: executionToken("root", tx.storeId, tx.epoch, [], tx.execution.revision),
    storeId: tx.storeId,
    epoch: tx.epoch,
  }));
}

/**
 * see docs/specs/architecture/store-authority.md — the seat predicate itself is owned by `addressedSessionIsLive`,
 * shared with `liveSession`, so reads cannot drift from the write route.
 *
 * The READ looks up the CALLER's own coordinator row and requires it ACTIVE at the store's current epoch; it does not
 * validate an incoming session reference (no reference store/epoch fence), because a read has no effect to authorize.
 * `resolveWorkflowSession` remains the write route: it fences the reference via `assertReferenceAuthority` first.
 */
export async function holdsLiveCoordinatorSession(
  context: StoreContext,
  workflowId: string,
  sessionId: string,
): Promise<boolean> {
  return withExecutionReadTransaction(context, (tx) => {
    const rows = readSessionRows(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, workflowId);
    return addressedSessionIsLive(rows, sessionId, tx.epoch);
  });
}

/**
 * One ACTIVE lifecycle reduced to the facts branch-ownership collection reads
 * (`collectActiveLifecycleBranches`): the workflow id, its branch anchors and
 * each plan row's identity plus the branch metadata. `branch` and `metadata`
 * are passed through verbatim so the collection's own shape guards decide.
 */
export type ActiveLifecycleBranchDoc = {
  id: string;
  branch?: unknown;
  plans: Array<{ id: string; metadata?: unknown }>;
};

/**
 * §3 the branch-ownership projection of the ACTIVE graph: the same registry
 * membership, workflow headers and plan rows `readExecutionState` reads, with
 * only the columns branch ownership uses. Tokens, coordination blocks, merge
 * leases, sessions, frozen inputs and terminal receipts are NOT read, so cost
 * follows the ownership question (workflows × plan rows) instead of the whole
 * graph. Refusals are the same vocabulary as `readExecutionState`
 * (`execution.not-active`, `store.corrupt`) for every row it does read; a
 * damaged column this projection does not read is not surfaced here.
 */
export async function readActiveLifecycleBranchDocs(context: StoreContext): Promise<ActiveLifecycleBranchDoc[]> {
  return withExecutionReadTransaction(context, (tx) => {
    const registry = tx.db
      .prepare("select workflow_id, entry_json from execution_registry order by rowid")
      .all() as Array<{ workflow_id?: unknown; entry_json?: unknown }>;
    const docs: ActiveLifecycleBranchDoc[] = [];
    for (const row of registry) {
      const workflowId = storedText(row.workflow_id, "execution_registry.workflow_id");
      const entry = storedJsonObject(row.entry_json, `execution_registry(${workflowId}).entry_json`);
      const entryValidation = validateWorkflowEntry(entry);
      if (!entryValidation.ok) {
        throw validationRefusal(`execution_registry(${workflowId}).entry_json`, entryValidation.violations);
      }
      if (entry.id !== workflowId) {
        throw corrupt(`execution_registry(${workflowId}).entry_json carries id ${JSON.stringify(entry.id)}`);
      }
      const header = tx.db
        .prepare("select state_json from execution_workflows where workflow_id = ?")
        .get(workflowId) as { state_json?: unknown } | undefined;
      if (!header) {
        throw corrupt(`execution_registry lists workflow ${workflowId} without an execution_workflows row`);
      }
      const state = storedJsonObject(header.state_json, `execution_workflows(${workflowId}).state_json`);
      refuseWorkflowStateJson(state, workflowId);
      const planRows = tx.db
        .prepare("select plan_id, state_json from execution_plans where workflow_id = ? order by ordinal")
        .all(workflowId) as Array<{ plan_id?: unknown; state_json?: unknown }>;
      const plans: ActiveLifecycleBranchDoc["plans"] = [];
      for (const planRow of planRows) {
        const planId = storedText(planRow.plan_id, `execution_plans(${workflowId}).plan_id`);
        const planState = storedJsonObject(planRow.state_json, `execution_plans(${workflowId},${planId}).state_json`);
        // see docs/specs/architecture/store-authority.md - The same row-state chain `readWorkflowView` applies; this projection
        // reads no coordination column, so nothing else guards the row here.
        refusePlanStateJson(planState, workflowId, planId);
        plans.push({ id: planId, metadata: planState.metadata });
      }
      docs.push({ id: workflowId, branch: state.branch, plans });
    }
    return docs;
  });
}

/** One governing plan-row candidate projected from the ACTIVE graph. */
export type ExecutionPlanRowMatch = {
  workflowId: string;
  row: Record<string, unknown>;
  state: ExecutionState["workflows"][number]["state"];
};

/**
 * §3 the registration ADMISSION verdict for one plan id, projected INSIDE the
 * same read-only transaction that reads the graph (issue #428 round-5
 * contract): governing-row selection and its absence/ambiguity classification
 * are computed over ONE consistent engine-owned snapshot, never over a graph
 * a concurrent commit has already superseded. The sdd vocabulary that refuses
 * on the verdict stays with the resolver — this read is the transactional
 * state the fail-closed judgment runs on. Store-level verdicts (absent ->
 * `store.not-initialized`, staged -> `execution.not-active`, damaged ->
 * `store.corrupt`) refuse out of the same transaction.
 */
export type ExecutionPlanAdmission =
  | { kind: "absent"; graph: ExecutionState }
  | { kind: "ambiguous"; graph: ExecutionState; workflowIds: string[] }
  | ({ kind: "row"; graph: ExecutionState } & ExecutionPlanRowMatch);

export async function readExecutionPlanAdmission(
  context: StoreContext,
  planId: string,
): Promise<ExecutionPlanAdmission> {
  return withExecutionReadTransaction(context, (tx) => {
    const graph = readExecutionGraph(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, tx.execution);
    const matches: ExecutionPlanRowMatch[] = [];
    for (const workflow of graph.workflows) {
      for (const view of workflow.plans) {
        if (rowPlanIds(view.plan).includes(planId)) {
          matches.push({ workflowId: workflow.state.id, row: view.plan as Record<string, unknown>, state: workflow.state });
          break; // see docs/specs/architecture/store-authority.md - one row per workflow is enough
        }
      }
    }
    if (matches.length === 0) return { kind: "absent", graph };
    if (matches.length > 1) {
      // Only a PLAN lifecycle owns an executable plan target, so a lawful
      // iteration row next to its plan owner is not ambiguity. More than one
      // plan owner is still refused.
      // see packages/engine/src/domains/workflow/execution-registration.ts
      const planOwners = matches.filter((match) => match.state.type === "plan");
      if (planOwners.length === 1) return { kind: "row", graph, ...planOwners[0]! };
      return { kind: "ambiguous", graph, workflowIds: (planOwners.length > 1 ? planOwners : matches).map((match) => match.workflowId) };
    }
    return { kind: "row", graph, ...matches[0]! };
  });
}
/**
 * Read the cleanup safety universe from ACTIVE authority, including retained
 * workflow rows that are no longer members of the root registry.
 */
export async function readExecutionCleanupSnapshots(
  context: StoreContext,
  workflowId: string,
): Promise<{ selected: WorkflowSnapshot; workflows: readonly WorkflowSnapshot[] }> {
  if (!isNonEmptyString(workflowId)) throw new CoordinationError("coordination.invalid-input", "Invalid workflowId: a non-empty value is required. Inspect registered workflows with mstar status validate.");
  return withExecutionReadTransaction(context, (tx) => {
    const store = { storeId: tx.storeId, epoch: tx.epoch };
    const registered = readExecutionGraph(tx.db, store, tx.execution);
    const byId = new Map<string, WorkflowSnapshot>();
    for (const workflow of registered.workflows) byId.set(workflow.state.id, cleanupSnapshot(workflow));
    const retained = tx.db.prepare("select workflow_id from execution_workflows order by rowid").all() as Array<{ workflow_id?: unknown }>;
    for (const row of retained) {
      const id = storedText(row.workflow_id, "execution_workflows.workflow_id");
      if (!byId.has(id)) byId.set(id, cleanupSnapshot(readWorkflowView(tx.db, store, id)));
    }
    const selected = byId.get(workflowId);
    if (selected === undefined) {
      throw new CoordinationError(
        "coordination.workflow-not-found",
        "The requested workflow is not registered in this execution authority. Inspect registered workflows with mstar status validate; if none remain, no workflow-scoped cleanup can be selected.",
        { workflow_id: workflowId },
      );
    }
    return { selected, workflows: [...byId.values()] };
  });
}

/** A later registration may reuse an id whose discard receipt survives. Read both in one snapshot. */
export async function readRetainedWorkflowStatus(context: StoreContext, workflowId: string): Promise<string | null> {
  return withExecutionReadTransaction(context, (tx) => {
    const header = tx.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflowId) as { state_json: unknown } | undefined;
    if (header) {
      const state = storedJsonObject(header.state_json, "execution_workflows.state_json");
      refuseWorkflowStateJson(state, workflowId);
      return storedText(state.status, "execution_workflows.status");
    }
    const receipt = tx.db.prepare(
      "select json_extract(result_json, '$.data.status') as status from execution_operations " +
        "where workflow_id = ? and epoch = ? and plan_id is null " +
        "and json_type(result_json, '$.data.discarded') = 'object' " +
        "and json_extract(result_json, '$.data.workflowId') = ? order by rowid desc limit 1",
    ).get(workflowId, tx.epoch, workflowId) as { status: unknown } | undefined;
    return receipt ? storedText(receipt.status, "execution_operations.discard.status") : null;
  });
}

function cleanupSnapshot(workflow: ExecutionState["workflows"][number]): WorkflowSnapshot {
  return {
    ...(workflow.state as unknown as WorkflowSnapshot),
    ...(workflow.integrationLease === null ? {} : { integration_merge_lease: workflow.integrationLease }),
    plans: workflow.plans.map(({ plan, coordination }) => ({
      ...plan,
      ...(coordination === null ? {} : { coordination }),
    })),
  };
}

/**
 * §3 the same consistent state read INSIDE a transaction the caller already
 * owns — the receipt payload of a transition that returns the whole graph (its
 * accepted effect as committed, which is why a terminal transition's receipt no
 * longer lists the workflow it just unregistered). A second read handle here
 * would be the nested transaction §4.1 refuses.
 *
 * `execution_meta` is read from THIS transaction rather than reused from the
 * snapshot `withExecutionTransaction` read at `BEGIN`, because the accepted
 * transition's own writes may have advanced the root revision and its timestamp
 * after that snapshot (`recordRootMembershipLoss` on a terminal close). The
 * receipt must witness the COMMITTED root revision — it is the token the caller
 * stores back as CAS, and a fresh `readExecutionState` would observe exactly
 * this row — which is the same arithmetic the creation writer performs when it
 * builds its receipt from the metadata it just advanced.
 */
export function readExecutionStateGraph(tx: ExecutionTransaction): ExecutionRead<ExecutionState> {
  const meta = readExecutionMetaRow(tx.db);
  return {
    data: readExecutionGraph(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, meta),
    token: executionToken("root", tx.storeId, tx.epoch, [], meta.revision),
    storeId: tx.storeId,
    epoch: tx.epoch,
  };
}

/** see docs/specs/architecture/store-authority.md
 * Live legacy execution sources of a control harness. The v2/v1 root register is
 * the file at the harness root; snapshots and `sessions/*.json` envelopes live
 * under the workflow tree. Append-only notes are a separate history ledger, not
 * execution authority. Archived history under `<harness>/archived/` is read-only
 * provenance and does not block an empty initialization.
 */
function assertNoLegacyExecutionSources(context: StoreContext): void {
  const harnessDir = dirname(storeDbPath(context));
  const workflowDir = resolveWorkflowDir(harnessDir, { harnessDir });
  const sources: string[] = [];
  const statusPath = join(harnessDir, "status.json");
  try {
    lstatSync(statusPath);
    sources.push(statusPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") sources.push(`${statusPath} (unreadable)`);
  }
  let workflowRootIsDirectory = false;
  try {
    const info = lstatSync(workflowDir);
    workflowRootIsDirectory = info.isDirectory() && !info.isSymbolicLink();
    if (!workflowRootIsDirectory) sources.push(workflowDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") sources.push(`${workflowDir} (unreadable)`);
  }
  if (workflowRootIsDirectory) {
    let entries: Dirent[];
    try {
      entries = readdirSync(workflowDir, { withFileTypes: true });
    } catch {
      entries = [];
      sources.push(`${workflowDir} (unreadable)`);
    }
    for (const entry of entries) {
      const dir = join(workflowDir, entry.name);
      if (entry.isSymbolicLink()) {
        sources.push(dir);
        continue;
      }
      if (!entry.isDirectory()) continue;
      const path = join(dir, WORKFLOW_SNAPSHOT_FILE);
      try {
        lstatSync(path);
        sources.push(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") sources.push(`${path} (unreadable)`);
      }
      const sessionsDir = join(dir, "sessions");
      try {
        const info = lstatSync(sessionsDir);
        if (info.isSymbolicLink() || !info.isDirectory()) {
          sources.push(sessionsDir);
        } else {
          let sessions: Dirent[];
          try {
            sessions = readdirSync(sessionsDir, { withFileTypes: true });
          } catch {
            sessions = [];
            sources.push(`${sessionsDir} (unreadable)`);
          }
          for (const session of sessions) {
            if (session.name.endsWith(".json")) sources.push(join(sessionsDir, session.name));
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") sources.push(`${sessionsDir} (unreadable)`);
      }
    }
  }
  if (sources.length > 0) {
    throw new ExecutionError(
      "execution.not-empty",
      `the control harness at ${harnessDir} still holds live file-era execution sources: ${sources.join(", ")}. ` +
        `Execution state is never imported: use the 5.x release line bridge described in docs/migration-6.0.md to ` +
        `retire the inputs and upgrade, or move them aside deliberately; then rerun mstar store init. ` +
        `Nothing was created or modified.`,
    );
  }
}

/** §3: the store must already be the ACTIVE execution authority.
 * see docs/specs/architecture/store-authority.md */
function assertActiveStoreAuthority(db: StoreDb): void {
  const authority = readStoreAuthority(db).authorityState;
  if (typeof authority !== "string") throw corrupt("store_meta is missing");
  if (authority !== "active") {
    throw new ExecutionError(
      "store.not-active",
      `the execution store is ${authority}; ` +
        (authority === "staged"
          ? "this staged execution store comes from a retired legacy-input discard: finish or abandon that discard on the " +
            "5.x release line described in docs/migration-6.0.md, move the staged store and its sidecars aside, then " +
            "initialize a fresh execution store with mstar store init"
          : "a store written by another build is never upgraded - recover work items from Git and collaboration and " +
            "initialize a fresh execution store with mstar store init") +
        "; nothing was modified.",
    );
  }
}

/** see docs/specs/architecture/store-authority.md - §3: no execution records and no catalog execution binding may exist yet. */
function assertExecutionDomainEmpty(db: StoreDb, meta: ExecutionMeta): void {
  if (meta.authorityState === "staged") {
    throw new ExecutionError(
      "execution.not-active",
      "the execution authority is staged from a retired legacy-input discard. Finish or abandon it on the 5.x release line " +
        "described in docs/migration-6.0.md, then initialize a fresh execution store with mstar store init; nothing was modified.",
    );
  }
  if (meta.authorityState === "active") {
    throw new ExecutionError(
      "execution.not-empty",
      "the execution authority is already active. Initialization is create-only and never resets a live " +
        "execution domain; nothing was modified \u2014 initialization has no continuation against an active domain, so operate it " +
        "through its own verbs.",
    );
  }
  const tables = [
    "execution_workflows",
    "execution_registry",
    "execution_plans",
    "execution_sessions",
    "execution_integration_leases",
    "execution_inputs",
    "execution_operations",
  ];
  for (const table of tables) {
    const row = db.prepare(`select count(*) as n from ${table}`).get() as { n?: unknown } | undefined;
    const count = typeof row?.n === "number" ? row.n : 0;
    if (count > 0) {
      throw new ExecutionError(
        "execution.not-empty",
        `${table} already holds ${count} row(s). Initialization creates an empty execution authority and never ` +
          `clears or adopts existing records; nothing was modified \u2014 inspect the pre-existing records first: initialization ` +
          `is lawful only on a genuinely empty domain.`,
      );
    }
  }
}

/**
 * §3 create-only empty-execution initializer: require an active collaboration
 * store, no live execution sources and an empty execution domain, then flip
 * execution `legacy → active`, seed the empty root revision and advance the
 * store-wide epoch in ONE transaction. Collaboration rows are untouched; the
 * schema upgrade alone never activates execution. This is a real domain
 * initializer for a genuinely empty execution workspace, not a test flag, and it
 * is wired to no CLI.
 *
 * Serialization is the store's own: `withExecutionTransaction` opens
 * `BEGIN IMMEDIATE`, so two concurrent initializers serialize on SQLite and the
 * loser sees the winner's ACTIVE authority and refuses `execution.not-empty`.
 * The filesystem witness is re-checked immediately before commit, so a rogue
 * writer that lands a legacy source while this transaction is open still cannot
 * produce an ACTIVE authority beside it.
 */
export async function initializeExecutionAuthority(context: StoreContext): Promise<ExecutionRead<ExecutionState>> {
  assertNoLegacyExecutionSources(context);
  await withExecutionTransaction(context, (tx) => {
    assertActiveStoreAuthority(tx.db);
    assertExecutionDomainEmpty(tx.db, tx.execution);
    const now = new Date().toISOString();
    tx.db
      .prepare(
        "update execution_meta set authority_state = 'active', revision = revision + 1, root_updated_at = ?, " +
          "activated_at = ? where id = 1",
      )
      .run(now, now);
    tx.db.prepare("update store_meta set authority_epoch = authority_epoch + 1, revision = revision + 1 where id = 1").run();
    assertNoLegacyExecutionSources(context);
    tx.db.prepare("delete from execution_operations where epoch < ?").run(tx.epoch + 1);
    tx.db
      .prepare("delete from execution_collaboration_intents where execution_epoch < ?")
      .run(tx.epoch + 1);
  });
  return readExecutionState(context);
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Domain creation: workflow identity, registry membership, sealed inputs (§3)
// ---------------------------------------------------------------------------

/** see docs/specs/architecture/store-authority.md - §3.1: the operation kind the create request hash is namespaced by. */
const CREATE_WORKFLOW_OPERATION = "createExecutionWorkflow";

type ResolvedCreationPlan = {
  planId: string;
  /** see docs/specs/architecture/store-authority.md - The frozen row as supplied — the input of `executionInputHash`. */
  row: Record<string, unknown>;
};

/** §3 the resolved create request: identity, the entry/snapshot pair and the plan rows it seals. */
export type ResolvedCreation = {
  workflowId: string;
  entry: WorkflowEntry;
  snapshot: WorkflowSnapshot;
  plans: ResolvedCreationPlan[];
};

/** see docs/specs/architecture/store-authority.md - The single carrier of all caller-input refusals (§5 retains `coordination.*`). */
function invalidInput(detail: string): CoordinationError {
  return new CoordinationError("coordination.invalid-input", detail);
}

/** see docs/specs/architecture/store-authority.md - The single carrier of the create-only refusals: a lifecycle that is not new. */
function notNewLifecycle(detail: string): ExecutionError {
  return new ExecutionError("execution.not-empty", detail);
}

/**
 * §3 argument resolution for `createExecutionWorkflow`: caller scope, the
 * operation id, the entry/snapshot pair and its identity anchors, and the
 * snapshot's new/unbound/unleased/no-accepted-evidence requirement. Pure
 * argument checks — no store is opened, and nothing here can read or write
 * authority. A snapshot that carries coordinator binding, leases, delivery
 * evidence or a terminal status is a historical lifecycle: it belongs on the
 * migration route, never on the create-only path.
 *
 * The caller's session id is creator ATTRIBUTION, not a creation requirement:
 * an ACTIVE registration from a transport that carries no session identity
 * creates the workflow with a NULL `creator_session_id`, and the trust
 * boundary lives at bind time — the first coordinator bind adopts a
 * NULL-creator workflow once (§2.3), after which the creator fence holds.
 */
export function resolveCreateWorkflow(
  caller: ExecutionCaller,
  entry: unknown,
  snapshot: unknown,
  operationId: unknown,
): ResolvedCreation {
  if (!isPlainObject(caller)) {
    throw invalidInput("Invalid execution caller: a coordinator caller object is required. Inspect workflow authority with mstar status validate.");
  }
  assertOperationId(operationId);
  const entryGate = validateWorkflowEntry(entry);
  const snapshotGate = validateWorkflowSnapshot(snapshot);
  const violations = [...entryGate.violations, ...snapshotGate.violations];
  if (violations.length > 0) {
    throw new CoordinationError(
      "coordination.invalid-input",
      "Workflow entry/snapshot is invalid. Inspect registered workflow state with mstar status validate.",
      { violations: violations.map(({ code, message }) => ({ code, message })) },
    );
  }
  const workflow = entry as WorkflowEntry;
  const doc = snapshot as WorkflowSnapshot & Record<string, unknown>;
  const workflowId = workflow.id;

  if (caller.role !== "coordinator") {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `creating a workflow is a coordinator operation, and the caller is role ${JSON.stringify(caller.role)} \u2014 ` +
        `rerun through the coordinator identity of the transport that creates the workflow`,
    );
  }
  if (caller.workflowId !== workflowId) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `the caller belongs to workflow ${caller.workflowId}, not to the workflow ${workflowId} this request creates \u2014 ` +
        `a creation is addressed by the creating caller's own workflow id: rerun with a coordinator caller whose workflowId is ` +
        `${JSON.stringify(workflowId)}`,
    );
  }
  for (const field of ["id", "type", "started_at"] as const) {
    if (workflow[field] !== doc[field]) {
      throw invalidInput(
        `the workflow entry and its snapshot disagree on ${field}: entry ${JSON.stringify(workflow[field])}, ` +
          `snapshot ${JSON.stringify(doc[field])}. Registration fixes the identity anchors; creation never reconciles them.`,
      );
    }
  }
  if (doc.coordination !== undefined || doc.integration_merge_lease !== undefined || doc.delivery !== undefined) {
    throw notNewLifecycle(
      `snapshot ${workflowId} already carries a coordinator binding, an integration merge lease or delivery evidence. ` +
        `Creation writes a NEW, unbound, unleased lifecycle that owns no accepted evidence; an existing lifecycle ` +
        `is never created over \u2014 read it with mstar status validate and continue it through its own verbs. Nothing was created.`,
    );
  }
  if (isTerminalSnapshot(doc)) {
    throw notNewLifecycle(
      `snapshot ${workflowId} is ${doc.status}. Registry membership selects an ACTIVE lifecycle, so a terminal snapshot ` +
        `is never created into the root register; nothing was created \u2014 read the recorded terminal result with mstar status validate.`,
    );
  }

  const plans: ResolvedCreationPlan[] = [];
  const seen = new Set<string>();
  for (const row of doc.plans) {
    const planId = rowPlanId(row) as string;
    if (seen.has(planId)) {
      throw new CoordinationError("coordination.invalid-input", "Snapshot contains a duplicate plan identity. Inspect workflow rows with mstar status validate.", { workflow_id: workflowId, plan_id: planId });
    }
    seen.add(planId);
    // see docs/specs/architecture/store-authority.md - The row's own coordination block is accepted execution evidence
    // (prepared config, progress, completion) that a new lifecycle cannot
    // inherit; `execution_plans.coordination_json` owns it.
    if (row.execution_lease !== undefined || row.coordination !== undefined) {
      throw notNewLifecycle(
        `plan ${planId} of snapshot ${workflowId} already carries a coordination block or an execution lease. ` +
        `Creation writes unbound, unleased rows that own no accepted evidence; nothing was created \u2014 read the workflow ` +
        `that already holds the plan with mstar status validate and continue its existing rows.`,
      );
    }
    plans.push({ planId, row });
  }
  return { workflowId, entry: workflow, snapshot: doc, plans };
}

/** see docs/specs/architecture/store-authority.md
 * §3.1 request hash: operation kind, exact scope, expected token, caller
 * identity and payload, in the canonical value form. Reusing an operation id
 * with any other payload, scope, token or caller refuses
 * `execution.operation-conflict` instead of replaying a foreign receipt.
 */
function createWorkflowRequestHash(
  caller: ExecutionCaller,
  creation: ResolvedCreation,
  expected: ExecutionToken,
): string {
  return createHash("sha256")
    .update(
      serializeExecutionValue({
        operation: CREATE_WORKFLOW_OPERATION,
        workflow_id: creation.workflowId,
        expected,
        caller: {
          session_id: caller.sessionId,
          role: caller.role,
          workflow_id: caller.workflowId,
        },
        entry: creation.entry,
        snapshot: creation.snapshot,
      }),
      "utf8",
    )
    .digest("hex");
}

/** see docs/specs/architecture/store-authority.md - The committed receipt of one operation id on the current epoch, or `null`. */
function readCommittedOperation(
  db: StoreDb,
  epoch: number,
  operationId: string,
): { requestHash: string; storeId: string; workflowId: string; resultJson: string } | null {
  const row = db
    .prepare("select request_hash, store_id, workflow_id, result_json from execution_operations where epoch = ? and operation_id = ?")
    .get(epoch, operationId) as
    | { request_hash?: unknown; store_id?: unknown; workflow_id?: unknown; result_json?: unknown }
    | undefined;
  if (!row) return null;
  const what = `execution_operations(${epoch},${operationId})`;
  return {
    requestHash: storedText(row.request_hash, `${what}.request_hash`),
    storeId: storedText(row.store_id, `${what}.store_id`),
    workflowId: storedText(row.workflow_id, `${what}.workflow_id`),
    resultJson: storedText(row.result_json, `${what}.result_json`),
  };
}

/** see docs/specs/architecture/store-authority.md — the committed operation row a receipt lookup reads, without replay semantics. */
export function readCommittedOperationRow(
  tx: ExecutionTransaction,
  operationId: string,
): { requestHash: string; storeId: string; workflowId: string; resultJson: string } | null {
  return readCommittedOperation(tx.db, tx.epoch, operationId);
}

/** see docs/specs/architecture/store-authority.md
 * The recorded receipt of an idempotent retry. The caller's CAS is deliberately
 * NOT re-evaluated (the first attempt already advanced the revisions, so a
 * re-evaluated token would always look stale), but the receipt must still
 * belong to this store, epoch, workflow and addressed record — a contradictory
 * committed row is `store.corrupt` rather than a served success. `token`
 * names the address the receipt must carry: the root, or the session a bind
 * returned.
 */
function readCommittedReceipt<T>(
  recorded: { storeId: string; workflowId: string; resultJson: string },
  tx: ExecutionTransaction,
  operationId: string,
  workflowId: string,
  token: { kind: ExecutionKind; key: readonly string[] },
): ExecutionRead<T> {
  const what = `execution_operations(${tx.epoch},${operationId})`;
  if (recorded.storeId !== tx.storeId || recorded.workflowId !== workflowId) {
    throw corrupt(
      `${what} records store ${JSON.stringify(recorded.storeId)} and workflow ${JSON.stringify(recorded.workflowId)}, ` +
        `which is not the workflow ${workflowId} this request addresses`,
    );
  }
  const receipt = storedJsonObject(recorded.resultJson, `${what}.result_json`);
  const recordedToken = receipt.token;
  const parsed = parseExecutionToken(recordedToken);
  const sameKey =
    parsed.key.length === token.key.length && parsed.key.every((part, index) => part === token.key[index]);
  if (parsed.kind !== token.kind || parsed.storeId !== tx.storeId || parsed.epoch !== tx.epoch || !sameKey) {
    throw corrupt(
      `${what}.result_json carries a token that does not address ${token.kind} ${JSON.stringify(token.key)} of this ` +
        `store in this epoch`,
    );
  }
  if (!isNonEmptyString(receipt.storeId) || receipt.storeId !== tx.storeId || typeof receipt.epoch !== "number") {
    throw corrupt(`${what}.result_json does not record the store identity it was committed under`);
  }
  if (receipt.slim !== true && !isPlainObject(receipt.data)) throw corrupt(`${what}.result_json carries no execution state`);
  const recovery = receipt.operationRecovery;
  if (recovery !== undefined) {
    // see docs/specs/architecture/store-authority.md - Historical DB receipts stay READABLE: the envelope's own recovery fields
    // are validated (a corrupt row is still `store.corrupt`), but a retired
    // per-operation sidecar's `details` — the previous-seal provenance the
    // reseal producers no longer emit — is accepted as recorded diagnostic
    // payload rather than being re-asserted against a retired digest shape.
    if (
      !isPlainObject(recovery) ||
      !["applied", "already-satisfied", "partial", "unresolved"].includes(String(recovery.outcome)) ||
      !["none", "committed", "partial", "unknown"].includes(String(recovery.commitState)) ||
      !isPlainObject(recovery.target) ||
      !Array.isArray(recovery.applied) ||
      !Array.isArray(recovery.unresolved) ||
      !Array.isArray(recovery.resolvedFrom) ||
      !Array.isArray(recovery.warnings)
    ) {
      throw corrupt(`${what}.result_json carries an invalid recovery sidecar`);
    }
  }
  // see docs/specs/architecture/store-authority.md - Stored diagnostic payload; its envelope was checked above and a retired
  // `details` provenance is passed through unchanged for the reader.
  const storedRecovery = recovery as ExecutionReceiptRecovery | undefined;
  if (receipt.slim === true) {
    const live = readExecutionStateGraph(tx);
    return { ...live, ...(storedRecovery === undefined ? {} : { operationRecovery: storedRecovery }), ...storedReceiptFacts(receipt) } as ExecutionRead<T>;
  }
  return {
    data: receipt.data as T,
    token: recordedToken as ExecutionToken,
    storeId: receipt.storeId,
    epoch: receipt.epoch,
    ...(storedRecovery === undefined ? {} : { operationRecovery: storedRecovery }),
    ...storedReceiptFacts(receipt),
  };
}

/** see docs/specs/architecture/store-authority.md - A stored `HolderLiveWarning` fact, or `undefined` when the record is not one. */
function holderLiveWarningOf(value: unknown): HolderLiveWarning | undefined {
  return isPlainObject(value) &&
    value.code === "recovery.holder-live" &&
    isNonEmptyString(value.holder) &&
    typeof value.epoch === "number" &&
    value.observed_state === "active" &&
    isNonEmptyString(value.attested_at)
    ? (value as HolderLiveWarning)
    : undefined;
}

/** see docs/specs/architecture/store-authority.md
 * The attribution facts a stored receipt may carry at its top level; a receipt
 * that never recorded one serves it absent. A recover receipt records its
 * holder-live warning inside its own `recovery` provenance block, so the replay
 * serves that one at the same top-level position as the close's carried copy.
 */
function storedReceiptFacts(
  receipt: Record<string, unknown>,
): Partial<Pick<ExecutionRead<unknown>, "actor_session_id" | "reason" | "operation_kind" | "holder_live_warning">> {
  const recovery = isPlainObject(receipt.recovery) ? receipt.recovery : undefined;
  // see docs/specs/architecture/store-authority.md - A warning is a TYPED record, not any object: the top-level copy passes the
  // same gate the terminal projection uses, so a replay never serves a malformed
  // shape as a `HolderLiveWarning`.
  const warning = holderLiveWarningOf(receipt.holder_live_warning) ?? holderLiveWarningOf(recovery?.holder_live_warning);
  return {
    ...(typeof receipt.actor_session_id === "string" ? { actor_session_id: receipt.actor_session_id } : {}),
    ...(typeof receipt.reason === "string" ? { reason: receipt.reason } : {}),
    ...(typeof receipt.operation_kind === "string" ? { operation_kind: receipt.operation_kind } : {}),
    ...(warning === undefined ? {} : { holder_live_warning: warning }),
  };
}

/** see docs/specs/architecture/store-authority.md - §3: create-only identity — an existing workflow row is never re-registered. */
function assertWorkflowIdentityIsNew(db: StoreDb, workflowId: string): void {
  const row = db.prepare("select revision from execution_workflows where workflow_id = ?").get(workflowId) as
    | { revision?: unknown }
    | undefined;
  if (!row) return;
  throw notNewLifecycle(
    `execution_workflows already holds workflow ${workflowId} (revision ${String(row.revision)}). A workflow identity is ` +
      `create-only: re-creating it never restores registry membership, resets revisions or rewrites its rows. ` +
      `Nothing was created.`,
  );
}

/** see docs/specs/architecture/store-authority.md - §2.2: the registry row order is creation order, so rows are inserted in list order. */
function writeCreatedWorkflow(
  db: StoreDb,
  input: { workflowId: string; entry: WorkflowEntry; snapshot: WorkflowSnapshot; plans: readonly ResolvedCreationPlan[]; creatorSessionId: string | null; now: string },
): void {
  const { workflowId, entry, snapshot, plans, creatorSessionId, now } = input;
  // see docs/specs/architecture/store-authority.md - §2.2: the workflow header is the snapshot minus the plan collection it does
  // not own (`plans`); the binding/lease blocks were refused above, so the
  // stored header can never carry a second coordinator or merge authority.
  const header: Record<string, unknown> = { ...(snapshot as unknown as Record<string, unknown>) };
  delete header.plans;
  db.prepare(
    "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) " +
      "values (?, 1, ?, ?, ?, ?)",
  ).run(workflowId, creatorSessionId, JSON.stringify(header), now, now);
  db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)").run(workflowId, JSON.stringify(entry));

  plans.forEach((plan, ordinal) => insertExecutionPlanRow(db, { workflowId, planId: plan.planId, row: plan.row, ordinal }));
}

/**
 * §2.2/§3 one plan row and its sealed frozen input, in the caller's transaction
 * or creation handle. Creation and reconciliation write the row through this
 * ONE helper, so a row appended to a live lifecycle is exactly a row
 * registration would have sealed.
 */
export function insertExecutionPlanRow(
  db: StoreDb,
  input: { workflowId: string; planId: string; row: Record<string, unknown>; ordinal: number },
): void {
  const { workflowId, planId, row } = input;
  // see docs/specs/architecture/store-authority.md - §2.2: the stored plan state is the row minus the blocks that live in their
  // own columns, and `state_json.id` IS the row key — the DB authority
  // addresses a plan by its canonical id.
  const state: Record<string, unknown> = { ...row, id: planId };
  delete state.coordination;
  delete state.execution_lease;
  db.prepare(
    "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) " +
      "values (?, ?, 1, ?, ?, '{}')",
  ).run(workflowId, planId, input.ordinal, JSON.stringify(state));
  db.prepare(
    "insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash) " +
      "values (?, ?, 1, ?, ?)",
  ).run(workflowId, planId, JSON.stringify(executionInputSelection(row, planId)), executionInputHash(row, planId));
}

/** see docs/specs/architecture/store-authority.md - §2.2 the ordinal the NEXT appended row takes: one past the highest recorded. */
export function nextExecutionPlanOrdinal(db: StoreDb, workflowId: string): number {
  const row = db.prepare("select coalesce(max(ordinal), -1) + 1 as next from execution_plans where workflow_id = ?").get(workflowId) as
    | { next?: unknown }
    | undefined;
  return Number(row?.next ?? 0);
}

/**
 * §2.2/§3 the WRITE half of create-only workflow creation, on a handle the
 * caller ALREADY owns: the identity/newness checks, registry membership, the
 * workflow header, its plan rows and their sealed frozen inputs, plus the
 * exactly-once revision pair an accepted creation performs.
 *
 * Extracted so a composed workflow write can reuse the one creator: the read
 * half, the CAS frame and the receipt stay with the verb that owns the
 * operation id, so no second creator drifts from this one.
 */
export function writeExecutionCreation(
  tx: ExecutionTransaction,
  input: { caller: ExecutionCaller; creation: ResolvedCreation; now: string },
): void {
  assertWorkflowIdentityIsNew(tx.db, input.creation.workflowId);
  writeCreatedWorkflow(tx.db, {
    workflowId: input.creation.workflowId,
    entry: input.creation.entry,
    snapshot: input.creation.snapshot,
    plans: input.creation.plans,
    // see docs/specs/architecture/store-authority.md - Creator attribution: a caller with no session identity (the empty-string
    // spelling of an unset id) registers a NULL creator that the first
    // coordinator bind adopts; an explicit id is recorded as given.
    creatorSessionId: isNonEmptyString(input.caller.sessionId) ? input.caller.sessionId : null,
    now: input.now,
  });
  tx.db.prepare("update execution_meta set revision = revision + 1, root_updated_at = ? where id = 1").run(input.now);
  tx.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
}

/**
 * Adopt a header that is not ACTIVE registry membership. This is deliberately
 * not a close: no registry membership is created, and a header that is already
 * terminal keeps its recorded status, `ended_at` and `updated_at` untouched.
 *
 * Eligibility is registry membership, never the header's own status. A header
 * that left the ACTIVE registry without ever reaching a terminal value (a
 * lifecycle that never closed) is terminalized to `stopped` INSIDE this same
 * transaction, together with its adoption record and its settled session rows,
 * so no committed state carries an adoption on a still-running header. That is
 * the honest outcome: nothing recorded a successful completion here, and this
 * route never fabricates delivery evidence to claim one.
 *
 * A header may still hold ACTIVE coordinator session rows at the current epoch
 * — a crashed or replaced writer whose binding was never revoked. Such rows are
 * settled INSIDE this same adoption transaction: a valid `ActivationAttestation`
 * whose `stoppedSessions` name EVERY addressed ACTIVE session other than the
 * invoking session as stopped/reloaded, revoking exactly those rows, while an
 * ACTIVE row that names the invoking session is that session's own binding and
 * is revoked as its relinquishment rather than a stop. The proof still never
 * declares the invoking identity stopped. The attested stop is the trust
 * boundary (the engine cannot observe a dead process), so an unattested holder
 * is never silently revoked, and an explicitly supplied malformed proof refuses
 * before any store access. A changed proof under this committed operation id
 * conflicts while its receipt remains (`execution.operation-conflict`). Adoption
 * prunes the workflow's OTHER receipts on commit and keeps its own receipt as
 * the current-epoch replay anchor, so an identical retry replays; a retry under a
 * DIFFERENT operation id reaches the header instead — a stale explicit revision
 * refuses `execution.header-revision-conflict`, an omitted or current revision
 * refuses `execution.adoption-refused` with read-back guidance.
 * The committed receipt records settled targets and approving provenance.
 */
export async function adoptTerminalWorkflow(
  context: ExecutionContext,
  input: {
    workflowId: string;
    expectedRevision?: number;
    reason: string;
    operationId: string;
    /** see docs/specs/architecture/store-authority.md - The operator's stopped-owner/operator proof; required exactly when the addressed header holds a current-epoch ACTIVE coordinator session. */
    attestation?: ActivationAttestation;
  },
): Promise<ExecutionReceipt<ExecutionState>> {
  const caller = context.caller;
  if (caller.role !== "coordinator" || caller.workflowId !== input.workflowId || !isNonEmptyString(caller.sessionId)) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `terminal adoption requires an acquired coordinator identity addressing the selected workflow, and the caller is role ` +
        `${JSON.stringify(caller.role)} of workflow ${JSON.stringify(caller.workflowId ?? null)} (session ` +
        `${isNonEmptyString(caller.sessionId) ? JSON.stringify(caller.sessionId) : "none"}) \u2014 rerun from the acquired ` +
        `coordinator session of ${JSON.stringify(input.workflowId)}`,
    );
  }
  if (!isNonEmptyString(input.workflowId) || (input.expectedRevision !== undefined && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)) ||
      !isNonEmptyString(input.reason) || !isNonEmptyString(input.operationId)) {
    throw new ExecutionError(
      "execution.adoption-invalid",
      "workflowId, an optional positive expectedRevision, non-empty reason, and operationId are required \u2014 " +
        "supply them and rerun the terminal adoption",
    );
  }
  // see docs/specs/architecture/store-authority.md - An explicitly supplied proof document is validated by the SAME validator
  // the activation barrier and coordinator recovery use, BEFORE any store
  // access: a malformed, incomplete or credential-bearing document refuses
  // here instead of being silently ignored, and the projected declared shape is
  // what the request fingerprint and the receipt carry. An OMITTED document is
  // generated inside the transaction from the holder rows that transaction
  // settles (below) and is accepted by the recovery-scope validator.
  const attestation = input.attestation === undefined ? undefined : validateActivationAttestation(input.attestation);
  // see docs/specs/architecture/store-authority.md - Self-settlement is refused by the ONE rule below, inside the transaction,
  // on the EFFECTIVE document (supplied or generated): the identity making the
  // adoption must not be one the proof declares stopped. Keeping it there means
  // a supplied and a generated document face the same predicate and the same
  // refusal text, and a refusal leaves no committed state either way.
  const requestHash = semanticRequestHash({
    operation: "workflow.resume",
    address: { workflowId: input.workflowId },
    caller,
    intent: {
      expectedRevision: input.expectedRevision ?? "current",
      reason: input.reason,
      // see docs/specs/architecture/store-authority.md - The attestation contributes to the fingerprint, so a changed proof under
      // this operation id conflicts while its retained terminal receipt remains;
      // an identical retry replays that anchor, and another operation id is
      // answered by the terminal header instead (stale CAS or read-back refusal).
      ...(attestation === undefined ? {} : { attestation }),
    },
  });
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; terminal adoption requires an active authority.`,
    );
    const replay = readOperationReplay<ExecutionState>(tx, {
      operationId: input.operationId,
      requestHash,
      workflowId: input.workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
    if (replay !== null) {
      // see docs/specs/architecture/store-authority.md - The persisted read envelope carries a settlement under its stored
      // `operationRecovery` name; the public receipt exposes it as `recovery`,
      // the same field a first commit returns, so a replay is shape-identical.
      const { operationRecovery, ...recorded } = replay;
      return { ...recorded, ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }) };
    }
    const row = tx.db.prepare("select revision, state_json from execution_workflows where workflow_id = ?")
      .get(input.workflowId) as { revision?: unknown; state_json?: unknown } | undefined;
    if (row === undefined) {
      throw new ExecutionError("execution.adoption-refused", `workflow ${input.workflowId} has no header to adopt; register the workflow through the supported workflow registration route`);
    }
    const revision = storedRevision(row.revision, `execution_workflows(${input.workflowId}).revision`);
    if (input.expectedRevision !== undefined && revision !== input.expectedRevision) {
      throw new ExecutionError("execution.header-revision-conflict", `workflow ${input.workflowId} header revision is ${revision}, not expected revision ${input.expectedRevision}; re-read status validate and retry with its listed revision`);
    }
    const registered = tx.db.prepare("select 1 as present from execution_registry where workflow_id = ?").get(input.workflowId);
    if (registered !== undefined) {
      throw new ExecutionError("execution.adoption-refused", `workflow ${input.workflowId} is already registered; finish its lifecycle through mstar workflow close`);
    }
    const state = storedJsonObject(row.state_json, `execution_workflows(${input.workflowId}).state_json`);
    // see docs/specs/architecture/store-authority.md - Registry membership, not the header's own status, decides eligibility
    // here: once a header has left the ACTIVE registry nothing else can reach
    // it, so a status that never reached a terminal value is a fact this
    // transaction settles rather than a reason to strand the row. A header that
    // never closed is terminalized to `stopped` in THIS SAME transaction (below,
    // with the adoption record and the settled session rows), so the store never
    // records an adoption on a header still claiming to be running; a header
    // already terminal keeps its recorded outcome, `ended_at` and `updated_at` untouched.
    const unclosed = state.status !== "completed" && state.status !== "stopped" && state.status !== "failed";
    // see docs/specs/architecture/store-authority.md - The terminal-adoption record is checked BEFORE the settlement: a header
    // whose close receipt already exists is a read-back case, never a reason to
    // demand or perform another settlement.
    if (state.lifecycle_adopted_at !== undefined || state.adopt_reason !== undefined) {
      throw new ExecutionError("execution.adoption-refused", `workflow ${input.workflowId} already has a terminal-adoption record; read status validate and use the recorded result`);
    }
    // see docs/specs/architecture/store-authority.md - §2.3 the settlement: read EVERY current-epoch ACTIVE coordinator row the
    // guard addresses (never only the first), require stop proof for every
    // holder other than the invoking session, then revoke every addressed row. An
    // ACTIVE row naming the invoking session is that session's own binding: the
    // caller relinquishes it in this transaction, so excluding it by identity
    // from the stop-attestation requirement never requires a false stop claim
    // and leaves no invalid ACTIVE holder behind. The partial unique index caps
    // one workflow at a single ACTIVE coordinator row today, but the read stays
    // cardinality-agnostic so a multi-row state has a supported recovery —
    // complete proof for every listed target — rather than an unrecoverable
    // count limit. Coverage is validated for the whole set BEFORE any row is
    // revoked, and the transaction frame rolls the writes back on any refusal.
    const now = new Date().toISOString();
    const activeHolders = readWorkflowSessionRows(tx, input.workflowId, "coordinator")
      .filter((row) => row.state === "active" && row.ref.epoch === tx.epoch)
      .map((row) => row.ref.sessionId)
      .sort();
    const attestedHolders = activeHolders.filter((sessionId) => sessionId !== caller.sessionId);
    // see docs/specs/architecture/store-authority.md - The generated document (I-000297): when the caller supplied none, the
    // transaction attests exactly the holder rows IT settles stopped — this
    // clock, the calling coordinator as operator, the replay id as the durable
    // authorizationRef, and one stop row per addressed ACTIVE holder other than
    // the caller, whose own row is relinquished without a stop claim. The
    // builder never validates; the recovery validator stays the acceptance
    // authority, so the generated document must pass the same rules a
    // hand-authored one always did. The narrowed meaning stands: the stop list
    // attests row disposal, never observed process death.
    const proof = attestation ?? validateRecoveryAttestation(provisionRecoveryDocument({
      actor: caller.sessionId,
      authorizationRef: input.operationId,
      attestedAt: now,
      stoppedSessions: attestedHolders.map((sessionId) => ({ sessionId, host: "local" as const, state: "stopped" as const })),
    }));
    // see docs/specs/architecture/store-authority.md - The ONE self-settlement rule, on the effective document: whoever invokes
    // the settlement must not be named stopped by the proof. Generated proof
    // never names the caller; a supplied document that does falsely claims the
    // live invoking identity stopped and refuses.
    if (proof.stoppedSessions.some((session) => session.sessionId === caller.sessionId)) {
      throw new ExecutionError(
        "execution.adoption-refused",
        `the adopting caller ${JSON.stringify(caller.sessionId)} is named as stopped/reloaded by this adoption's proof, but terminal ` +
          `adoption settles a workflow's ACTIVE holder rows and never claims the identity making the call stopped. Omit --attestation ` +
          `so the engine generates the settlement document \u2014 it relinquishes the caller's own ACTIVE row without a stop claim and ` +
          `attests the workflow's other ACTIVE holder(s) \u2014 or remove the caller from the supplied document's stoppedSessions while ` +
          `covering any other ACTIVE holder(s) with stopped/reloaded evidence.`,
        { workflow_id: input.workflowId, caller_session_id: caller.sessionId, adoption_refusal: "self-settlement" },
      );
    }
    if (attestedHolders.length > 0) {
      const attested = new Set(proof.stoppedSessions.map((session) => session.sessionId));
      const unattested = attestedHolders.filter((sessionId) => !attested.has(sessionId));
      if (unattested.length > 0) {
        throw new ExecutionError(
          "execution.adoption-refused",
          `this attestation does not name ${unattested.map((sessionId) => JSON.stringify(sessionId)).join(", ")} \u2014 the ACTIVE ` +
            `coordinator session(s) of workflow ${input.workflowId} at epoch ${tx.epoch} \u2014 as stopped/reloaded, so the settlement ` +
            `cannot proceed: every addressed ACTIVE holder needs its own stop evidence, and the engine cannot observe a dead ` +
            `process itself. Omit --attestation and the engine generates that document from these rows itself; alternatively add ` +
            `each listed session to the supplied document's stoppedSessions and retry.`,
          {
            workflow_id: input.workflowId,
            epoch: tx.epoch,
            active_holder_sessions: activeHolders,
            unattested_sessions: unattested,
            adoption_refusal: "active-session-proof-incomplete",
          },
        );
      }
    }
    for (const sessionId of activeHolders) {
      revokeSessionRow(tx, { workflowId: input.workflowId, role: "coordinator", sessionId });
    }
    const nextState = {
      ...state,
      // see docs/specs/architecture/store-authority.md - An unregistered header that never closed is terminalized HERE, inside
      // this same transaction, so no committed store state carries an adoption
      // record beside a header still claiming to be running. `stopped` is the
      // honest outcome: nothing recorded a successful completion, and this route
      // invents no delivery evidence to claim one. Both lifecycle instants are
      // the adoption instant: the header's own `updated_at` is the snapshot's
      // last-change stamp (nothing else rewrites it on this route) and any
      // `ended_at` an imported non-terminal snapshot still carried is
      // superseded, so a projection or audit can never read an end time that
      // predates later recorded activity. A header that is already terminal
      // keeps its own recorded status, `ended_at` and `updated_at` untouched.
      ...(unclosed ? { status: "stopped", ended_at: now, updated_at: now } : {}),
      lifecycle_adopted_at: now,
      adopt_reason: input.reason,
      adoption_actor_session_id: caller.sessionId,
      adoption_operation_id: input.operationId,
    };
    const expectedRevision = input.expectedRevision ?? revision;
    tx.db.prepare("update execution_workflows set revision = revision + 1, state_json = ?, updated_at = ? where workflow_id = ? and revision = ?")
      .run(JSON.stringify(nextState), now, input.workflowId, expectedRevision);
    tx.db.prepare("update execution_meta set revision = revision + 1, root_updated_at = ? where id = 1").run(now);
    tx.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    // see docs/specs/architecture/store-authority.md - Safe provenance on the committed receipt: which addressed rows were
    // settled, under whose attestation. Only declared attestation fields
    // travel (the validator refuses anything else), so no credential value is
    // ever recorded beside the settlement.
    const settlement: RecoveryDetails = {
      outcome: activeHolders.length === 0 ? "already-satisfied" : "applied",
      target: { workflowId: input.workflowId },
      applied: activeHolders.map((sessionId) => `execution_sessions(${input.workflowId}, coordinator, ${sessionId}) revoked`),
      unresolved: [],
      resolvedFrom: [
        { path: "attestation.operator", source: `${proof.operator.actor} (${proof.operator.authorizationRef})` },
        { path: "attestation.attestedAt", source: proof.attestedAt },
        // see docs/specs/architecture/store-authority.md - The recorded stop list: the disposed holder rows the document names,
        // so the committed receipt carries the generated evidence itself.
        {
          path: "attestation.stoppedSessions",
          source: proof.stoppedSessions.length === 0
            ? "none"
            : proof.stoppedSessions.map((session) => session.sessionId).join(", "),
        },
      ],
      // see docs/specs/architecture/store-authority.md - Only a caller-supplied document can silently omit a settlement the
      // caller expected; a generated one attests exactly the rows read.
      warnings: activeHolders.length === 0 && attestation !== undefined
        ? [{
            code: "execution.adoption.nothing-to-settle",
            message: `the supplied attestation named no ACTIVE coordinator session of workflow ${input.workflowId}; the adoption was recorded without a settlement`,
          }]
        : [],
      commitState: "committed",
    };
    const receipt: ExecutionRead<ExecutionState> = {
      data: readExecutionGraph(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, readExecutionMetaRow(tx.db)),
      token: executionRootTokenOf(tx),
      storeId: tx.storeId,
      epoch: tx.epoch,
      ...(settlement === undefined ? {} : { operationRecovery: settlement }),
    };
    writeOperationReceipt(tx, { operationId: input.operationId, requestHash, workflowId: input.workflowId, planId: null, receipt, now, slim: true });
    pruneWorkflowOperationReceipts(tx, input.workflowId, input.operationId);
    const { operationRecovery, ...publicReceipt } = receipt;
    return {
      ...publicReceipt,
      operationId: input.operationId,
      replayed: false,
      ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }),
    };
  });
}

/**
 * §3 create-only workflow creation: registry membership, the workflow header,
 * its plan rows and their SEALED frozen inputs are written in ONE transaction
 * against an exact root CAS token, together with the operation receipt that
 * makes an identical retry idempotent.
 *
 * Parent/child revisions (§3.1): registry membership changes advance the root
 * revision exactly once (and `store_meta.revision` once for the multi-domain
 * transaction), while every record created here starts at revision 1 — the
 * workflow header, each plan row and each sealed input. A retry of a committed
 * operation advances NONE of them.
 *
 * Refusals leave every accepted record untouched: a wrong token kind/scope,
 * a foreign store, a stale epoch or a superseded root revision refuses before
 * any write, and every later refusal rolls the transaction back.
 */
export async function createExecutionWorkflow(
  context: ExecutionContext,
  input: { entry: WorkflowEntry; snapshot: WorkflowSnapshot; expected: ExecutionToken; operationId: string },
): Promise<ExecutionReceipt<ExecutionState>> {
  const creation = resolveCreateWorkflow(context.caller, input?.entry, input?.snapshot, input?.operationId);
  const operationId = input.operationId;
  const requestHash = createWorkflowRequestHash(context.caller, creation, input.expected);
  const replay = await withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; domain creation requires an active authority.`,
    );
    const recorded = readCommittedOperation(tx.db, tx.epoch, operationId);
    if (recorded === null) return null;
    if (recorded.requestHash !== requestHash) {
      throw new ExecutionError(
        "execution.operation-conflict",
        `operation id ${JSON.stringify(operationId)} is already committed on this store epoch for a different request ` +
          `(kind, scope, expected token, caller or payload). An operation id is an idempotency key, not a reusable ` +
          `slot \u2014 retry the committed request unchanged or use a new id. Nothing was created.`,
      );
    }
    return {
      ...readCommittedReceipt<ExecutionState>(recorded, tx, operationId, creation.workflowId, { kind: "root", key: [] }),
      operationId,
      replayed: true,
    };
  });
  if (replay !== null) return replay;
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; domain creation requires an active authority.`,
    );
    // see docs/specs/architecture/store-authority.md - Idempotent replay: only the CURRENT epoch's committed receipt replays, and
    // only for the identical request. A different payload on the same id is a
    // conflict, never a silent overwrite of the recorded receipt.
    const recorded = readCommittedOperation(tx.db, tx.epoch, operationId);
    if (recorded !== null) {
      if (recorded.requestHash !== requestHash) {
        throw new ExecutionError(
          "execution.operation-conflict",
          `operation id ${JSON.stringify(operationId)} is already committed on this store epoch for a different request ` +
            `(kind, scope, expected token, caller or payload). An operation id is an idempotency key, not a reusable ` +
            `slot \u2014 retry the committed request unchanged or use a new id. Nothing was created.`,
        );
      }
      return {
        ...readCommittedReceipt<ExecutionState>(recorded, tx, operationId, creation.workflowId, { kind: "root", key: [] }),
        operationId,
        replayed: true,
      };
    }
    // see docs/specs/architecture/store-authority.md - §3.1 CAS: the parent (root) token of THIS store, epoch, address and
    // revision. Creation uses the parent token, never a zero/sentinel revision.
    assertExecutionToken(input.expected, {
      kind: "root",
      storeId: tx.storeId,
      epoch: tx.epoch,
      key: [],
      revision: tx.execution.revision,
    });

    const now = new Date().toISOString();
    writeExecutionCreation(tx, { caller: context.caller, creation, now });

    const meta = readExecutionMetaRow(tx.db);
    const store: StoreIdentity = { storeId: tx.storeId, epoch: tx.epoch };
    const receipt: ExecutionRead<ExecutionState> = {
      data: readExecutionGraph(tx.db, store, meta),
      token: executionToken("root", store.storeId, store.epoch, [], meta.revision),
      storeId: store.storeId,
      epoch: store.epoch,
    };
    writeOperationReceipt(tx, { operationId, requestHash, workflowId: creation.workflowId, planId: null, receipt, now, slim: true });
    return { ...receipt, operationId, replayed: false };
  });
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Domain sessions: role-scoped binding and the session-scoped plan read
// (§2.2 session/lease tables, §2.3 session semantics, §3 bind/read verbs)
// ---------------------------------------------------------------------------

/** see docs/specs/architecture/store-authority.md - §3.1: the operation kind a session bind hashes its request under. */
const BIND_SESSION_OPERATION = "bindExecutionSession";

/** §2.2 `execution_sessions.state`: a closed set, never a free-form label. */
export type ExecutionSessionState = "active" | "suspended" | "revoked";

const EXECUTION_SESSION_STATES: readonly ExecutionSessionState[] = ["active", "suspended", "revoked"];

/** §2.2 one stored session row: its typed identity plus the ownership record beside it. */
export type SessionRow = { ref: ExecutionSessionRef; revision: number; state: ExecutionSessionState };

/** see docs/specs/architecture/store-authority.md - A coordinator session addresses one workflow; plans are explicit operation addresses. */
type SessionAddress = { workflowId: string; role: "coordinator"; sessionId: string };
type ResolvedBind = { role: "coordinator"; workflowId: string; sessionId: string; operationId: string };

function resolveBindRequest(caller: ExecutionCaller, input: unknown): ResolvedBind {
  if (!isPlainObject(input)) throw invalidInput("Invalid session bind: a request object is required. Inspect workflow authority with mstar status validate.");
  if (!isNonEmptyString(caller?.sessionId)) throw invalidInput("Invalid execution caller: a non-empty session identity is required. Inspect workflow authority with mstar status validate.");
  const { workflowId } = input;
  const operationId = assertOperationId(input.operationId);
  if (!isNonEmptyString(workflowId)) throw invalidInput("Invalid session bind: a non-empty workflowId is required. Inspect registered workflows with mstar status validate.");
  if (caller.role !== "coordinator" || caller.workflowId !== workflowId) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `the caller is role ${JSON.stringify(caller.role)} of workflow ${JSON.stringify(caller.workflowId ?? null)}, but the bind ` +
        `addresses ${JSON.stringify(workflowId)} \u2014 rerun with workflowId ${JSON.stringify(caller.workflowId ?? null)} or from ` +
        `a caller acquired for ${JSON.stringify(workflowId)}`,
    );
  }
  return { role: "coordinator", workflowId, sessionId: caller.sessionId, operationId };
}

/** see docs/specs/architecture/store-authority.md
 * §3.1 the OMITTED-freshness intent of a session bind.
 *
 * A symbol cannot carry this intent: the canonical value form
 * (`serializeExecutionValue`) accepts plain JSON only, so a symbol in the hashed
 * intent refuses `execution.canonical-value`. The intent is therefore a
 * DISCRIMINATED ENVELOPE whose two branches have disjoint shapes — an omitted
 * freshness is `{freshness: "omitted"}` and a supplied one is
 * `{freshness: "supplied", token: <the token string>}`. A caller's value is
 * only ever placed in the `token` slot of the supplied branch, so no value a
 * caller can write — not the ordinary string `"current"`, and not an untyped
 * object shaped like the marker — can reproduce the omitted branch. That is
 * what the previous sentinel lacked: it was the ordinary string `"current"`,
 * which an explicit `expected: "current"` reproduced exactly, letting a changed
 * request be served as a replay instead of refusing `execution.operation-conflict`.
 */
function bindFreshnessIntent(expected: ExecutionToken | undefined): unknown {
  return expected === undefined ? { freshness: "omitted" } : { freshness: "supplied", token: expected };
}

/** see docs/specs/architecture/store-authority.md
 * §3.1 the request fingerprint of one session bind: the operation kind, the
 * addressed workflow, the bind itself and the trusted caller — never the
 * freshness the caller happened to present. An OMITTED `expected` carries the
 * omitted marker and is resolved by the verb from the workflow's own header
 * inside its write transaction, so a retry that omits it carries the SAME
 * fingerprint as the commit and is served as the recorded replay instead of a
 * conflict against a token the first bind itself advanced. A SUPPLIED token is
 * hashed as the token string itself and stays a strict CAS, so a retry
 * presenting a different explicit value is an operation conflict and is never
 * silently converted into a replay.
 */
function bindSessionRequestHash(
  caller: ExecutionCaller,
  bind: ResolvedBind,
  expected: ExecutionToken | undefined,
  reason?: string,
): string {
  return createHash("sha256").update(serializeExecutionValue({
    operation: BIND_SESSION_OPERATION,
    workflow_id: bind.workflowId,
    role: bind.role,
    expected: bindFreshnessIntent(expected),
    caller: { session_id: caller.sessionId, role: caller.role, workflow_id: caller.workflowId },
    ...(reason === undefined ? {} : { reason }),
  }), "utf8").digest("hex");
}

function storedSessionState(value: unknown, what: string): ExecutionSessionState {
  if (!EXECUTION_SESSION_STATES.includes(value as ExecutionSessionState)) {
    throw corrupt(`${what} is ${JSON.stringify(value)}, which is not a session state`);
  }
  return value as ExecutionSessionState;
}

function readSessionRows(db: StoreDb, store: StoreIdentity, workflowId: string): SessionRow[] {
  const rows = db.prepare("select role, session_id, epoch, revision, state from execution_sessions where workflow_id = ? and role = 'coordinator'")
    .all(workflowId) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const ref = sessionRef(store, workflowId, row);
    return {
      ref,
      revision: storedRevision(row.revision, `execution_sessions(${workflowId},${ref.sessionId}).revision`),
      state: storedSessionState(row.state, `execution_sessions(${workflowId},${ref.sessionId}).state`),
    };
  });
}

/** see docs/specs/architecture/store-authority.md - §2.2: one workflow header row's CAS revision, or `coordination.workflow-not-found`. */
function readWorkflowHeaderRow(db: StoreDb, workflowId: string): { revision: number; creatorSessionId: string | null } {
  const row = db
    .prepare("select revision, creator_session_id from execution_workflows where workflow_id = ?")
    .get(workflowId) as { revision?: unknown; creator_session_id?: unknown } | undefined;
  if (row === undefined) {
    throw new CoordinationError(
      "coordination.workflow-not-found",
      `workflow ${workflowId} is not in the execution authority. A session binds only to a registered lifecycle; ` +
        `nothing was bound.`,
      { workflow_id: workflowId },
    );
  }
  if (row.creator_session_id !== null && row.creator_session_id !== undefined && !isNonEmptyString(row.creator_session_id)) {
    throw corrupt(`execution_workflows(${workflowId}).creator_session_id is not a session identity`);
  }
  return {
    revision: storedRevision(row.revision, `execution_workflows(${workflowId}).revision`),
    creatorSessionId: isNonEmptyString(row.creator_session_id) ? row.creator_session_id : null,
  };
}

/** see docs/specs/architecture/store-authority.md
 * §2.3 the grouped problem details of one session-authority refusal, in the
 * SAME snake_case details convention as `authorityEpochRefusal`: the
 * `RecoveryProblem` facts plus the engine-built `recovery` sidecar, so a
 * consumer reads what was withheld and which decision is open without parsing
 * prose. Shared by the unbound-binding and foreign-holder refusals so both
 * authority paths report the same contract.
 */
function sessionRefusalDetails(input: {
  problem: RecoveryProblem;
  target?: RecoveryDetails["target"];
  facts?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    component: input.problem.component,
    path: input.problem.path,
    ...input.facts,
    sources_tried: input.problem.sourcesTried,
    current_facts: input.problem.currentFacts,
    available_work: input.problem.availableWork,
    recoveryFacts: unresolvedRecovery({ target: input.target ?? {}, unresolved: [input.problem] }),
  };
}

/** see docs/specs/architecture/store-authority.md
 * §2.3 the coordinator recovery entry the session-unavailable refusal offers,
 * truthful about what `recoverExecutionCoordinator` does with THIS row. While
 * the workflow holds a current-epoch ACTIVE holder, the transition replaces
 * only the holder it names, so naming this non-active row is refused (a
 * foreign-identity mismatch) — the reachable paths are the live holder's own
 * reference, or a recovery that names THAT holder with stop evidence for it.
 * With no live holder the recovery naming this row is the real way back, so the
 * entry spells out its complete inputs.
 */
function coordinatorRecoveryWork(input: {
  rows: SessionRow[];
  workflowId: string;
  epoch: number;
  sessionId: string;
  rowState: string;
  rowEpoch: number;
}): string[] {
  // see docs/specs/architecture/store-authority.md - Same holder test recoverExecutionCoordinator fences its duplicate-holder
  // refusal with: an ACTIVE row at the CURRENT epoch.
  const live = input.rows.find((row) => row.state === "active" && row.ref.epoch === input.epoch);
  if (live !== undefined) {
    return [
      `recovering over this row by naming it is refused while workflow ${JSON.stringify(input.workflowId)} holds the ` +
        `ACTIVE coordinator session ${JSON.stringify(live.ref.sessionId)} at epoch ${input.epoch}: ` +
        `recoverExecutionCoordinator replaces only the holder it names, and a normal bind never revives this ` +
        `${input.rowState} row (epoch ${input.rowEpoch}) \u2014 run the addressed effect through ` +
        `${JSON.stringify(live.ref.sessionId)}'s own live reference, or recover over that holder: the recovery names ` +
        `${JSON.stringify(live.ref.sessionId)} as the prior holder and carries a valid operator attestation with its ` +
        `stopped/reloaded entry \u2014 the attestation is the stop evidence, and no change to the holder's row is ` +
        `needed first`,
    ];
  }
  return [
    `recovery is the coordinator recovery transition recoverExecutionCoordinator: it takes the workflow token ` +
      `of the current epoch, an operation id and a non-empty reason, names ${JSON.stringify(input.sessionId)} ` +
      `as the prior holder it replaces and carries a valid operator attestation \u2014 exactly one installed ` +
      `current-coordinator consumer plus an entry naming that holder stopped/reloaded \u2014 and it reactivates ` +
      `this ${input.rowState} row (epoch ${input.rowEpoch}) at the current epoch; a normal bind never revives it`,
  ];
}

/** see docs/specs/architecture/store-authority.md
 * §2.3/§2.2 the binding this store ACTUALLY holds for the addressed scope at
 * the CURRENT epoch, or the refusal. A reference is a typed lookup identity,
 * not a bearer credential: an unknown, suspended, revoked, foreign or
 * epoch-invalidated session authorizes nothing, and no session file is ever
 * consulted as a substitute.
 */
/** see docs/specs/architecture/store-authority.md — one owner for "this caller's coordinator row is ACTIVE at the current
 * epoch"; a write route additionally fences an incoming reference via `assertReferenceAuthority`, a read does not.
 */
function addressedSessionIsLive(rows: readonly SessionRow[], sessionId: string, epoch: number): boolean {
  const mine = rows.find((row) => row.ref.sessionId === sessionId);
  return mine !== undefined && mine.state === "active" && mine.ref.epoch === epoch;
}

function liveSession(tx: ExecutionTransaction, address: SessionAddress): SessionRow {
  const store: StoreIdentity = { storeId: tx.storeId, epoch: tx.epoch };
  const rows = readSessionRows(tx.db, store, address.workflowId);
  const mine = rows.find((row) => row.ref.sessionId === address.sessionId);
  // The workflow's CURRENT holder, whichever row this reference named: a stale
  // reference must never advertise a recovery that the live holder would refuse.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  const holder = rows.find((row) => row.state === "active" && row.ref.epoch === tx.epoch);
  if (!addressedSessionIsLive(rows, address.sessionId, tx.epoch)) {
    const problem: RecoveryProblem = {
      component: "session",
      path: "session",
      code: "execution.session-unavailable",
      sourcesTried: [`the coordinator session rows of workflow ${JSON.stringify(address.workflowId)}, read in this transaction`],
      currentFacts: [
        `the reference names coordinator session ${JSON.stringify(address.sessionId)} of workflow ${JSON.stringify(address.workflowId)}`,
        mine === undefined
          ? `the store holds no coordinator session row for ${JSON.stringify(address.sessionId)} at the current epoch ${tx.epoch}`
          : `session ${JSON.stringify(address.sessionId)}'s row is ${mine.state} in epoch ${mine.ref.epoch}, while the store's ` +
              `current authority epoch is ${tx.epoch}`,
      ],
      needed: `a session reference the store holds ACTIVE for the coordinator of workflow ${JSON.stringify(address.workflowId)} ` +
        `at the current epoch ${tx.epoch}`,
      withheldEffect:
        "only the addressed effect: authority was withheld, so nothing was written, no revision advanced and no receipt " +
        "was committed under this operation",
      availableWork: [
        `present the session reference of a binding the store holds ACTIVE for the coordinator of workflow ` +
          `${JSON.stringify(address.workflowId)} at epoch ${tx.epoch}`,
        ...(mine === undefined
          ? ["bind the coordinator session first \u2014 the bind verb takes the workflow, the full execution token and an operation id"]
          : coordinatorRecoveryWork({
              rows,
              workflowId: address.workflowId,
              epoch: tx.epoch,
              sessionId: address.sessionId,
              rowState: mine.state,
              rowEpoch: mine.ref.epoch,
            })),
        "retry the operation with the reference and token of the current epoch",
      ],
    };
    throw new ExecutionError(
      "execution.session-unavailable",
      `workflow ${address.workflowId} holds no ACTIVE coordinator session ${address.sessionId} in epoch ${tx.epoch}` +
        `${mine === undefined ? "" : ` (its row is ${mine.state} in epoch ${mine.ref.epoch})`}. An execution session ` +
        `reference authorizes only the binding the store records at the current epoch; a legacy session envelope is ` +
        `never consulted \u2014 ${mine === undefined ? "bind the coordinator session first" : "run the recorded recovery route"}; ` +
        `details.available_work carries the exact steps.`,
      sessionRefusalDetails({
        problem,
        target: { workflowId: address.workflowId },
        facts: {
          session_id: address.sessionId,
          workflow_id: address.workflowId,
          role: address.role,
          current_epoch: tx.epoch,
          ...(mine === undefined ? {} : { row_state: mine.state, row_epoch: mine.ref.epoch }),
          ...(holder === undefined ? {} : { holder: holder.ref.sessionId }),
        },
      }),
    );
  }
  return mine as SessionRow;
}

/** see docs/specs/architecture/store-authority.md - §2.1: a reference from another store or another epoch fences before anything is read. */
function assertReferenceAuthority(
  tx: ExecutionTransaction,
  referenceStoreId: string,
  referenceEpoch: number,
  target?: RecoveryDetails["target"],
): void {
  assertAuthorityGeneration(tx, { referenceStoreId, referenceEpoch, ...(target === undefined ? {} : { target }) });
}

function writeExecutionSession(
  db: StoreDb,
  input: { workflowId: string; address: SessionAddress; epoch: number; now: string },
): void {
  db.prepare(
    "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
      "values (?, 'coordinator', ?, ?, 1, 'active', ?)",
  ).run(input.workflowId, input.address.sessionId, input.epoch, input.now);
}

/**
 * The retired integration-model metadata keys are not writable plan facts: an
 * INSERT or UPDATE that re-adds them is refused, the ONE guard both raw
 * creation admission and the physical plan UPDATE apply.
 * see docs/specs/architecture/store-authority.md
 */
function assertCanonicalPlanMetadata(input: { workflowId: string; planId: string; state: Record<string, unknown> }): void {
  const metadata = isPlainObject(input.state.metadata) ? input.state.metadata : {};
  if ("spec_integration_branch" in metadata || "merge_target" in metadata) {
    throw new ExecutionError(
      "execution.canonical-value",
      `plan ${input.planId} of workflow ${input.workflowId} writes the retired integration metadata ` +
        `(spec_integration_branch / merge_target) \u2014 the delivery head ref advances through completion, never through row metadata`,
      { workflow_id: input.workflowId, plan_id: input.planId },
    );
  }
}

/**
 * §2.2 write one plan's state and coordination blocks in ONE statement: the row
 * revision is the column, `state_json` is the row minus the blocks that live in
 * their own columns, and `coordination_json` is the coordination block minus
 * `revision`/`session` — the DB authority stores neither, and the reader
 * refuses a row that carries them.
 */
export function writePlanCoordinationRow(
  tx: ExecutionTransaction,
  input: {
    workflowId: string;
    planId: string;
    state: Record<string, unknown>;
    coordination: Record<string, unknown>;
    revision: number;
  },
): void {
  assertCanonicalPlanMetadata(input);
  tx.db
    .prepare(
      "update execution_plans set state_json = ?, coordination_json = ?, revision = ? where workflow_id = ? and plan_id = ?",
    )
    .run(JSON.stringify(input.state), JSON.stringify(input.coordination), input.revision, input.workflowId, input.planId);
}

/** §2.2 one plan's sealed frozen input, as the DB holds it. */
export type ExecutionSealedInput = {
  /** see docs/specs/architecture/store-authority.md - The input row's own revision (§3.1: it advances only when it changes). */
  revision: number;
  /** see docs/specs/architecture/store-authority.md - The frozen execution-input selection's hash — the sealed document half. */
  inputHash: string;
  pin: GitInputPin | null;
};

/** §2.2 the sealed frozen input of one plan, read inside the caller's transaction. */
export function readExecutionSealedInput(
  tx: ExecutionTransaction,
  workflowId: string,
  planId: string,
): ExecutionSealedInput {
  const row = tx.db
    .prepare("select revision, input_hash, input_pin_json from execution_inputs where workflow_id = ? and plan_id = ?")
    .get(workflowId, planId) as { revision?: unknown; input_hash?: unknown; input_pin_json?: unknown } | undefined;
  if (row === undefined) {
    throw corrupt(`plan ${planId} has no sealed execution input in workflow ${workflowId}`);
  }
  return {
    revision: storedRevision(row.revision, `execution_inputs(${workflowId},${planId}).revision`),
    inputHash: storedText(row.input_hash, `execution_inputs(${workflowId},${planId}).input_hash`),
    pin: readFrozenInput(row.input_pin_json, `execution_inputs(${workflowId},${planId}).input_pin_json`),
  };
}

/**
 * §2.2/§7 the ONE writer of a plan's frozen Git input after creation: the
 * authorized `prepare` freezes the commit/path/SHA-256 facts (or clears them)
 * in the same transaction that records its configuration. `input_json` and
 * `input_hash` are never rewritten — they are the sealed selection — and the
 * input row's own revision advances only when its record actually changes, so
 * an identical re-prepare leaves the row untouched.
 */
export function writeExecutionInputPin(
  tx: ExecutionTransaction,
  input: { workflowId: string; planId: string; pin: GitInputPin | null },
): void {
  const sealed = readExecutionSealedInput(tx, input.workflowId, input.planId);
  const storedPinJson = sealed.pin === null ? null : serializeExecutionValue(sealed.pin);
  const nextPinJson = input.pin === null ? null : serializeExecutionValue(input.pin);
  if (storedPinJson === nextPinJson) return;
  tx.db
    .prepare("update execution_inputs set input_pin_json = ?, revision = ? where workflow_id = ? and plan_id = ?")
    .run(nextPinJson, sealed.revision + 1, input.workflowId, input.planId);
}

/**
 * §3.1 the revision advance of one accepted plan operation: the addressed
 * workflow's revision and timestamp advance once (a child of it changed) and
 * the multi-domain transaction bumps the store revision once. Registry
 * membership did not change, so the root revision is untouched.
 */
export function advancePlanOperationRevisions(
  tx: ExecutionTransaction,
  input: { workflowId: string; now: string },
): void {
  tx.db
    .prepare("update execution_workflows set revision = revision + 1, updated_at = ? where workflow_id = ?")
    .run(input.now, input.workflowId);
  tx.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
}

/**
 * §3.1 the revision advance of one accepted WORKFLOW-level operation: the
 * addressed workflow's revision and timestamp advance once (its header or a
 * child of it changed) and the multi-domain transaction bumps the store
 * revision once. Registry membership did not change, so the root revision is
 * untouched — the terminal transition records its membership loss separately
 * (`recordRootMembershipLoss`), so the store revision still advances exactly
 * once per accepted operation.
 */
export function advanceWorkflowHeaderRevision(tx: ExecutionTransaction, input: { workflowId: string; now: string }): void {
  tx.db
    .prepare("update execution_workflows set revision = revision + 1, updated_at = ? where workflow_id = ?")
    .run(input.now, input.workflowId);
  tx.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
}

/**
 * §2.2/§7 the terminal transition's membership half: the workflow leaves the
 * ACTIVE registry while its `execution_workflows` row, its plan rows and its
 * history stay exactly where they are (no catalog row is touched — current
 * catalog history is never deleted by lifecycle completion). Registry
 * membership is a root change, so the root revision and its timestamp advance
 * together; the store revision was already advanced once by the frame, so this
 * does not bump it a second time.
 */
export function recordRootMembershipLoss(tx: ExecutionTransaction, input: { workflowId: string; now: string }): void {
  tx.db.prepare("delete from execution_registry where workflow_id = ?").run(input.workflowId);
  tx.db.prepare("update execution_meta set revision = revision + 1, root_updated_at = ? where id = 1").run(input.now);
}

/** §2.2 one workflow header's own stored state, or `coordination.workflow-not-found`. */
export function requireWorkflowState(
  tx: ExecutionTransaction,
  workflowId: string,
): { revision: number; state: Record<string, unknown> } {
  const row = tx.db
    .prepare("select revision, state_json from execution_workflows where workflow_id = ?")
    .get(workflowId) as { revision?: unknown; state_json?: unknown } | undefined;
  if (row === undefined) {
    throw new CoordinationError(
      "coordination.workflow-not-found",
      "Workflow is not in the execution authority. Inspect registered workflows with mstar status validate.",
      { workflow_id: workflowId },
    );
  }
  return {
    revision: storedRevision(row.revision, `execution_workflows(${workflowId}).revision`),
    state: storedJsonObject(row.state_json, `execution_workflows(${workflowId}).state_json`),
  };
}

/**
 * §2.2 the one header writer of a workflow-level transition: the stored state
 * is replaced as a whole (the caller validated it) and the revision column is
 * the frame's separate advance, so no writer can smuggle a revision into the
 * document.
 */
export function writeWorkflowState(tx: ExecutionTransaction, input: { workflowId: string; state: Record<string, unknown> }): void {
  tx.db
    .prepare("update execution_workflows set state_json = ? where workflow_id = ?")
    .run(JSON.stringify(input.state), input.workflowId);
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §3/§4.2 the lease and liveness primitives the plan transitions write through
 * ------------------------------------------------------------------------ */

/**
 * §3.1 the session identities this workflow CURRENTLY holds active at the
 * current epoch. This is the only evidence a stopped owner is decided by: a
 * session is live because its own row says so at this epoch — never because a
 * lease is old, a heartbeat is stale or a caller says the process is gone
 * (§4.2: heartbeats are observations, not expiry authorization).
 */
export function readLiveSessionIdentities(tx: ExecutionTransaction, workflowId: string): ReadonlySet<string> {
  const rows = tx.db
    .prepare("select session_id from execution_sessions where workflow_id = ? and state = 'active' and epoch = ?")
    .all(workflowId, tx.epoch) as Array<{ session_id?: unknown }>;
  return new Set(rows.map((row) => storedText(row.session_id, `execution_sessions(${workflowId}).session_id`)));
}

/**
 * §2.2 the stored coordinator session rows of one workflow, INCLUDING the
 * non-active ones — the recovery bootstrap has to see the suspended, revoked
 * and previous-epoch rows the ordinary bind treats as unusable. Availability
 * is still decided by `state` and the current epoch together, by the caller.
 */
export function readWorkflowSessionRows(tx: ExecutionTransaction, workflowId: string, role: "coordinator"): SessionRow[] {
  if (role !== "coordinator") {
    throw new CoordinationError("coordination.identity-mismatch", "Execution authority supports coordinator session rows only. Inspect registered workflow authority with mstar status validate.", {
      role,
    });
  }
  return readSessionRows(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, workflowId);
}

/**
 * §2.3 the revocation half of the recovery transition: the prior coordinator
 * stops being an ACTIVE binding. The row is kept — it is the history a later
 * reference must not silently re-own — and an already revoked row gains no
 * revision, so a retried recovery never rewrites the end of an ownership.
 */
export function revokeSessionRow(
  tx: ExecutionTransaction,
  input: { workflowId: string; role: "coordinator"; sessionId: string },
): void {
  if (input.role !== "coordinator") {
    throw new CoordinationError(
      "coordination.identity-mismatch",
      "Execution authority can revoke coordinator session rows only. Inspect registered workflow authority with mstar status validate.",
      { role: input.role },
    );
  }
  tx.db
    .prepare(
      "update execution_sessions set state = 'revoked', revision = revision + 1 " +
        "where workflow_id = ? and role = 'coordinator' and session_id = ? and state <> 'revoked'",
    )
    .run(input.workflowId, input.sessionId);
}

/** Recovery reactivates only the coordinator identity for the workflow. */
export function bindRecoveredSession(
  tx: ExecutionTransaction,
  input: { workflowId: string; role: "coordinator"; sessionId: string; epoch: number; now: string },
): number {
  const existing = tx.db.prepare(
    "select revision from execution_sessions where workflow_id=? and role='coordinator' and session_id=?",
  ).get(input.workflowId, input.sessionId) as { revision?: unknown } | undefined;
  if (existing === undefined) {
    writeExecutionSession(tx.db, {
      workflowId: input.workflowId,
      address: { workflowId: input.workflowId, role: "coordinator", sessionId: input.sessionId },
      epoch: input.epoch,
      now: input.now,
    });
    return 1;
  }
  const revision = storedRevision(existing.revision, `execution_sessions(${input.workflowId},${input.sessionId}).revision`) + 1;
  tx.db.prepare(
    "update execution_sessions set state='active', epoch=?, revision=?, bound_at=? where workflow_id=? and role='coordinator' and session_id=?",
  ).run(input.epoch, revision, input.now, input.workflowId, input.sessionId);
  return revision;
}

/**
 * §2.2 the coordinator session ids one workflow records that the CURRENT epoch
 * cannot authorize — the revoked, suspended and previous-epoch rows the
 * registry projection never publishes. A continuation that must name the row a
 * recovery replaces reads them here, so it never states an id the caller
 * cannot discover for itself (`status validate` redacts live ids).
 */
export async function readInactiveCoordinatorSessions(context: StoreContext, workflowId: string): Promise<readonly string[]> {
  if (!isNonEmptyString(workflowId)) {
    throw invalidInput("Invalid workflowId: a non-empty value is required. Inspect registered workflows with mstar status validate.");
  }
  return withExecutionReadTransaction(context, (tx) =>
    readSessionRows(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, workflowId)
      .filter((row) => row.state !== "active" || row.ref.epoch !== tx.epoch)
      .map((row) => row.ref.sessionId),
  );
}

/**
 * §3/§E release the workflow's integration merge lease, recording who held it,
 * who released it and why. The row is NOT deleted: it keeps its revision and
 * owner epoch as the §3.1 ABA guard, and reads as unclaimed (`null`) exactly as
 * the file route's deleted key does. Releasing an unclaimed or already released
 * lease is a no-op, so a replay never rewrites the provenance of a release.
 */
export function releaseIntegrationMergeLease(
  tx: ExecutionTransaction,
  input: { workflowId: string; claim: IntegrationMergeLease; releasedBy: string; reason: string; now: string },
): void {
  const existing = readIntegrationLeaseRow(tx.db, input.workflowId);
  if (existing === null || existing.status === "released") return;
  const tombstone = {
    ...input.claim,
    status: "released",
    prior_holder: input.claim.holder,
    released_by: input.releasedBy,
    released_at: input.now,
    release_reason: input.reason,
  };
  tx.db
    .prepare("update execution_integration_leases set revision = ?, lease_json = ? where workflow_id = ?")
    .run(existing.revision + 1, JSON.stringify(tombstone), input.workflowId);
}

/**
 * §3.1 the committed receipt of one operation id, or `null` for a first
 * attempt. A recorded id whose request hash differs is
 * `execution.operation-conflict` — an operation id is an idempotency key, not a
 * reusable slot — while the identical retry gets its recorded receipt back
 * without re-evaluating the CAS the first attempt already advanced.
 *
 * The caller revalidates current authority BEFORE calling this (it supplies the
 * transaction it already authorized the caller in), so a revoked or foreign
 * session never replays another actor's receipt.
 */
export function readPlanOperationReplay<T>(
  tx: ExecutionTransaction,
  input: { operationId: string; requestHash: string; workflowId: string; planId: string },
): ExecutionReceipt<T> | null {
  const replay = readOperationReplay<T>(tx, {
    ...input,
    token: { kind: "plan", key: [input.workflowId, input.planId] },
  });
  if (replay === null) return null;
  // see docs/specs/architecture/store-authority.md - The persisted read envelope uses operationRecovery; ordinary plan actions
  // expose recovery on both the first result and the recorded-receipt replay.
  const { operationRecovery, ...receipt } = replay;
  return { ...receipt, ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }) };
}

/**
 * §3.1 the same replay on the READ route, before any write transaction is opened:
 * the committed receipt of one operation id, or `null` for a first attempt. A
 * `complete` (or any plan verb) whose external proof is expensive or destructive
 * to repeat consults this FIRST — a matching operation id whose receipt carries
 * the same request fingerprint is served without re-running Git or re-hashing
 * evidence.
 *
 * §2.3 the same READ transaction first revalidates the caller's CURRENT
 * authority: the caller must be the trusted coordinator the resolved address
 * named, the reference's store/epoch fence must hold, and the caller's own row
 * must be ACTIVE at this epoch — the same two facts `liveSession` decides through
 * the ordinary plan witness. A reference that is foreign, stale or belongs to a
 * suspended/revoked/epoch-invalidated binding authorizes nothing here, so a
 * revoked coordinator cannot regain a completed row through an old receipt. Only
 * then is the operation ledger consulted; a mismatched fingerprint still refuses
 * `execution.operation-conflict`.
 */
export async function readPlanOperationReplayBeforeProof<T>(
  context: ExecutionContext,
  read: ResolvedPlanRead,
  input: { operationId: string; requestHash: string },
): Promise<ExecutionReceipt<T> | null> {
  const caller = context.caller;
  if (caller.role !== "coordinator" || caller.sessionId !== read.sessionId || caller.workflowId !== read.workflowId) {
    throw new CoordinationError(
      "coordination.identity-mismatch",
      "Trusted caller does not match the coordinator session resolved for this plan address. Inspect workflow authority with mstar status validate.",
      { session_id: read.sessionId, workflow_id: read.workflowId },
    );
  }
  return withExecutionReadTransaction(context, (tx) => {
    assertReferenceAuthority(tx, read.referenceStoreId, read.referenceEpoch);
    liveSession(tx, { workflowId: read.workflowId, role: "coordinator", sessionId: read.sessionId });
    return readPlanOperationReplay<T>(tx, {
      ...input,
      workflowId: read.workflowId,
      planId: read.planId,
    });
  });
}

/**
 * §3.1 the same receipt-first decision for a WORKFLOW-level operation: the
 * committed receipt of one operation id, or `null` for a first attempt, decided
 * BEFORE the transition reads its external evidence.
 *
 * A workflow operation whose prerequisite is mutable — `compass-ref` names a
 * document an operator may later move, empty or break — must reach the
 * replay/conflict decision on the ACCEPTED operation, not on that document's
 * current state: an identical retry of a committed repair replays without a
 * write and a changed intent under the same id still conflicts, whatever the
 * document says now. A genuinely NEW operation id gets `null` and therefore
 * still faces full admission when it reads its evidence.
 *
 * §2.3 the READ transaction revalidates CURRENT authority first — the
 * reference's store/epoch fence and the caller's own ACTIVE coordinator row — so
 * a revoked or foreign session never replays another actor's receipt. The
 * committing transaction repeats this lookup under its own handle, so a receipt
 * committed in the gap is still served and a conflict still refused.
 *
 * The authority gate this read opens is the TRANSITION's, not a plain reader's:
 * on a staged authority the retry refuses in the same vocabulary every other
 * workflow operation uses, instead of reporting its own read intent (I-000864).
 */
export async function readWorkflowOperationReplayBeforeProof<T>(
  context: ExecutionContext,
  read: ResolvedWorkflowWrite,
  input: { operationId: string; requestHash: string },
): Promise<{ replay: ExecutionReceipt<T>; storeId: string; epoch: number; revision: number } | null> {
  return withExecutionReadTransaction(context, (tx) => {
    assertAuthorityGeneration(tx, {
      referenceStoreId: read.referenceStoreId,
      referenceEpoch: read.referenceEpoch,
      target: { workflowId: read.workflowId },
    });
    resolveWorkflowSession(tx, read);
    const replay = readOperationReplay<T>(tx, {
      ...input,
      workflowId: read.workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
    if (replay === null) return null;
    // see docs/specs/architecture/store-authority.md - The store identity and header revision the caller's token is judged
    // against, read in the SAME snapshot as the receipt: a replay must not be
    // reported against a state this read did not see.
    return { replay, storeId: tx.storeId, epoch: tx.epoch, revision: requireWorkflowState(tx, read.workflowId).revision };
  }, "a workflow transition requires an active authority");
}

/**
 * §3.1 the same replay for ANY addressed record: the committed receipt of one
 * operation id, or `null` for a first attempt. `token` names the address the
 * receipt must carry — a plan, a session, the workflow header — so a receipt
 * recorded for another address of this store is `store.corrupt` rather than a
 * served success. One implementation, because the idempotency rule is one rule.
 */
export function readOperationReplay<T>(
  tx: ExecutionTransaction,
  input: {
    operationId: string;
    requestHash: string;
    workflowId: string;
    planId: string | null;
    token: { kind: ExecutionKind; key: readonly string[] };
  },
): ExecutionReceipt<T> | null {
  const recorded = readCommittedOperation(tx.db, tx.epoch, input.operationId);
  if (recorded === null) return null;
  if (recorded.requestHash !== input.requestHash) {
    // see docs/specs/architecture/store-authority.md - §4.1 (A13) the operation id is already committed for a DIFFERENT semantic
    // intent: the receipt is not restored and the requested effect is withheld,
    // and the typed cause names both so the caller sees the mismatch instead of
    // a bare conflict.
    const problem: RecoveryProblem = {
      component: "operation",
      path: "operationId",
      code: "execution.operation-conflict",
      sourcesTried: [
        `execution_operations(epoch ${tx.epoch}, ${JSON.stringify(input.operationId)})`,
        "the requested operation's semantic selection",
      ],
      currentFacts: [
        `operation id ${JSON.stringify(input.operationId)} is committed for workflow ${recorded.workflowId} ` +
          `with request fingerprint ${recorded.requestHash}`,
        `the requested operation's fingerprint is ${input.requestHash}`,
      ],
      needed:
        "retry the committed request unchanged (an operation id is an idempotency key, not a reusable slot), or use a " +
        "new operation id for the new effect",
      withheldEffect:
        "the requested effect, exactly as sent: no state was restored from the committed receipt either",
      availableWork: [
        `read the current state of workflow ${recorded.workflowId}`,
        "retry the committed request unchanged under its own operation id",
        "express the new effect under a new operation id",
      ],
    };
    throw new ExecutionError(
      "execution.operation-conflict",
      `operation id ${JSON.stringify(input.operationId)} is already committed on this store epoch for a different semantic ` +
        `request (its addressed record, caller or business payload). An operation id is an idempotency key, not a reusable ` +
        `slot \u2014 retry the committed request unchanged or use a new id. Nothing was written.`,
      {
        component: problem.component,
        path: problem.path,
        operation_id: input.operationId,
        recorded_fingerprint: recorded.requestHash,
        requested_fingerprint: input.requestHash,
        sources_tried: problem.sourcesTried,
        current_facts: problem.currentFacts,
        available_work: problem.availableWork,
        recoveryFacts: unresolvedRecovery({
          target: { workflowId: input.workflowId, ...(input.planId === null ? {} : { planId: input.planId }) },
          unresolved: [problem],
        }),
      },
    );
  }
  const receipt = readCommittedReceipt<T>(recorded, tx, input.operationId, input.workflowId, input.token);
  return { ...receipt, operationId: input.operationId, replayed: true };
}

/** §3.1 record one committed operation receipt inside the transaction that produced it. */
export function writePlanOperationReceipt(
  tx: ExecutionTransaction,
  input: {
    operationId: string;
    requestHash: string;
    workflowId: string;
    planId: string;
    receipt: ExecutionRead<unknown>;
    now: string;
    allowReservedIntent?: true;
  },
): void {
  writeOperationReceipt(tx, input);
}

/** see docs/specs/architecture/store-authority.md
 * The optional facts an operation receipt carries besides its address: the
 * action's sidecar, the lifecycle attribution and a recovered binding's
 * holder-live warning. Absent fields stay absent, so a receipt without them
 * keeps its minimal stored shape.
 */
function receiptFacts(receipt: ExecutionRead<unknown>): Record<string, unknown> {
  return {
    ...(receipt.operationRecovery === undefined ? {} : { operationRecovery: receipt.operationRecovery }),
    ...(receipt.actor_session_id === undefined ? {} : { actor_session_id: receipt.actor_session_id }),
    ...(receipt.reason === undefined ? {} : { reason: receipt.reason }),
    ...(receipt.operation_kind === undefined ? {} : { operation_kind: receipt.operation_kind }),
    ...(receipt.holder_live_warning === undefined ? {} : { holder_live_warning: receipt.holder_live_warning }),
  };
}

function reservationLedgerState(db: StoreDb): "present" | "pre-intent" | "drift" {
  if (tableNamesOn(db).has("execution_collaboration_intents")) return "present";
  const ledgerVersion = MIGRATIONS.find((migration) => migration.name === "execution-collaboration-intents")?.version;
  if (ledgerVersion === undefined) return "pre-intent";
  const row = db.prepare("select max(version) as n from schema_version").get();
  const recorded = row !== null && typeof row === "object" && "n" in row && typeof row.n === "number" ? row.n : 0;
  return recorded >= ledgerVersion ? "drift" : "pre-intent";
}

/** The stored form of one committed receipt: the read frame it was written from, plus the registration intent a degraded retry rebuilds its request from. No read populates the intent field; `readRegistrationIntent` reads it from the raw receipt. */
export type StoredOperationReceipt = ExecutionRead<unknown> & { registration_intent?: unknown };

/**
 * §3.1 the one receipt writer: the committed receipt of an accepted operation
 * (`planId: null` for a workflow-level operation), recorded inside the same
 * transaction that produced the effect, so a rolled-back operation leaves no
 * success behind.
 *
 * Retention is lifecycle-bounded, never count-bounded: every retained receipt is
 * a replay anchor, so no write evicts one to make room. The terminal mutation
 * prunes the workflow's set to its own receipt (`pruneWorkflowOperationReceipts`)
 * and the epoch bump clears the superseded epoch's, so a running lifecycle keeps
 * exactly one receipt per committed operation until it ends. A fixed count bound
 * would instead refuse the ordinary work of a long-running lifecycle at an
 * arbitrary point, with no supported continuation that preserves those anchors.
 */
export function writeOperationReceipt(
  tx: ExecutionTransaction,
  input: {
    operationId: string;
    requestHash: string;
    workflowId: string;
    planId: string | null;
    receipt: StoredOperationReceipt;
    now: string;
    slim?: true;
    allowReservedIntent?: true;
  },
): void {
  const ledger = reservationLedgerState(tx.db);
  if (ledger === "drift") {
    throw new StoreError(
      "store.schema-drift",
      "This store records the composite reservation migration but its ledger execution_collaboration_intents is missing, so a " +
        "pending reservation cannot be checked; refusing the operation rather than committing an id a reservation may own. " +
        "Nothing was written.",
    );
  }
  if (input.allowReservedIntent !== true && ledger === "present") {
    const pending = tx.db
      .prepare(
        "select kind from execution_collaboration_intents where execution_store_id = ? and execution_epoch = ? " +
          "and operation_id = ? and phase != 'confirmed'",
      )
      .get(tx.storeId, tx.epoch, input.operationId) as { kind?: unknown } | undefined;
    if (pending !== undefined) {
      throw new ExecutionError(
        "execution.operation-conflict",
        `operation id ${JSON.stringify(input.operationId)} is reserved by pending composite operation ` +
          `(${typeof pending.kind === "string" ? pending.kind : "composite"}); another writer may not commit that id. ` +
          `Nothing was written.`,
        {
          operation_id: input.operationId,
          reserved_kind: typeof pending.kind === "string" ? pending.kind : null,
          recovery:
            "Resume the pending composite with the same --operation id and payload (or let its deterministic refusal be " +
            "recorded), then retry this operation; use a new operation id for the new effect.",
        },
      );
    }
  }
  tx.db
    .prepare(
      "insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) " +
        "values (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      tx.epoch,
      input.operationId,
      input.requestHash,
      tx.storeId,
      input.workflowId,
      input.planId,
      JSON.stringify(
        input.slim === true ? { slim: true, token: input.receipt.token, storeId: tx.storeId, epoch: tx.epoch, ...receiptFacts(input.receipt) } : input.receipt,
      ),
      input.now,
    );
}
/**
 * Terminal workflows retain their header as history; all their operation
 * receipts EXCEPT the terminal mutation's own are pruned — the retained
 * terminal receipt is the durable replay anchor that lets a caller that lost
 * the success response replay the exact close/adoption instead of hitting a
 * refusal (contract: an exact same request replays its recorded receipt).
 *
 * A DISCARD receipt outlives the workflow row itself and is never pruned by a
 * LATER lifecycle that reuses the same id: its payload carries
 * `data.discarded`, so it stays the replay anchor an old retry resolves before
 * the header read. Without that exemption a re-registered lifecycle's close
 * would delete the anchor, and the same old retry would then act on the newer
 * header instead of replaying. No new table or schema is involved: the receipt
 * payload is the discriminator.
 *
 * see packages/engine/src/domains/workflow/execution-discard.ts
 */
export function pruneWorkflowOperationReceipts(tx: ExecutionTransaction, workflowId: string, keepOperationId: string): number {
  const result = tx.db
    .prepare(
      "delete from execution_operations where workflow_id = ? and (epoch != ? or operation_id != ?) " +
        "and json_extract(result_json, '$.data.discarded') is null",
    )
    .run(workflowId, tx.epoch, keepOperationId);
  const changed = (result as { changes?: unknown } | undefined)?.changes;
  return typeof changed === "number" ? changed : 0;
}

/** §2.3 the authorization one session-authorized plan address resolves to. */
export type ResolvedPlanRead = {
  workflowId: string;
  role: "coordinator";
  sessionId: string;
  planId: string;
  referenceStoreId: string;
  referenceEpoch: number;
};

/** Resolve an explicit plan address against the caller's coordinator identity. */
export function resolvePlanRead(caller: ExecutionCaller, session: unknown, planId: unknown): ResolvedPlanRead {
  if (!isPlainObject(session)) throw invalidInput("Invalid plan read: an execution session reference is required. Inspect workflow authority with mstar status validate.");
  const { storeId, epoch, workflowId, role, sessionId } = session;
  if (
    !isNonEmptyString(storeId) || typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch <= 0 ||
    !isNonEmptyString(workflowId) || !isNonEmptyString(sessionId) || role !== "coordinator"
  ) {
    throw invalidInput("Invalid coordinator session reference: storeId is required, positive epoch, workflowId, role, and sessionId. Inspect workflow authority with mstar status validate.");
  }
  if (!isNonEmptyString(planId)) throw invalidInput("Invalid plan read: the explicit plan id is required. Inspect workflow rows with mstar status validate.");
  if (caller.role !== "coordinator" || caller.sessionId !== sessionId || caller.workflowId !== workflowId) {
    throw new CoordinationError(
      "coordination.identity-mismatch",
      "Trusted caller does not match the coordinator session reference. Inspect workflow authority with mstar status validate.",
    );
  }
  return { workflowId, role, sessionId, planId, referenceStoreId: storeId, referenceEpoch: epoch };
}

/**
 * §2.3 the bind of the workflow's ONE coordinator, into a running lifecycle.
 *
 * A normal bind is a BOOTSTRAP, never a recovery: it refuses (a) while a
 * current-epoch ACTIVE coordinator holds the workflow — that holder's own live
 * reference is the way in — (b) when this identity already has a row that is
 * not ACTIVE at the current epoch (suspended, revoked or epoch-invalidated),
 * and (c) when the workflow was created by a DIFFERENT identity. The suspended,
 * revoked and epoch-invalidated rows are revived ONLY through the named
 * coordinator recovery (`recoverExecutionCoordinator`), which requires the prior
 * holder and its stop/reload attestation; first-bind adoption is unavailable
 * once any coordinator record exists. Every refusal names the recorded facts and
 * the supported route, so the caller can act instead of guessing.
 *
 * `expected` is OPTIONAL: the same freshness-omitted rule the other domain verbs
 * take. When it is omitted the verb resolves the workflow's CURRENT token from
 * its own header inside this write transaction — never from a caller value and
 * never from a pre-transaction read — so the ordinary `{workflowId,
 * operationId}` call needs no discover/read/copy ladder and still CASes against
 * what the store holds. The committed receipt is consulted FIRST, before that
 * resolution, so an identical retry under the same operation id is the recorded
 * replay rather than a conflict against the revision the first bind advanced. A
 * SUPPLIED token keeps its strict-CAS semantics: a stale value refuses
 * `execution.stale-token`, and the same operation id with a different supplied
 * token stays `execution.operation-conflict`.
 */
export async function bindExecutionSession(
  context: ExecutionContext,
  input: { workflowId: string; expected?: ExecutionToken; operationId: string; reason?: string },
): Promise<ExecutionReceipt<ExecutionSessionRef>> {
  const bind = resolveBindRequest(context.caller, input);
  if (input.reason !== undefined && !isNonEmptyString(input.reason)) {
    throw invalidInput("Invalid bind reason: a non-empty reason string is required when supplied; retry mstar workflow resume --workflow <workflow-id> --reason <text>.");
  }
  const requestHash = bindSessionRequestHash(context.caller, bind, input.expected, input.reason);
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; binding a session requires an active authority.`,
    );
    const recorded = readCommittedOperation(tx.db, tx.epoch, bind.operationId);
    if (recorded !== null) {
      if (recorded.requestHash !== requestHash) {
        throw new ExecutionError(
          "execution.operation-conflict",
          `operation id ${JSON.stringify(bind.operationId)} is already committed on this store epoch for a different request. ` +
            `An operation id is an idempotency key, not a reusable slot \u2014 retry the committed request unchanged, or express the ` +
            `new effect under a new operation id. Nothing was bound.`,
          { operation_id: bind.operationId, recorded_fingerprint: recorded.requestHash, requested_fingerprint: requestHash },
        );
      }
      const receipt = readCommittedReceipt<ExecutionSessionRef>(recorded, tx, bind.operationId, bind.workflowId, {
        kind: "session", key: [bind.workflowId, "coordinator", bind.sessionId],
      });
      assertReferenceAuthority(tx, receipt.data.storeId, receipt.data.epoch);
      liveSession(tx, { workflowId: bind.workflowId, role: "coordinator", sessionId: bind.sessionId });
      return { ...receipt, operationId: bind.operationId, replayed: true };
    }
    const header = readWorkflowHeaderRow(tx.db, bind.workflowId);
    // see docs/specs/architecture/store-authority.md - The freshness is resolved INSIDE this transaction from the workflow's own
    // header: an omitted `expected` is the current token, a supplied one is the
    // strict CAS it always was.
    const expected = input.expected ?? executionToken("workflow", tx.storeId, tx.epoch, [bind.workflowId], header.revision);
    assertExecutionToken(expected, {
      kind: "workflow", storeId: tx.storeId, epoch: tx.epoch, key: [bind.workflowId], revision: header.revision,
    });
    const view = readWorkflowView(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, bind.workflowId);
    if (view.state.status !== "running") {
      throw new CoordinationError(
        "coordination.invalid-transition",
        "Coordinator session binding requires a running workflow. Inspect current workflow state with mstar status validate.",
        { workflow_id: bind.workflowId, status: view.state.status },
      );
    }
    const rows = readSessionRows(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, bind.workflowId);
    // see docs/specs/architecture/store-authority.md - (a) a live holder is never replaced by a bind.
    const live = rows.find((row) => row.state === "active" && row.ref.epoch === tx.epoch);
    if (live !== undefined && live.ref.sessionId === bind.sessionId) {
      const receipt: ExecutionRead<ExecutionSessionRef> = {
        data: live.ref,
        token: executionToken("session", tx.storeId, tx.epoch, [bind.workflowId, "coordinator", bind.sessionId], live.revision),
        storeId: tx.storeId,
        epoch: tx.epoch,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      };
      if (input.reason !== undefined) {
        writeOperationReceipt(tx, {
          operationId: bind.operationId,
          requestHash,
          workflowId: bind.workflowId,
          planId: null,
          receipt,
          now: new Date().toISOString(),
        });
      }
      return { ...receipt, operationId: bind.operationId, replayed: true };
    }
    if (live !== undefined) {
      throw sessionBindRefusal({
        code: "coordination.identity-mismatch",
        detail:
          `workflow ${bind.workflowId} already holds the ACTIVE coordinator session ${JSON.stringify(live.ref.sessionId)} at ` +
          `epoch ${tx.epoch}; the holder's own live reference resumes it while it stays live \u2014 to replace it, first stop or reload ` +
          `the recorded holder and obtain explicit operator authorization before the audited recovery (the recovery asserts the stop ` +
          `on the operator's authorization), then from a distinct replacement session run mstar workflow resume --workflow ` +
          `${bind.workflowId} --prior-session ${JSON.stringify(live.ref.sessionId)} --reason <text> --operation <id> ` +
          `--session-id <new-session-id>. Work that does not need this workflow to continue runs under direct mode instead: ` +
          `mstar roles direct --role <role-id>.`,
        semantics:
          `Ownership is not replaceable by a bind: the holder's own live reference resumes it, and recoverExecutionCoordinator ` +
          `replaces it only with the holder's stop/reload attestation.`,
        workflowId: bind.workflowId,
        sessionId: bind.sessionId,
        holder: live.ref.sessionId,
        holderEpoch: live.ref.epoch,
        facts: { holder: live.ref.sessionId, holder_epoch: live.ref.epoch, current_epoch: tx.epoch },
      });
    }
    // see docs/specs/architecture/store-authority.md - (b) a non-active own row is history: only the named recovery revives it.
    const mine = rows.find((row) => row.ref.sessionId === bind.sessionId);
    if (mine !== undefined && (mine.state !== "active" || mine.ref.epoch !== tx.epoch)) {
      throw sessionBindRefusal({
        code: "execution.session-unavailable",
        detail:
          `workflow ${bind.workflowId} records session ${JSON.stringify(bind.sessionId)} in state ${mine.state} at epoch ` +
          `${mine.ref.epoch}; the current epoch is ${tx.epoch} \u2014 first stop or reload the recorded holder and obtain explicit ` +
          `operator authorization before the audited recovery, then from a distinct replacement session run mstar workflow resume ` +
          `--workflow ${bind.workflowId} --prior-session ${JSON.stringify(bind.sessionId)} --reason <text> --operation <id> ` +
          `--session-id <new-session-id>.`,
        semantics:
          `A suspended, revoked or epoch-invalidated binding is never revived by a normal bind; recoverExecutionCoordinator ` +
          `revives it only with the prior holder's stop/reload attestation.`,
        workflowId: bind.workflowId,
        sessionId: bind.sessionId,
        holder: bind.sessionId,
        holderEpoch: mine.ref.epoch,
        facts: { row_state: mine.state, row_epoch: mine.ref.epoch, current_epoch: tx.epoch },
      });
    }
    // see docs/specs/architecture/store-authority.md - (c) the creating identity owns the first bind; a foreign identity never
    // adopts a lifecycle, and adoption is unavailable once any record exists.
    if (header.creatorSessionId !== null && header.creatorSessionId !== bind.sessionId) {
      // see docs/specs/architecture/store-authority.md - §2.3 the recovery holder is a session THIS STORE records, never the
      // creator header: a creator that never bound has no row to recover, so the
      // truthful facts are the rows (possibly none) and, when history exists, the
      // recorded identity with its own epoch.
      const recorded = rows[0];
      throw sessionBindRefusal({
        code: "coordination.identity-mismatch",
        detail:
          `workflow ${bind.workflowId} was created by session ${JSON.stringify(header.creatorSessionId)}; the caller ` +
          `${JSON.stringify(bind.sessionId)} is not its creator \u2014 ` +
          (recorded === undefined
            ? `no coordinator session row exists (the creator identity holds no binding), so there is no held session to ` +
              `stop or reload and the audited recovery is the only route: with explicit operator authorization, from a ` +
              `distinct replacement session, run mstar workflow resume ` +
              `--workflow ${bind.workflowId} --unowned --reason <text> --operation <id> --session-id <new-session-id>.`
            : `only after stopping or reloading the recorded holder ${JSON.stringify(recorded.ref.sessionId)} and obtaining ` +
              `explicit operator authorization for the audited recovery, from a distinct replacement session run ` +
              `mstar workflow resume ` +
              `--workflow ${bind.workflowId} --prior-session ${JSON.stringify(recorded.ref.sessionId)} --reason <text> ` +
              `--operation <id> --session-id <new-session-id>.`),
        semantics:
          `A coordinator session binds only through the creating identity, and adoption is unavailable once any ` +
          `coordinator record exists; recoverExecutionCoordinator installs the replacement with the prior holder's stop/reload ` +
          `attestation.`,
        workflowId: bind.workflowId,
        sessionId: bind.sessionId,
        holder: recorded === undefined ? null : recorded.ref.sessionId,
        holderEpoch: recorded === undefined ? tx.epoch : recorded.ref.epoch,
        facts: {
          creator_session_id: header.creatorSessionId,
          caller_session_id: bind.sessionId,
          recorded_coordinator_rows: rows.length,
        },
      });
    }
    if (header.creatorSessionId === null) {
      // see docs/specs/architecture/store-authority.md - First-bind adoption is a NEWLY created lifecycle's path: a historical
      // coordinator record means the lifecycle already had a creator, so a
      // creator-less header with records is a recovery case, not an adoption.
      if (rows.length > 0) {
        const recorded = rows[0]!;
        throw sessionBindRefusal({
          code: "coordination.identity-mismatch",
          detail:
            `workflow ${bind.workflowId} records ${String(rows.length)} coordinator session row(s) with no creator identity \u2014 ` +
            `first stop or reload the recorded holder and obtain explicit operator authorization before the audited recovery, then ` +
            `from a distinct replacement session run mstar workflow resume --workflow ${bind.workflowId} --prior-session ` +
            `${JSON.stringify(recorded.ref.sessionId)} --reason <text> --operation <id> --session-id <new-session-id>.`,
          semantics:
            `First-bind adoption is unavailable once coordinator records exist; recoverExecutionCoordinator installs the new ` +
            `coordinator with the recorded holder's stop/reload attestation.`,
          workflowId: bind.workflowId,
          sessionId: bind.sessionId,
          holder: recorded.ref.sessionId,
          holderEpoch: recorded.ref.epoch,
          facts: { coordinator_rows: rows.length },
        });
      }
      tx.db.prepare("update execution_workflows set creator_session_id = ? where workflow_id = ?").run(bind.sessionId, bind.workflowId);
    }
    const now = new Date().toISOString();
    const address: SessionAddress = { workflowId: bind.workflowId, role: "coordinator", sessionId: bind.sessionId };
    writeExecutionSession(tx.db, { workflowId: bind.workflowId, address, epoch: tx.epoch, now });
    advanceWorkflowHeaderRevision(tx, { workflowId: bind.workflowId, now });
    const data: ExecutionSessionRef = {
      storeId: tx.storeId, epoch: tx.epoch, workflowId: bind.workflowId, role: "coordinator", sessionId: bind.sessionId,
    };
    const receipt: ExecutionRead<ExecutionSessionRef> = {
      data,
      token: executionToken("session", tx.storeId, tx.epoch, [bind.workflowId, "coordinator", bind.sessionId], 1),
      storeId: tx.storeId,
      epoch: tx.epoch,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
    };
    writeOperationReceipt(tx, { operationId: bind.operationId, requestHash, workflowId: bind.workflowId, planId: null, receipt, now });
    return { ...receipt, operationId: bind.operationId, replayed: false };
  });
}

/** see docs/specs/architecture/store-authority.md - One bind refusal with the recorded facts and the supported recovery route, in the shared recovery-details convention. */
function sessionBindRefusal(input: {
  code: CoordinationErrorCode | "execution.session-unavailable";
  detail: string;
  // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md rule 2: the message stays state plus next command; this ownership/attestation rule travels in details.
  semantics: string;
  workflowId: string;
  sessionId: string;
  holder: string | null;
  holderEpoch: number;
  facts: Record<string, unknown>;
}): ExecutionError {
  const problem: RecoveryProblem = {
    component: "session",
    path: "session",
    code: input.code,
    sourcesTried: [`the coordinator session rows of workflow ${JSON.stringify(input.workflowId)}, read in this transaction`],
    currentFacts: [input.detail, input.semantics],
    needed:
      input.holder === null
        ? `the supported route for a workflow with no recorded coordinator row: recoverExecutionCoordinator with priorSessionId: null, ` +
          `a non-empty reason and a valid activation attestation, or \u2014 while the workflow is still unbound \u2014 a bind by the creating identity; ` +
          `bounded work that needs no coordinator seat runs under direct mode with mstar roles direct --role <role-id>`
        : `the supported coordinator recovery: run recoverExecutionCoordinator naming the RECORDED coordinator ` +
          `${JSON.stringify(input.holder)} (epoch ${input.holderEpoch}) with its stop/reload attestation, or resume that holder's own ` +
          `live reference while it is current; bounded work that needs no coordinator seat runs under direct mode with ` +
          `mstar roles direct --role <role-id>`,
    withheldEffect:
      "the session binding and its revision: authority was withheld, so no row, revision or receipt changed under this operation",
    availableWork:
      input.holder === null
        ? [
            `run recoverExecutionCoordinator with priorSessionId: null once the workflow needs a new coordinator`,
            "independent operations on other workflows continue",
          ]
        : [
            `resume the recorded coordinator's own binding through resumeExecutionSession while its row is current`,
            `run recoverExecutionCoordinator for that recorded holder once its stop/reload is attested`,
            "independent operations on other workflows continue",
          ],
  };
  return new ExecutionError("execution.session-unavailable", input.detail, {
    component: problem.component,
    path: problem.path,
    workflow_id: input.workflowId,
    session_id: input.sessionId,
    ...(input.holder === null ? {} : { holder: input.holder }),
    ...input.facts,
    sources_tried: problem.sourcesTried,
    current_facts: problem.currentFacts,
    needed: problem.needed,
    available_work: problem.availableWork,
    recoveryFacts: unresolvedRecovery({ target: { workflowId: input.workflowId }, unresolved: [problem] }),
  });
}

/**
 * §2.3/§3 the sealed authorization context of one accepted plan operation: the
 * addressed plan's authoritative view, the tokens a mutation presents back as
 * CAS, and the session the store holds for the call's seat.
 *
 * Every field is read inside the caller's transaction from the binding the store
 * ACTUALLY holds at the current epoch, so no part of a witness can be a stale
 * snapshot. It carries no file path and no bearer value: a session envelope is
 * not part of DB authority, and this is the whole context a DB operation is
 * authorized by (§2.3).
 */
export type ExecutionPlanWitness = {
  workflowId: string;
  planId: string;
  /** see docs/specs/architecture/store-authority.md - The addressed plan's §3 view. */
  view: ExecutionPlanView;
  /** see docs/specs/architecture/store-authority.md
   * The OTHER plans of the same workflow, as read in this transaction. A
   * workflow-scoped rule that has to know its siblings — a plan reports only
   * its own L2 track branches — reads them here instead of issuing a second
   * query, so the read stays bounded by the addressed workflow.
   */
  siblings: readonly ExecutionPlanView[];
  /** see docs/specs/architecture/store-authority.md - The plan's CAS token; a mutation's `expected` must be exactly this. */
  token: ExecutionToken;
  /** see docs/specs/architecture/store-authority.md - The plan row's revision — the value `token` carries (§3.1). */
  revision: number;
  /** see docs/specs/architecture/store-authority.md - The workflow's CAS token, advanced when its header or a child changes. */
  workflowToken: ExecutionToken;
  /** see docs/specs/architecture/store-authority.md - The session row the store holds for this call's addressed scope. */
  session: ExecutionSessionRef;
};

/**
 * §2.3 the sealed witness of one plan operation, read inside the caller's
 * transaction: the address `resolvePlanRead` already authorized is revalidated
 * against the session rows of the current epoch, and the addressed plan is
 * selected under that authority. A reference that is not the caller's own, that
 * belongs to another store or epoch, or that names another plan authorizes
 * nothing here — and it is never resolved from a session file.
 *
 * The address arrives already authorized because WHERE that gate runs belongs
 * to the caller, not to this reader: `readExecutionPlan` resolves it before it
 * opens the store, and the DB dispatch resolves it inside the transaction it
 * already owns.
 */
export function readExecutionPlanWitness(tx: ExecutionTransaction, read: ResolvedPlanRead): ExecutionPlanWitness {
  assertReferenceAuthority(tx, read.referenceStoreId, read.referenceEpoch);
  const live = liveSession(tx, {
    workflowId: read.workflowId,
    role: "coordinator",
    sessionId: read.sessionId,
  });
  const workflow = readWorkflowView(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, read.workflowId);
  const view = workflow.plans.find((candidate) => candidate.plan.id === read.planId);
  const token = workflow.planTokens[read.planId];
  if (view === undefined || token === undefined) {
    throw new CoordinationError(
      "coordination.plan-not-found",
      "The addressed workflow holds no matching plan. Inspect plan rows with mstar status validate.",
      { workflow_id: read.workflowId, plan_id: read.planId },
    );
  }
  return {
    workflowId: read.workflowId,
    planId: read.planId,
    view,
    siblings: workflow.plans.filter((candidate) => candidate.plan.id !== read.planId),
    token,
    revision: parseExecutionToken(token).revision,
    workflowToken: workflow.workflowToken,
    session: live.ref,
  };
}

/**
 * §2.3 the authorization one workflow-level write addresses: the trusted
 * caller's own coordinator scope, plus the reference it claims to hold.
 */
export type ResolvedWorkflowWrite = {
  workflowId: string;
  sessionId: string;
  referenceStoreId: string;
  referenceEpoch: number;
};

/**
 * §2.3/§3 the seat and reference gate of one WORKFLOW-level operation — the
 * sibling of `resolvePlanRead`. The seat is checked first: a workflow-level
 * transition belongs to the workflow's coordinator. The reference is then the
 * caller's OWN coordinator address: possession of a reference or another
 * workflow's address authorizes nothing.
 *
 * Pure argument checks — no store is opened — so each transport decides where
 * this gate sits relative to its own store access.
 */
export function resolveWorkflowWrite(caller: ExecutionCaller, session: unknown, workflowId: unknown): ResolvedWorkflowWrite {
  if (caller?.role !== "coordinator") {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `workflow writes require the coordinator identity, and the caller is role ${JSON.stringify(caller?.role ?? null)} \u2014 ` +
        `rerun from the addressed workflow's acquired coordinator session`,
    );
  }
  if (!isNonEmptyString(caller.sessionId)) throw invalidInput("Invalid execution caller: a non-empty session identity is required. Inspect workflow authority with mstar status validate.");
  if (!isNonEmptyString(workflowId)) throw invalidInput("Invalid workflow operation: the non-empty workflow id it addresses is required. Inspect registered workflows with mstar status validate.");
  if (!isPlainObject(session)) throw invalidInput("Invalid workflow operation: an execution session reference is required. Inspect workflow authority with mstar status validate.");
  const { storeId, epoch, workflowId: boundWorkflowId, role, sessionId } = session;
  if (!isNonEmptyString(storeId) || typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch <= 0 ||
    !isNonEmptyString(boundWorkflowId) || !isNonEmptyString(sessionId) || role !== "coordinator") {
    throw invalidInput("Invalid workflow operation: a valid coordinator session reference is required. Inspect workflow authority with mstar status validate.");
  }
  if (caller.sessionId !== sessionId || caller.workflowId !== boundWorkflowId) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `the trusted caller (session ${JSON.stringify(caller.sessionId)} of workflow ${JSON.stringify(caller.workflowId)}) does not ` +
        `match the supplied coordinator reference (session ${JSON.stringify(sessionId)} of workflow ${JSON.stringify(boundWorkflowId)}) ` +
        `\u2014 present the reference issued for the trusted caller; inspect the recorded binding with mstar status validate`,
    );
  }
  if (caller.workflowId !== workflowId) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `the caller coordinates workflow ${JSON.stringify(caller.workflowId)}, not the addressed workflow ${JSON.stringify(workflowId)} ` +
        `\u2014 address ${JSON.stringify(caller.workflowId)} from this caller, or rerun from the acquired coordinator session of ` +
        `${JSON.stringify(workflowId)}`,
    );
  }
  return { workflowId, sessionId, referenceStoreId: storeId, referenceEpoch: epoch };
}

/**
 * §2.3 the live coordinator binding of one workflow-level address: the
 * reference's store/epoch fence first, then the ACTIVE coordinator row the store
 * actually holds — a suspended, revoked, epoch-invalidated or foreign session
 * authorizes nothing, and no session file is ever consulted.
 */
export function resolveWorkflowSession(tx: ExecutionTransaction, read: ResolvedWorkflowWrite): ExecutionSessionRef {
  assertReferenceAuthority(tx, read.referenceStoreId, read.referenceEpoch);
  return liveSession(tx, { workflowId: read.workflowId, role: "coordinator", sessionId: read.sessionId }).ref;
}

/**
 * §2.3/§3 the sealed authorization context of one accepted WORKFLOW-level
 * operation: the workflow's authoritative view, its CAS token and the
 * coordinator session the store holds for the call. Every field is read inside
 * the caller's transaction, so no part of it is a stale snapshot.
 */
export type ExecutionWorkflowWitness = {
  workflowId: string;
  view: ExecutionState["workflows"][number];
  /** see docs/specs/architecture/store-authority.md - The workflow's CAS token; a mutation's `expected` must be exactly this. */
  token: ExecutionToken;
  /** see docs/specs/architecture/store-authority.md - The header row's revision — the value `token` carries (§3.1). */
  revision: number;
  /** see docs/specs/architecture/store-authority.md - The ACTIVE coordinator session row this call was authorized through. */
  session: ExecutionSessionRef;
};

/**
 * §2.3/§3.1 the witness of one workflow-level operation: the caller's own live
 * coordinator binding, the workflow's ACTIVE registry membership and its
 * authoritative view. Membership is required because membership alone selects
 * an active lifecycle: a terminal workflow stays as history in
 * `execution_workflows` and is never amended through this route.
 */
export function readExecutionWorkflowWitness(
  tx: ExecutionTransaction,
  read: ResolvedWorkflowWrite,
): ExecutionWorkflowWitness {
  const session = resolveWorkflowSession(tx, read);
  const registered = tx.db.prepare("select 1 as present from execution_registry where workflow_id = ?").get(read.workflowId);
  if (registered === undefined) {
    throw new CoordinationError(
      "coordination.workflow-not-found",
      `workflow ${read.workflowId} is not registered as an ACTIVE lifecycle \u2014 a terminal or unregistered workflow stays ` +
        `as history and is never amended`,
      { workflow_id: read.workflowId },
    );
  }
  const view = readWorkflowView(tx.db, { storeId: tx.storeId, epoch: tx.epoch }, read.workflowId);
  return {
    workflowId: read.workflowId,
    view,
    token: view.workflowToken,
    revision: parseExecutionToken(view.workflowToken).revision,
    session,
  };
}

/**
 * §3 the session-authorized plan read: one consistent read of the plan's
 * authoritative view, served only when the supplied reference is the binding
 * the trusted caller actually holds at the current epoch. The returned plan token is
 * the CAS a later coordination mutation passes back.
 *
 * The reference gate runs BEFORE the store is opened: a malformed or
 * caller-mismatched request is refused by itself, never by — or after — an
 * authority-state or store-open failure.
 */
export function readExecutionPlan(context: ExecutionContext, planId: string): Promise<ExecutionRead<ExecutionPlanView>>;
export function readExecutionPlan(context: ExecutionContext, session: ExecutionSessionRef, planId: string): Promise<ExecutionRead<ExecutionPlanView>>;
export async function readExecutionPlan(
  context: ExecutionContext,
  sessionOrPlanId: ExecutionSessionRef | string,
  addressedPlanId?: string,
): Promise<ExecutionRead<ExecutionPlanView>> {
  const planId = typeof sessionOrPlanId === "string" ? sessionOrPlanId : addressedPlanId;
  if (!isNonEmptyString(planId)) throw invalidInput("Invalid plan read: the plan id it selects is required. Inspect plan rows with mstar status validate.");
  const session = typeof sessionOrPlanId === "string"
    ? (await readOwnExecutionSession(context)).data
    : sessionOrPlanId;
  const read = resolvePlanRead(context.caller, session, planId);
  return withExecutionReadTransaction(context, (tx) => {
    const witness = readExecutionPlanWitness(tx, read);
    return { data: witness.view, token: witness.token, storeId: tx.storeId, epoch: tx.epoch };
  });
}

/**
 * Read one active session row without changing its revision.
 */
export async function readExecutionSession(
  context: ExecutionContext,
  session: ExecutionSessionRef,
): Promise<ExecutionRead<ExecutionSessionRef>> {
  if (!isPlainObject(session) || !isNonEmptyString(session.storeId) || !Number.isSafeInteger(session.epoch) || session.epoch <= 0) {
    throw invalidInput("Invalid execution session reference: a store id and positive safe-integer epoch is required. Inspect workflow authority with mstar status validate.");
  }
  if (
    session.workflowId !== context.caller.workflowId ||
    session.role !== context.caller.role ||
    session.sessionId !== context.caller.sessionId
  ) {
    throw new CoordinationError(
      "coordination.identity-mismatch",
      "Trusted caller does not independently match the supplied execution session reference. Inspect workflow authority with mstar status validate.",
    );
  }
  return withExecutionReadTransaction(context, (tx) => {
    assertReferenceAuthority(tx, session.storeId, session.epoch);
    const live = liveSession(tx, {
      workflowId: session.workflowId,
      role: "coordinator",
      sessionId: session.sessionId,
    });
    return {
      data: live.ref,
      token: executionToken("session", tx.storeId, tx.epoch, [live.ref.workflowId, live.ref.role, live.ref.sessionId], live.revision),
      storeId: tx.storeId,
      epoch: tx.epoch,
    };
  });
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §2.3/§4.1 the caller's OWN binding, reconstructed from its durable row
 * (R8/R9; A09/A15/A16)
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md
 * §2.3 the caller's OWN address. The trusted caller's identity IS the address,
 * so no part of it is read from request JSON, and every check here is an
 * argument check — no store is opened.
 */
function ownSessionAddress(caller: ExecutionCaller | undefined): SessionAddress {
  if (!isPlainObject(caller) || !isNonEmptyString(caller.sessionId) || !isNonEmptyString(caller.workflowId)) {
    throw invalidInput("Coordinator session reconstruction requires workflowId and sessionId from the trusted caller. Inspect workflow authority with mstar status validate.");
  }
  if (caller.role !== "coordinator") {
    throw invalidInput("Invalid execution session role: expected coordinator. Inspect workflow authority with mstar status validate.");
  }
  return { workflowId: caller.workflowId, role: "coordinator", sessionId: caller.sessionId };
}

/** see docs/specs/architecture/store-authority.md
 * §2.3/§4.1 (R9/A16) the caller's own question when this store records NO row
 * for its identity: the durable facts, the ONE decision that would make its
 * coordinator binding current, the effect withheld — that identity's own
 * binding, never another holder's — and what still works meanwhile.
 *
 * `holder` is the workflow's ACTIVE coordinator record (no epoch filter), so
 * this refusal names the same fact a bind's foreign-holder fence names.
 * Reporting is all this path does: a held workflow-wide coordinator scope is
 * never revived, stolen or replaced here — the narrow recovery transition owns
 * replacement, and only after validated stop evidence.
 */
function unresolvedOwnSession(address: SessionAddress, rows: readonly SessionRow[]): never {
  const holder = rows.find((row) => row.state === "active");
  const code = holder === undefined ? "coordination.session-not-found" : "coordination.identity-mismatch";
  const currentFacts = [
    `the trusted caller is coordinator session ${address.sessionId} of workflow ${address.workflowId}`,
    holder === undefined
      ? `workflow ${address.workflowId} records no coordinator session ${address.sessionId} and holds no ACTIVE coordinator session`
      : `workflow ${address.workflowId} holds an ACTIVE coordinator session at epoch ${holder.ref.epoch}`,
  ];
  const problem: RecoveryProblem = {
    component: "session",
    path: "session",
    code,
    sourcesTried: [
      `execution_sessions rows of workflow ${address.workflowId} for role coordinator`,
      "the trusted caller identity (workflow, role, session)",
    ],
    currentFacts,
    needed:
      holder === undefined
        ? `a binding this identity can resume: bind coordinator session ${address.sessionId} to workflow ${address.workflowId}`
        : `the stop/recovery decision for the live coordinator: the named coordinator recovery with ` +
          `stop evidence for that holder`,
    withheldEffect:
      `only this identity's own session binding and reference \u2014 no row was written, and the coordinator scope of ` +
      `workflow ${address.workflowId} is never taken over by another name here`,
    availableWork: [
      `read the state of workflow ${address.workflowId} and every plan row it holds`,
      ...(holder === undefined
        ? ["establish an authorized coordinator binding for the caller identity"]
        : [
            "continue the active holder's own binding from that holder's identity",
            "complete the registered coordinator-recovery flow after the holder stop is attested",
          ]),
    ],
  };
  throw new CoordinationError(code, "The caller has no usable coordinator session binding. Inspect workflow state with mstar status validate.", {
    component: problem.component,
    path: problem.path,
    workflow_id: address.workflowId,
    role: address.role,
    session_id: address.sessionId,
    ...(holder === undefined ? {} : { holder_epoch: holder.ref.epoch }),
    sources_tried: problem.sourcesTried,
    current_facts: problem.currentFacts,
    available_work: problem.availableWork,
    recoveryFacts: unresolvedRecovery({
      target: { workflowId: address.workflowId },
      unresolved: [problem],
      resolvedFrom: [
        { path: "workflowId", source: "caller.identity" },
        { path: "role", source: "caller.identity" },
        { path: "sessionId", source: "caller.identity" },
      ] satisfies ResolutionSource[],
    }),
  });
}

/**
 * §2.3/§4.1 (R8, A09/A15) the caller's OWN current coordinator binding,
 * reconstructed from the session row this store holds instead of a reference
 * the caller had to keep. The reference a host caches is a PROJECTION of that
 * row: the store's own `{storeId, epoch}` generation and the session revision
 * belong to the store, so a host that lost the envelope loses nothing the
 * engine cannot read back — the trusted caller identity names the workflow, and
 * this read answers with the row recorded for it at the CURRENT epoch.
 *
 * It is a READ: no identity, `bound_at` or revision is written, so a repeat
 * after a lost response returns the same binding (A09). When this store holds
 * no usable binding for the caller's own identity the refusal is the caller's
 * own question (`unresolvedOwnSession`) or the precise stored-state verdict of
 * `liveSession`; a foreign holder's row is never touched, and reads of
 * unrelated workflows continue.
 */
export async function readOwnExecutionSession(context: ExecutionContext): Promise<ExecutionRead<ExecutionSessionRef>> {
  const address = ownSessionAddress(context?.caller);
  return withExecutionReadTransaction(context, (tx) => {
    const store: StoreIdentity = { storeId: tx.storeId, epoch: tx.epoch };
    const rows = readSessionRows(tx.db, store, address.workflowId);
    if (rows.every((row) => row.ref.sessionId !== address.sessionId)) unresolvedOwnSession(address, rows);
    const live = liveSession(tx, address);
    return {
      data: live.ref,
      token: executionToken("session", tx.storeId, tx.epoch, [live.ref.workflowId, live.ref.role, live.ref.sessionId], live.revision),
      storeId: tx.storeId,
      epoch: tx.epoch,
    };
  });
}
