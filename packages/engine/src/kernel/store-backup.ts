import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { StoreActivationError } from "./attestation.js";
import {
  StoreError,
  type ExecutionAuthorityState,
  type ExecutionMeta,
  type StoreContext,
  type StoreDb,
} from "./contracts.js";
import { storeDbPath } from "./path.js";
import {
  MIGRATIONS,
  assertStoreRuntimeSupported,
  missingBaseAuthorityTables,
  openStore,
  readStoreAuthority,
  tableNamesOn,
} from "./store-db.js";

/** Backup receipt schema version. */
export const BACKUP_RECEIPT_VERSION = 2;

/** One `pragma foreign_key_check` violation row. */
export type RecoveryPointForeignKeyViolation = Readonly<{
  table: string;
  rowid: number | string;
  parent: string;
}>;

/** A recovery point whose schema ledger is not this build's or which lacks a required base authority table. */
export class RecoveryPointStructureError extends StoreActivationError {
  constructor(message: string) {
    super("store.activation-stale", message);
    this.name = "RecoveryPointStructureError";
  }
}

/** A recovery point SQLite itself refuses on integrity or foreign-key check. */
export class RecoveryPointInconsistentError extends StoreActivationError {
  readonly check: "integrity" | "foreign-key";
  readonly violations: readonly RecoveryPointForeignKeyViolation[];

  constructor(
    check: "integrity" | "foreign-key",
    message: string,
    violations: readonly RecoveryPointForeignKeyViolation[] = [],
  ) {
    super("store.activation-stale", message);
    this.name = "RecoveryPointInconsistentError";
    this.check = check;
    this.violations = violations;
  }
}

/** Execution metadata recorded in a backup copy. */
export type BackupExecutionMeta = {
  protocolVersion: number;
  authorityState: ExecutionAuthorityState;
  revision: number;
  rootUpdatedAt: string;
  manifestId: string | null;
  activatedAt: string | null;
};

/** A consistent `VACUUM INTO` copy of the store, with its recorded identity. */
export type BackupReceipt = {
  receiptVersion: number;
  backupPath: string;
  storeId: string;
  epoch: number;
  revision: number;
  authorityState: "staged" | "active";
  schemaVersion: number;
  execution: BackupExecutionMeta | null;
  counts: {
    workflows: number;
    plans: number;
    operations: number;
    sessions: number;
  };
  walPending: boolean;
  bytes: number;
  takenAt: string;
};

/** The verification view of a backup: what the copy says about itself. */
export type BackupInspection = {
  storeId: string;
  authorityState: "staged" | "active";
  epoch: number;
  revision: number;
  schemaVersion: number;
  execution: BackupExecutionMeta | null;
  counts: BackupReceipt["counts"];
};

export type LiveStoreMeta = {
  storeId: string;
  authorityState: "staged" | "active";
  epoch: number;
  revision: number;
};

/** Read a single numeric aggregate from `sql`, defaulting to 0. */
export function scalarCount(db: StoreDb, sql: string): number {
  const row = db.prepare(sql).get() as { n?: unknown } | undefined;
  return typeof row?.n === "number" ? row.n : 0;
}

/** Read and validate the `store_meta` singleton row. */
export function readStoreMetaRow(db: StoreDb): LiveStoreMeta {
  const row = readStoreAuthority(db);
  if (
    typeof row.storeId !== "string" ||
    (row.authorityState !== "staged" && row.authorityState !== "active") ||
    typeof row.epoch !== "number" ||
    typeof row.revision !== "number"
  ) {
    throw new StoreError("store.corrupt", "store_meta is missing or malformed; the authority generation cannot be verified");
  }
  return {
    storeId: row.storeId,
    authorityState: row.authorityState,
    epoch: row.epoch,
    revision: row.revision,
  };
}

/** Applied schema version, verified contiguous. */
export function schemaVersionOf(db: StoreDb): number {
  const max = scalarCount(db, "select max(version) as n from schema_version");
  const applied = scalarCount(db, "select count(*) as n from schema_version");
  if (max < 1 || applied !== max) {
    throw new StoreError(
      "store.schema-drift",
      "applied schema versions are not contiguous; the store cannot be backed up or activated",
    );
  }
  return max;
}

/** Read table row counts from a store connection. */
export function backupCountsOf(db: StoreDb): BackupReceipt["counts"] {
  const tables = tableNamesOn(db);
  const countOf = (table: string): number => (tables.has(table) ? scalarCount(db, `select count(*) as n from ${table}`) : 0);
  return {
    workflows: countOf("execution_workflows"),
    plans: countOf("execution_plans"),
    operations: countOf("execution_operations"),
    sessions: countOf("execution_sessions"),
  };
}

