import {
  openCollaborationStore,
  withCollaborationWrite,
  withCollaborationWriteHeld,
  type CollaborationStoreHandle,
} from "../kernel/collaboration-store.js";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { isPlainObject } from "../kernel/coordination-primitives.js";
import {
  ExecutionError,
  StoreError,
  TERMINAL_DISPOSITIONS,
  nowRfc3339,
  terminalReopenRoute,
  type CollaborationEffectReceipt,
  type CompositeIntent,
  type CompositeKey,
  type DeclineCause,
  type ExecutionContext,
  type ExecutionTransaction,
  type StoreContext,
  type StoreDb,
  type StoredCompositeIntent,
  type StoredCompositeKind,
} from "../kernel/contracts.js";
import { openStore } from "../kernel/store-db.js";
import {
  assertActiveExecutionAuthority,
  assertCompositeIntentGeneration as assertIntentGeneration,
  assertOperationId,
  assertSameCompositeIntent as assertSameIntent,
  compositeIntentConflict as intentConflict,
  compositeIntentOfRow as compositeIntentOf,
  confirmCompositeIntentIn,
  declinedReservationCause,
  markDeclinedIn,
  readCompositeIntent as readIntent,
  recordedCompositeRefusal as recordedRefusal,
  runExecution as withExecutionTransaction,
  type StoredIntent,
} from "../kernel/uow.js";

export { remoteCompositeEntryOperationId, remoteCompositeOperationId } from "../kernel/composite-identity.js";
export { advanceCollaborationRevision } from "../kernel/collaboration-store.js";
export {
  assertNoForeignCompositeReservation,
  assertNoPendingCompositeForWorkflow,
  assertNoPendingCompositeReservation,
  hasPreparedCompositeIntent,
  reserveCompositeIntent,
} from "../kernel/uow.js";
export type {
  CollaborationEffectReceipt,
  CompositeIntent,
  CompositeKey,
  CompositeKind,
  CompositeReservation,
} from "../kernel/contracts.js";

type EffectOutcome =
  | { kind: "committed"; receipt: CollaborationEffectReceipt }
  | { kind: "declined"; cause: DeclineCause };

