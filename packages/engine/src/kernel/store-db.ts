/**
 * see docs/adr/implemented/process/2026-11-12-unreadable-store-boundary.md —
 * issue-store runtime boundary, connection lifecycle and the checksum-verified
 * migration framework.
 *
 * Direct in-process `node:sqlite` on a runtime whose owning manifest declares
 * the Node floor in `engines.node` (the floor is read at runtime; `package.json`
 * owns it) - no child transport, daemon, `bun:sqlite`, driver dependency or
 * older-runtime fallback. Bun carries no floor: it is a development toolchain.
 *
 * SQLite is NEVER acquired at module import: `node:sqlite` is loaded lazily
 * inside the connection functions only, so importing this module (or the
 * engine index, or running `mstar --help`) neither loads the driver nor
 * touches the filesystem.
 */
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { closeSync, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readSync, statSync, unlinkSync } from "node:fs";
import type { Stats } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { compareVersions, readDeclaredNodeFloor, warnUncheckableNodeFloor } from "./core.js";

import {
  READ_OPEN_ATTEMPTS,
  READ_OPEN_BACKOFF_MS,
  SCHEMA_VERSION_TABLE_SQL,
  StoreError,
  assertAbsentOrRegularStoreFile,
  assertStoreRuntimeSupported,
  busyTimeoutMs,
  connect,
  detectStoreRuntime,
  isBusyError,
  isOpenLevelFailure,
  isRawCantOpen,
  isTransientReadOpenFailure,
  loadSqliteDriver,
  loadSqliteDriverSync,
  migrationChecksum,
  nowRfc3339,
  openConnection,
  publicationCause,
  publicationRefusal,
  readAppliedMigrations,
  refuseOpenFailure,
  removeStagingFiles,
  storeDbPath,
  syncDirectoryEntry,
  tableNamesOn,
  validateAppliedMigrations as validateMigrationLadder,
  walShapedStoreFile,
  type AppliedMigration,
  type ExecutionAuthorityState,
  type ExecutionMeta,
  type Migration,
  type StoreConnectOptions,
  type StoreContext,
  type StoreDb,
  type StoreErrorCode,
  type StoreRuntimeInfo,
} from "./sqlite-runtime.js";

export {
  READ_OPEN_ATTEMPTS,
  READ_OPEN_BACKOFF_MS,
  SCHEMA_VERSION_TABLE_SQL,
  StoreError,
  assertAbsentOrRegularStoreFile,
  assertStoreRuntimeSupported,
  busyTimeoutMs,
  compareVersions,
  connect,
  detectStoreRuntime,
  isBusyError,
  isTransientReadOpenFailure,
  migrationChecksum,
  nowRfc3339,
  publicationCause,
  readAppliedMigrations,
  removeStagingFiles,
  storeDbPath,
  syncDirectoryEntry,
  tableNamesOn,
  walShapedStoreFile,
  type AppliedMigration,
  type ExecutionAuthorityState,
  type ExecutionMeta,
  type Migration,
  type StoreConnectOptions,
  type StoreContext,
  type StoreDb,
  type StoreErrorCode,
  type StoreRuntimeInfo,
};

/**
 * see docs/specs/architecture/store-authority.md
 *
 * A write open of an EXISTING store verifies the recorded generation on the
 * same connection BEFORE enabling WAL: `journal_mode=wal` is a persistent file
 * change, so an earlier-generation image must be refused while its bytes are
 * still untouched. A file with no `schema_version` table or no applied rows is a
 * store being created, not a generation to refuse, so initialization keeps its
 * current order.
 */
function assertRecordedGenerationBeforeWal(db: StoreDb): void {
  const present = db
    .prepare("select count(*) as n from sqlite_master where type='table' and name='schema_version'")
    .get() as { n?: number } | undefined;
  if (!present?.n) return;
  const applied = readAppliedMigrations(db, true);
  if (applied.length === 0) return;
  validateAppliedMigrations(applied, MIGRATIONS, db);
}

/**
 * The one fresh execution schema (version 1). Execution state is disposable:
 * an existing execution store from an earlier generation is refused as
 * unsupported rather than upgraded, so this DDL carries the current shape
 * directly instead of replaying the historical ladder.
 *
 * It creates only the active execution authority, its current inputs and
 * in-flight operation receipts, the derived `projection_*` tables and the host
 * state the runtime requires, including the surviving composite kinds
 * (`residual-add`, `residual-close`, `issue-move`).
 * Collaboration domains (issues, milestones, projects, sync and the cutover
 * fence) live in the collaboration lane and are never created here; a prepared
 * plan freezes its inputs in `execution_inputs.input_pin_json`.
 */