function readExecutionMetaOfCopy(db: StoreDb): BackupExecutionMeta {
  const row = db
    .prepare(
      "select protocol_version, authority_state, revision, root_updated_at, manifest_id, activated_at " +
        "from execution_meta where id = 1",
    )
    .get() as Record<string, unknown> | undefined;
  if (
    !row ||
    typeof row.protocol_version !== "number" ||
    (row.authority_state !== "staged" && row.authority_state !== "active") ||
    typeof row.revision !== "number" ||
    typeof row.root_updated_at !== "string" ||
    (row.manifest_id !== null && row.manifest_id !== undefined && typeof row.manifest_id !== "string") ||
    (row.activated_at !== null && row.activated_at !== undefined && typeof row.activated_at !== "string")
  ) {
    throw new StoreActivationError(
      "store.activation-stale",
      `the copy records the base schema but its execution metadata is missing or malformed; the copy cannot be ` +
        `verified as an execution-bearing recovery point.`,
    );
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

/** Project live `ExecutionMeta` into `BackupExecutionMeta`. */
export function liveExecutionMeta(meta: ExecutionMeta | null): BackupExecutionMeta | null {
  if (meta === null) return null;
  return {
    protocolVersion: meta.protocolVersion,
    authorityState: meta.authorityState,
    revision: meta.revision,
    rootUpdatedAt: meta.rootUpdatedAt,
    manifestId: meta.manifestId,
    activatedAt: meta.activatedAt,
  };
}

/** Compare two `BackupExecutionMeta` values for exact equality. */
export function sameBackupExecution(a: BackupExecutionMeta | null, b: BackupExecutionMeta | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.protocolVersion === b.protocolVersion &&
    a.authorityState === b.authorityState &&
    a.revision === b.revision &&
    a.rootUpdatedAt === b.rootUpdatedAt &&
    a.manifestId === b.manifestId &&
    a.activatedAt === b.activatedAt
  );
}

/** Compare two `BackupReceipt.counts` objects for exact equality. */
export function sameBackupCounts(a: BackupReceipt["counts"], b: BackupReceipt["counts"]): boolean {
  const keys = Object.keys(a) as Array<keyof BackupReceipt["counts"]>;
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key])
  );
}

function assertCopyIsConsistent(db: StoreDb, backupPath: string): void {
  const integrity = (db.prepare("pragma integrity_check").all() as Array<Record<string, unknown>>).map((row) =>
    String(Object.values(row)[0] ?? ""),
  );
  if (integrity.length !== 1 || integrity[0] !== "ok") {
    throw new RecoveryPointInconsistentError(
      "integrity",
      `the copy at ${backupPath} fails SQLite integrity_check ` +
        `(${integrity.slice(0, 3).join("; ") || "no result"}); it is not a verified recovery point.`,
    );
  }
  const violations = db.prepare("pragma foreign_key_check").all() as Array<Record<string, unknown>>;
  if (violations.length > 0) {
    throw new RecoveryPointInconsistentError(
      "foreign-key",
      `the copy at ${backupPath} holds ${violations.length} row(s) violating the schema's foreign keys ` +
        `(first: ${JSON.stringify(violations[0])}); it is not a verified recovery point.`,
      violations.map((row) => ({
        table: String(row.table),
        rowid: typeof row.rowid === "number" || typeof row.rowid === "string" ? row.rowid : String(row.rowid),
        parent: String(row.parent),
      })),
    );
  }
}

function assertCopySchemaIsThisBuild(db: StoreDb, backupPath: string): void {
  const rows = db
    .prepare("select version, name from schema_version order by version")
    .all() as Array<Record<string, unknown>>;
  if (rows.length === 0) {
    throw new RecoveryPointStructureError(
      `the copy at ${backupPath} records no applied migration; it is not a store this build can verify.`,
    );
  }
  if (rows.length > MIGRATIONS.length) {
    throw new RecoveryPointStructureError(
      `the copy at ${backupPath} records migration ${String(rows[rows.length - 1]?.version)}, which this build does not ` +
        `have (it knows ${MIGRATIONS.length}); the copy was written by a newer build and is not a recovery point for this one.`,
    );
  }
  for (const [index, row] of rows.entries()) {
    const migration = MIGRATIONS[index]!;
    if (row.version !== migration.version || row.name !== migration.name) {
      throw new RecoveryPointStructureError(
        `the copy at ${backupPath} records migration ${String(row.version)} "${String(row.name)}" at position ${index + 1}, ` +
          `not this build's ${migration.version} "${migration.name}"; the copy is not this build's store.`,
      );
    }
  }
}

/** Verify a `VACUUM INTO` backup copy via lazy `node:sqlite` (`integrity_check` + `foreign_key_check`). */
export async function inspectBackupCopy(backupPath: string): Promise<BackupInspection> {
  assertStoreRuntimeSupported();
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
    DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => StoreDb;
  };
  const db = new DatabaseSync(backupPath, { readOnly: true });
  try {
    db.exec("pragma query_only=ON");
    assertCopyIsConsistent(db, backupPath);
    assertCopySchemaIsThisBuild(db, backupPath);
    const missingTables = missingBaseAuthorityTables(db);
    if (missingTables.length > 0) {
      throw new RecoveryPointStructureError(
        `the copy at ${backupPath} is missing the required authority table(s) ${missingTables.join(", ")}; ` +
          `it cannot be a recovery point, because restoring it would delete live rows it cannot restore.`,
      );
    }
    const schemaVersion = schemaVersionOf(db);
    return {
      ...readStoreMetaRow(db),
      schemaVersion,
      execution: readExecutionMetaOfCopy(db),
      counts: backupCountsOf(db),
    };
  } finally {
    db.close();
  }
}

