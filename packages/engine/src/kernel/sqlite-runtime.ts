/**
 * Shared SQLite/storage runtime primitives used by both the execution store
 * and the collaboration store: runtime detection, bounded connections,
 * migration ledger helpers and durable directory publication.
 */
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readSync, unlinkSync } from "node:fs";
import type { Stats } from "node:fs";
import { resolve, sep } from "node:path";
import {
  nowRfc3339,
  StoreError,
  type ExecutionAuthorityState,
  type ExecutionMeta,
  type StoreContext,
  type StoreDb,
  type StoreErrorCode,
} from "./contracts.js";
import { compareVersions, readDeclaredNodeFloor, warnUncheckableNodeFloor } from "./core.js";
import { storeDbPath } from "./path.js";

export {
  StoreError,
  compareVersions,
  nowRfc3339,
  storeDbPath,
  type ExecutionAuthorityState,
  type ExecutionMeta,
  type StoreContext,
  type StoreDb,
  type StoreErrorCode,
};

const DEFAULT_BUSY_TIMEOUT_MS = 5000;

/** Runtime probe details (`hasSqlite` is an optional test capability override; real detection runs at lazy driver load). */
export type StoreRuntimeInfo = {
  isBun: boolean;
  version: string;
  hasSqlite?: boolean;
};

// see docs/specs/architecture/store-authority.md — runtime global outside ambient type map; single checked cast
const RUNTIME_GLOBAL = globalThis as unknown as { Bun?: { version: string } };

/** Read the actual runtime, preferring the Bun global over `process.versions.node` */
export function detectStoreRuntime(): StoreRuntimeInfo {
  const bun = RUNTIME_GLOBAL.Bun;
  if (bun) return { isBun: true, version: bun.version };
  return { isBun: false, version: process.versions.node ?? "0.0.0" };
}

/**
 * Refuse below-floor or missing-capability runtimes with actionable guidance.
 * Store access calls this before any file is touched, so a refusal writes
 * nothing.
 */
export function assertStoreRuntimeSupported(info: StoreRuntimeInfo = detectStoreRuntime()): void {
  // see docs/specs/architecture/store-authority.md — each runtime's refusal names only its own floor and home
  const kind = info.isBun ? "Bun" : "Node";
  // see docs/specs/architecture/store-authority.md — `package.json` owns `engines.node`; Bun carries no floor
  const floor = kind === "Node" ? readDeclaredNodeFloor() : null;
  if (kind === "Node" && floor === null) warnUncheckableNodeFloor();
  const runtimeHome = info.isBun ? "https://bun.sh" : "https://nodejs.org";
  if (info.hasSqlite === false) {
    throw new StoreError(
      "store.runtime-unsupported",
      `The native "node:sqlite" module is not available in this ${kind} ${info.version} runtime. ` +
        `The execution store requires ${kind}${floor === null ? "" : ` >=${floor}`} with native node:sqlite; upgrade the runtime ` +
        `(${runtimeHome}). No fallback runtime or driver is supported.`,
    );
  }
  if (floor !== null && compareVersions(info.version, floor) < 0) {
    throw new StoreError(
      "store.runtime-unsupported",
      `${kind} ${info.version} is below the issue-store floor. The store requires the native ` +
        `"node:sqlite" module on ${kind}${floor === null ? "" : ` >=${floor}`}; found ${kind} ${info.version}. Upgrade the runtime ` +
        `for this entrypoint (${runtimeHome}). No older-runtime fallback exists` +
        `${info.isBun ? "" : ", and Node 18 compatibility is not a supported contract"}.`,
    );
  }
}

type SqliteModule = {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => StoreDb;
};

export async function loadSqliteDriver(): Promise<SqliteModule> {
  try {
    const mod = createRequire(import.meta.url)("node:sqlite") as Partial<SqliteModule>;
    if (typeof mod.DatabaseSync !== "function") throw new Error("DatabaseSync is missing");
    return mod as SqliteModule;
  } catch (error) {
    assertStoreRuntimeSupported({ ...detectStoreRuntime(), hasSqlite: false });
    throw new StoreError(
      "store.runtime-unsupported",
      `Failed to load the native "node:sqlite" module: ${(error as Error).message}`,
    );
  }
}