export const EXECUTION_BASE_SCHEMA_SQL = `
create table store_meta(
  id integer primary key check (id = 1),
  store_id text not null,
  authority_state text not null check (authority_state in ('staged','active')),
  authority_epoch integer not null,
  revision integer not null,
  created_at text not null,
  activated_at text
);
create table projection_meta(
  id integer primary key check (id = 1),
  generation integer,
  format_version integer not null check (format_version >= 1),
  source_set_hash text,
  built_at text,
  checked_at text not null,
  freshness text not null check (freshness in ('current','stale','unavailable')),
  last_error_json text
);
create table projection_sources(
  generation integer not null,
  source_key text not null,
  kind text not null check (kind in ('root','workflow','compass')),
  root_kind text not null check (root_kind in ('repository','harness','plans','iterations','specs','knowledge')),
  relative_path text not null,
  sha256 text,
  state text not null check (state in ('ok','missing','invalid','inaccessible')),
  diagnostic text,
  primary key (generation, source_key)
);
create table projection_workflows(
  generation integer not null,
  id text not null,
  type text not null check (type in ('plan','iteration')),
  status text not null,
  phase text,
  started_at text,
  ended_at text,
  updated_at text,
  branch_base text,
  branch_source text,
  branch_integration text,
  branch_target text,
  active_registration integer not null check (active_registration in (0,1)),
  primary key (generation, id)
);
create table projection_plans(
  generation integer not null,
  workflow_id text not null,
  plan_id text not null,
  status text,
  progress text,
  phase text,
  done_at text,
  input_pin_commit text,
  primary key (generation, workflow_id, plan_id)
);
create table projection_leases(
  generation integer not null,
  workflow_id text not null,
  plan_id text not null,
  kind text not null check (kind in ('execution','integration-merge')),
  holder text,
  worktree_path text,
  expires_at text,
  primary key (generation, workflow_id, plan_id, kind)
);
create table projection_compasses(
  generation integer not null,
  iteration_id text not null,
  summary text,
  milestones_json text not null,
  started_at text,
  ended_at text,
  status text,
  plans_json text not null default '[]',
  primary key (generation, iteration_id)
);
create table execution_meta(
  id integer primary key check (id = 1),
  protocol_version integer not null check (protocol_version = 1),
  authority_state text not null check (authority_state in ('staged','active')),
  revision integer not null check (revision > 0),
  root_updated_at text not null,
  manifest_id text,
  activated_at text
);
create table execution_workflows(
  workflow_id text primary key,
  revision integer not null check (revision > 0),
  creator_session_id text,
  state_json text not null,
  created_at text not null,
  updated_at text not null
);
create table execution_registry(
  workflow_id text primary key references execution_workflows(workflow_id),
  entry_json text not null
);
create table execution_plans(
  workflow_id text not null references execution_workflows(workflow_id),
  plan_id text not null,
  revision integer not null check (revision > 0),
  ordinal integer not null check (ordinal >= 0),
  state_json text not null,
  coordination_json text not null,
  primary key (workflow_id, plan_id),
  unique (workflow_id, ordinal)
);
create table execution_sessions(
  workflow_id text not null references execution_workflows(workflow_id),
  role text not null check (role = 'coordinator'),
  session_id text not null,
  epoch integer not null check (epoch > 0),
  revision integer not null check (revision > 0),
  state text not null check (state in ('active','suspended','revoked')),
  bound_at text not null,
  primary key (workflow_id, role, session_id)
);
create unique index execution_sessions_active_coordinator
  on execution_sessions(workflow_id) where role = 'coordinator' and state = 'active';
create table execution_integration_leases(
  workflow_id text primary key references execution_workflows(workflow_id),
  revision integer not null check (revision > 0),
  owner_epoch integer not null check (owner_epoch > 0),
  lease_json text not null
);
create table execution_inputs(
  workflow_id text not null,
  plan_id text not null,
  revision integer not null check (revision > 0),
  input_json text not null,
  input_hash text not null,
  input_pin_json text,
  primary key (workflow_id, plan_id),
  foreign key (workflow_id, plan_id) references execution_plans(workflow_id, plan_id)
);
create table execution_operations(
  epoch integer not null check (epoch > 0),
  operation_id text not null,
  request_hash text not null,
  store_id text not null,
  workflow_id text not null,
  plan_id text,
  result_json text not null,
  committed_at text not null,
  primary key (epoch, operation_id)
);
create table dsh_ledger_events(
  seq_rowid integer primary key autoincrement,
  workflow_id text not null,
  event_id text,
  event_json text not null,
  recorded_at text not null
);
create index dsh_ledger_events_workflow on dsh_ledger_events(workflow_id, seq_rowid);
create table dsh_accepted_identities(
  workflow_id text not null,
  event_id text not null,
  digest text not null,
  accepted_at text not null,
  primary key(workflow_id, event_id)
);
create table dsh_scan_bounds(
  workflow_id text not null,
  session_id text not null,
  next integer not null,
  stream text,
  primary key(workflow_id, session_id)
);
create table dsh_session_bindings(
  session_id text not null,
  cwd text not null,
  selected_workflow_id text,
  execution_binding text,
  excluded_before_seq integer not null default 0,
  updated_at text not null,
  primary key(session_id, cwd)
);
create table dsh_status_emissions(
  session_id text not null,
  cwd text not null,
  turn integer not null,
  emitted_at text not null,
  payload_json text not null,
  primary key(session_id, cwd)
);
create table execution_collaboration_intents(
  execution_store_id text not null,
  execution_epoch integer not null check (execution_epoch > 0),
  operation_id text not null,
  kind text not null check (kind in ('residual-add','residual-close','issue-move')),
  request_hash text not null,
  workflow_id text,
  plan_id text,
  actor text not null,
  expected_token text not null,
  reserved_revision integer not null check (reserved_revision > 0),
  target_json text not null,
  frozen_payload text not null,
  phase text not null check (phase in ('prepared','declined','confirmed')),
  receipt_json text,
  cause_code text,
  cause_message text,
  cause_details_json text,
  created_at text not null,
  updated_at text not null,
  primary key (execution_store_id, execution_epoch, operation_id)
);
create unique index execution_collaboration_intents_pending_plan
  on execution_collaboration_intents(execution_epoch, workflow_id, plan_id)
  where phase = 'prepared' and plan_id is not null;
insert into store_meta(id, store_id, authority_state, authority_epoch, revision, created_at)
values (
  1,
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' ||
       substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))),
  'staged',
  1,
  0,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);
insert into execution_meta(id, protocol_version, authority_state, revision, root_updated_at)
values (1, 1, 'staged', 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
insert into projection_meta(id, generation, format_version, source_set_hash, built_at, checked_at, freshness, last_error_json)
values (1, null, 1, null, null, strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'unavailable', null);
`;

/** One execution reservation row as the dispatch fence's synchronous read sees it. */
export type ExecutionReservationRow = Readonly<{
  operation_id: string;
  kind: string;
  phase: string;
  frozen_payload: string;
  cause_code: string | null;
  cause_message: string | null;
  cause_details_json: string | null;
}>;

/**
 * The reservations of one store epoch, read synchronously through the cached
 * probe connection so a lane-held dispatch can prove its owning reservation
 * without opening a second async store. A checkout with no execution store
 * holds none.
 */