function assertSafeBackupLabel(label: string): void {
  // Whitelist keeps drive letters, separators, NUL, and absolute paths out of the joined name.
  if (label === "" || label === "." || label === ".." || !/^[A-Za-z0-9._-]+$/.test(label)) {
    throw new StoreActivationError(
      "store.activation-stale",
      `invalid backup label ${JSON.stringify(label)}: --label must be a single path segment; ` +
        `pass --out <path> to choose a different target instead.`,
    );
  }
}

function defaultBackupPath(context: StoreContext, meta: LiveStoreMeta, label?: string): string {
  if (label !== undefined) assertSafeBackupLabel(label);
  const name = label === undefined ? `${meta.storeId.slice(0, 8)}-e${meta.epoch}-r${meta.revision}.db` : `${label}.db`;
  return join(dirname(storeDbPath(context)), "archived", "store-migration", "backups", name);
}

/** Take a `VACUUM INTO` backup and verify it via `inspectBackupCopy`. */
export async function takeVerifiedBackup(
  context: StoreContext,
  options: { out?: string; label?: string; reuseMatchingIdentity: boolean },
): Promise<BackupReceipt> {
  if (options.label !== undefined) assertSafeBackupLabel(options.label);
  const dbPath = storeDbPath(context);
  const handle = await openStore(context, "write");
  try {
    const meta = readStoreMetaRow(handle.db);
    let walPending = false;
    try {
      walPending = statSync(`${dbPath}-wal`).size > 0;
    } catch {
      walPending = false;
    }
    const targetPath = options.out === undefined ? defaultBackupPath(context, meta, options.label) : resolve(options.out);
    if (existsSync(targetPath)) {
      if (!options.reuseMatchingIdentity) {
        throw new StoreActivationError(
          "store.activation-stale",
          `a backup already exists at ${targetPath}; pass --out <path> for a different target instead of overwriting a ` +
            `recorded recovery point.`,
        );
      }
      const existing = await inspectBackupCopy(targetPath).catch((error: unknown) => {
        throw new StoreActivationError(
          "store.activation-stale",
          `the existing backup at ${targetPath} cannot be verified (${(error as Error).message}). Refusing to overwrite a ` +
            `recorded recovery point.`,
        );
      });
      const execution = liveExecutionMeta(handle.execution);
      if (
        existing.storeId !== meta.storeId ||
        existing.epoch !== meta.epoch ||
        existing.revision !== meta.revision ||
        existing.authorityState !== meta.authorityState ||
        existing.schemaVersion !== schemaVersionOf(handle.db) ||
        !sameBackupExecution(existing.execution, execution)
      ) {
        throw new StoreActivationError(
          "store.activation-stale",
          `the existing backup at ${targetPath} does not describe this store (identity/epoch/revision/schema/execution mismatch). ` +
            `Refusing to overwrite a recorded recovery point.`,
        );
      }
      return {
        receiptVersion: BACKUP_RECEIPT_VERSION,
        backupPath: targetPath,
        ...existing,
        walPending,
        bytes: statSync(targetPath).size,
        takenAt: new Date().toISOString(),
      };
    }
    mkdirSync(dirname(targetPath), { recursive: true });
    handle.db.prepare("vacuum into ?").run(targetPath);
    const verified = await inspectBackupCopy(targetPath).catch((error: unknown) => {
      rmSync(targetPath, { force: true });
      if (error instanceof RecoveryPointInconsistentError || error instanceof RecoveryPointStructureError) throw error;
      throw new StoreActivationError(
        "store.activation-stale",
        `the backup written to ${targetPath} could not be reopened for verification (${(error as Error).message}); ` +
          `the unverified copy was removed. Nothing was activated.`,
      );
    });
    if (verified.storeId !== meta.storeId) {
      rmSync(targetPath, { force: true });
      throw new StoreActivationError(
        "store.activation-stale",
        `the backup written to ${targetPath} describes store ${verified.storeId}, not the live store ${meta.storeId}; ` +
          `the unverified copy was removed. Nothing was activated.`,
      );
    }
    return {
      receiptVersion: BACKUP_RECEIPT_VERSION,
      backupPath: targetPath,
      ...verified,
      walPending,
      bytes: statSync(targetPath).size,
      takenAt: new Date().toISOString(),
    };
  } finally {
    handle.close();
  }
}

/** Create a consistent, verified `VACUUM INTO` recovery point of `store.db`. */
export async function backupStore(context: StoreContext, options: { out?: string } = {}): Promise<BackupReceipt> {
  return takeVerifiedBackup(context, { out: options.out, reuseMatchingIdentity: false });
}