/**
 * see docs/specs/architecture/store-authority.md — synchronous lazy `createRequire`
 * acquisition for sync file-route guards (static `import` is async; module-scope
 * `createRequire` fails when bundled without `import.meta.url`).
 */
export function loadSqliteDriverSync(): SqliteModule {
  try {
    const mod = createRequire(import.meta.url)("node:sqlite") as Partial<SqliteModule>;
    if (typeof mod.DatabaseSync !== "function") throw new Error("DatabaseSync is missing");
    return mod as SqliteModule;
  } catch (error) {
    assertStoreRuntimeSupported({ ...detectStoreRuntime(), hasSqlite: false });
    throw new StoreError(
      "store.runtime-unsupported",
      `Failed to load the native "node:sqlite" module synchronously: ${(error as Error).message}`,
    );
  }
}

// see packages/engine/src/kernel/path.ts — storeDbPath moved to kernel/path.ts and re-exported above

// see https://www.sqlite.org/pragma.html#pragma_busy_timeout — signed 32-bit millisecond count
const MAX_BUSY_TIMEOUT_MS = 2147483647;

/** The bounded wait, normalised ONCE at each public entry (contract §2): the
 * pragma only accepts a signed 32-bit integer millisecond count, so a caller's
 * value is floored into that domain and falls back to the published 5000ms
 * constant when even the floor is out of it - the number the pragma uses is
 * then the number every refusal reports. */
export function busyTimeoutMs(value = DEFAULT_BUSY_TIMEOUT_MS): number {
  const floored = Math.floor(value);
  return Number.isInteger(floored) && floored > 0 && floored <= MAX_BUSY_TIMEOUT_MS ? floored : DEFAULT_BUSY_TIMEOUT_MS;
}

export function refuseOpenFailure(error: unknown, dbPath: string, timeout = DEFAULT_BUSY_TIMEOUT_MS): never {
  if (error instanceof StoreError) throw error;
  if (isBusyError(error)) {
    throw new StoreError(
      "store.busy",
      `Another writer held the store past the bounded wait (${busyTimeoutMs(timeout)}ms). ` +
        `Retry when the competing writer is done; no write was accepted.`,
    );
  }
  throw new StoreError(
    "store.corrupt",
    `The store at ${dbPath} is unreadable or not a SQLite database: ${(error as Error).message}`,
  );
}

/** Map a bounded-wait BUSY failure to the stable visible refusal. */
export function isBusyError(error: unknown): boolean {
  const err = error as { code?: string; errcode?: string | number; message?: string };
  return (
    err?.errcode === 5 ||
    err?.errcode === "SQLITE_BUSY" ||
    err?.code === "SQLITE_BUSY" ||
    /database is locked|SQLITE_BUSY/.test(String(err?.message ?? ""))
  );
}

/**
 * see docs/specs/architecture/store-authority.md — wrap the driver handle so a
 * bounded-wait BUSY failure on any write surfaces as `store.busy` instead of
 * a raw driver error; reads pass through untouched.
 */
function busyAware(db: StoreDb, path: string, timeout: number): StoreDb {
  const refuseBusy = (error: unknown): never => {
    if (isBusyError(error)) {
      throw new StoreError(
        "store.busy",
        `Another writer held ${path} past the bounded wait (${timeout}ms). ` +
          `The statement was refused \u2014 roll back the current transaction and retry when the ` +
          `competing writer is done; no write was accepted.`,
      );
    }
    throw error;
  };
  return {
    exec: (sql: string) => {
      try {
        db.exec(sql);
      } catch (error) {
        refuseBusy(error);
      }
    },
    prepare: (sql: string) => {
      const statement = db.prepare(sql);
      return {
        run: (...params: unknown[]) => {
          try {
            return statement.run(...params);
          } catch (error) {
            refuseBusy(error);
          }
        },
        get: statement.get.bind(statement),
        all: statement.all.bind(statement),
      };
    },
    close: () => db.close(),
  };
}

/**
 * Per-owner connection policy. Each member is opt-in and defaults to the
 * execution lane's established behavior, so uncustomized callers keep the
 * exact pragma order and side effects they had before.
 */
export type StoreConnectOptions = Readonly<{
  noCreate?: boolean;
  keepJournalMode?: boolean;
  /** Runs before enabling WAL on a write open of an existing store. */
  validateGeneration?: (db: StoreDb) => void;
}>;

