import { createHash } from "node:crypto";
import { REPOSITORY_BINDING_ID } from "../../kernel/contracts.js";
import { withCollaborationWrite, type CollaborationAuthority, type CollaborationStamp } from "../../kernel/collaboration-store.js";
import type { StoreContext, StoreDb } from "../../kernel/sqlite-runtime.js";

export type SyncDirection = "import" | "push";
export type SyncItemState = "unbound" | "pending" | "applied" | "failed" | "skipped";

export type SyncErrorCode =
  | "sync.not-found"
  | "sync.illegal-transition"
  | "sync.revision-conflict"
  | "sync.operation-conflict"
  | "sync.invalid-input"
  | "sync.local-issue-missing"
  | "sync.identity-conflict"
  | "sync.write-refused";

export class SyncError extends Error {
  readonly code: SyncErrorCode;

  constructor(code: SyncErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "SyncError";
    this.code = code;
  }
}

export type SyncItem = {
  bindingId: string;
  direction: SyncDirection;
  localId: string;
  externalId: string | null;
  itemState: SyncItemState;
  lastRemoteUpdatedAt: string | null;
  pendingTarget: string | null;
  lastError: string | null;
  lastSkipReason: string | null;
  lastRequestHash: string | null;
  revision: number;
  updatedAt: string;
};

export type PlanItemInput = {
  direction: SyncDirection;
  localId: string;
  externalId?: string | null;
  remoteUpdatedAt?: string | null;
  requestHash?: string | null;
  target?: string | null;
  operationId: string;
};

export type MarkItemInput = {
  direction: SyncDirection;
  localId: string;
  externalId?: string | null;
  remoteUpdatedAt?: string | null;
  requestHash?: string | null;
  operationId: string;
};

export type MarkFailedInput = { direction: SyncDirection; localId: string; error: string; operationId: string };
export type MarkUnconfirmedInput = { direction: SyncDirection; localId: string; operationId: string };
export type MarkUnconfirmedCreateInput = { direction: SyncDirection; localId: string; operationId: string };
export type AssociateItemInput = {
  localId: string;
  externalId: string;
  remoteUpdatedAt?: string | null;
  operationId: string;
};
export type ReadItemInput = { direction: SyncDirection; localId: string };
export type SummaryInput = { direction: SyncDirection };

const DIRECTIONS: Record<SyncDirection, true> = { import: true, push: true };

function requireNonblank(name: string, value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new SyncError("sync.invalid-input", `${name} must be a non-empty string`);
  }
  return value;
}

function requireDirection(value: unknown): SyncDirection {
  if (typeof value !== "string" || !Object.hasOwn(DIRECTIONS, value)) {
    throw new SyncError("sync.invalid-input", "direction must be 'import' or 'push'");
  }
  return value as SyncDirection;
}

function optionalNonblank(name: string, value: unknown): string | null {
  if (value == null) return null;
  return requireNonblank(name, value);
}

function requestHash(kind: string, payload: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify([kind, payload])).digest("hex");
}

function replayOrRefuse<T>(db: StoreDb, operationId: string, hash: string): T | undefined {
  const existing = db
    .prepare(
      "select request_hash, result_json from collaboration_operations where key_space = 'standalone' and operation_id = ?",
    )
    .get(operationId) as { request_hash: string; result_json: string } | undefined;
  if (existing === undefined) return undefined;
  if (existing.request_hash !== hash) {
    throw new SyncError(
      "sync.operation-conflict",
      "The same operationId was reused with a different request; the original receipt is retained.",
    );
  }
  return JSON.parse(existing.result_json) as T;
}

function recordOperation(db: StoreDb, operationId: string, hash: string, receipt: unknown, at: string): void {
  db.prepare(
    "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at)" +
      " values ('standalone', ?, ?, ?, ?)" +
      " on conflict do update set request_hash = excluded.request_hash, result_json = excluded.result_json," +
      " committed_at = excluded.committed_at",
  ).run(operationId, hash, JSON.stringify(receipt), at);
}

function changedRows(db: StoreDb): number {
  return (db.prepare("select total_changes() as n").get() as { n: number }).n;
}

