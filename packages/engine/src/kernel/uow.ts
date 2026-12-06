import { AsyncLocalStorage } from "node:async_hooks";
import {
  withCollaborationWrite,
  withCollaborationWriteHeld,
  withRemoteCacheWrite,
  withRemoteCacheWriteHeld,
  type CollaborationStoreHandle,
} from "./collaboration-store.js";
import {
  ExecutionError,
  StoreError,
  executionToken,
  nowRfc3339,
  type AuthorityVerdict,
  type CollaborationStamp,
  type CompositeIntent,
  type CompositeKey,
  type CompositeReservation,
  type DeclineCause,
  type ExecutionMeta,
  type ExecutionToken,
  type ExecutionTransaction,
  type StoreContext,
  type StoreDb,
  type StoredCompositeIntent,
  type StoredCompositeKind,
} from "./contracts.js";
import { CoordinationError, isPlainObject } from "./coordination-primitives.js";
import { storeDbPath } from "./path.js";
import { legacyRetirementStarted, openStore } from "./store-db.js";

/** UnitOfWork port unifying execution, collaboration, and remote-cache SQLite lanes. */
export interface UnitOfWork {
  runExecution<T>(context: StoreContext, fn: (tx: ExecutionTransaction) => T): Promise<T>;
  readExecution<T>(context: StoreContext, fn: (tx: ExecutionTransaction) => T, requires?: string): Promise<T>;
  runCollaboration<T>(
    context: StoreContext,
    fn: (handle: CollaborationStoreHandle) => T,
    stamp?: CollaborationStamp,
  ): Promise<T>;
  runCollaborationHeld<T>(
    context: StoreContext,
    fn: (handle: CollaborationStoreHandle) => Promise<T>,
    stamp?: CollaborationStamp,
  ): Promise<T>;
  runRemoteCache<T>(context: StoreContext, fn: (handle: CollaborationStoreHandle) => T): Promise<T>;
  runRemoteCacheHeld<T>(context: StoreContext, fn: (handle: CollaborationStoreHandle) => Promise<T>): Promise<T>;
}

const ownedTransactions = new AsyncLocalStorage<ReadonlySet<string>>();

function corruptExecution(detail: string): StoreError {
  return new StoreError("store.corrupt", `${detail}; the execution authority cannot be verified`);
}

/** Read store identity (`store_id`, `authority_epoch`) from `store_meta`. */
export function readStoreIdentity(db: StoreDb): { storeId: string; epoch: number } {
  const row = db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as
    | { store_id?: unknown; authority_epoch?: unknown }
    | undefined;
  if (!row || typeof row.store_id !== "string" || typeof row.authority_epoch !== "number") {
    throw corruptExecution("store_meta is missing or malformed");
  }
  return { storeId: row.store_id, epoch: row.authority_epoch };
}

/** Read the `execution_meta` singleton inside the caller's transaction. */
export function readExecutionMetaRow(db: StoreDb): ExecutionMeta {
  const row = db
    .prepare(
      "select protocol_version, authority_state, revision, root_updated_at, manifest_id, activated_at " +
        "from execution_meta where id = 1",
    )
    .get() as
    | {
        protocol_version?: unknown;
        authority_state?: unknown;
        revision?: unknown;
        root_updated_at?: unknown;
        manifest_id?: unknown;
        activated_at?: unknown;
      }
    | undefined;
  if (
    !row ||
    typeof row.protocol_version !== "number" ||
    (row.authority_state !== "legacy" && row.authority_state !== "staged" && row.authority_state !== "active") ||
    typeof row.revision !== "number" ||
    typeof row.root_updated_at !== "string" ||
    (row.manifest_id !== null && row.manifest_id !== undefined && typeof row.manifest_id !== "string") ||
    (row.activated_at !== null && row.activated_at !== undefined && typeof row.activated_at !== "string")
  ) {
    throw corruptExecution("execution_meta is missing or malformed");
  }
  return {
    protocolVersion: row.protocol_version,
    authorityState: row.authority_state,
    revision: row.revision,
    rootUpdatedAt: row.root_updated_at,
    manifestId: (row.manifest_id as string | null | undefined) ?? null,
    activatedAt: (row.activated_at as string | null | undefined) ?? null,
  };
}