export function readExecutionReservationRowsSync(
  context: StoreContext,
  storeId: string,
  epoch: number,
): ExecutionReservationRow[] {
  const dbPath = storeDbPath(context);
  if (!existsSync(dbPath)) return [];
  assertAbsentOrRegularStoreFile(dbPath);
  const db = probeConnectionFor(dbPath);
  if (db === null) return [];
  if (!tableNamesOn(db).has("execution_collaboration_intents")) return [];
  return db
    .prepare(
      "select operation_id, kind, phase, frozen_payload, cause_code, cause_message, cause_details_json " +
        "from execution_collaboration_intents where execution_store_id = ? and execution_epoch = ? order by operation_id",
    )
    .all(storeId, epoch) as ExecutionReservationRow[];
}

/** Ordered immutable migrations. Never mutate an applied entry - append only. */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: "execution-base-active-only", sql: EXECUTION_BASE_SCHEMA_SQL },
];

/**
 * The authority tables the single base schema always creates. Backup
 * verification treats these as REQUIRED: a SQLite-consistent image that lacks
 * one of them is not a recovery point, because restoring it would delete live
 * rows of a table it cannot restore (for example a prepared composite
 * reservation).
 */
export const BASE_AUTHORITY_TABLE_NAMES = [
  "store_meta",
  "execution_meta",
  "execution_workflows",
  "execution_registry",
  "execution_plans",
  "execution_sessions",
  "execution_integration_leases",
  "execution_inputs",
  "execution_operations",
  "execution_collaboration_intents",
  "dsh_ledger_events",
  "dsh_accepted_identities",
  "dsh_scan_bounds",
  "dsh_session_bindings",
  "dsh_status_emissions",
] as const;

/** The required authority tables missing from this connection, in listing order. */
export function missingBaseAuthorityTables(db: StoreDb): string[] {
  const present = tableNamesOn(db);
  return BASE_AUTHORITY_TABLE_NAMES.filter((name) => !present.has(name));
}

const EXECUTION_TABLE_NAMES = [
  "execution_meta",
  "execution_workflows",
  "execution_registry",
  "execution_plans",
  "execution_sessions",
  "execution_integration_leases",
  "execution_inputs",
  "execution_operations",
] as const;

/**
 * Whether a table belongs to the disposable execution domain. Execution rows are outside the
 * collaboration projection and its digest, so a violation confined to these tables never
 * invalidates a reviewed cutover manifest.
 */
export function isDisposableExecutionTable(table: string): boolean {
  return (EXECUTION_TABLE_NAMES as readonly string[]).includes(table);
}

/** SHA-256 of the compiled migration SQL - what every applied row must match. */

/**
 * Recovery for a store recorded at another generation. Execution has no upgrade path, and the only
 * usable publisher of a legacy combined store's collaboration rows is the published bridge release;
 * the refused file stays in place until that handoff is verified, then it is moved aside (never
 * deleted) so a plain init can start the active-only store.
 * see docs/migration-5.0.md - the schema-18 bridge section
 */
const OTHER_GENERATION_RECOVERY =
  "Execution schema is disposable and the catalog was removed, so this generation is not upgraded in place. " +
  "When it still holds collaboration rows, publish them through the published 5.1.0 bridge as the schema-18 " +
  "bridge section of docs/migration-5.0.md describes, and verify the activated manifest. Then move this store.db " +
  "and its -wal/-shm sidecars aside without deleting them, and initialize the fresh execution store with " +
  "mstar store init --harness <abs>.";

/**
 * see docs/specs/architecture/store-authority.md — what removing a refused store file would destroy, or `null`
 * when a refusal has nothing to add. Held collaboration rows are the only copy of that state, so the file may go
 * only after the release that wrote the store publishes them; a failed inspection is disclosed instead of read
 * as "no rows".
 */
function retentionPrecondition(db: StoreDb | undefined): string | null {
  if (db === undefined) return null;
  let held: string[];
  try {
    held = heldCollaborationTables(db);
  } catch {
    return (
      "This store's collaboration rows could not be inspected: preserve this file and its -wal/-shm sidecars, " +
      "publish its collaboration rows through the published 5.1.0 bridge and verify that handoff before moving " +
      "them aside."
    );
  }
  if (held.length === 0) return null;
  return (
    `This store still holds the collaboration rows ${held.join(", ")}, and the issues, milestones and projects they ` +
    `record exist only in this file: that handoff must be verified against the activated manifest before this file ` +
    `and its -wal/-shm sidecars are moved aside.`
  );
}

/**
 * Verify the applied set against the compiled migrations: contiguous version
 * ids from 1, nothing unknown or newer, and the recorded name of every applied
 * row equal to this build's migration of that version. Execution is disposable
 * and its schema was reset in place, so a version id alone cannot tell this
 * build's base schema from an earlier generation that used the same id; the
 * recorded name is the discriminator that refuses an old store as
 * `store.schema-unsupported` instead of reading it as current. Refuses before
 * any mutation (contract §2: unknown/newer/other generation →
 * schema-unsupported, version gap → schema-drift, malformed → corrupt).
 *
 * `db` is the connection the applied set was read from. A refusal uses it to
 * state what removing the refused file would destroy: collaboration rows this
 * store still holds exist only there until the release that wrote it publishes
 * them. Without a connection the refusal makes no claim either way.
 */
export function validateAppliedMigrations(
  applied: AppliedMigration[],
  migrations: readonly Migration[] = MIGRATIONS,
  db?: StoreDb,
): number {
  return validateMigrationLadder(applied, migrations, {
    otherGenerationRecovery: OTHER_GENERATION_RECOVERY,
    ...(db === undefined ? {} : { db, retention: retentionPrecondition }),
  });
}