/** One sync-ledger transaction on the collaboration authority; revision advances once when rows changed. */
export async function withSyncWrite<T>(
  context: StoreContext,
  apply: (db: StoreDb, authority: CollaborationAuthority) => T,
  expected?: CollaborationStamp,
): Promise<T> {
  return withCollaborationWrite(context, ({ db, authority }) => {
    const before = changedRows(db);
    const result = apply(db, authority);
    if (changedRows(db) > before) {
      db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    }
    return result;
  }, expected);
}

type SyncRow = {
  binding_id: string;
  direction: string;
  local_id: string;
  external_id: string | null;
  item_state: string;
  last_remote_updated_at: string | null;
  pending_target: string | null;
  last_error: string | null;
  last_skip_reason: string | null;
  last_request_hash: string | null;
  revision: number;
  updated_at: string;
};

function selectRow(db: StoreDb, bindingId: string, direction: string, localId: string): SyncRow | undefined {
  return db
    .prepare("select * from issue_sync_state where binding_id = ? and direction = ? and local_id = ?")
    .get(bindingId, direction, localId) as SyncRow | undefined;
}

function toItem(row: SyncRow): SyncItem {
  return {
    bindingId: row.binding_id,
    direction: row.direction as SyncDirection,
    localId: row.local_id,
    externalId: row.external_id,
    itemState: row.item_state as SyncItemState,
    lastRemoteUpdatedAt: row.last_remote_updated_at,
    pendingTarget: row.pending_target,
    lastError: row.last_error,
    lastSkipReason: row.last_skip_reason,
    lastRequestHash: row.last_request_hash,
    revision: row.revision,
    updatedAt: row.updated_at,
  };
}

function requireItem(row: SyncRow | undefined): SyncRow {
  if (row === undefined) {
    throw new SyncError("sync.not-found", "no ledger row for the addressed key");
  }
  return row;
}

function casUpdate(
  db: StoreDb,
  key: { bindingId: string; direction: string; localId: string },
  revision: number,
  patch: {
    item_state: string;
    external_id: string | null;
    last_remote_updated_at: string | null;
    pending_target: string | null;
    last_error: string | null;
    last_skip_reason: string | null;
    last_request_hash: string | null;
  },
  now: string,
): void {
  const result = db.prepare(
    "update issue_sync_state set item_state = ?, external_id = ?, last_remote_updated_at = ?, pending_target = ?, last_error = ?, last_skip_reason = ?," +
      " last_request_hash = ?," +
      " revision = revision + 1, updated_at = ? where binding_id = ? and direction = ? and local_id = ? and revision = ?",
  ).run(
    patch.item_state,
    patch.external_id,
    patch.last_remote_updated_at,
    patch.pending_target,
    patch.last_error,
    patch.last_skip_reason,
    patch.last_request_hash,
    now,
    key.bindingId,
    key.direction,
    key.localId,
    revision,
  ) as { changes: number };
  if (result.changes === 0) {
    throw new SyncError("sync.revision-conflict", "a concurrent writer advanced the ledger row; re-read and retry");
  }
}

function requireLocalIssue(db: StoreDb, localId: string): void {
  const row = db.prepare("select id from issues where id = ?").get(localId) as { id: string } | undefined;
  if (row === undefined) {
    throw new SyncError(
      "sync.local-issue-missing",
      `localId '${localId}' is not an issue in this store; capture or import it before planning a sync`,
    );
  }
}

function newerWatermark(candidate: string | null, recorded: string | null): string | null {
  if (candidate === null) return recorded;
  const next = Date.parse(candidate);
  if (Number.isNaN(next)) {
    throw new SyncError("sync.invalid-input", `remoteUpdatedAt ${JSON.stringify(candidate)} is not an ISO-8601 instant`);
  }
  if (recorded === null) return candidate;
  const prior = Date.parse(recorded);
  return Number.isNaN(prior) || next >= prior ? candidate : recorded;
}

export function planItem(db: StoreDb, input: PlanItemInput): SyncItem {
  return writePlan(db, input, "replay").item;
}

export function claimItem(db: StoreDb, input: PlanItemInput): { claimed: boolean; item: SyncItem } {
  return writePlan(db, input, "claim");
}