function authorityActivationPointer(db: StoreDb, authorityState: string): string {
  if (authorityState !== "staged") {
    return (
      " Execution state is never imported: recover work items from Git and collaboration, then initialize a fresh " +
      "execution store (`mstar harness scaffold` then `mstar store init`); a store written by another build is " +
      "refused, never upgraded."
    );
  }
  return legacyRetirementStarted(db)
    ? " This staged store belongs to `mstar store init --discard-legacy`: finish or retry that discard with " +
        "`mstar store init --discard-legacy --harness <abs>`."
    : " Finish the reviewed activation with `mstar store activate --manifest <migration.json> --operator <name>`.";
}

/** Resolve the current ACTIVE execution authority verdict of one trusted control root. */
export async function resolveCurrentAuthority(context: StoreContext): Promise<AuthorityVerdict> {
  const handle = await openStore(context, "read");
  try {
    if (handle.execution === null || handle.execution.authorityState !== "active") {
      throw new ExecutionError(
        "execution.not-active",
        `The control harness at ${context.harnessDir} records no ACTIVE execution authority ` +
          `(recorded state: ${handle.execution === null ? "absent \u2014 the schema predates the execution domain" : handle.execution.authorityState}). ` +
          "The pre-activation file route is retired, so there is no second authority to fall back to: " +
          (handle.execution?.authorityState === "staged" && legacyRetirementStarted(handle.db)
            ? "this staged store belongs to `mstar store init --discard-legacy`, so finish or retry that discard, then retry."
            : "finish the reviewed activation with `mstar store activate --manifest <migration.json> --operator <name>` for a " +
              "staged store, or retire the file-era inputs and initialize a fresh execution store, then retry."),
      );
    }
    return { route: "execution", handle: { storeId: handle.storeId, epoch: handle.epoch } };
  } finally {
    handle.close();
  }
}

/** Require an active execution authority inside an open execution transaction. */
export function assertActiveExecutionAuthority(tx: ExecutionTransaction, message: string): void {
  if (tx.execution.authorityState !== "active") {
    throw new ExecutionError("execution.not-active", `${message}${authorityActivationPointer(tx.db, tx.execution.authorityState)}`);
  }
}

/** Mint the current root CAS token from the transaction's live `execution_meta` revision. */
export function executionRootTokenOf(tx: ExecutionTransaction): ExecutionToken {
  return executionToken("root", tx.storeId, tx.epoch, [], readExecutionMetaRow(tx.db).revision);
}

const OPERATION_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

/** Validate an execution operation id (`[A-Za-z0-9._:-]{1,128}`). */
export function assertOperationId(value: unknown): string {
  if (typeof value !== "string" || !OPERATION_ID_RE.test(value)) {
    throw new CoordinationError(
      "coordination.invalid-input",
      "Invalid operation id: provide 1-128 ASCII characters from [A-Za-z0-9._:-]. Inspect workflow authority with mstar status validate.",
      { rejectedValue: value },
    );
  }
  return value;
}