/**
 * Open a connection with the contract §2 pragma order: busy_timeout first,
 * then WAL (verified), then synchronous=FULL on writers, query_only=ON on
 * readers, and foreign_keys=ON (verified) on both.
 */
export async function connect(
  dbPath: string,
  mode: "read" | "write",
  timeout = DEFAULT_BUSY_TIMEOUT_MS,
  options: StoreConnectOptions = {},
): Promise<StoreDb> {
  const { DatabaseSync } = await loadSqliteDriver();
  return openConnection(dbPath, mode, DatabaseSync, timeout, options);
}

function sqliteUriPath(dbPath: string): string {
  return resolve(dbPath).split(sep).map(encodeURIComponent).join("/");
}

function existingOnlyUri(dbPath: string): string {
  return `file:${sqliteUriPath(dbPath)}?mode=rw`;
}

// see https://www.sqlite.org/fileformat2.html — 100-byte header magic and WAL write/read version (`2`)
const DATABASE_HEADER_BYTES = 100;
const SQLITE_FORMAT_MAGIC = "SQLite format 3\u0000";
const WAL_FILE_FORMAT_VERSION = 2;

/**
 * The store's final path must be a genuinely missing file or a regular file -
 * decided WITHOUT following a link (`lstat`). Only a missing path (ENOENT) is
 * "no store"; every path that EXISTS but is not a regular file - a symlink,
 * dangling or not, a directory, a device - and every path that cannot even be
 * examined is an existing-but-unreadable store and refuses `store.corrupt`
 * here. That is what keeps a link - whose target may sit outside the resolved
 * control root - from being answered as an absent store and reopening the
 * retired file route, and it runs before any existence check, header probe or
 * driver open.
 */
export function assertAbsentOrRegularStoreFile(dbPath: string): void {
  let stats: Stats | undefined;
  let examineError: unknown;
  try {
    stats = lstatSync(dbPath);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "ENOENT") return;
    examineError = error;
  }
  if (stats?.isFile()) return;
  const observed =
    stats === undefined
      ? `it could not be examined (${examineError instanceof Error ? examineError.message : String(examineError)})`
      : stats.isSymbolicLink()
        ? "it is a symbolic link"
        : "it is not a regular file";
  throw new StoreError(
    "store.corrupt",
    `The store path ${dbPath} is not a readable regular store file: ${observed}. A store is read and ` +
      `written only at its own canonical path inside the resolved control root; nothing was read or written.`,
  );
}

/**
 * see https://www.sqlite.org/fileformat2.html — predicate for a WAL-format
 * database header (magic, page size, WAL version bytes, payload fractions,
 * schema/text encoding, page-aligned size) that a read-only open cannot open
 * without its `-wal` sidecar.
 */
function isWalFormatDatabase(header: Buffer, bytes: number): boolean {
  if (bytes < DATABASE_HEADER_BYTES) return false;
  if (header.toString("latin1", 0, 16) !== SQLITE_FORMAT_MAGIC) return false;
  const pageSize = header.readUInt16BE(16);
  const legalPageSize = pageSize === 1 ? 65536 : pageSize;
  if (legalPageSize < 512 || legalPageSize > 65536 || (legalPageSize & (legalPageSize - 1)) !== 0) return false;
  if (header[18] !== WAL_FILE_FORMAT_VERSION || header[19] !== WAL_FILE_FORMAT_VERSION) return false;
  if (header[21] !== 64 || header[22] !== 32 || header[23] !== 32) return false;
  // see https://www.sqlite.org/fileformat2.html — 0 is the legal "no schema recorded yet" value
  if (header.readUInt32BE(44) > 4) return false;
  if (header.readUInt32BE(56) > 3) return false;
  return bytes % legalPageSize === 0;
}

/**
 * see docs/specs/architecture/store-authority.md — recreate the empty `-wal`
 * sidecar a read-only connection needs when SQLite's clean writer close
 * checkpointed and removed it (`wx` avoids clobbering a concurrent writer).
 */
function ensureJournalForRead(dbPath: string): void {
  if (existsSync(`${dbPath}-wal`)) return;
  if (!walShapedStoreFile(dbPath)) return;
  let journal: number;
  try {
    journal = openSync(`${dbPath}-wal`, "wx");
  } catch {
    // see docs/specs/architecture/store-authority.md — EEXIST means a writer created the journal first
    return;
  }
  closeSync(journal);
}