function writePlan(
  db: StoreDb,
  input: PlanItemInput,
  mode: "replay" | "claim",
): { claimed: boolean; item: SyncItem } {
  const bindingId = REPOSITORY_BINDING_ID;
  const direction = requireDirection(input.direction);
  const localId = requireNonblank("localId", input.localId);
  const externalId = optionalNonblank("externalId", input.externalId);
  const remoteUpdatedAt = optionalNonblank("remoteUpdatedAt", input.remoteUpdatedAt);
  const requestHashValue = optionalNonblank("requestHash", input.requestHash);
  const target = optionalNonblank("target", input.target);
  const operationId = requireNonblank("operationId", input.operationId);
  const hash = requestHash("planItem", { bindingId, direction, localId, externalId, remoteUpdatedAt, requestHash: requestHashValue, target });
  const replayed = replayOrRefuse<SyncItem>(db, operationId, hash);
  if (replayed !== undefined) {
    const current = selectRow(db, bindingId, direction, localId);
    if (mode === "replay") {
      // see docs/specs/architecture/collaboration-authority.md — replay only while the planned cycle is still pending unchanged; a refused, applied or superseded row opens a fresh cycle.
      const sameCycle =
        current !== undefined &&
        current.item_state === "pending" &&
        current.pending_target === target &&
        current.last_request_hash === requestHashValue;
      if (sameCycle) return { claimed: false, item: toItem(current) };
    } else if (current !== undefined && current.item_state === "pending") {
      return { claimed: false, item: toItem(current) };
    }
  }
  requireLocalIssue(db, localId);
  const now = new Date().toISOString();
  const row = selectRow(db, bindingId, direction, localId);
  if (row === undefined) {
    db.prepare(
      "insert into issue_sync_state(binding_id, direction, local_id, external_id, item_state, last_remote_updated_at, pending_target, last_error, last_skip_reason, last_request_hash, revision, updated_at)" +
        " values (?, ?, ?, ?, 'pending', ?, ?, null, null, ?, 1, ?)",
    ).run(bindingId, direction, localId, externalId, remoteUpdatedAt, target, requestHashValue, now);
  } else if (row.item_state === "skipped") {
    throw new SyncError(
      "sync.illegal-transition",
      `transition planItem from '${row.item_state}' is not in the contract; re-read the item state and use a legal verb`,
    );
  } else {
    casUpdate(db, { bindingId, direction, localId }, row.revision, {
      item_state: "pending",
      external_id: externalId ?? row.external_id,
      last_remote_updated_at: row.last_remote_updated_at,
      pending_target: target,
      last_error: null,
      last_skip_reason: null,
      last_request_hash: requestHashValue ?? row.last_request_hash,
    }, now);
  }
  const item = toItem(requireItem(selectRow(db, bindingId, direction, localId)));
  recordOperation(db, operationId, hash, item, now);
  return { claimed: true, item };
}

export function markApplied(db: StoreDb, input: MarkItemInput): SyncItem {
  const bindingId = REPOSITORY_BINDING_ID;
  const direction = requireDirection(input.direction);
  const localId = requireNonblank("localId", input.localId);
  const externalId = optionalNonblank("externalId", input.externalId);
  const remoteUpdatedAt = optionalNonblank("remoteUpdatedAt", input.remoteUpdatedAt);
  const requestHashValue = optionalNonblank("requestHash", input.requestHash);
  const operationId = requireNonblank("operationId", input.operationId);
  const hash = requestHash("markApplied", { bindingId, direction, localId, externalId, remoteUpdatedAt, requestHash: requestHashValue });
  const replayed = replayOrRefuse<SyncItem>(db, operationId, hash);
  if (replayed !== undefined) return replayed;
  const now = new Date().toISOString();
  const row = requireItem(selectRow(db, bindingId, direction, localId));
  if (row.external_id !== null && externalId !== null && row.external_id !== externalId) {
    throw new SyncError(
      "sync.identity-conflict",
      "this item already points at " + JSON.stringify(row.external_id) + ", so " + JSON.stringify(externalId) +
        " cannot be recorded as its identity; nothing was written",
    );
  }
  casUpdate(db, { bindingId, direction, localId }, row.revision, {
    item_state: "applied",
    external_id: externalId ?? row.external_id,
    last_remote_updated_at: newerWatermark(remoteUpdatedAt, row.last_remote_updated_at),
    pending_target: row.pending_target,
    last_error: null,
    last_skip_reason: null,
    last_request_hash: input.requestHash === undefined ? row.last_request_hash : requestHashValue,
  }, now);
  const item = toItem(requireItem(selectRow(db, bindingId, direction, localId)));
  recordOperation(db, operationId, hash, item, now);
  return item;
}

