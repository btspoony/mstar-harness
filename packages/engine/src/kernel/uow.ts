import { AsyncLocalStorage } from "node:async_hooks";
import {
  withCollaborationWrite,
  withCollaborationWriteHeld,
  withRemoteCacheWrite,
  type CollaborationStoreHandle,
} from "./collaboration-store.js";
import {
  ExecutionError,
  StoreError,
  executionToken,
  nowRfc3339,
  type AuthorityVerdict,
  type CollaborationStamp,
  type ExecutionMeta,
  type ExecutionToken,
  type ExecutionTransaction,
  type StoreContext,
  type StoreDb,
} from "./contracts.js";
import { CoordinationError, isPlainObject } from "./coordination-primitives.js";
import { storeDbPath } from "./path.js";
import { openStore } from "./store-db.js";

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
    (row.authority_state !== "staged" && row.authority_state !== "active") ||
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

function authorityActivationPointer(authorityState: string): string {
  if (authorityState !== "staged") {
    return (
      " Execution state is never imported: recover work items from Git and collaboration, then initialize a fresh " +
      "execution store (`mstar harness init` then `mstar store init`); a store written by another build is " +
      "refused, never upgraded."
    );
  }
  return (
    " This staged execution store comes from a retired legacy-input discard: finish or abandon that discard on the " +
    "5.x release line described in docs/migration-6.0.md, move the staged store and its sidecars aside, then initialize " +
    "a fresh execution store (`mstar harness init` then `mstar store init`)."
  );
}

/** Resolve the current ACTIVE execution authority verdict of one trusted control root. */
export async function resolveCurrentAuthority(context: StoreContext): Promise<AuthorityVerdict> {
  const handle = await openStore(context, "read");
  try {
    if (handle.execution.authorityState !== "active") {
      throw new ExecutionError(
        "execution.not-active",
        `The control harness at ${context.harnessDir} records no ACTIVE execution authority ` +
          `(recorded state: ${handle.execution.authorityState}). The pre-activation file route is retired, so there is no ` +
          "second authority to fall back to: " +
          (handle.execution.authorityState === "staged"
            ? "finish or abandon the staged legacy-input discard on the 5.x release line described in docs/migration-6.0.md, " +
              "move the staged store and its sidecars aside, then initialize a fresh execution store with mstar store init, then retry."
            : "initialize a fresh execution store with mstar store init, then retry."),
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
    throw new ExecutionError("execution.not-active", `${message}${authorityActivationPointer(tx.execution.authorityState)}`);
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
      "Invalid operation id: 1-128 ASCII characters from [A-Za-z0-9 is required._:-]. Inspect workflow authority with mstar status validate.",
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
    const db = handle.db;
    db.exec("begin");
    try {
      const meta = readExecutionMetaRow(db);
      if (meta.authorityState !== "active") {
        throw new ExecutionError(
          "execution.not-active",
          `the execution authority is ${meta.authorityState}; ${requires}.${authorityActivationPointer(meta.authorityState)}`,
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
};

/** Create a `UnitOfWork` adapter backed by the shared SQLite execution and collaboration lanes. */
export function createUnitOfWork(): UnitOfWork {
  return {
    runExecution,
    readExecution,
    runCollaboration: withCollaborationWrite,
    runCollaborationHeld: withCollaborationWriteHeld,
    runRemoteCache: withRemoteCacheWrite,
  };
}

/** Default shared `UnitOfWork` instance. */
export const unitOfWork: UnitOfWork = createUnitOfWork();