/** Whether the file's own header says WAL, read WITHOUT creating anything. */
export function walShapedStoreFile(dbPath: string): boolean {
  const header = Buffer.alloc(DATABASE_HEADER_BYTES);
  try {
    const source = openSync(dbPath, "r");
    try {
      const bytes = fstatSync(source).size;
      if (readSync(source, header, 0, header.length, 0) < header.length) return false;
      return isWalFormatDatabase(header, bytes);
    } finally {
      closeSync(source);
    }
  } catch {
    return false;
  }
}

/**
 * see docs/specs/architecture/store-authority.md — shared connection body
 * (pragma order, verification, busy mapping) for async open and sync probe.
 */
export function openConnection(
  dbPath: string,
  mode: "read" | "write",
  DatabaseSync: SqliteModule["DatabaseSync"],
  timeout = DEFAULT_BUSY_TIMEOUT_MS,
  options: StoreConnectOptions = {},
): StoreDb {
  // see https://nodejs.org/api/sqlite.html — node:sqlite rejects an explicit `undefined` options argument
  let db: StoreDb;
  try {
    assertAbsentOrRegularStoreFile(dbPath);
    if (mode === "read") ensureJournalForRead(dbPath);
    db =
      mode === "read"
        ? new DatabaseSync(dbPath, { readOnly: true })
        : new DatabaseSync(options.noCreate === true ? existingOnlyUri(dbPath) : dbPath);
  } catch (error) {
    if (mode === "read" && isRawCantOpen(error)) throw error;
    refuseOpenFailure(error, dbPath, timeout);
  }
  const fail = (message: string): never => {
    db.close();
    throw new StoreError("store.corrupt", `${message} (opening ${dbPath})`);
  };
  try {
    db.exec(`pragma busy_timeout=${timeout}`);
    if (mode === "read") {
      db.exec("pragma query_only=ON");
      if ((db.prepare("pragma query_only").get() as { query_only?: number } | undefined)?.query_only !== 1) {
        fail("query_only pragma did not hold");
      }
    } else {
      if (options.keepJournalMode !== true) {
        options.validateGeneration?.(db);
        const wal = db.prepare("pragma journal_mode=wal").get() as { journal_mode?: string } | undefined;
        if (wal?.journal_mode !== "wal") fail("WAL journal mode was not applied");
      }
      db.exec("pragma synchronous=FULL");
      if ((db.prepare("pragma synchronous").get() as { synchronous?: number } | undefined)?.synchronous !== 2) {
        fail("synchronous=FULL was not applied");
      }
    }
    db.exec("pragma foreign_keys=ON");
    if ((db.prepare("pragma foreign_keys").get() as { foreign_keys?: number } | undefined)?.foreign_keys !== 1) {
      fail("foreign_keys enforcement was not applied");
    }
  } catch (error) {
    try {
      db.close();
    } catch {
    }
    if (mode === "read" && isRawCantOpen(error)) throw error;
    refuseOpenFailure(error, dbPath, timeout);
  }
  return busyAware(db, dbPath, timeout);
}

export const SCHEMA_VERSION_TABLE_SQL =
  "create table schema_version(" +
  "version integer primary key," +
  "name text not null unique," +
  "checksum text not null," +
  "applied_at text not null)";

/** One append-only migration entry. */
export type Migration = {
  version: number;
  name: string;
  sql: string;
};

/** SHA-256 of the compiled migration SQL - what every applied row must match. */
export function migrationChecksum(migration: Migration): string {
  return createHash("sha256").update(migration.sql, "utf8").digest("hex");
}

// see packages/engine/src/kernel/contracts.ts — nowRfc3339 re-exported from kernel/contracts.ts

export type AppliedMigration = { version: number; name: string; checksum: string };

export type AppliedMigrationValidationOptions = Readonly<{
  db?: StoreDb;
  otherGenerationRecovery?: string;
  retention?: (db: StoreDb) => string | null;
}>;

const DEFAULT_OTHER_GENERATION_RECOVERY =
  "The store's schema generation is not upgraded in place; inspect the lane, preserve its bytes, then reinitialize through its supported route.";