export function markFailed(db: StoreDb, input: MarkFailedInput): SyncItem {
  const bindingId = REPOSITORY_BINDING_ID;
  const direction = requireDirection(input.direction);
  const localId = requireNonblank("localId", input.localId);
  const error = requireNonblank("error", input.error);
  const operationId = requireNonblank("operationId", input.operationId);
  const hash = requestHash("markFailed", { bindingId, direction, localId, error });
  const replayed = replayOrRefuse<SyncItem>(db, operationId, hash);
  if (replayed !== undefined) return replayed;
  const now = new Date().toISOString();
  const row = requireItem(selectRow(db, bindingId, direction, localId));
  casUpdate(db, { bindingId, direction, localId }, row.revision, {
    item_state: "failed",
    external_id: row.external_id,
    last_remote_updated_at: row.last_remote_updated_at,
    pending_target: row.pending_target,
    last_error: error,
    last_skip_reason: row.last_skip_reason,
    last_request_hash: row.last_request_hash,
  }, now);
  const item = toItem(requireItem(selectRow(db, bindingId, direction, localId)));
  recordOperation(db, operationId, hash, item, now);
  return item;
}

export function markUnconfirmed(db: StoreDb, input: MarkUnconfirmedInput): SyncItem {
  const bindingId = REPOSITORY_BINDING_ID;
  const direction = requireDirection(input.direction);
  const localId = requireNonblank("localId", input.localId);
  const operationId = requireNonblank("operationId", input.operationId);
  const hash = requestHash("markUnconfirmed", { bindingId, direction, localId });
  const replayed = replayOrRefuse<SyncItem>(db, operationId, hash);
  if (replayed !== undefined) return replayed;
  const now = new Date().toISOString();
  const row = requireItem(selectRow(db, bindingId, direction, localId));
  if (row.external_id === null) {
    throw new SyncError(
      "sync.illegal-transition",
      "an unconfirmed create has no remote identity; it stays pending for marker association by `mstar issue-sync ingest --records <file|->`",
    );
  }
  casUpdate(db, { bindingId, direction, localId }, row.revision, {
    item_state: row.item_state,
    external_id: row.external_id,
    last_remote_updated_at: row.last_remote_updated_at,
    pending_target: row.pending_target,
    last_error: row.last_error,
    last_skip_reason: row.last_skip_reason,
    last_request_hash: null,
  }, now);
  const item = toItem(requireItem(selectRow(db, bindingId, direction, localId)));
  recordOperation(db, operationId, hash, item, now);
  return item;
}

/** Mark an ambiguous create without an external identity: keep its payload proof for drift checks, and stop pending from replaying another create. */
export function markUnconfirmedCreate(db: StoreDb, input: MarkUnconfirmedCreateInput): SyncItem {
  const bindingId = REPOSITORY_BINDING_ID;
  const direction = requireDirection(input.direction);
  const localId = requireNonblank("localId", input.localId);
  const operationId = requireNonblank("operationId", input.operationId);
  const hash = requestHash("markUnconfirmedCreate", { bindingId, direction, localId });
  const replayed = replayOrRefuse<SyncItem>(db, operationId, hash);
  if (replayed !== undefined) return replayed;
  const now = new Date().toISOString();
  const row = requireItem(selectRow(db, bindingId, direction, localId));
  if (row.external_id !== null) {
    throw new SyncError(
      "sync.illegal-transition",
      "this item already has a remote identity; use the ordinary ambiguous receipt so its payload proof is cleared without losing the identity",
    );
  }
  casUpdate(db, { bindingId, direction, localId }, row.revision, {
    item_state: "pending",
    external_id: null,
    last_remote_updated_at: row.last_remote_updated_at,
    pending_target: "create-unconfirmed",
    last_error: null,
    last_skip_reason: null,
    last_request_hash: row.last_request_hash,
  }, now);
  const item = toItem(requireItem(selectRow(db, bindingId, direction, localId)));
  recordOperation(db, operationId, hash, item, now);
  return item;
}