const RECOVERABLE_CODES: Readonly<Record<string, true>> = {
  "store.busy": true,
  "store.corrupt": true,
  "store.runtime-unsupported": true,
  "store.schema-unsupported": true,
  "store.not-active": true,
  "store.stale-epoch": true,
  "collaboration.not-initialized": true,
  "collaboration.not-active": true,
  "collaboration.unreadable": true,
  "collaboration.stale-binding": true,
  "collaboration.observation-stale": true,
  "remote.unavailable": true,
  "execution.not-active": true,
  "execution.reentrant": true,
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): string | null {
  if (error === null || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" && error.code !== "" ? error.code : null;
}

function detailsOf(error: unknown): Record<string, unknown> | null {
  if (error === null || typeof error !== "object" || !("details" in error)) return null;
  return isPlainObject(error.details) ? error.details : null;
}

function isDeterministicRefusal(error: unknown): boolean {
  const code = codeOf(error);
  return code !== null && RECOVERABLE_CODES[code] !== true;
}

let compositeDeclineGapForTest: (() => void | Promise<void>) | undefined;
export function setCompositeDeclineGapForTest(callback: (() => void | Promise<void>) | undefined): void {
  compositeDeclineGapForTest = callback;
}

let compositeAbandonBeforeSettlementForTest: (() => void | Promise<void>) | undefined;
/** Test-only gap after the held lane's read/write and before the execution settlement. */
export function setCompositeAbandonBeforeSettlementForTest(
  callback: (() => void | Promise<void>) | undefined,
): void {
  compositeAbandonBeforeSettlementForTest = callback;
}

let compositeAbandonAfterSettlementForTest: (() => void | Promise<void>) | undefined;
/** Test-only gap after the settlement and before the held lane commits (crash window). */
export function setCompositeAbandonAfterSettlementForTest(
  callback: (() => void | Promise<void>) | undefined,
): void {
  compositeAbandonAfterSettlementForTest = callback;
}

function corrupt(detail: string): StoreError {
  return new StoreError("store.corrupt", `${detail}; inspect the composite reservation ledger before retrying`);
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string") throw corrupt(`${what} is not a string`);
  return value;
}

function parseJson(value: string, what: string): unknown {
  try {
    return JSON.parse(value);
  } catch (error) {
    throw corrupt(`${what} is not valid JSON (${messageOf(error)})`);
  }
}

function readEffect(db: StoreDb, key: CompositeKey): { requestHash: string; outcome: EffectOutcome } | null {
  const row = db
    .prepare(
      "select request_hash, result_json from collaboration_operations where key_space = 'composite' " +
        "and execution_store_id = ? and execution_epoch = ? and operation_id = ?",
    )
    .get(key.executionStoreId, key.executionEpoch, key.operationId) as
    | { request_hash?: unknown; result_json?: unknown }
    | undefined;
  if (row === undefined) return null;
  const what = `collaboration_operations(${key.operationId})`;
  const requestHash = text(row.request_hash, `${what}.request_hash`);
  const parsed = parseJson(text(row.result_json, `${what}.result_json`), `${what}.result_json`);
  if (!isPlainObject(parsed)) throw corrupt(`${what}.result_json carries no effect envelope`);
  if (isPlainObject(parsed.declined)) {
    return {
      requestHash,
      outcome: {
        kind: "declined",
        cause: {
          code: text(parsed.declined.code, `${what}.result_json.declined.code`),
          message: text(parsed.declined.message, `${what}.result_json.declined.message`),
          details: isPlainObject(parsed.declined.details) ? parsed.declined.details : null,
        },
      },
    };
  }
  if (!isPlainObject(parsed.receipt)) throw corrupt(`${what}.result_json carries neither a receipt nor a decline`);
  return { requestHash, outcome: { kind: "committed", receipt: parsed.receipt as unknown as CollaborationEffectReceipt } };
}

async function compositeEffectCommitted(context: StoreContext, key: CompositeKey): Promise<boolean> {
  const handle = await openCollaborationStore(context, "read");
  try {
    return readEffect(handle.db, key) !== null;
  } finally {
    handle.close();
  }
}

async function applyCollaborationEffect(
  context: StoreContext,
  intent: CompositeIntent,
  apply: (handle: CollaborationStoreHandle) => string,
): Promise<EffectOutcome> {
  const released = await declinedReservationCause(context, intent.key);
  if (released !== null) return { kind: "declined", cause: released };
  return withCollaborationWrite(
    context,
    (handle) => {
      const existing = readEffect(handle.db, intent.key);
      if (existing !== null) {
        // hash-gate: authorized — Replay a committed composite effect recorded under this operation id only for the same request hash; a differing hash under the same id is a conflicting intent, not a replay.
        if (existing.requestHash !== intent.requestHash) throw intentConflict(intent, existing.requestHash);
        return existing.outcome;
      }
      const facts = apply(handle);
      const revision = laneRevision(handle.db);
      const receipt: CollaborationEffectReceipt = {
        key: intent.key,
        requestHash: intent.requestHash,
        collaborationRevision: revision,
        committedAt: nowRfc3339(),
        facts,
      };
      handle.db
        .prepare(
          "insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, " +
            "result_json, collaboration_revision, committed_at) values ('composite', ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          intent.key.operationId,
          intent.key.executionStoreId,
          intent.key.executionEpoch,
          intent.requestHash,
          JSON.stringify({ receipt, acknowledgedAt: null }),
          receipt.collaborationRevision,
          receipt.committedAt,
        );
      return { kind: "committed", receipt };
    },
    intent.target,
  );
}

async function declineEffect(context: StoreContext, intent: CompositeIntent, error: unknown): Promise<EffectOutcome> {
  const details =
    error !== null && typeof error === "object" && "details" in error && isPlainObject(error.details) ? error.details : null;
  const cause: DeclineCause = {
    code: codeOf(error) ?? "collaboration.operation-partial",
    message: messageOf(error),
    details,
  };
  return withCollaborationWrite(
    context,
    (handle) => {
      const existing = readEffect(handle.db, intent.key);
      if (existing !== null) {
        // hash-gate: authorized — Replay a recorded composite decline under this operation id only for the same request hash; a differing hash under the same id is a conflicting intent, not a replay.
        if (existing.requestHash !== intent.requestHash) throw intentConflict(intent, existing.requestHash);
        return existing.outcome;
      }
      const revision = laneRevision(handle.db);
      handle.db
        .prepare(
          "insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, " +
            "result_json, collaboration_revision, committed_at) values ('composite', ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          intent.key.operationId,
          intent.key.executionStoreId,
          intent.key.executionEpoch,
          intent.requestHash,
          JSON.stringify({ declined: { ...cause, at: nowRfc3339() } }),
          revision,
          nowRfc3339(),
        );
      return { kind: "declined", cause };
    },
    intent.target,
  );
}

async function markDeclined(
  context: StoreContext,
  intent: CompositeIntent,
  cause: DeclineCause,
): Promise<{ settled: true } | { settled: false; error: unknown }> {
  try {
    await withExecutionTransaction(context, (tx) => markDeclinedIn(tx, intent, cause));
    return { settled: true };
  } catch (error) {
    return { settled: false, error };
  }
}

function unsettledDeclineRefusal(intent: CompositeIntent, cause: DeclineCause, settlement: unknown): ExecutionError {
  return new ExecutionError(
    "collaboration.operation-partial",
    `The business refusal ${JSON.stringify(cause.code)} is recorded durably for operation ` +
      `${JSON.stringify(intent.key.operationId)}, but its execution-side settlement did not confirm ` +
      `(${messageOf(settlement)}): the reservation may still be prepared and is never reported as a terminal refusal. ` +
      `Reissue the SAME verb with the SAME --operation id and payload; the recorded decline replays and only the ` +
      `reservation settlement is committed.`,
    {
      operation_id: intent.key.operationId,
      kind: intent.kind,
      phase: "collaboration-confirmed",
      business_cause: { code: cause.code, message: cause.message, details: cause.details },
      settlement_error: messageOf(settlement),
      recovery:
        "Reissue the same verb with the same --operation id and payload (the recorded decline replays and only the " +
        "reservation settlement is committed).",
    },
  );
}

async function acknowledgeEffect(context: StoreContext, intent: CompositeIntent, receipt: CollaborationEffectReceipt): Promise<boolean> {
  try {
    await withCollaborationWrite(
      context,
      (handle) => {
        handle.db
          .prepare(
            "update collaboration_operations set result_json = ? where key_space = 'composite' " +
              "and execution_store_id = ? and execution_epoch = ? and operation_id = ?",
          )
          .run(
            JSON.stringify({ receipt, acknowledgedAt: nowRfc3339() }),
            receipt.key.executionStoreId,
            receipt.key.executionEpoch,
            receipt.key.operationId,
          );
      },
      intent.target,
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * The outstanding-acknowledgement fact: what could not be confirmed, and whether
 * a replay can repair it. A readable receipt whose acknowledgement write failed
 * is repairable by replay; an absent or malformed receipt is NOT — replay cannot
 * reconstruct the effect, so the operator must reconcile it instead.
 */
export type OutstandingAcknowledgement = Readonly<{ message: string; repairableByReplay: boolean }>;

/**
 * Replay-time acknowledgement repair: reads the committed effect row by its local
 * key and records the acknowledgement if it is still missing. Called from the
 * replay path OUTSIDE any execution transaction, so no write transactions nest.
 *
 * Returns `null` only when the acknowledgement is confirmed. Every other outcome
 * returns the fact the caller must disclose: a missing or unreadable effect row
 * is NOT repairable by replay (`repairableByReplay: false`), while a readable row
 * whose acknowledgement could not be written (including an authority refusal) is.
 */
export async function repairCompositeAcknowledgement(
  context: StoreContext,
  key: CompositeKey,
): Promise<OutstandingAcknowledgement | null> {
  if (resolveCollaborationLocation(context).mode === "remote") return null;
  try {
    return await withCollaborationWrite(context, (handle) => {
      const row = handle.db
        .prepare(
          "select result_json from collaboration_operations where key_space = 'composite' " +
            "and execution_store_id = ? and execution_epoch = ? and operation_id = ?",
        )
        .get(key.executionStoreId, key.executionEpoch, key.operationId) as { result_json?: unknown } | undefined;
      if (row === undefined) {
        return { message: "the committed collaboration effect row is missing", repairableByReplay: false };
      }
      if (typeof row.result_json !== "string") {
        return { message: "the collaboration effect row carries no readable result", repairableByReplay: false };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(row.result_json);
      } catch (error) {
        return {
          message: `the collaboration effect row is not readable JSON (${messageOf(error)})`,
          repairableByReplay: false,
        };
      }
      if (!isPlainObject(parsed) || !isPlainObject(parsed.receipt)) {
        return { message: "the collaboration effect row carries no readable receipt", repairableByReplay: false };
      }
      if (typeof parsed.acknowledgedAt === "string") return null;
      handle.db
        .prepare(
          "update collaboration_operations set result_json = ? where key_space = 'composite' " +
            "and execution_store_id = ? and execution_epoch = ? and operation_id = ?",
        )
        .run(
          JSON.stringify({ receipt: parsed.receipt, acknowledgedAt: nowRfc3339() }),
          key.executionStoreId,
          key.executionEpoch,
          key.operationId,
        );
      return null;
    });
  } catch (error) {
    return { message: messageOf(error), repairableByReplay: true };
  }
}

function withAcknowledgementFact<T>(result: T, fact: OutstandingAcknowledgement): T {
  if (result === null || typeof result !== "object") return result;
  const message = fact.repairableByReplay
    ? `collaboration acknowledgement pending: ${fact.message}. Both business effects are committed; replaying this ` +
      `operation with the same id repairs the acknowledgement only.`
    : `collaboration acknowledgement unverifiable: ${fact.message}. The committed effect must be preserved; reconcile the ` +
      `reservation and effect under the admitted authority, or settle the operation through its supported recovery/decline ` +
      `path. Replaying this operation cannot reconstruct the effect or its acknowledgement.`;
  if ("recovery" in result) {
    const recovery = result.recovery;
    if (recovery !== null && typeof recovery === "object" && "warnings" in recovery && Array.isArray(recovery.warnings)) {
      recovery.warnings.push({ code: "collaboration.acknowledgement-pending", message });
      return result;
    }
  }
  if ("warnings" in result && Array.isArray(result.warnings)) {
    result.warnings.push(message);
  }
  return result;
}

/**
 * Disclose an outstanding acknowledgement on a committed business result. The
 * caller passes the cause `repairCompositeAcknowledgement` returned; `null` means
 * the acknowledgement is confirmed and the result is returned untouched.
 */
export function noteOutstandingAcknowledgement<T>(result: T, fact: OutstandingAcknowledgement | null): T {
  return fact === null ? result : withAcknowledgementFact(result, fact);
}

function markReplayed<T>(value: T): T {
  if (value === null || typeof value !== "object" || !("replayed" in value)) return value;
  return { ...value, replayed: true } as T;
}

function partialRefusal(input: {
  intent: CompositeIntent;
  phase: "prepared" | "collaboration-confirmed";
  confirmed: readonly string[];
  frozen?: readonly string[];
  cause: unknown;
  receipt?: CollaborationEffectReceipt;
  recovery: string;
}): ExecutionError {
  const causeCode = codeOf(input.cause);
  return new ExecutionError(
    "collaboration.operation-partial",
    `composite operation ${JSON.stringify(input.intent.key.operationId)} (${input.intent.kind}) is ${input.phase}: ` +
      `${messageOf(input.cause)}. Its confirmed components are recorded; nothing was undone. ${input.recovery}`,
    {
      operation_id: input.intent.key.operationId,
      kind: input.intent.kind,
      phase: input.phase,
      confirmed_components: [...input.confirmed],
      ...(input.frozen === undefined ? {} : { frozen_components: [...input.frozen] }),
      ...(causeCode === null ? {} : { cause_code: causeCode }),
      cause: messageOf(input.cause),
      ...(input.receipt === undefined
        ? {}
        : {
            collaboration_revision: input.receipt.collaborationRevision,
          }),
      recovery: input.recovery,
    },
  );
}
export type CollaborationCompositeEffects<T> = Readonly<{
  apply(handle: CollaborationStoreHandle): string;
  finalize(tx: ExecutionTransaction, receipt: CollaborationEffectReceipt): T;
  verify?(): void;
}>;


async function finalizeComposite<T>(
  context: StoreContext,
  intent: CompositeIntent,
  receipt: CollaborationEffectReceipt,
  finalize: CollaborationCompositeEffects<T>["finalize"],
): Promise<T> {
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; a composite operation requires an active authority. ` +
        `No execution delta was committed.`,
    );
    assertIntentGeneration(tx, intent);
    const row = readIntent(tx.db, intent.key);
    if (row === null) {
      throw new StoreError(
        "store.corrupt",
        `the collaboration effect of operation ${JSON.stringify(intent.key.operationId)} is committed but its execution ` +
          `reservation is missing. Inspect the composite ledgers; the effect is never re-applied from here.`,
        { operation_id: intent.key.operationId },
      );
    }
    if (row.phase === "declined") throw recordedRefusal(intent.key.operationId, row.cause);
    if (row.phase === "confirmed") {
      if (row.receiptJson === null) {
        throw new StoreError("store.corrupt", `operation ${JSON.stringify(intent.key.operationId)} is confirmed without its receipt`);
      }
      return markReplayed(parseJson(row.receiptJson, "execution_collaboration_intents.receipt_json") as T);
    }
    assertSameIntent(row, intent);
    const result = finalize(tx, receipt);
    confirmCompositeIntentIn(tx, intent.key, JSON.stringify(result));
    return result;
  });
}

/**
 * Run phases 2 and 3 of one prepared composite. The owning verb has already
 * recorded the reservation and frozen the payload; this function refuses an
 * unreserved key, so a finalizer can never bypass the reservation.
 */
export async function runCollaborationComposite<T>(
  context: ExecutionContext | StoreContext,
  intent: CompositeIntent,
  effects: CollaborationCompositeEffects<T>,
): Promise<T> {
  if (resolveCollaborationLocation(context).mode === "remote") {
    throw new StoreError(
      "collaboration.mode-unavailable",
      `This checkout is a read-only provider observation cache, so ${intent.kind} writes nothing here. Edit the issue or ` +
        `milestone directly in GitHub or Linear and import it with \`mstar issue-sync ingest --records <file|->\`, or switch ` +
        `this checkout to local or mirror collaboration and retry the same verb. Nothing was written.`,
      {
        recovery:
          "Edit the issue or milestone directly in GitHub or Linear and import it with `mstar issue-sync ingest --records <file|->`, or switch this checkout to local or mirror collaboration and retry the same verb.",
      },
    );
  }
  if (effects.verify !== undefined && !(await compositeEffectCommitted(context, intent.key))) effects.verify();
  let effect: EffectOutcome;
  try {
    effect = await applyCollaborationEffect(context, intent, effects.apply);
  } catch (error) {
    if (!isDeterministicRefusal(error)) {
      throw partialRefusal({
        intent,
        phase: "prepared",
        confirmed: [],
        cause: error,
        recovery:
          `The reservation is retained: reissue the same verb with the same --operation id and payload once the named ` +
          `authority is available; the admitted effect then applies exactly once.`,
      });
    }
    let declined: EffectOutcome;
    try {
      declined = await declineEffect(context, intent, error);
    } catch (declineError) {
      throw partialRefusal({
        intent,
        phase: "prepared",
        confirmed: [],
        cause: error,
        recovery:
          `The deterministic refusal could not be recorded durably (${messageOf(declineError)}); the reservation is retained, ` +
          `so reissuing the same verb resumes it and records the decline.`,
      });
    }
    if (declined.kind === "committed") {
      effect = declined;
    } else {
      const settlement = await markDeclined(context, intent, declined.cause);
      if (!settlement.settled) throw unsettledDeclineRefusal(intent, declined.cause, settlement.error);
      throw recordedRefusal(intent.key.operationId, declined.cause);
    }
  }
  if (effect.kind === "declined") {
    const settlement = await markDeclined(context, intent, effect.cause);
    if (!settlement.settled) throw unsettledDeclineRefusal(intent, effect.cause, settlement.error);
    throw recordedRefusal(intent.key.operationId, effect.cause);
  }
  let result: T;
  try {
    result = await finalizeComposite(context, intent, effect.receipt, effects.finalize);
  } catch (error) {
    if (codeOf(error) === "collaboration.operation-partial") throw error;
    throw partialRefusal({
      intent,
      phase: "collaboration-confirmed",
      confirmed: [`collaboration:${intent.kind}`, `collaboration_revision:${effect.receipt.collaborationRevision}`],
      cause: error,
      receipt: effect.receipt,
      recovery:
        `The collaboration effect is committed and is never re-applied. Re-read the addressed state and reissue the SAME verb ` +
        `with the SAME --operation id and payload: the recorded effect replays and only the execution delta is committed.`,
    });
  }
  const acknowledged = await acknowledgeEffect(context, intent, effect.receipt);
  if (!acknowledged) {
    return withAcknowledgementFact(result, {
      message: "the collaboration effect row could not be marked acknowledged",
      repairableByReplay: true,
    });
  }
  return result;
}

/**
 * The recoverable fact of one released composite reservation: the terminal
 * row's own settlement plus the evidence the release preserved.
 */
export type CompositeAbandonReceipt = Readonly<{
  operationId: string;
  kind: StoredCompositeKind;
  workflowId: string | null;
  planId: string | null;
  phase: "declined";
  replayed: boolean;
  cause: Readonly<{ code: string; message: string; details: Record<string, unknown> | null }>;
}>;

type ConfirmedRecord = Readonly<{ operationId: string; recordId: string; issueRef: string | null }>;

type ResolutionRecord = Readonly<{ operationId: string; resolvedBy: string }>;

type CompositeEvidence = Readonly<{
  confirmedComponents: readonly string[];
  confirmedRecords: readonly ConfirmedRecord[];
  abandonedComponents: readonly string[];
  resolvedConflicts: readonly ResolutionRecord[];
}>;

const EMPTY_EVIDENCE: CompositeEvidence = {
  confirmedComponents: [],
  confirmedRecords: [],
  abandonedComponents: [],
  resolvedConflicts: [],
};

function persistedCause(row: StoredIntent): DeclineCause {
  return (
    row.cause ?? {
      code: "execution.composite-abandoned",
      message: `Composite operation ${JSON.stringify(row.key.operationId)} was declined without a recorded cause.`,
      details: null,
    }
  );
}

function abandonReceipt(row: StoredIntent, cause: DeclineCause, replayed: boolean): CompositeAbandonReceipt {
  return {
    operationId: row.key.operationId,
    kind: row.kind,
    workflowId: row.workflowId,
    planId: row.planId,
    phase: "declined",
    replayed,
    cause,
  };
}

function compositeNotFound(operationId: string): ExecutionError {
  return new ExecutionError(
    "execution.composite-not-found",
    `No composite reservation ${JSON.stringify(operationId)} is recorded for this store and epoch. A terminal legacy row ` +
      `is archived by schema v24 and needs no release. Nothing was modified.`,
    { operation_id: operationId },
  );
}

function compositeNotAbandonable(row: StoredIntent): ExecutionError {
  return new ExecutionError(
    "execution.composite-not-abandonable",
    `Composite operation ${JSON.stringify(row.key.operationId)} (${row.kind}) is confirmed: its effect and its execution ` +
      `finalization both committed, and a completed composite is never abandoned. Finish its workflow through its own ` +
      `lifecycle instead. Nothing was modified.`,
    {
      operation_id: row.key.operationId,
      kind: row.kind,
      phase: "confirmed",
      workflow_id: row.workflowId,
      plan_id: row.planId,
      receipt: row.receiptJson === null ? null : parseJson(row.receiptJson, "execution_collaboration_intents.receipt_json"),
      recovery:
        row.workflowId === null
          ? "This composite owns no workflow row; it needs no recovery. Nothing was modified."
          : `Inspect the lifecycle with \`mstar workflow show --workflow-id ${row.workflowId}\` and close it through its own ` +
            `delivery route; the confirmed composite is never declined.`,
    },
  );
}

function unreadLaneRefusal(operationId: string, error: unknown): ExecutionError {
  return new ExecutionError(
    "collaboration.operation-partial",
    `The collaboration lane this release must decide under could not be read (${messageOf(error)}), so the reservation is ` +
      `retained and nothing was written. Repair the lane, then retry this SAME verb with the SAME --operation id.`,
    {
      operation_id: operationId,
      phase: "unproven",
      recovery:
        "Inspect the lane with `mstar store collaboration remote status --harness <abs>` (or `mstar harness paths` for a " +
        "local lane), repair it, then retry the same `mstar store composite-abandon`.",
    },
  );
}

function laneRevision(db: StoreDb): number {
  const row = db.prepare("select revision from collaboration_meta where id = 1").get() as
    | { revision?: unknown }
    | undefined;
  if (typeof row?.revision !== "number") throw corrupt("collaboration_meta.revision is unreadable");
  return row.revision;
}

function insertDeclineEffect(db: StoreDb, intent: StoredCompositeIntent, cause: DeclineCause): void {
  const revision = laneRevision(db);
  const at = nowRfc3339();
  db.prepare(
    "insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, " +
      "result_json, collaboration_revision, committed_at) values ('composite', ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    intent.key.operationId,
    intent.key.executionStoreId,
    intent.key.executionEpoch,
    intent.requestHash,
    JSON.stringify({ declined: { ...cause, at } }),
    revision,
    at,
  );
}

async function readCompositeReservation(context: StoreContext, operationId: string): Promise<StoredIntent | null> {
  const handle = await openStore(context, "read");
  try {
    return readIntent(handle.db, {
      executionStoreId: handle.storeId,
      executionEpoch: handle.epoch,
      operationId,
    });
  } finally {
    handle.close();
  }
}

function localEvidence(
  db: StoreDb,
  row: StoredIntent,
): Readonly<{ evidence: CompositeEvidence; effectAbsent: boolean }> {
  const existing = readEffect(db, row.key);
  if (existing === null) return { evidence: EMPTY_EVIDENCE, effectAbsent: true };
  if (existing.outcome.kind === "declined") return { evidence: EMPTY_EVIDENCE, effectAbsent: false };
  return {
    evidence: {
      confirmedComponents: [
        `collaboration:${row.kind}`,
        `collaboration_revision:${existing.outcome.receipt.collaborationRevision}`,
      ],
      confirmedRecords: [],
      abandonedComponents: [],
      resolvedConflicts: [],
    },
    effectAbsent: false,
  };
}

function compositeAbandonCause(input: {
  operationId: string;
  kind: StoredCompositeKind;
  operator: string;
  reason: string;
  evidence: CompositeEvidence;
}): DeclineCause {
  const confirmed =
    input.evidence.confirmedComponents.length === 0
      ? ""
      : ` The confirmed components ${input.evidence.confirmedComponents.join(", ")} are durable and are never re-sent.`;
  return {
    code: "execution.composite-abandoned",
    message:
      `Composite operation ${JSON.stringify(input.operationId)} (${input.kind}) was abandoned by ` +
      `${JSON.stringify(input.operator)}: ${input.reason}.${confirmed} It is terminal: its reservation is never resumed, ` +
      `so issue any corrected request under a NEW operation id.`,
    details: {
      reason: input.reason,
      operator: input.operator,
      abandoned_at: nowRfc3339(),
      confirmed_components: [...input.evidence.confirmedComponents],
      confirmed_records: [...input.evidence.confirmedRecords],
      abandoned_components: [...input.evidence.abandonedComponents],
      resolved_conflicts: [...input.evidence.resolvedConflicts],
    },
  };
}

async function settleAbandonment(
  context: StoreContext,
  input: { operationId: string; operator: string; reason: string },
  evidence: CompositeEvidence,
): Promise<CompositeAbandonReceipt> {
  return withExecutionTransaction(context, (tx) => {
    const row = readIntent(tx.db, {
      executionStoreId: tx.storeId,
      executionEpoch: tx.epoch,
      operationId: input.operationId,
    });
    if (row === null) throw compositeNotFound(input.operationId);
    if (row.phase === "confirmed") throw compositeNotAbandonable(row);
    if (row.phase === "declined") return abandonReceipt(row, persistedCause(row), true);
    const cause = compositeAbandonCause({
      operationId: row.key.operationId,
      kind: row.kind,
      operator: input.operator,
      reason: input.reason,
      evidence,
    });
    markDeclinedIn(tx, compositeIntentOf(row), cause);
    return abandonReceipt(row, cause, false);
  });
}

export async function abandonCompositeReservation(
  context: StoreContext,
  input: { operationId: string; operator: string; reason: string },
): Promise<CompositeAbandonReceipt> {
  const operationId = assertOperationId(input.operationId);
  if (resolveCollaborationLocation(context).mode === "remote") {
    throw new StoreError(
      "collaboration.mode-unavailable",
      "This checkout is a read-only provider observation cache, so it holds no local composite reservation to abandon. " +
        "Inspect the cache with `mstar store collaboration remote status --harness <abs>`, or switch this checkout to " +
        "local or mirror collaboration and retry the same verb. Nothing was modified.",
      {
        recovery:
          "Inspect the cache with `mstar store collaboration remote status --harness <abs>`, or switch this checkout to local or mirror collaboration and retry the same verb.",
      },
    );
  }
  let entered = false;
  const release = async (db: StoreDb | null): Promise<CompositeAbandonReceipt> => {
    const pre = await readCompositeReservation(context, operationId);
    const local = db !== null && pre !== null ? localEvidence(db, pre) : null;
    const evidence = local === null ? EMPTY_EVIDENCE : local.evidence;
    if (local !== null && local.effectAbsent) {
      const fenceCause = compositeAbandonCause({
        operationId: pre!.key.operationId,
        kind: pre!.kind,
        operator: input.operator,
        reason: input.reason,
        evidence,
      });
      insertDeclineEffect(db!, compositeIntentOf(pre!), fenceCause);
    }
    await compositeAbandonBeforeSettlementForTest?.();
    const receipt = await settleAbandonment(context, { operationId, operator: input.operator, reason: input.reason }, evidence);
    await compositeAbandonAfterSettlementForTest?.();
    return receipt;
  };
  try {
    return await withCollaborationWriteHeld(context, async (handle) => {
      entered = true;
      return release(handle.db);
    });
  } catch (error) {
    if (entered) throw error;
    if (codeOf(error) === "collaboration.not-initialized") return release(null);
    throw unreadLaneRefusal(operationId, error);
  }
}