/** Open a single `BEGIN IMMEDIATE` execution write transaction with re-entrancy refusal. */
export function runExecution<T>(
  context: StoreContext,
  transition: (tx: ExecutionTransaction) => T,
): Promise<T> {
  const dbPath = storeDbPath(context);
  const held = ownedTransactions.getStore();
  if (held?.has(dbPath)) {
    throw new ExecutionError(
      "execution.reentrant",
      `this async context already owns a transaction on ${dbPath}. A domain operation opens exactly one ` +
        `transaction; a nested call would commit or roll back the outer one's work and is refused before anything runs \u2014 ` +
        `finish the outer operation first, or express the nested work inside the outer transition body.`,
    );
  }
  return ownedTransactions.run(new Set([...(held ?? []), dbPath]), async () => {
    const handle = await openStore(context, "write");
    try {
      if (handle.execution === null) {
        throw new ExecutionError(
          "execution.not-active",
          `the store at ${dbPath} predates the execution schema (migration ${handle.schemaVersion} applied). ` +
            `There is no execution authority to transact against \u2014 a store written by another build is never upgraded: ` +
            `recover work items from Git and collaboration and initialize a fresh execution store before writing ` +
            `execution state; nothing was written.`,
        );
      }
      handle.db.exec("begin immediate");
      const execution = readExecutionMetaRow(handle.db);
      const identity = readStoreIdentity(handle.db);
      try {
        const result = transition({
          db: handle.db,
          storeId: identity.storeId,
          epoch: identity.epoch,
          execution,
        });
        if (typeof (result as { then?: unknown })?.then === "function") {
          throw new ExecutionError(
            "execution.reentrant",
            "the transition body returned a promise. An execution transaction body is synchronous: nothing " +
              "awaits, launches or reads outside the transaction between BEGIN and COMMIT \u2014 move the awaited or async work " +
              "outside the body, before it opens or after it commits.",
          );
        }
        handle.db.exec("commit");
        return result;
      } catch (error) {
        try {
          handle.db.exec("rollback");
        } catch {
          // see docs/specs/architecture/store-authority.md — best-effort rollback when the connection already closed
        }
        throw error;
      }
    } finally {
      handle.close();
    }
  });
}

/** Open a consistent read-only transaction against an active execution authority. */
export async function readExecution<T>(
  context: StoreContext,
  body: (tx: ExecutionTransaction) => T,
  requires: string = "ordinary execution reads require an active authority",
): Promise<T> {
  const handle = await openStore(context, "read");
  try {
    if (handle.execution === null) {
      throw new ExecutionError(
        "execution.not-active",
        "this store predates the execution schema, so it has no execution authority. Upgrade the store and " +
          "initialize the execution domain before reading execution state.",
      );
    }
    const db = handle.db;
    db.exec("begin");
    try {
      const meta = readExecutionMetaRow(db);
      if (meta.authorityState !== "active") {
        throw new ExecutionError(
          "execution.not-active",
          `the execution authority is ${meta.authorityState}; ${requires}. ` +
            `A staged store is inspectable only through migration diagnostics.${authorityActivationPointer(db, meta.authorityState)}`,
        );
      }
      const store = readStoreIdentity(db);
      const result = body({ db, storeId: store.storeId, epoch: store.epoch, execution: meta });
      db.exec("commit");
      return result;
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
        // see docs/specs/architecture/store-authority.md — best-effort rollback when the connection already closed
      }
      throw error;
    }
  } finally {
    handle.close();
  }
}

export {
  withCollaborationWrite as runCollaboration,
  withCollaborationWriteHeld as runCollaborationHeld,
  withRemoteCacheWrite as runRemoteCache,
  withRemoteCacheWriteHeld as runRemoteCacheHeld,
};

/** Create a `UnitOfWork` adapter backed by the shared SQLite execution and collaboration lanes. */
export function createUnitOfWork(): UnitOfWork {
  return {
    runExecution,
    readExecution,
    runCollaboration: withCollaborationWrite,
    runCollaborationHeld: withCollaborationWriteHeld,
    runRemoteCache: withRemoteCacheWrite,
    runRemoteCacheHeld: withRemoteCacheWriteHeld,
  };
}

/** Default shared `UnitOfWork` instance. */
export const unitOfWork: UnitOfWork = createUnitOfWork();

/**
 * Stored composite reservation record (`execution_collaboration_intents`).
 * see docs/specs/architecture/collaboration-authority.md
 */