function applyPendingMigrations(
  db: StoreDb,
  options: {
    alreadyInTransaction?: boolean;
    now?: () => string; busyTimeoutMs?: number;
    /** Migration set to apply; production always uses the compiled MIGRATIONS. see packages/engine/src/kernel/store-db.ts (initializeStoreFixtureWithSchema) */
    migrations?: readonly Migration[];
  } = {},
): number {
  const own = !options.alreadyInTransaction;
  const migrations = options.migrations ?? MIGRATIONS;
  if (own) db.exec("begin immediate");
  try {
    const prior = readAppliedMigrations(db, true);
    const priorMax = prior.length === 0 ? 0 : validateAppliedMigrations(prior, migrations, db);
    const pending = migrations.filter((m) => m.version > priorMax);
    if (prior.length === 0) db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of pending) {
      db.exec(migration.sql);
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        migration.version,
        migration.name,
        migrationChecksum(migration),
        options.now?.() ?? nowRfc3339(),
      );
    }
    const finalMax = validateAppliedMigrations(readAppliedMigrations(db, false), migrations, db);
    if (own) db.exec("commit");
    return finalMax;
  } catch (error) {
    if (own) {
      try {
        db.exec("rollback");
      } catch {
      }
    }
    if (error instanceof StoreError) throw error;
    if (isBusyError(error)) {
      throw new StoreError(
        "store.busy",
        `Another writer held the store past the bounded wait (${busyTimeoutMs(options.busyTimeoutMs)}ms); the schema ` +
          `batch was rolled back and nothing was committed. Retry when the competing writer is done.`,
      );
    }
    throw new StoreError("store.corrupt", `Schema application failed and rolled back: ${(error as Error).message}`);
  }
}

type StoreMeta = {
  storeId: string;
  authorityState: "staged" | "active";
  epoch: number;
  revision: number;
};

/** The `store_meta` singleton as stored: raw columns plus whether the row exists. */
export type StoreAuthorityRead = {
  authorityState: unknown;
  revision: unknown;
  storeId: unknown;
  epoch: unknown;
  missing: boolean;
};

/**
 * One read of the `store_meta` singleton's authority columns. It never throws
 * and never checks a domain rule: every caller keeps its own refusal type, code
 * and message, and its own decision whether to throw or return.
 */
export function readStoreAuthority(db: StoreDb): StoreAuthorityRead {
  const row = db
    .prepare("select store_id, authority_state, authority_epoch, revision from store_meta where id = 1")
    .get() as
    | {
        store_id?: unknown;
        authority_state?: unknown;
        authority_epoch?: unknown;
        revision?: unknown;
      }
    | undefined;
  return {
    authorityState: row?.authority_state,
    revision: row?.revision,
    storeId: row?.store_id,
    epoch: row?.authority_epoch,
    missing: row === undefined,
  };
}

/**
 * A completed collaboration cutover, as the combined store records it: the
 * exact manifest it was fenced for, the source generation that was extracted,
 * the target stamp it was published to and the retained verified recovery
 * point. The row's presence is the difference between "this store never held
 * collaboration rows" and "the collaboration rows moved out of this store".
 */
export type CollaborationFence = Readonly<{
  manifestId: string;
  manifestDigest: string;
  sourceStoreId: string;
  sourceEpoch: number;
  sourceSchemaVersion: number;
  sourceRevision: number;
  targetStoreId: string;
  targetEpoch: number;
  backupPath: string;
  fencedAt: string;
}>;

const COLLABORATION_HELD_TABLES: readonly string[] = [
  "issues",
  "occurrences",
  "relations",
  "provenance",
  "issue_transitions",
  "issue_project_moves",
  "issue_sync_state",
  "sync_cursor",
  "sync_runs",
  "project_bindings",
  "project_milestones",
];

/**
 * Every collaboration table this store still holds rows for, in listing order.
 * `onHeld` reports each table the moment its row count proves it is held, so a
 * caller's inspection cannot lose an observation it already made when a later
 * count in the same pass throws.
 */
export function heldCollaborationTables(db: StoreDb, onHeld?: (table: string) => void): string[] {
  return heldTablesAmong(db, COLLABORATION_HELD_TABLES, onHeld);
}

/** Every collaboration-owned table (authority AND journal) this store still holds rows for. */
export function heldCollaborationSourceTables(db: StoreDb): string[] {
  return heldTablesAmong(db, COLLABORATION_HELD_TABLES);
}

function heldTablesAmong(
  db: StoreDb,
  tablesWanted: readonly string[],
  onHeld?: (table: string) => void,
): string[] {
  const tables = tableNamesOn(db);
  const held: string[] = [];
  for (const table of tablesWanted) {
    if (!tables.has(table)) continue;
    const row = db.prepare(`select count(*) as n from ${table}`).get();
    if (row !== null && typeof row === "object" && "n" in row && typeof row.n === "number" && row.n > 0) {
      held.push(table);
      onHeld?.(table);
    }
  }
  if (tables.has("issue_counter")) {
    const allocator = db.prepare("select next_value from issue_counter where id = 1").get();
    if (
      allocator !== null &&
      typeof allocator === "object" &&
      "next_value" in allocator &&
      typeof allocator.next_value === "number" &&
      allocator.next_value > 1
    ) {
      held.push("issue_counter");
      onHeld?.("issue_counter");
    }
  }
  return held;
}

/**
 * Read the fence ledger of an existing store: `null` when the file never held a
 * cutover (including a store migrated only to an earlier schema, which has no
 * ledger table at all), the one recorded fence otherwise. A ledger row that
 * cannot be read as the declared shape is corrupt evidence, never an absent
 * fence: a caller must not treat a damaged fence as permission to write.
 */