/** Verify the applied set against a compiled migration ladder (contiguous from 1, known names/checksums). */
export function validateAppliedMigrations(
  applied: AppliedMigration[],
  migrations: readonly Migration[],
  options: AppliedMigrationValidationOptions = {},
): number {
  if (applied.length === 0) {
    throw new StoreError("store.corrupt", "The store database exists but no migrations are recorded");
  }
  const otherRecovery = options.otherGenerationRecovery ?? DEFAULT_OTHER_GENERATION_RECOVERY;
  let max = 0;
  for (let i = 0; i < applied.length; i++) {
    const row = applied[i]!;
    const compiled = migrations.find((m) => m.version === row.version);
    if (compiled && row.name !== compiled.name) {
      let highestApplied = 0;
      for (const candidate of applied) if (candidate.version > highestApplied) highestApplied = candidate.version;
      let supportedMax = 0;
      for (const migration of migrations) if (migration.version > supportedMax) supportedMax = migration.version;
      const retention = options.db === undefined || options.retention === undefined ? null : options.retention(options.db);
      const recoveryText = retention === null ? otherRecovery : `${otherRecovery} ${retention}`;
      throw new StoreError(
        "store.schema-unsupported",
        `The store records schema version ${row.version} as "${row.name}", but this build's version ${row.version} is ` +
          `"${compiled.name}". ${recoveryText} ` +
          `(highest applied ${highestApplied}, supported 1..${supportedMax}; nothing was modified.)`,
        {
          storeSchemaVersion: highestApplied,
          supportedSchemaMax: supportedMax,
          firstUnsupportedMigration: row.version,
          recordedName: row.name,
          compiledName: compiled.name,
          recovery: recoveryText,
        },
      );
    }
    if (!compiled) {
      let highestApplied = 0;
      for (const candidate of applied) if (candidate.version > highestApplied) highestApplied = candidate.version;
      let supportedMax = 0;
      for (const migration of migrations) if (migration.version > supportedMax) supportedMax = migration.version;
      const recovery = row.version > supportedMax ? "Upgrade the harness to read this store." : otherRecovery;
      const retention = options.db === undefined || options.retention === undefined ? null : options.retention(options.db);
      const recoveryText = retention === null ? recovery : `${recovery} ${retention}`;
      throw new StoreError(
        "store.schema-unsupported",
        `The store's highest applied schema version is ${highestApplied}, this build supports versions 1..${supportedMax}, ` +
          `and the first unsupported migration is ${row.version}. ${recoveryText} Nothing was modified.`,
        {
          storeSchemaVersion: highestApplied,
          supportedSchemaMax: supportedMax,
          firstUnsupportedMigration: row.version,
          recovery: recoveryText,
        },
      );
    }
    if (row.version !== i + 1) {
      throw new StoreError(
        "store.schema-drift",
        `Applied schema versions are not contiguous from 1 (found version ${row.version} at position ${i + 1}). ` +
          `The store is refused rather than migrated; nothing was modified.`,
      );
    }
    max = row.version;
  }
  return max;
}

/** Read applied migration rows. A missing table is only tolerable while
 * creating a fresh store; readers of an existing database treat it as
 * corruption. */
export function readAppliedMigrations(db: StoreDb, tolerateMissingTable: boolean): AppliedMigration[] {
  const present = db
    .prepare("select count(*) as n from sqlite_master where type='table' and name='schema_version'")
    .get() as { n?: number } | undefined;
  if (!present?.n) {
    if (tolerateMissingTable) return [];
    throw new StoreError("store.corrupt", "The store database has no schema_version table");
  }
  let rows: unknown;
  try {
    rows = db.prepare("select version, name, checksum from schema_version order by version").all();
  } catch (error) {
    throw new StoreError("store.corrupt", `schema_version is unreadable: ${(error as Error).message}`);
  }
  return (rows as Array<{ version: unknown; name: unknown; checksum: unknown }>).map((row) => {
    if (
      typeof row.version !== "number" ||
      !Number.isInteger(row.version) ||
      typeof row.name !== "string" ||
      typeof row.checksum !== "string"
    ) {
      throw new StoreError("store.corrupt", "schema_version contains a malformed row");
    }
    return { version: row.version, name: row.name, checksum: row.checksum };
  });
}

/**
 * Recovery for a store recorded at another generation. Execution has no upgrade path, and the only
 * usable publisher of a legacy combined store's collaboration rows is the published bridge release;
 * the refused file stays in place until that handoff is verified, then it is moved aside (never
 * deleted) so a plain init can start the active-only store.
 * see docs/migration-5.0.md - the schema-18 bridge section
 */