export type StoredIntent = Readonly<{
  key: CompositeKey;
  kind: StoredCompositeKind;
  requestHash: string;
  workflowId: string | null;
  planId: string | null;
  actor: string;
  expectedToken: string;
  reservedRevision: number;
  target: CollaborationStamp;
  frozenPayload: string;
  phase: "prepared" | "declined" | "confirmed";
  receiptJson: string | null;
  cause: DeclineCause | null;
}>;

const STORED_COMPOSITE_KINDS: ReadonlySet<string> = new Set<StoredCompositeKind>([
  "residual-add",
  "residual-close",
  "issue-move",
  "execution-register",
  "execution-import",
]);

function corruptComposite(detail: string): StoreError {
  return new StoreError("store.corrupt", `${detail}; inspect the composite reservation ledger before retrying`);
}

function compositeText(value: unknown, what: string): string {
  if (typeof value !== "string") throw corruptComposite(`${what} is not a string`);
  return value;
}

function compositeNullableText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseCompositeJson(value: string, what: string): unknown {
  try {
    return JSON.parse(value);
  } catch (error) {
    throw corruptComposite(`${what} is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
}

function assertStoredCompositeKind(value: string, what: string): StoredCompositeKind {
  if (!STORED_COMPOSITE_KINDS.has(value)) throw corruptComposite(`${what} is ${JSON.stringify(value)}`);
  return value as StoredCompositeKind;
}

/** Build an `execution.operation-conflict` refusal for a composite intent hash mismatch. */
export function compositeIntentConflict(
  intent: Pick<CompositeIntent, "key" | "kind" | "requestHash">,
  recordedHash: string | null,
): ExecutionError {
  return new ExecutionError(
    "execution.operation-conflict",
    `operation id ${JSON.stringify(intent.key.operationId)} is already recorded on this execution store epoch for a different ` +
      `semantic request. An operation id is an idempotency key, not a reusable slot: retry the admitted request unchanged, ` +
      `or use a new id for the new effect. Nothing was applied.`,
    {
      operation_id: intent.key.operationId,
      kind: intent.kind,
      recorded_fingerprint: recordedHash,
      requested_fingerprint: intent.requestHash,
      recovery:
        "Reissue the same domain verb with the operation id and semantic payload already admitted; a new payload needs a new operation id.",
    },
  );
}

function pendingReservationRefusal(input: {
  operationId: string;
  pendingOperationId: string;
  pendingKind: string;
  workflowId: string;
  planId: string;
}): ExecutionError {
  return new ExecutionError(
    "collaboration.operation-partial",
    `plan ${input.planId} of workflow ${input.workflowId} is reserved by pending composite operation ` +
      `${JSON.stringify(input.pendingOperationId)} (${input.pendingKind}); ${input.operationId === input.pendingOperationId ? "this operation" : `operation ${JSON.stringify(input.operationId)}`} cannot change the facts it will finalize. Finish or retry that operation first; nothing was modified.`,
    {
      operation_id: input.pendingOperationId,
      phase: "prepared",
      workflow_id: input.workflowId,
      plan_id: input.planId,
      blocked_operation_id: input.operationId,
      recovery:
        `Reissue the pending verb with the same --operation id and payload to resume and finalize it, or let its deterministic ` +
        `refusal be recorded; then retry this operation. The reservation is never abandoned automatically.`,
    },
  );
}

/** Reconstruct a typed refusal error from a durably declined composite intent cause. */
export function recordedCompositeRefusal(operationId: string, cause: DeclineCause | null): Error {
  const code = cause?.code ?? "collaboration.operation-partial";
  const message = cause?.message ?? `composite operation ${operationId} was declined before any effect`;
  const error = new Error(message) as Error & { code: string; details?: Record<string, unknown> };
  error.name = "RecordedCompositeRefusal";
  error.code = code;
  const recovery =
    typeof cause?.details?.recovery === "string"
      ? cause.details.recovery
      : "issue the corrected request under a new operation id";
  const confirmedComponents = cause?.details?.confirmed_components;
  const durable = Array.isArray(confirmedComponents) && confirmedComponents.length > 0;
  error.details = {
    ...(cause?.details ?? {}),
    operation_id: operationId,
    phase: "declined",
    recovery: durable
      ? `This operation id was declined durably; the confirmed components named here are durable and are never re-sent, ` +
        `while its execution acknowledgement was not applied. ${recovery}`
      : `This operation id was declined durably and its effect was never applied. ${recovery}`,
  };
  return error;
}

/** Verify the intent's execution store identity and epoch match the active transaction. */
export function assertCompositeIntentGeneration(tx: ExecutionTransaction, intent: StoredCompositeIntent): void {
  if (intent.key.executionStoreId === tx.storeId && intent.key.executionEpoch === tx.epoch) return;
  throw new StoreError(
    "collaboration.stale-binding",
    `The recorded intent belongs to execution store ${intent.key.executionStoreId} epoch ${intent.key.executionEpoch}, but ` +
      `this transaction addresses store ${tx.storeId} epoch ${tx.epoch}. A composite resumes only under the admitted authority; ` +
      `re-read the plan and reissue the verb, or inspect the collaboration cutover receipts.`,
    {
      recorded_store_id: intent.key.executionStoreId,
      recorded_epoch: intent.key.executionEpoch,
      current_store_id: tx.storeId,
      current_epoch: tx.epoch,
    },
  );
}

/** Assert a resumed reservation matches the original admitted payload, actor, scope, and stamp. */
export function assertSameCompositeIntent(recorded: StoredIntent, intent: CompositeIntent): void {
  const same =
    recorded.kind === intent.kind &&
    recorded.actor === intent.actor &&
    recorded.workflowId === intent.scope.workflowId &&
    recorded.planId === intent.scope.planId &&
    recorded.frozenPayload === intent.frozenPayload &&
    recorded.target.repoKey === intent.target.repoKey &&
    recorded.target.mode === intent.target.mode &&
    recorded.target.storeId === intent.target.storeId &&
    recorded.target.epoch === intent.target.epoch;
  if (same) return;
  throw new ExecutionError(
    "execution.operation-conflict",
    `operation id ${JSON.stringify(intent.key.operationId)} is reserved for a different frozen intent. The reservation ` +
      `records what the first attempt admitted (payload, actor, scope and target authority); retry that exact intent, or use a ` +
      `new operation id. Nothing was applied.`,
    { operation_id: intent.key.operationId, kind: intent.kind },
  );
}

/** Read one `execution_collaboration_intents` row by its composite key. */
export function readCompositeIntent(db: StoreDb, key: CompositeKey): StoredIntent | null {
  const row = db
    .prepare(
      "select kind, request_hash, workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, " +
        "frozen_payload, phase, receipt_json, cause_code, cause_message, cause_details_json from execution_collaboration_intents " +
        "where execution_store_id = ? and execution_epoch = ? and operation_id = ?",
    )
    .get(key.executionStoreId, key.executionEpoch, key.operationId) as Record<string, unknown> | undefined;
  if (row === undefined) return null;
  const what = `execution_collaboration_intents(${key.executionEpoch},${key.operationId})`;
  const target = parseCompositeJson(compositeText(row.target_json, `${what}.target_json`), `${what}.target_json`);
  if (!isPlainObject(target)) throw corruptComposite(`${what}.target_json carries no collaboration stamp`);
  const phase = compositeText(row.phase, `${what}.phase`);
  if (phase !== "prepared" && phase !== "declined" && phase !== "confirmed") {
    throw corruptComposite(`${what}.phase is ${JSON.stringify(phase)}`);
  }
  const kind = assertStoredCompositeKind(compositeText(row.kind, `${what}.kind`), `${what}.kind`);
  if (typeof row.reserved_revision !== "number" || !Number.isSafeInteger(row.reserved_revision)) {
    throw corruptComposite(`${what}.reserved_revision is not a safe integer`);
  }
  const causeCode = compositeNullableText(row.cause_code);
  const causeDetailsJson = compositeNullableText(row.cause_details_json);
  return {
    key,
    kind,
    requestHash: compositeText(row.request_hash, `${what}.request_hash`),
    workflowId: compositeNullableText(row.workflow_id),
    planId: compositeNullableText(row.plan_id),
    actor: compositeText(row.actor, `${what}.actor`),
    expectedToken: compositeText(row.expected_token, `${what}.expected_token`),
    reservedRevision: row.reserved_revision,
    target: {
      repoKey: compositeText(target.repoKey, `${what}.target_json.repoKey`),
      mode: compositeText(target.mode, `${what}.target_json.mode`) as CollaborationStamp["mode"],
      storeId: compositeText(target.storeId, `${what}.target_json.storeId`),
      epoch: typeof target.epoch === "number" ? target.epoch : 0,
    },
    frozenPayload: compositeText(row.frozen_payload, `${what}.frozen_payload`),
    phase,
    receiptJson: compositeNullableText(row.receipt_json),
    cause:
      causeCode === null
        ? null
        : {
            code: causeCode,
            message: compositeNullableText(row.cause_message) ?? "",
            details:
              causeDetailsJson === null
                ? null
                : ((parseCompositeJson(causeDetailsJson, `${what}.cause_details_json`) as Record<string, unknown> | null) ??
                  null),
          },
  };
}

/** Convert a stored intent row into a `StoredCompositeIntent` handle. */
export function compositeIntentOfRow(row: StoredIntent): StoredCompositeIntent {
  return {
    key: row.key,
    kind: row.kind,
    requestHash: row.requestHash,
    target: row.target,
    scope: { workflowId: row.workflowId, planId: row.planId },
    actor: row.actor,
    expectedExecution: row.expectedToken as ExecutionToken,
    frozenPayload: row.frozenPayload,
  };
}

/** Refuse when any OTHER pending composite reservation holds the addressed plan row. */
export function assertNoForeignCompositeReservation(
  tx: ExecutionTransaction,
  address: { workflowId: string; planId: string; operationId: string },
): void {
  const pending = tx.db
    .prepare(
      "select operation_id, kind from execution_collaboration_intents where execution_epoch = ? and phase = 'prepared' " +
        "and plan_id is not null and workflow_id = ? and plan_id = ? and operation_id != ?",
    )
    .get(tx.epoch, address.workflowId, address.planId, address.operationId) as
    | { operation_id?: unknown; kind?: unknown }
    | undefined;
  if (pending === undefined) return;
  throw pendingReservationRefusal({
    operationId: address.operationId,
    pendingOperationId: compositeText(pending.operation_id, "execution_collaboration_intents.operation_id"),
    pendingKind: compositeText(pending.kind, "execution_collaboration_intents.kind"),
    workflowId: address.workflowId,
    planId: address.planId,
  });
}

/** Refuse when any pending composite reservation holds the addressed plan row. */
export function assertNoPendingCompositeReservation(
  tx: ExecutionTransaction,
  address: { workflowId: string; planId: string; operationId: string },
): void {
  const pending = tx.db
    .prepare(
      "select operation_id, kind from execution_collaboration_intents where execution_epoch = ? and phase = 'prepared' " +
        "and plan_id is not null and workflow_id = ? and plan_id = ?",
    )
    .get(tx.epoch, address.workflowId, address.planId) as { operation_id?: unknown; kind?: unknown } | undefined;
  if (pending === undefined) return;
  throw pendingReservationRefusal({
    operationId: address.operationId,
    pendingOperationId: compositeText(pending.operation_id, "execution_collaboration_intents.operation_id"),
    pendingKind: compositeText(pending.kind, "execution_collaboration_intents.kind"),
    workflowId: address.workflowId,
    planId: address.planId,
  });
}

/** Refuse a workflow-level terminal transition when any composite for that workflow is prepared. */
export function assertNoPendingCompositeForWorkflow(tx: ExecutionTransaction, workflowId: string): void {
  const pending = tx.db
    .prepare(
      "select operation_id, kind, plan_id from execution_collaboration_intents " +
        "where execution_epoch = ? and phase = 'prepared' and workflow_id = ? order by created_at limit 1",
    )
    .get(tx.epoch, workflowId) as { operation_id?: unknown; kind?: unknown; plan_id?: unknown } | undefined;
  if (pending === undefined) return;
  const operationId = compositeText(pending.operation_id, "execution_collaboration_intents.operation_id");
  const kind = compositeText(pending.kind, "execution_collaboration_intents.kind");
  throw new ExecutionError(
    "collaboration.operation-partial",
    `workflow ${workflowId} still has pending composite operation ${JSON.stringify(operationId)} (${kind}); a terminal ` +
      `lifecycle would invalidate the facts it will finalize, so the transition is withheld. Nothing was modified.`,
    {
      operation_id: operationId,
      kind,
      phase: "prepared",
      workflow_id: workflowId,
      ...(typeof pending.plan_id === "string" ? { plan_id: pending.plan_id } : {}),
      recovery:
        `Reissue the pending verb with the same --operation id and payload to resume and finalize it (or let its deterministic ` +
        `refusal be recorded), then retry the lifecycle transition.`,
    },
  );
}

/** Record or resume a composite reservation inside the admitting execution transaction. */
export function reserveCompositeIntent(
  tx: ExecutionTransaction,
  intent: CompositeIntent,
  reservation: { revision: number },
): CompositeReservation {
  assertCompositeIntentGeneration(tx, intent);
  const row = readCompositeIntent(tx.db, intent.key);
  const now = nowRfc3339();
  if (row === null) {
    const committed = tx.db
      .prepare("select request_hash from execution_operations where epoch = ? and operation_id = ?")
      .get(tx.epoch, intent.key.operationId) as { request_hash?: unknown } | undefined;
    if (committed !== undefined) {
      throw new ExecutionError(
        "execution.operation-conflict",
        `operation id ${JSON.stringify(intent.key.operationId)} already has a committed execution receipt in this store ` +
          `epoch; a composite reserves an unused id before it applies any effect. Nothing was applied.`,
        {
          operation_id: intent.key.operationId,
          recorded_fingerprint: typeof committed.request_hash === "string" ? committed.request_hash : null,
          requested_fingerprint: intent.requestHash,
          recovery: "Use a new operation id for this composite; the committed receipt keeps its own id.",
        },
      );
    }
    if (intent.scope.planId !== null && intent.scope.workflowId !== null) {
      assertNoForeignCompositeReservation(tx, {
        workflowId: intent.scope.workflowId,
        planId: intent.scope.planId,
        operationId: intent.key.operationId,
      });
    }
    tx.db
      .prepare(
        "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
          "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
          "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'prepared', ?, ?)",
      )
      .run(
        intent.key.executionStoreId,
        intent.key.executionEpoch,
        intent.key.operationId,
        intent.kind,
        intent.requestHash,
        intent.scope.workflowId,
        intent.scope.planId,
        intent.actor,
        intent.expectedExecution,
        reservation.revision,
        JSON.stringify(intent.target),
        intent.frozenPayload,
        now,
        now,
      );
    return { outcome: "reserved", reservedRevision: reservation.revision, requestHash: intent.requestHash };
  }
  assertSameCompositeIntent(row, intent);
  if (row.phase === "declined") throw recordedCompositeRefusal(intent.key.operationId, row.cause);
  if (row.phase === "confirmed") throw compositeIntentConflict(intent, row.requestHash);
  if (row.reservedRevision !== reservation.revision) {
    tx.db
      .prepare(
        "update execution_collaboration_intents set reserved_revision = ?, updated_at = ? " +
          "where execution_store_id = ? and execution_epoch = ? and operation_id = ? and phase = 'prepared'",
      )
      .run(reservation.revision, now, intent.key.executionStoreId, intent.key.executionEpoch, intent.key.operationId);
  }
  return { outcome: "resume", reservedRevision: reservation.revision, requestHash: row.requestHash };
}

/** True when this composite operation already holds a prepared reservation. */
export function hasPreparedCompositeIntent(tx: ExecutionTransaction, key: CompositeKey): boolean {
  const row = tx.db
    .prepare(
      "select 1 as found from execution_collaboration_intents where execution_store_id = ? and execution_epoch = ? " +
        "and operation_id = ? and phase = 'prepared'",
    )
    .get(key.executionStoreId, key.executionEpoch, key.operationId) as { found?: number } | undefined;
  return row !== undefined;
}

/** Transition a prepared composite reservation to `declined` with its durable cause. */
export function markDeclinedIn(
  tx: ExecutionTransaction,
  intent: StoredCompositeIntent,
  cause: DeclineCause,
): void {
  assertCompositeIntentGeneration(tx, intent);
  const row = readCompositeIntent(tx.db, intent.key);
  if (row === null || row.phase !== "prepared") return;
  tx.db
    .prepare(
      "update execution_collaboration_intents set phase = 'declined', cause_code = ?, cause_message = ?, " +
        "cause_details_json = ?, updated_at = ? " +
        "where execution_store_id = ? and execution_epoch = ? and operation_id = ? and phase = 'prepared'",
    )
    .run(
      cause.code,
      cause.message,
      cause.details === null ? null : JSON.stringify(cause.details),
      nowRfc3339(),
      intent.key.executionStoreId,
      intent.key.executionEpoch,
      intent.key.operationId,
    );
}

/** Transition a prepared composite reservation to `confirmed` with its serialized receipt. */
export function confirmCompositeIntentIn(
  tx: ExecutionTransaction,
  key: CompositeKey,
  resultJson: string,
  updatedAt: string = nowRfc3339(),
): void {
  tx.db
    .prepare(
      "update execution_collaboration_intents set phase = 'confirmed', receipt_json = ?, updated_at = ? " +
        "where execution_store_id = ? and execution_epoch = ? and operation_id = ? and phase = 'prepared'",
    )
    .run(resultJson, updatedAt, key.executionStoreId, key.executionEpoch, key.operationId);
}

/** Read the durable decline cause of a composite reservation outside any write transaction. */
export async function declinedReservationCause(
  context: StoreContext,
  key: CompositeKey,
): Promise<DeclineCause | null> {
  const handle = await openStore(context, "read");
  try {
    const row = handle.db
      .prepare(
        "select cause_code, cause_message, cause_details_json from execution_collaboration_intents " +
          "where execution_store_id = ? and execution_epoch = ? and operation_id = ? and phase = 'declined'",
      )
      .get(key.executionStoreId, key.executionEpoch, key.operationId) as Record<string, unknown> | undefined;
    if (row === undefined) return null;
    let details: Record<string, unknown> | null = null;
    if (typeof row.cause_details_json === "string") {
      try {
        const parsed: unknown = JSON.parse(row.cause_details_json);
        if (isPlainObject(parsed)) details = parsed;
      } catch {
        // malformed details treated as null; see packages/engine/src/kernel/uow.ts
      }
    }
    return {
      code: typeof row.cause_code === "string" ? row.cause_code : "collaboration.operation-partial",
      message: typeof row.cause_message === "string" ? row.cause_message : "the reservation was declined durably",
      details,
    };
  } finally {
    handle.close();
  }
}