export function readCollaborationFence(db: StoreDb): CollaborationFence | null {
  const present = db
    .prepare("select count(*) as n from sqlite_master where type='table' and name='collaboration_cutover'")
    .get() as { n?: number } | undefined;
  if (!present?.n) return null;
  const row = db
    .prepare(
      "select manifest_id, manifest_digest, source_store_id, source_epoch, source_schema_version, " +
        "source_revision, target_store_id, target_epoch, backup_path, fenced_at " +
        "from collaboration_cutover where id = 1",
    )
    .get() as Record<string, unknown> | undefined;
  if (row === undefined) return null;
  const text = (value: unknown): value is string => typeof value === "string" && value !== "";
  const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);
  if (
    !text(row.manifest_id) ||
    !text(row.manifest_digest) ||
    !text(row.source_store_id) ||
    !count(row.source_epoch) ||
    !count(row.source_schema_version) ||
    !count(row.source_revision) ||
    !text(row.target_store_id) ||
    !count(row.target_epoch) ||
    !text(row.backup_path) ||
    !text(row.fenced_at)
  ) {
    throw new StoreError(
      "store.corrupt",
      "collaboration_cutover holds a malformed fence record; the cutover evidence cannot be verified. Nothing was " +
        "modified; recover the store from its verified pre-fence backup.",
    );
  }
  return {
    manifestId: row.manifest_id,
    manifestDigest: row.manifest_digest,
    sourceStoreId: row.source_store_id,
    sourceEpoch: row.source_epoch,
    sourceSchemaVersion: row.source_schema_version,
    sourceRevision: row.source_revision,
    targetStoreId: row.target_store_id,
    targetEpoch: row.target_epoch,
    backupPath: row.backup_path,
    fencedAt: row.fenced_at,
  };
}

function readStoreMeta(db: StoreDb): StoreMeta {
  const row = db
    .prepare(
      "select store_id, authority_state, authority_epoch, revision from store_meta where id = 1",
    )
    .get() as
    | {
        store_id?: unknown;
        authority_state?: unknown;
        authority_epoch?: unknown;
        revision?: unknown;
      }
    | undefined;
  if (
    !row ||
    typeof row.store_id !== "string" ||
    (row.authority_state !== "staged" && row.authority_state !== "active") ||
    typeof row.authority_epoch !== "number" ||
    typeof row.revision !== "number"
  ) {
    throw new StoreError("store.corrupt", "store_meta is missing or malformed; the store identity cannot be verified");
  }
  return {
    storeId: row.store_id,
    authorityState: row.authority_state,
    epoch: row.authority_epoch,
    revision: row.revision,
  };
}

// see packages/engine/src/kernel/contracts.ts — StoreContext, ExecutionAuthorityState, ExecutionMeta re-exported from kernel/contracts.ts

function presentExecutionTables(db: StoreDb): string[] {
  const placeholders = EXECUTION_TABLE_NAMES.map(() => "?").join(", ");
  const rows = db
    .prepare(`select name from sqlite_master where type = 'table' and name in (${placeholders})`)
    .all(...EXECUTION_TABLE_NAMES) as Array<{ name?: unknown }>;
  return rows.map((row) => row.name).filter((name): name is string => typeof name === "string");
}