/** Associate a marked native record with its local issue, keeping any confirmed payload hash for drift checks. */
export function associateItem(db: StoreDb, input: AssociateItemInput): SyncItem {
  const bindingId = REPOSITORY_BINDING_ID;
  const direction = "push" as const;
  const localId = requireNonblank("localId", input.localId);
  const externalId = requireNonblank("externalId", input.externalId);
  const remoteUpdatedAt = optionalNonblank("remoteUpdatedAt", input.remoteUpdatedAt);
  const operationId = requireNonblank("operationId", input.operationId);
  const hash = requestHash("associateItem", { bindingId, localId, externalId, remoteUpdatedAt });
  const replayed = replayOrRefuse<SyncItem>(db, operationId, hash);
  if (replayed !== undefined) return replayed;
  requireLocalIssue(db, localId);
  const holder = db
    .prepare(
      "select local_id from issue_sync_state where binding_id = ? and direction = ? and external_id = ? and local_id != ?",
    )
    .get(bindingId, direction, externalId, localId) as { local_id: string } | undefined;
  if (holder !== undefined) {
    throw new SyncError(
      "sync.identity-conflict",
      "external issue " + JSON.stringify(externalId) + " is already associated with local issue " + JSON.stringify(holder.local_id) +
        "; nothing was written. Correct the remote marker so one remote issue names one local issue",
    );
  }
  const now = new Date().toISOString();
  const row = selectRow(db, bindingId, direction, localId);
  if (row === undefined) {
    db.prepare(
      "insert into issue_sync_state(binding_id, direction, local_id, external_id, item_state, last_remote_updated_at, pending_target, last_error, last_skip_reason, last_request_hash, revision, updated_at)" +
        " values (?, ?, ?, ?, 'applied', ?, null, null, null, null, 1, ?)",
    ).run(bindingId, direction, localId, externalId, remoteUpdatedAt, now);
  } else {
    if (row.external_id !== null && row.external_id !== externalId) {
      throw new SyncError(
        "sync.identity-conflict",
        "the ledger holds " + JSON.stringify(row.external_id) + " for this local issue while the record names " +
          JSON.stringify(externalId) + "; nothing was written",
      );
    }
    casUpdate(db, { bindingId, direction, localId }, row.revision, {
      item_state: "applied",
      external_id: externalId,
      last_remote_updated_at: newerWatermark(remoteUpdatedAt, row.last_remote_updated_at),
      pending_target: row.pending_target,
      last_error: null,
      last_skip_reason: null,
      last_request_hash: row.last_request_hash,
    }, now);
  }
  const item = toItem(requireItem(selectRow(db, bindingId, direction, localId)));
  recordOperation(db, operationId, hash, item, now);
  return item;
}

export function readItem(db: StoreDb, input: ReadItemInput): SyncItem | null {
  const bindingId = REPOSITORY_BINDING_ID;
  const direction = requireDirection(input.direction);
  const localId = requireNonblank("localId", input.localId);
  const row = selectRow(db, bindingId, direction, localId);
  return row === undefined ? null : toItem(row);
}

export type LedgerSummary = {
  counts: Record<SyncItemState, number>;
  lastError: string | null;
};

/** Read-only observability: per-binding counts by item state and the most recent failure. */
export function readLedgerSummary(db: StoreDb, input: SummaryInput): LedgerSummary {
  const bindingId = REPOSITORY_BINDING_ID;
  const direction = requireDirection(input.direction);
  const counts: Record<SyncItemState, number> = { unbound: 0, pending: 0, applied: 0, failed: 0, skipped: 0 };
  for (const row of db
    .prepare("select item_state, count(*) as n from issue_sync_state where binding_id = ? and direction = ? group by item_state")
    .all(bindingId, direction) as Array<{ item_state: string; n: number }>) {
    if (Object.hasOwn(counts, row.item_state)) counts[row.item_state as SyncItemState] = row.n;
  }
  const lastErrorRow = db
    .prepare(
      "select last_error from issue_sync_state where binding_id = ? and direction = ? and last_error is not null" +
        " order by updated_at desc, revision desc limit 1",
    )
    .get(bindingId, direction) as { last_error: string } | undefined;
  return { counts, lastError: lastErrorRow === undefined ? null : lastErrorRow.last_error };
}