export function isOpenLevelFailure(error: unknown): boolean {
  const err = error as { errcode?: unknown; message?: string };
  if (err?.errcode === 14 || err?.errcode === 10) return true;
  return /unable to open database file|disk I\/O error/i.test(String(err?.message ?? ""));
}

/**
 * see docs/specs/architecture/store-authority.md — transient same-process
 * writer-close cleanup window (`errcode` 14 = SQLITE_CANTOPEN while the db
 * file still exists on Bun 1.4.0's GC-deferred sidecar removal).
 */
export function isRawCantOpen(error: unknown): boolean {
  return error !== null && typeof error === "object" && "errcode" in error && error.errcode === 14;
}

export function isTransientReadOpenFailure(error: unknown, dbPath: string): boolean {
  if (error instanceof StoreError) return false;
  if (!isRawCantOpen(error)) return false;
  return existsSync(dbPath);
}

/** Bounded retry budget for a read open that meets a same-process writer's
 * deferred cleanup. Only reached after a transient CANTOPEN, so a healthy
 * store pays nothing for it. This is a deliberate bounded workaround for the
 * Bun 1.4.0 `node:sqlite` collection-timed cleanup defect: it removes once the
 * runtime quiesces a closed handle's sidecars at close. */
export const READ_OPEN_ATTEMPTS = 5;
/** Delay before the next read-open attempt. The observed window closes on the
 * runtime's next collection, which the retry's own allocation and this yield
 * reach; the whole budget stays in the low tens of milliseconds. */
export const READ_OPEN_BACKOFF_MS = 5;
export function tableNamesOn(db: StoreDb): ReadonlySet<string> {
  const rows = db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name?: unknown }>;
  return new Set(rows.map((row) => String(row.name)));
}

/**
 * Remove only the staging files one initialization attempt created for itself.
 * The canonical store path is never in this list: a failed or interrupted
 * create cannot unlink the store another process may already have published or
 * be reading, and a stale staging file is inert scratch that no code reads.
 */
export function removeStagingFiles(stagingPath: string): void {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    try {
      unlinkSync(stagingPath + suffix);
    } catch {
    }
  }
}

/** The operating system's own classification of a failed step, preserved
 * verbatim so the operator diagnoses the filesystem, not a store. */
export function publicationCause(error: unknown): string {
  const causeCode =
    error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "";
  const message = error instanceof Error ? error.message : String(error);
  return causeCode === "" || message.includes(causeCode) ? message : `${causeCode}: ${message}`;
}

/**
 * see docs/specs/architecture/store-authority.md — refusal when creation fails
 * before publication (no canonical store exists or is called corrupt).
 */
export function publicationRefusal(step: string, error: unknown, dbPath: string): StoreError {
  const cause = publicationCause(error);
  return new StoreError(
    "store.publication-failed",
    `The fresh store could not be ${step}: ${cause}. NO store was published at ${dbPath} \u2014 the canonical path ` +
      `holds no store and nothing was written to it. Resolve the filesystem condition named above (permissions, ` +
      `space, hard-link support) and rerun the same command, or select a harness on a filesystem that supports ` +
      `atomic hard links with --harness.`,
    { path: dbPath, cause },
  );
}

/**
 * Make the canonical store's own DIRECTORY ENTRY durable. SQLite fsyncs the
 * bytes it writes, but the create-only hard link that PUBLISHES those bytes is
 * an application-created directory entry that no transaction makes durable:
 * until the containing directory is synchronized, a power loss can leave the
 * control root with no `store.db` at all - and, once the only other name for
 * that inode is gone, with no fallback name either. Atomicity is not
 * durability. The same primitive the repo's other durable writers use
 * (`execution-ledgers.ts` `fsyncDirectory`); nothing here is a new protocol.
 *
 * Where the platform refuses to open or synchronize a directory (Windows does,
 * for one), the operating system's own error is preserved and disclosed as the
 * failed barrier - never swallowed into a durable success claim.
 */
export function syncDirectoryEntry(dir: string): void {
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * see docs/specs/architecture/store-authority.md
 *
 * The supported continuation after a store was published but its handle or
 * directory entry could not be confirmed: hand the published ACTIVE store to
 * validation.
 */