function readExecutionMeta(db: StoreDb): ExecutionMeta {
  const present = presentExecutionTables(db);
  const missing = EXECUTION_TABLE_NAMES.filter((name) => !present.includes(name));
  if (missing.length > 0) {
    throw new StoreError(
      "store.schema-drift",
      `The execution schema is incomplete: missing ${missing.join(", ")}. ` +
        `The store is refused rather than repaired; nothing was modified.`,
    );
  }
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
    throw new StoreError(
      "store.corrupt",
      "execution_meta is missing or malformed; the execution authority state cannot be verified",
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

/**
 * see docs/adr/implemented/process/2026-11-12-unreadable-store-boundary.md —
 * execution authority probe outcome (`absent` / `not-active` / `unreadable`,
 * distinct from thrown `store.corrupt` / `store.schema-*` content verdicts).
 */
type ExecutionAuthorityProbe =
  | { kind: "active"; dbPath: string }
  | { kind: "absent"; dbPath: string }
  | { kind: "not-active"; dbPath: string; state: ExecutionAuthorityState }
  | { kind: "unreadable"; dbPath: string; error: unknown };

type ProbeConnection = { dbPath: string; dev: number; ino: number; db: StoreDb };

let probeConnection: ProbeConnection | null = null;

function dropProbeConnection(): void {
  const current = probeConnection;
  probeConnection = null;
  if (current === null) return;
  try {
    current.db.close();
  } catch {
  }
}

/**
 * see docs/specs/architecture/store-authority.md — reuse the probe's
 * read-only connection while `dev`/`ino` match (`node:sqlite` holds one fd per
 * connection until GC on Bun 1.4.0); authority state is re-read on every call.
 */
function probeConnectionFor(dbPath: string): StoreDb | null {
  let dev: number;
  let ino: number;
  try {
    const stats = statSync(dbPath);
    dev = stats.dev;
    ino = stats.ino;
  } catch {
    dropProbeConnection();
    return null;
  }
  const cached = probeConnection;
  if (cached !== null && cached.dbPath === dbPath && cached.dev === dev && cached.ino === ino) return cached.db;
  dropProbeConnection();
  const db = openConnection(dbPath, "read", loadSqliteDriverSync().DatabaseSync);
  probeConnection = { dbPath, dev, ino, db };
  return db;
}


/**
 * see docs/adr/implemented/process/2026-11-12-unreadable-store-boundary.md —
 * synchronous authority probe sharing `openStore` runtime, migration and
 * metadata checks without following symlinks.
 */
function probeExecutionAuthority(dbPath: string): ExecutionAuthorityProbe {
  assertAbsentOrRegularStoreFile(dbPath);
  if (!existsSync(dbPath)) {
    dropProbeConnection();
    return { kind: "absent", dbPath };
  }
  assertStoreRuntimeSupported();
  let db: StoreDb | null;
  try {
    db = probeConnectionFor(dbPath);
  } catch (error) {
    dropProbeConnection();
    if (isOpenLevelFailure(error) || isBusyError(error)) return { kind: "unreadable", dbPath, error };
    return refuseOpenFailure(error, dbPath);
  }
  if (db === null) return { kind: "absent", dbPath };
  try {
    validateAppliedMigrations(readAppliedMigrations(db, false), MIGRATIONS, db);
    readStoreMeta(db);
    const state = readExecutionMeta(db).authorityState;
    return state === "active" ? { kind: "active", dbPath } : { kind: "not-active", dbPath, state };
  } catch (error) {
    dropProbeConnection();
    if (isOpenLevelFailure(error) || isBusyError(error)) return { kind: "unreadable", dbPath, error };
    return refuseOpenFailure(error, dbPath);
  }
}

function executionStoreRecovery(context: StoreContext, staged: boolean): string {
  if (!staged) {
    return 'Run "mstar harness init" then "mstar store init" to create the active execution authority; work items are recovered from Git and collaboration.';
  }
  return (
    `A staged execution store comes from a retired legacy-input discard: finish or abandon that discard on the 5.x release line ` +
    `described in docs/migration-6.0.md, move ${JSON.stringify(storeDbPath(context))} and its -wal/-shm sidecars aside, ` +
    `then run "mstar harness init" and "mstar store init".`
  );
}

/**
 * Execute a synchronous read-only callback against the current execution
 * authority. This is the guard used immediately before file-native commits:
 * it reuses the probe's inode-stable read connection and never opens a second
 * asynchronous driver path.
 */
export function withExecutionReadGuard<T>(
  context: StoreContext,
  body: (db: StoreDb, authority: { storeId: string; epoch: number }) => T,
): T {
  const probe = probeExecutionAuthority(storeDbPath(context));
  if (probe.kind === "absent") {
    throw new StoreError(
      "store.not-initialized",
      'No execution store exists. Run "mstar harness init" then "mstar store init" to create the active execution authority ' +
        "(for file-era inputs, use the published 5.x release line bridge described in docs/migration-6.0.md first); nothing was written.",
    );
  }
  if (probe.kind === "unreadable") refuseOpenFailure(probe.error, probe.dbPath);
  if (probe.kind !== "active") {
    const recovery = executionStoreRecovery(context, probe.state === "staged");
    throw new StoreError("store.not-active", `The execution authority is ${probe.state}. ${recovery}`, {
      recovery,
    });
  }
  const db = probeConnectionFor(probe.dbPath);
  if (db === null) {
    throw new StoreError("store.not-initialized", "The execution store disappeared before the read-only assertion.");
  }
  const store = db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as
    | { store_id?: unknown; authority_epoch?: unknown }
    | undefined;
  const execution = db.prepare("select authority_state from execution_meta where id = 1").get() as
    | { authority_state?: unknown }
    | undefined;
  if (
    store === undefined ||
    typeof store.store_id !== "string" ||
    typeof store.authority_epoch !== "number" ||
    execution?.authority_state !== "active"
  ) {
    throw new StoreError("store.corrupt", "The active execution authority metadata is missing or malformed.");
  }
  return body(db, { storeId: store.store_id, epoch: store.authority_epoch });
}
const dshTransactions = new Set<string>();
export type DshSelectedGeneration = { storeId: string; epoch: number };
export type DshWriteTransaction = { db: StoreDb; storeId: string; epoch: number; markChanged(): void };

/** Engine-private synchronous transaction used only by typed host-state verbs. */
export function withDshWriteTransaction<T>(
  context: StoreContext,
  body: (tx: DshWriteTransaction) => T,
  selectedGeneration?: DshSelectedGeneration,
): T {
  const dbPath = storeDbPath(context);
  if (dshTransactions.has(dbPath)) {
    throw new StoreError("store.corrupt", "A nested host-state transaction is not permitted.");
  }
  assertStoreRuntimeSupported();
  assertAbsentOrRegularStoreFile(dbPath);
  if (!existsSync(dbPath)) {
    throw new StoreError(
      "store.not-initialized",
      `No execution store exists at ${dbPath}. Run "mstar harness init" then "mstar store init" to create the active ` +
        "execution authority (for file-era inputs, use the published 5.x release line bridge described in docs/migration-6.0.md first); nothing was written.",
    );
  }
  dshTransactions.add(dbPath);
  let db: StoreDb | undefined;
  try {
    db = openConnection(dbPath, "write", loadSqliteDriverSync().DatabaseSync, undefined, {
      validateGeneration: assertRecordedGenerationBeforeWal,
    });
    validateAppliedMigrations(readAppliedMigrations(db, false), MIGRATIONS, db);
    const initial = readStoreMeta(db);
    const execution = readExecutionMeta(db);
    if (execution.authorityState !== "active") {
      const recovery = executionStoreRecovery(context, execution.authorityState === "staged");
      throw new StoreError(
        "store.not-active",
        `The execution authority is ${execution.authorityState}. ${recovery} Nothing was written.`,
        { recovery },
      );
    }
    db.exec("begin immediate");
    try {
      validateAppliedMigrations(readAppliedMigrations(db, false), MIGRATIONS, db);
      const current = readStoreMeta(db);
      const currentExecution = readExecutionMeta(db);
      if (currentExecution.authorityState !== "active") {
        const recovery = executionStoreRecovery(context, currentExecution.authorityState === "staged");
        throw new StoreError(
          "store.not-active",
          `The execution authority is ${currentExecution.authorityState}. ${recovery} Nothing was written.`,
          { recovery },
        );
      }
      if (
        current.storeId !== initial.storeId ||
        current.epoch !== initial.epoch ||
        (selectedGeneration !== undefined &&
          (current.storeId !== selectedGeneration.storeId || current.epoch !== selectedGeneration.epoch))
      ) {
        throw new StoreError("store.stale-epoch", "The selected store identity or epoch changed; resolve the current authority and retry.");
      }
      let changed = false;
      const result = body({ db, storeId: current.storeId, epoch: current.epoch, markChanged: () => { changed = true; } });
      if (typeof (result as { then?: unknown } | null)?.then === "function") {
        throw new StoreError("store.corrupt", "A host-state transaction body must be synchronous.");
      }
      if (changed) db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
      db.exec("commit");
      return result;
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error;
    }
  } finally {
    try {
      db?.close();
    } finally {
      dshTransactions.delete(dbPath);
    }
  }
}

/** Open store handle with its verified execution authority metadata. */
export type StoreHandle = {
  db: StoreDb;
  storeId: string;
  epoch: number;
  schemaVersion: number;
  execution: ExecutionMeta;
  close(): void;
};

/**
 * Open an existing store for reading or writing. Creates no store: a missing
 * database is a `store.not-initialized` refusal - and "missing" is decided on
 * the final path without following a link, so a dangling symlink or any other
 * non-regular file is an existing-but-unreadable store and refuses
 * `store.corrupt` instead, never answering as an absent store. The final path
 * must also be a regular file at the store's own canonical path - a link target
 * outside the resolved control root is never followed. Readers open with the
 * read-only option plus `query_only=ON`; a WAL store whose journal SQLite's own
 * clean close removed gets that empty `-wal` back beside it before the open
 * (`ensureJournalForRead`), because a read-only connection cannot create the
 * journal it needs to read a WAL database. The schema and store identity are
 * verified on every request; drift/newer/corrupt refuses before mutation.
 *
 * A READ open is retried on a bounded budget when the store file itself still
 * exists and the raw driver error carries SQLITE_CANTOPEN (`errcode` 14), the
 * transient shape a same-process writer-close window produces
 * (`isTransientReadOpenFailure`). Each attempt re-runs the existing journal
 * preparation and the whole content verification, so a settled store converges
 * and nothing else changes: a persistent failure still refuses with the same
 * code and message the single-shot open produced.
 */
export async function openStore(
  context: StoreContext,
  mode: "read" | "write",
  options: { busyTimeoutMs?: number } = {},
): Promise<StoreHandle> {
  assertStoreRuntimeSupported();
  const dbPath = storeDbPath(context);
  const timeout = busyTimeoutMs(options.busyTimeoutMs);
  assertAbsentOrRegularStoreFile(dbPath);
  if (!existsSync(dbPath)) {
    throw new StoreError(
      "store.not-initialized",
      `No execution store exists at ${dbPath}, and the pre-activation file route is retired. For a genuinely ` +
        `empty workspace, run "mstar harness init" then "mstar store init" to create the active execution store; ` +
        "a workspace holding historical file-era inputs uses the 5.x release line bridge described in " +
        "docs/migration-6.0.md first. Nothing was created.",
    );
  }
  const attempts = mode === "read" ? READ_OPEN_ATTEMPTS : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      return await openStoreOnce(dbPath, mode, timeout);
    } catch (error) {
      if (attempt >= attempts || !isTransientReadOpenFailure(error, dbPath)) {
        refuseOpenFailure(error, dbPath, timeout);
      }
      await sleep(READ_OPEN_BACKOFF_MS);
    }
  }
}

/**
 * see docs/specs/architecture/store-authority.md — one open attempt: connect,
 * verify schema and store identity; raw read CANTOPEN errors rethrow for retry.
 */
async function openStoreOnce(dbPath: string, mode: "read" | "write", timeout: number): Promise<StoreHandle> {
  let db: StoreDb;
  try {
    db = await connect(dbPath, mode, timeout, { validateGeneration: assertRecordedGenerationBeforeWal });
  } catch (error) {
    if (mode === "read" && isRawCantOpen(error)) throw error;
    refuseOpenFailure(error, dbPath, timeout);
  }
  try {
    const schemaVersion = validateAppliedMigrations(readAppliedMigrations(db, false), MIGRATIONS, db);
    const meta = readStoreMeta(db);
    return {
      db,
      storeId: meta.storeId,
      epoch: meta.epoch,
      schemaVersion,
      execution: readExecutionMeta(db),
      close(): void {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * see docs/specs/architecture/store-authority.md
 *
 * The supported continuation after a store was published but its handle or
 * directory entry could not be confirmed: hand the published ACTIVE store to
 * validation.
 */
function publishedStoreRecovery(): string {
  return (
    `Open and validate the published store with "mstar status validate"; ` +
    `rerunning create-only "mstar store init" here refuses.`
  );
}

/**
 * see docs/specs/architecture/store-authority.md
 *
 * The PARTIAL outcome of a creation whose canonical store IS published and
 * retained, but whose directory entry could not be confirmed durable. It never
 * reports a clean success, never calls the store corrupt and never removes it:
 * the real barrier cause is preserved and only the facts this boundary actually
 * established are stated.
 */
function publicationBarrierRefusal(
  error: unknown,
  dbPath: string,
): StoreError {
  const cause = publicationCause(error);
  const recovery = publishedStoreRecovery();
  return new StoreError(
    "store.publication-barrier-failed",
    `The store at ${dbPath} is complete and ACTIVE and was neither rolled back nor removed; this attempt's own ` +
      `staging name is retained beside it as a fallback reference to those same bytes. ` +
      `The synchronization of its containing directory entry failed (${cause}), so that name is not CONFIRMED ` +
      `durable: a power loss could lose it. Directory synchronization (open + fsync) is a platform/filesystem ` +
      `capability; resolve that condition on the control root's filesystem. ${recovery}`,
    { path: dbPath, published: true, barrier: "creation", cause, recovery },
  );
}

/**
 * Create-only initialization for a genuinely empty workspace (contract §2).
 *
 * The complete store - every migration, the shared metadata and the
 * ACTIVE-or-STAGED epoch-1 authority flip in ONE transaction - is built in a
 * private staging file beside the canonical path and only then PUBLISHED there with a single
 * create-only hard link. The canonical path therefore never names a
 * half-built store: it is either absent, or a complete, committed,
 * self-contained database. That removes the first-creator window an observer
 * could previously read (`store.corrupt` on a claimed-but-unmigrated file)
 * without a lock, a mutex or any polling - the publish itself is the
 * one atomic step, and it is also the whole existence check: a competing
 * initializer's store, a pre-existing file, a link or a directory all refuse
 * `store.already-exists` there (EEXIST) and are not read or rewritten. Only
 * this attempt's own staging name is ever removed, so a failed create cannot
 * delete the store another process already published.
 *
 * Failure outcomes are named at their actual phase. Before publication,
 * `store.publication-failed` preserves the operating system's own cause and
 * states that NO store exists at the canonical path - which is never called
 * corrupt, because none was created. After the link, a failed DIRECTORY
 * SYNCHRONIZATION reports `store.publication-barrier-failed`: the store is
 * published and complete but its name is not confirmed durable, so the
 * attempt's staging name is RETAINED as the fallback reference to those bytes;
 * the refusal names the ACTIVE authority state actually published. After a
 * successful barrier, a failed handle acquisition reports `store.created-handle-failed`:
 * the PARTIAL outcome that it is - the store is created and retained - with the
 * real cause and the supported same-entry continuation.
 */
export async function initializeStore(
  context: StoreContext,
  options: { busyTimeoutMs?: number } = {},
): Promise<StoreHandle> {
  return initializeStoreWithSchema(context, options);
}

/**
 * Test-only fixture constructor: publish a real store through the schema creator
 * with a declared migration set, so a store written by a newer build (one whose
 * schema row this build does not compile) exists on disk without any SQL edit.
 * The normal open then refuses it with store.schema-unsupported, exactly as it
 * refuses a real future store.
 */
export async function initializeStoreFixtureWithSchema(
  context: StoreContext,
  migrations: readonly Migration[],
): Promise<void> {
  try {
    const handle = await initializeStoreWithSchema(context, {}, migrations);
    handle.close();
  } catch (error) {
    // Publication succeeded and the normal open refused the declared future
    // version; that refusal (directly or as the created-handle-failed wrap) is
    // the point of the fixture.
    // see packages/engine/src/kernel/store-db.ts (migrationNameMismatch)
    if (error instanceof StoreError
      && (error.code === "store.schema-unsupported"
        || (error.code === "store.created-handle-failed" && error.message.includes("[store.schema-unsupported]")))) return;
    throw error;
  }
}

async function initializeStoreWithSchema(
  context: StoreContext,
  options: { busyTimeoutMs?: number } = {},
  migrations?: readonly Migration[],
): Promise<StoreHandle> {
  assertStoreRuntimeSupported();
  const timeout = busyTimeoutMs(options.busyTimeoutMs);
  const dbPath = storeDbPath(context);
  const alreadyExists = (): StoreError =>
    new StoreError(
      "store.already-exists",
      `An execution store already exists at ${dbPath}. "store init" is create-only and must not reuse ` +
        `store.not-initialized for an existing store; a store written by another build is refused, never migrated. ` +
        `Nothing was modified.`,
    );
  await loadSqliteDriver();
  if (existsSync(dbPath)) throw alreadyExists();
  // see docs/specs/architecture/store-authority.md — unique staging file in same dir for atomic linkSync
  const stagingPath = join(dirname(dbPath), `.${basename(dbPath)}.init-${process.pid}-${randomUUID()}.tmp`);
  let claim: number;
  try {
    claim = openSync(stagingPath, "wx");
  } catch (error) {
    throw publicationRefusal("created in the control root's own directory", error, dbPath);
  }
  closeSync(claim);
  let db: StoreDb | undefined;
  try {
    db = await connect(stagingPath, "write", timeout, { validateGeneration: assertRecordedGenerationBeforeWal });
    db.exec("begin immediate");
    try {
      const at = nowRfc3339();
      applyPendingMigrations(db, {
        alreadyInTransaction: true, now: () => at, busyTimeoutMs: timeout,
        ...(migrations === undefined ? {} : { migrations }),
      });
      db.prepare("update store_meta set authority_state = 'active', activated_at = ?, created_at = ? where id = 1").run(at, at);
      db.prepare("update execution_meta set authority_state = 'active', activated_at = ?, root_updated_at = ? where id = 1").run(at, at);
      db.prepare("update projection_meta set checked_at = ? where id = 1").run(at);
      db.exec("commit");
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error;
    }
    readStoreMeta(db);
    readExecutionMeta(db);
    // see docs/specs/architecture/store-authority.md — fold WAL into the single inode before hard-link publication
    const folded = db.prepare("pragma journal_mode=delete").get() as { journal_mode?: string } | undefined;
    if (folded?.journal_mode !== "delete") {
      throw new StoreError(
        "store.publication-failed",
        `The staged store could not be folded into one self-contained database file before publication ` +
          `(journal mode is ${String(folded?.journal_mode ?? "unknown")}, not "delete"). NO store was published at ` +
          `${dbPath} \u2014 the canonical path holds no store and nothing was written to it. Rerun the same command; if ` +
          `it recurs, select a harness on a filesystem that supports atomic hard links with --harness.`,
        { path: dbPath, cause: `journal mode ${String(folded?.journal_mode ?? "unknown")} after fold` },
      );
    }
    db.close();
    db = undefined;
  } catch (error) {
    if (db) {
      try {
        db.close();
      } catch {
      }
    }
    removeStagingFiles(stagingPath);
    throw error;
  }
  try {
    linkSync(stagingPath, dbPath);
  } catch (error) {
    removeStagingFiles(stagingPath);
    if (error !== null && typeof error === "object" && "code" in error && error.code === "EEXIST") {
      throw alreadyExists();
    }
    throw publicationRefusal("linked into place at its canonical path", error, dbPath);
  }
  // see docs/specs/architecture/store-authority.md — fsync parent dir before unlinking the staging name
  try {
    syncDirectoryEntry(dirname(dbPath));
  } catch (error) {
    throw publicationBarrierRefusal(error, dbPath);
  }
  removeStagingFiles(stagingPath);
  // see docs/specs/architecture/store-authority.md
  // The store is now committed, complete and durable at the canonical path as
  // an ACTIVE authority. If this attempt cannot
  // acquire its returned handle, that is a PARTIAL outcome and must be
  // disclosed as one: the published image is kept - never unlinked, never
  // reported as if nothing was created - and the caller is pointed at the
  // supported continuation for its entry.
  try {
    return await openStore(context, "write", { busyTimeoutMs: timeout });
  } catch (error) {
    const cause = publicationCause(error);
    const causeCode = error instanceof StoreError ? error.code : "";
    const recovery = publishedStoreRecovery();
    throw new StoreError(
      "store.created-handle-failed",
      `The store was created and published at ${dbPath} and is complete and ACTIVE, but this attempt could not open ` +
        `its handle afterwards (${cause}). The published store is complete and was NOT modified, rolled back or removed. ` +
        recovery,
      { path: dbPath, published: true, cause, causeCode, recovery },
    );
  }
}

