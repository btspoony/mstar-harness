/** see skills/mstar-conventions/SKILL.md for the catalog relocation contract. */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { z } from "zod";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import {
  COLLABORATION_MIGRATIONS,
  applyCollaborationLadder,
  withCatalogRelocationLaneHeld,
} from "./collaboration-store.js";
import {
  StoreError,
  assertNoOpenCompositeReservations,
  busyTimeoutMs,
  connect,
  initializeStore,
  nowRfc3339,
  openStore,
  readCollaborationFence,
  storeDbPath,
  upgradeStore,
  MIGRATIONS,
  type MigrationContext,
  type StoreContext,
  type StoreDb,
} from "./store-db.js";

/** see docs/specs/architecture/collaboration-authority.md — schema version that declares the execution catalog. */
const CATALOG_RELOCATION_VERSION = MIGRATIONS.find((migration) => migration.name === "catalog-relocation")!.version;

export type CatalogRelocationReceipt = Readonly<{
  version: 1;
  phase: "staged" | "done";
  sourceStoreId: string;
  sourceEpoch: number;
  sourceCatalogRevision: number;
  sourceRevision: number;
  entityCount: number;
  linkCount: number;
  stagedDigest: string;
  catalogRevision: number;
  stagedAt: string;
  doneAt: string | null;
}>;

/** The read-only classification of one `store upgrade` (design receipt table). */
export type CatalogRelocationPlan = Readonly<{
  action: "none" | "finalize" | "fresh" | "import" | "resume" | "restage";
  lane: LaneSnapshot | null;
  receipt: CatalogRelocationReceipt | null;
  execution: ExecutionSnapshot;
}>;

/** see docs/specs/architecture/collaboration-authority.md — one-time shared migration evidence, never a runtime catalog. */
type CatalogRelocationArchive = Readonly<{
  sourceStoreId: string;
  sourceEpoch: number;
  sourceCatalogRevision: number;
  sourceRevision: number;
  entityCount: number;
  linkCount: number;
  digest: string;
  rows: CopyRows;
}>;

type LaneSnapshot = Readonly<{
  schemaVersion: number;
  state: string;
  storeId: string;
  epoch: number;
  revision: number;
  catalogRevision: number;
  pendingJournals: readonly string[];
  carriesCatalog: boolean;
  hasArchiveEvidence: boolean;
  archiveOrigin: CatalogArchiveIdentity | null;
  archive: CatalogRelocationArchive | null;
}>;

type ExecutionSnapshot = Readonly<{
  present: boolean;
  active: boolean;
  storeId: string | null;
  occupied: number;
  digest: string;
}>;

const ENTITY_COLUMNS = [
  "kind", "id", "title", "description", "root_kind", "relative_path", "document_kind", "lifecycle",
  "revision", "registered_at", "updated_at", "source_hash",
] as const;
const LINK_COLUMNS = ["from_kind", "from_id", "relation", "to_kind", "to_id", "ordinal"] as const;
const OPERATION_COLUMNS = [
  "operation_id", "request_hash", "phase", "catalog_delta_json", "before_versions_json", "after_versions_json",
  "result_json", "created_at", "updated_at",
] as const;

type CopyRows = Readonly<{
  entities: readonly unknown[][];
  links: readonly unknown[][];
  operations: readonly unknown[][];
}>;

const CATALOG_TABLES = ["catalog_entities", "catalog_links", "catalog_operations"] as const;

function tableNames(db: StoreDb): Set<string> {
  return new Set(
    (db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name?: unknown }>).map((row) =>
      String(row.name),
    ),
  );
}

/** see docs/specs/architecture/collaboration-authority.md — only a pre-v24 fence explains an absent catalog. */
function catalogTables(db: StoreDb): Set<string> {
  const names = tableNames(db);
  const present = CATALOG_TABLES.filter((table) => names.has(table));
  if (present.length === CATALOG_TABLES.length) return new Set(present);
  const fence = readCollaborationFence(db);
  const movedByPreviousCutover = fence !== null && fence.sourceSchemaVersion < CATALOG_RELOCATION_VERSION;
  if (present.length === 0 && movedByPreviousCutover) return new Set();
  const missing = CATALOG_TABLES.filter((table) => !names.has(table));
  const detail =
    present.length === 0
      ? fence === null
        ? `none of ${CATALOG_TABLES.join(", ")} is present and no collaboration cutover fence accounts for their absence`
        : `none of ${CATALOG_TABLES.join(", ")} is present, but the recorded collaboration cutover fence moved the ` +
          `catalog at schema ${String(fence.sourceSchemaVersion)}, which already declares it`
      : `${present.join(", ")} present, ${missing.join(", ")} missing`;
  throw new StoreError(
    "store.corrupt",
    `The execution store's document catalog is incomplete: ${detail}. A store that completed the previous release's ` +
      `collaboration cutover holds none of them behind a recorded fence and a migrated store holds all three; restore ` +
      `the store from its verified backup rather than relocating into it. Nothing was written.`,
  );
}

function scalarOf(db: StoreDb, sql: string): number {
  const row = db.prepare(sql).get() as { n?: unknown } | undefined;
  return typeof row?.n === "number" ? row.n : 0;
}

function occupancyOf(db: StoreDb, tables: ReadonlySet<string>): number {
  return CATALOG_TABLES.reduce(
    (total, table) => total + (tables.has(table) ? scalarOf(db, `select count(*) as n from ${table}`) : 0),
    0,
  );
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

function digestOfRows(rows: CopyRows): string {
  return createHash("sha256").update(canonicalJson(rows), "utf8").digest("hex");
}

function normalizeRows(rows: CopyRows): CopyRows {
  const entities: unknown[][] = [];
  for (const row of rows.entities) {
    if (row[0] === "project") continue;
    const values = [...row];
    if (values[6] === "roadmap") values[6] = "other";
    entities.push(values);
  }
  return { entities, links: rows.links, operations: rows.operations };
}

function catalogArchiveOperationId(storeId: string, epoch: number): string {
  return `upgrade:catalog-archive:${storeId}:${String(epoch)}`;
}

function corruptArchive(detail: string): StoreError {
  return new StoreError(
    "store.corrupt",
    `The collaboration lane's catalog relocation archive is invalid (${detail}). Restore the lane from its verified ` +
      "backup; nothing was written.",
  );
}

const CATALOG_ARCHIVE_VALUE_SCHEMA = z.union([z.string(), z.number(), z.null()]);
const CATALOG_ARCHIVE_ROWS_SCHEMA = z.object({
  entities: z.array(z.array(CATALOG_ARCHIVE_VALUE_SCHEMA).length(ENTITY_COLUMNS.length)),
  links: z.array(z.array(CATALOG_ARCHIVE_VALUE_SCHEMA).length(LINK_COLUMNS.length)),
  operations: z.array(z.array(CATALOG_ARCHIVE_VALUE_SCHEMA).length(OPERATION_COLUMNS.length)),
}).strict();
const CATALOG_ARCHIVE_SCHEMA = z.object({
  version: z.literal(1),
  sourceStoreId: z.string(),
  sourceEpoch: z.number().int().positive(),
  sourceCatalogRevision: z.number().int().nonnegative(),
  sourceRevision: z.number().int().nonnegative(),
  entityCount: z.number().int().nonnegative(),
  linkCount: z.number().int().nonnegative(),
  digest: z.string().length(64),
  rows: CATALOG_ARCHIVE_ROWS_SCHEMA,
}).strict();

const CATALOG_RESTORE_HISTORY_SCHEMA = z.object({
  version: z.literal(2),
  imageSha256: z.string().length(64),
  authority: z.object({
    storeId: z.string(),
    epoch: z.number().int().positive(),
  }),
  restoredFrom: z.object({
    storeId: z.string(),
    epoch: z.number().int().positive(),
    revision: z.number().int().nonnegative(),
  }),
});

const CATALOG_RESTORE_CANDIDATE_SCHEMA = z.object({
  version: z.literal(2),
  imageSha256: z.custom<unknown>((value) => value !== undefined),
  authority: z.custom<unknown>((value) => value !== undefined),
  restoredFrom: z.custom<unknown>((value) => value !== undefined),
});

type CatalogArchiveIdentity = Readonly<{ storeId: string; epoch: number }>;
type CatalogArchiveRow = Readonly<{ request_hash: unknown; result_json: unknown }>;

function catalogArchiveIdentityKey(identity: CatalogArchiveIdentity): string {
  return `${identity.storeId}:${String(identity.epoch)}`;
}

function readCatalogArchiveRow(db: StoreDb, identity: CatalogArchiveIdentity): CatalogArchiveRow | undefined {
  return db
    .prepare(
      "select request_hash, result_json from collaboration_operations where key_space = 'standalone' and operation_id = ?",
    )
    .get(catalogArchiveOperationId(identity.storeId, identity.epoch)) as CatalogArchiveRow | undefined;
}

function catalogRestorePredecessors(db: StoreDb): ReadonlyMap<string, CatalogArchiveIdentity> {
  const predecessors = new Map<string, CatalogArchiveIdentity>();
  const rows = db
    .prepare(
      "select operation_id, request_hash, result_json from collaboration_operations " +
        "where key_space = 'standalone' and operation_id like 'restore:%'",
    )
    .all() as Array<{ operation_id?: unknown; request_hash?: unknown; result_json?: unknown }>;
  for (const row of rows) {
    if (typeof row.operation_id !== "string" || typeof row.result_json !== "string") {
      throw corruptArchive("its restore history is malformed");
    }
    let raw: unknown;
    try {
      raw = JSON.parse(row.result_json);
    } catch {
      throw corruptArchive("its restore history is not JSON");
    }
    const candidate = CATALOG_RESTORE_CANDIDATE_SCHEMA.safeParse(raw);
    if (!candidate.success) continue;
    if (typeof row.request_hash !== "string") throw corruptArchive("its restore history is malformed");
    const parsed = CATALOG_RESTORE_HISTORY_SCHEMA.safeParse(raw);
    if (!parsed.success) throw corruptArchive("its restore history does not match the restore receipt schema");
    // hash-gate: authorized — restore lineage is authoritative only when the receipt request_hash equals the imageSha256 frozen with that restore.
    if (row.request_hash !== parsed.data.imageSha256) {
      throw corruptArchive("its restore receipt image digest does not match its request hash");
    }
    const authority = parsed.data.authority;
    const key = catalogArchiveIdentityKey(authority);
    if (predecessors.has(key)) throw corruptArchive(`its restore history is ambiguous for lane ${key}`);
    predecessors.set(key, {
      storeId: parsed.data.restoredFrom.storeId,
      epoch: parsed.data.restoredFrom.epoch,
    });
  }
  return predecessors;
}

function catalogArchiveOrigin(
  db: StoreDb,
  identity: CatalogArchiveIdentity,
): CatalogArchiveIdentity {
  const predecessors = catalogRestorePredecessors(db);
  const visited = new Set<string>();
  let current = identity;
  while (true) {
    const key = catalogArchiveIdentityKey(current);
    if (visited.has(key)) throw corruptArchive(`its restore history contains a cycle at lane ${key}`);
    visited.add(key);
    const predecessor = predecessors.get(key);
    if (predecessor === undefined) return current;
    current = predecessor;
  }
}

function readCatalogArchiveAt(db: StoreDb, identity: CatalogArchiveIdentity): CatalogRelocationArchive | null {
  const row = readCatalogArchiveRow(db, identity);
  return row === undefined ? null : parseCatalogArchiveRow(row, identity);
}

function readCatalogArchiveLookup(
  db: StoreDb,
  storeId: string,
  epoch: number,
): Readonly<{ origin: CatalogArchiveIdentity; archive: CatalogRelocationArchive | null }> {
  const identity = { storeId, epoch };
  const direct = readCatalogArchiveRow(db, identity);
  if (direct !== undefined) return { origin: identity, archive: parseCatalogArchiveRow(direct, identity) };
  const origin = catalogArchiveOrigin(db, identity);
  return { origin, archive: readCatalogArchiveAt(db, origin) };
}

function parseCatalogArchiveRow(row: CatalogArchiveRow, identity: CatalogArchiveIdentity): CatalogRelocationArchive {
  if (typeof row.request_hash !== "string" || typeof row.result_json !== "string") {
    throw corruptArchive("its receipt columns are malformed");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(row.result_json);
  } catch {
    throw corruptArchive("its payload is not JSON");
  }
  const parsed = CATALOG_ARCHIVE_SCHEMA.safeParse(raw);
  if (!parsed.success) throw corruptArchive("its payload does not match the archive schema");
  const archive = parsed.data;
  if (archive.sourceStoreId !== identity.storeId || archive.sourceEpoch !== identity.epoch) {
    throw corruptArchive("it names another lane generation");
  }
  const rows = archive.rows;
  const digest = digestOfRows(rows);
  // hash-gate: authorized — the shared archive digest is frozen migration evidence; a mismatch refuses import instead of trusting unverified rows.
  if (archive.digest !== digest) {
    throw corruptArchive("its payload digest does not match its rows");
  }
  // hash-gate: authorized — the archive receipt's request_hash is the frozen migration-evidence digest, so a mismatch refuses import.
  if (row.request_hash !== digest) {
    throw corruptArchive("its payload digest does not match its rows");
  }
  if (archive.entityCount !== rows.entities.length || archive.linkCount !== rows.links.length) {
    throw corruptArchive("its row counts do not match its payload");
  }
  return {
    sourceStoreId: archive.sourceStoreId,
    sourceEpoch: archive.sourceEpoch,
    sourceCatalogRevision: archive.sourceCatalogRevision,
    sourceRevision: archive.sourceRevision,
    entityCount: archive.entityCount,
    linkCount: archive.linkCount,
    digest,
    rows,
  };
}

function writeCatalogArchive(db: StoreDb, lane: LaneSnapshot, rows: CopyRows, digest: string, at: string): void {
  db.prepare(
    "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
      "values ('standalone', ?, ?, ?, ?)",
  ).run(
    catalogArchiveOperationId(lane.storeId, lane.epoch),
    digest,
    JSON.stringify({
      version: 1,
      sourceStoreId: lane.storeId,
      sourceEpoch: lane.epoch,
      sourceCatalogRevision: lane.catalogRevision,
      sourceRevision: lane.revision,
      entityCount: rows.entities.length,
      linkCount: rows.links.length,
      digest,
      rows,
    }),
    at,
  );
}

let relocationStageGapForTest: (() => void) | undefined;
/** Test-only seam: runs after the stage commit and before the switch. */
export function setCatalogRelocationStageGapForTest(callback: (() => void) | undefined): void {
  relocationStageGapForTest = callback;
}

let relocationBeforeStageForTest: (() => void) | undefined;
/** Test-only seam: runs after the schema advance and before the stage transaction. */
export function setCatalogRelocationBeforeStageForTest(callback: (() => void) | undefined): void {
  relocationBeforeStageForTest = callback;
}

function readLaneRows(db: StoreDb): CopyRows {
  const entities = (db
    .prepare(
      `select ${ENTITY_COLUMNS.join(", ")} from catalog_entities where kind <> 'project' order by kind, id`,
    )
    .all() as Array<Record<string, unknown>>).map((row) => ENTITY_COLUMNS.map((column) => row[column]));
  const links = (db
    .prepare(`select ${LINK_COLUMNS.join(", ")} from catalog_links order by ${LINK_COLUMNS.join(", ")}`)
    .all() as Array<Record<string, unknown>>).map((row) => LINK_COLUMNS.map((column) => row[column]));
  const operations = (db
    .prepare(
      `select ${OPERATION_COLUMNS.join(", ")} from catalog_operations where phase = 'committed' order by operation_id`,
    )
    .all() as Array<Record<string, unknown>>).map((row) => OPERATION_COLUMNS.map((column) => row[column]));
  return { entities, links, operations };
}

function readExecutionRows(db: StoreDb, tables: ReadonlySet<string>): CopyRows {
  if (tables.size === 0) return { entities: [], links: [], operations: [] };
  const entities = (db
    .prepare(`select ${ENTITY_COLUMNS.join(", ")} from catalog_entities where kind <> 'project' order by kind, id`)
    .all() as Array<Record<string, unknown>>).map((row) => ENTITY_COLUMNS.map((column) => row[column]));
  const links = (db
    .prepare(`select ${LINK_COLUMNS.join(", ")} from catalog_links order by ${LINK_COLUMNS.join(", ")}`)
    .all() as Array<Record<string, unknown>>).map((row) => LINK_COLUMNS.map((column) => row[column]));
  const operations = (db
    .prepare(
      `select ${OPERATION_COLUMNS.join(", ")} from catalog_operations where phase = 'committed' order by operation_id`,
    )
    .all() as Array<Record<string, unknown>>).map((row) => OPERATION_COLUMNS.map((column) => row[column]));
  return { entities, links, operations };
}

function laneRefusal(dbPath: string, detail: string): StoreError {
  return new StoreError(
    "collaboration.unreadable",
    `The collaboration lane at ${dbPath} cannot be read for the catalog relocation (${detail}). Nothing was written.`,
  );
}

async function readLaneSnapshot(location: Readonly<{ dbPath: string }>): Promise<LaneSnapshot> {
  const db = await connect(location.dbPath, "read", busyTimeoutMs(), { noCreate: true, keepJournalMode: true });
  try {
    const tables = tableNames(db);
    if (!tables.has("collaboration_meta") || !tables.has("schema_version")) {
      throw laneRefusal(location.dbPath, "its meta or schema ledger is missing");
    }
    const meta = db
      .prepare("select store_id, authority_state, authority_epoch, revision from collaboration_meta where id = 1")
      .get() as
      | { store_id?: unknown; authority_state?: unknown; authority_epoch?: unknown; revision?: unknown }
      | undefined;
    if (
      typeof meta?.store_id !== "string" ||
      typeof meta.authority_state !== "string" ||
      typeof meta.authority_epoch !== "number" ||
      typeof meta.revision !== "number"
    ) {
      throw laneRefusal(location.dbPath, "collaboration_meta is missing or malformed");
    }
    const versionRow = db.prepare("select max(version) as n, count(*) as c from schema_version").get() as
      | { n?: unknown; c?: unknown }
      | undefined;
    const schemaVersion = typeof versionRow?.n === "number" ? versionRow.n : 0;
    if (schemaVersion < 1 || versionRow?.c !== schemaVersion) {
      throw laneRefusal(location.dbPath, "its schema ledger is not contiguous");
    }
    const carriesCatalog = tables.has("catalog_entities");
    const catalogRevision = new Set(
      (db.prepare("pragma table_info(collaboration_meta)").all() as Array<{ name?: unknown }>).map((row) => row.name),
    ).has("catalog_revision")
      ? scalarOf(db, "select catalog_revision as n from collaboration_meta where id = 1")
      : 0;
    const pendingJournals = tables.has("catalog_operations")
      ? (db
          .prepare(
            "select operation_id from catalog_operations where phase in ('prepared','execution-written') order by operation_id",
          )
          .all() as Array<{ operation_id?: unknown }>).map((row) => String(row.operation_id))
      : [];
    const hasArchiveEvidence =
      !carriesCatalog &&
      scalarOf(
        db,
        "select count(*) as n from collaboration_operations " +
          "where key_space = 'standalone' and operation_id like 'upgrade:catalog-archive:%'",
      ) > 0;
    return {
      schemaVersion,
      state: meta.authority_state,
      storeId: meta.store_id,
      epoch: meta.authority_epoch,
      revision: meta.revision,
      catalogRevision,
      pendingJournals,
      carriesCatalog,
      hasArchiveEvidence,
      archiveOrigin: null,
      archive: null,
    };
  } finally {
    db.close();
  }
}

async function loadCatalogArchive(
  location: Readonly<{ dbPath: string }>,
  lane: LaneSnapshot,
): Promise<LaneSnapshot> {
  const db = await connect(location.dbPath, "read", busyTimeoutMs(), { noCreate: true, keepJournalMode: true });
  try {
    const lookup = readCatalogArchiveLookup(db, lane.storeId, lane.epoch);
    return { ...lane, archiveOrigin: lookup.origin, archive: lookup.archive };
  } finally {
    db.close();
  }
}

function receiptFromRow(row: Record<string, unknown>, catalogRevision: number): CatalogRelocationReceipt {
  return {
    version: 1,
    phase: row.phase === "done" ? "done" : "staged",
    sourceStoreId: String(row.source_store_id),
    sourceEpoch: Number(row.source_epoch),
    sourceCatalogRevision: Number(row.source_catalog_revision),
    sourceRevision: Number(row.source_revision),
    entityCount: Number(row.entity_count),
    linkCount: Number(row.link_count),
    stagedDigest: String(row.staged_digest),
    catalogRevision,
    stagedAt: String(row.staged_at),
    doneAt: typeof row.done_at === "string" ? row.done_at : null,
  };
}

function readReceiptRow(db: StoreDb): Record<string, unknown> | undefined {
  if (!tableNames(db).has("catalog_relocation")) return undefined;
  return db
    .prepare(
      "select source_store_id, source_epoch, source_catalog_revision, source_revision, entity_count, link_count, " +
        "staged_digest, phase, staged_at, done_at from catalog_relocation where id = 1",
    )
    .get() as Record<string, unknown> | undefined;
}

async function readExecutionSnapshot(context: StoreContext): Promise<ExecutionSnapshot> {
  const dbPath = storeDbPath(context);
  if (!existsSync(dbPath)) {
    return { present: false, active: false, storeId: null, occupied: 0, digest: digestOfRows({ entities: [], links: [], operations: [] }) };
  }
  const handle = await openStore(context, "read");
  try {
    const authority = handle.db
      .prepare("select store_id, authority_state, catalog_revision from store_meta where id = 1")
      .get() as { store_id?: unknown; authority_state?: unknown; catalog_revision?: unknown } | undefined;
    const tables = catalogTables(handle.db);
    return {
      present: true,
      active: authority?.authority_state === "active",
      storeId: typeof authority?.store_id === "string" ? authority.store_id : null,
      occupied: occupancyOf(handle.db, tables),
      digest: digestOfRows(readExecutionRows(handle.db, tables)),
    };
  } finally {
    handle.close();
  }
}

export async function readCatalogRelocationReceipt(context: StoreContext): Promise<CatalogRelocationReceipt | null> {
  if (!existsSync(storeDbPath(context))) return null;
  const handle = await openStore(context, "read");
  try {
    const row = readReceiptRow(handle.db);
    if (row === undefined) return null;
    const catalogRevision = scalarOf(handle.db, "select catalog_revision as n from store_meta where id = 1");
    return receiptFromRow(row, catalogRevision);
  } finally {
    handle.close();
  }
}

function staleReceipt(receipt: CatalogRelocationReceipt, lane: LaneSnapshot): StoreError {
  return new StoreError(
    "collaboration.stale-binding",
    `The staged catalog relocation belongs to lane ${receipt.sourceStoreId} epoch ${String(receipt.sourceEpoch)}, while ` +
      `this checkout's lane is ${lane.storeId} epoch ${String(lane.epoch)}. A receipt from another authority never drives ` +
      `this lane's switch; restore the lane it was staged from, or clear the foreign execution store. Nothing was written.`,
    { source_store_id: receipt.sourceStoreId, source_epoch: receipt.sourceEpoch, lane_store_id: lane.storeId, lane_epoch: lane.epoch },
  );
}

function receiptMatchesLaneLineage(receipt: CatalogRelocationReceipt, lane: LaneSnapshot): boolean {
  if (receipt.sourceStoreId === lane.storeId && receipt.sourceEpoch === lane.epoch) return true;
  return (
    lane.archiveOrigin !== null &&
    receipt.sourceStoreId === lane.archiveOrigin.storeId &&
    receipt.sourceEpoch === lane.archiveOrigin.epoch
  );
}

function receiptMatchesArchive(receipt: CatalogRelocationReceipt, archive: CatalogRelocationArchive): boolean {
  return (
    receipt.sourceStoreId === archive.sourceStoreId &&
    receipt.sourceEpoch === archive.sourceEpoch &&
    receipt.sourceCatalogRevision === archive.sourceCatalogRevision &&
    receipt.sourceRevision === archive.sourceRevision &&
    receipt.entityCount === archive.entityCount &&
    receipt.linkCount === archive.linkCount &&
    // hash-gate: authorized — receipt staged_digest must equal the immutable migration-evidence digest before replay or finalize.
    receipt.stagedDigest === archive.digest
  );
}

function receiptMatchesRows(receipt: CatalogRelocationReceipt, lane: LaneSnapshot, rows: CopyRows, digest: string): boolean {
  return (
    receipt.sourceStoreId === lane.storeId &&
    receipt.sourceEpoch === lane.epoch &&
    receipt.sourceCatalogRevision === lane.catalogRevision &&
    receipt.sourceRevision === lane.revision &&
    receipt.entityCount === rows.entities.length &&
    receipt.linkCount === rows.links.length &&
    // hash-gate: authorized — an archive import may replay only the exact frozen migration-evidence rows recorded by this receipt.
    receipt.stagedDigest === digest
  );
}

function archiveReceiptRefusal(receipt: CatalogRelocationReceipt): StoreError {
  return new StoreError(
    "store.upgrade-state-changed",
    `The execution catalog relocation receipt for lane ${receipt.sourceStoreId} epoch ${String(receipt.sourceEpoch)} ` +
      "does not match the lane's shared catalog archive. Restore the verified pair; nothing was written.",
  );
}

function completedReceiptBesideCatalog(receipt: CatalogRelocationReceipt): StoreError {
  return new StoreError(
    "store.upgrade-state-changed",
    `The execution store records a completed catalog relocation from lane ${receipt.sourceStoreId} epoch ` +
      `${String(receipt.sourceEpoch)}, but the lane still holds the catalog tables. Restore the verified pair; nothing ` +
      `was copied twice.`,
  );
}

function missingArchiveRefusal(receipt: CatalogRelocationReceipt): StoreError {
  return new StoreError(
    "store.corrupt",
    `The execution store records a ${receipt.phase} catalog relocation from lane ${receipt.sourceStoreId} epoch ` +
      `${String(receipt.sourceEpoch)}, but the lane holds neither the source catalog nor its shared one-time migration ` +
      `archive. Restore the verified pair; nothing was written.`,
  );
}

function validatedArchiveForReceipt(
  receipt: CatalogRelocationReceipt,
  lane: LaneSnapshot,
): CatalogRelocationArchive {
  if (lane.archive === null) throw missingArchiveRefusal(receipt);
  if (!receiptMatchesArchive(receipt, lane.archive)) throw archiveReceiptRefusal(receipt);
  return lane.archive;
}

function divergedStage(receipt: CatalogRelocationReceipt): StoreError {
  return new StoreError(
    "store.upgrade-state-changed",
    `The execution catalog no longer matches the staged digest recorded for lane ${receipt.sourceStoreId} epoch ` +
      `${String(receipt.sourceEpoch)}: something other than the relocation wrote to it after the stage. Reconcile that ` +
      `writer's rows (or restore the store from its verified backup) before re-running "mstar store upgrade". ` +
      `Nothing was written.`,
  );
}

function pendingJournalRefusal(ids: readonly string[]): StoreError {
  return new StoreError(
    "collaboration.cutover-not-quiescent",
    `The collaboration lane still holds unsettled catalog journal row(s): ${ids.map((id) => `catalog operation ${id}`).join(", ")}. ` +
      `This build's catalog journal is the execution store's, so its "mstar catalog reconcile" cannot reach a lane row. ` +
      `Settle each one with the release that wrote it (5.0.1: "mstar catalog reconcile --abort --operation-id <id>" or ` +
      `"mstar catalog purge-registration"), then re-run "mstar store upgrade". Nothing was written.`,
    { operations: ids },
  );
}

/**
 * Read-only preflight for `store upgrade`: every precondition and the receipt
 * classification. Nothing is written, so a refusal leaves the schema and both
 * data files untouched.
 */
export async function preflightUpgrade(context: StoreContext): Promise<CatalogRelocationPlan> {
  const location = resolveCollaborationLocation(context);
  const execution = await readExecutionSnapshot(context);
  if (location.mode === "remote" || !existsSync(location.dbPath)) {
    return { action: "none", lane: null, receipt: null, execution };
  }
  let lane = await readLaneSnapshot(location);
  if (lane.state !== "active") {
    throw new StoreError(
      "collaboration.not-active",
      `The collaboration lane at ${location.dbPath} is ${lane.state}, not ACTIVE. Publish it with its own activation verb ` +
        `before running "mstar store upgrade". Nothing was written.`,
    );
  }
  const currentLane = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
  if (lane.schemaVersion > currentLane) {
    throw new StoreError(
      "collaboration.upgrade-required",
      `The collaboration lane records schema ${String(lane.schemaVersion)}, newer than this build's ${String(currentLane)}. ` +
        `Upgrade the harness; nothing was written.`,
    );
  }
  if (lane.pendingJournals.length > 0) throw pendingJournalRefusal(lane.pendingJournals);
  await assertNoOpenCompositeReservations(context);

  const receipt = execution.present && existsSync(storeDbPath(context)) ? await readCatalogRelocationReceipt(context) : null;
  if (receipt !== null) {
    if (!lane.carriesCatalog) lane = await loadCatalogArchive(location, lane);
    if (!receiptMatchesLaneLineage(receipt, lane)) throw staleReceipt(receipt, lane);
    if (receipt.phase === "done") {
      if (lane.carriesCatalog) throw completedReceiptBesideCatalog(receipt);
      validatedArchiveForReceipt(receipt, lane);
      return { action: "none", lane, receipt, execution };
    }
    if (lane.carriesCatalog) {
      if (
        // hash-gate: authorized — staged_digest is the frozen copy this relocation receipt recorded; a different destination proves an execution-only writer landed after the stage, which the protocol never merges.
        execution.digest !== receipt.stagedDigest
      ) {
        throw divergedStage(receipt);
      }
      const unchanged =
        receipt.sourceRevision === lane.revision && receipt.sourceCatalogRevision === lane.catalogRevision;
      return { action: unchanged ? "resume" : "restage", lane, receipt, execution };
    }
    validatedArchiveForReceipt(receipt, lane);
    if (
      // hash-gate: authorized — staged_digest is the frozen copy this relocation receipt recorded; a different destination proves an execution-only writer landed after the stage, which the protocol never merges.
      execution.digest !== receipt.stagedDigest
    ) {
      throw divergedStage(receipt);
    }
    return { action: "finalize", lane, receipt, execution };
  }

  if (!lane.carriesCatalog) {
    // see docs/specs/architecture/collaboration-authority.md — one-time migration evidence; only an empty execution catalog may import it.
    if (!lane.hasArchiveEvidence) return { action: "none", lane, receipt, execution };
    lane = await loadCatalogArchive(location, lane);
    if (lane.archive === null) return { action: "none", lane, receipt, execution };
    if (execution.occupied > 0) {
      throw new StoreError(
        "store.upgrade-state-changed",
        `The execution store already holds ${String(execution.occupied)} document-catalog row(s) while this lane holds a ` +
          `shared catalog relocation archive. Two catalogs are never merged: reconcile the unexpected rows (or restore the ` +
          `store from its verified backup) and re-run "mstar store upgrade". Nothing was written.`,
        { occupied: execution.occupied },
      );
    }
    return { action: "import", lane, receipt, execution };
  }
  if (execution.occupied > 0) {
    throw new StoreError(
      "store.upgrade-state-changed",
      `The execution store already holds ${String(execution.occupied)} document-catalog row(s) while this lane still carries ` +
        `its catalog. Two catalogs are never merged: reconcile the unexpected rows (or restore the store from its verified ` +
        `backup) and re-run "mstar store upgrade". Nothing was written.`,
      { occupied: execution.occupied },
    );
  }
  return { action: "fresh", lane, receipt, execution };
}

function rewritePins(db: StoreDb, sourceStoreId: string, storeId: string): void {
  const rewrite = (raw: unknown): string | null => {
    if (typeof raw !== "string") return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const pin = parsed as Record<string, unknown>;
    if (pin.store_id !== sourceStoreId) return null;
    return JSON.stringify({ ...pin, store_id: storeId });
  };
  for (const target of [
    { table: "execution_inputs", column: "catalog_pin_json", key: ["workflow_id", "plan_id"] },
    { table: "catalog_execution_bindings", column: "pin_json", key: ["workflow_id", "catalog_kind", "catalog_id"] },
  ] as const) {
    const { table, column, key } = target;
    const rows = db
      .prepare(`select ${key.join(", ")}, ${column} from ${table} where ${column} is not null and ${column} <> ''`)
      .all() as Array<Record<string, unknown>>;
    for (const row of rows) {
      const next = rewrite(row[column]);
      if (next === null) continue;
      db.prepare(`update ${table} set ${column} = ? where ${key.map((entry) => `${entry} = ?`).join(" and ")}`).run(
        next,
        ...key.map((entry) => row[entry]),
      );
    }
  }
}

function writeReceipt(
  db: StoreDb,
  lane: LaneSnapshot,
  rows: CopyRows,
  digest: string,
  at: string,
): void {
  db.prepare(
    "insert into catalog_relocation(id, source_store_id, source_epoch, source_catalog_revision, source_revision, " +
      "entity_count, link_count, staged_digest, phase, staged_at, done_at) values (1, ?, ?, ?, ?, ?, ?, ?, 'staged', ?, NULL) " +
      "on conflict(id) do update set source_store_id = excluded.source_store_id, source_epoch = excluded.source_epoch, " +
      "source_catalog_revision = excluded.source_catalog_revision, source_revision = excluded.source_revision, " +
      "entity_count = excluded.entity_count, link_count = excluded.link_count, staged_digest = excluded.staged_digest, " +
      "phase = 'staged', staged_at = excluded.staged_at, done_at = NULL",
  ).run(
    lane.storeId,
    lane.epoch,
    lane.catalogRevision,
    lane.revision,
    rows.entities.length,
    rows.links.length,
    digest,
    at,
  );
}

/**
 * Classify the destination and, when it still holds nothing or only the staged
 * copy, clear it and write the lane rows in ONE execution write transaction, so
 * an execution-only writer blocks the relocation instead of losing rows to the
 * clear. see docs/specs/architecture/collaboration-authority.md
 */
async function stageOn(
  context: StoreContext,
  lane: LaneSnapshot,
  rows: CopyRows,
  digest: string,
  replayDone = false,
): Promise<boolean> {
  const handle = await openStore(context, "write");
  try {
    handle.db.exec("begin immediate");
    try {
      // see docs/specs/architecture/collaboration-authority.md — classify under BEGIN IMMEDIATE.
      const tables = catalogTables(handle.db);
      if (tables.size !== CATALOG_TABLES.length) {
        throw new StoreError(
          "store.corrupt",
          "The execution store carries no document catalog after its schema advance, so the relocated rows have nowhere " +
            "to go. Restore the store from its verified backup; nothing was written.",
        );
      }
      const receiptRow = readReceiptRow(handle.db);
      let stage = true;
      if (receiptRow === undefined) {
        const occupied = occupancyOf(handle.db, tables);
        if (occupied > 0) {
          throw new StoreError(
            "store.upgrade-state-changed",
            `The execution store already holds ${String(occupied)} catalog row(s) while this lane ` +
              (replayDone ? "holds a shared catalog relocation archive. " : "still carries its catalog. ") +
              `Two catalogs are never merged: reconcile the unexpected rows (or restore the store from its verified backup) ` +
              `and re-run "mstar store upgrade". Nothing was written.`,
            { occupied },
          );
        }
      } else {
        const receipt = receiptFromRow(
          receiptRow,
          scalarOf(handle.db, "select catalog_revision as n from store_meta where id = 1"),
        );
        if (receipt.sourceStoreId !== lane.storeId || receipt.sourceEpoch !== lane.epoch) throw staleReceipt(receipt, lane);
        if (replayDone && !receiptMatchesRows(receipt, lane, rows, digest)) throw archiveReceiptRefusal(receipt);
        if (receipt.phase === "done") {
          if (replayDone) {
            handle.db.exec("commit");
            return false;
          }
          throw new StoreError(
            "store.upgrade-state-changed",
            "The execution store records a completed relocation while the lane still carries its catalog; restore the pair. " +
              "Nothing was written.",
          );
        }
        if (
          // hash-gate: authorized — staged_digest is the frozen copy this relocation receipt recorded; a different destination proves an execution-only writer landed after the stage, which the protocol never merges.
          digestOfRows(readExecutionRows(handle.db, tables)) !== receipt.stagedDigest
        ) {
          throw divergedStage(receipt);
        }
        stage = receipt.sourceRevision !== lane.revision || receipt.sourceCatalogRevision !== lane.catalogRevision;
      }
      if (stage) {
        handle.db.prepare("delete from catalog_links").run();
        handle.db.prepare("delete from catalog_operations").run();
        handle.db.prepare("delete from catalog_entities").run();
        const insertEntity = handle.db.prepare(
          `insert into catalog_entities(${ENTITY_COLUMNS.join(", ")}) values (${ENTITY_COLUMNS.map(() => "?").join(", ")})`,
        );
        for (const row of rows.entities) insertEntity.run(...row);
        const insertLink = handle.db.prepare(
          `insert into catalog_links(${LINK_COLUMNS.join(", ")}) values (${LINK_COLUMNS.map(() => "?").join(", ")})`,
        );
        for (const row of rows.links) insertLink.run(...row);
        const insertOperation = handle.db.prepare(
          `insert into catalog_operations(${OPERATION_COLUMNS.join(", ")}) values (${OPERATION_COLUMNS.map(() => "?").join(", ")})`,
        );
        for (const row of rows.operations) insertOperation.run(...row);
        handle.db.prepare("update store_meta set catalog_revision = ? where id = 1").run(lane.catalogRevision);
        rewritePins(handle.db, lane.storeId, handle.storeId);
        writeReceipt(handle.db, lane, rows, digest, nowRfc3339());
      }
      handle.db.exec("commit");
      return stage;
    } catch (error) {
      try {
        handle.db.exec("rollback");
      } catch {
      }
      throw error;
    }
  } finally {
    handle.close();
  }
}

async function finalizeReceipt(context: StoreContext): Promise<CatalogRelocationReceipt | null> {
  if (!existsSync(storeDbPath(context))) return null;
  const handle = await openStore(context, "write");
  try {
    handle.db.exec("begin immediate");
    try {
      const at = nowRfc3339();
      handle.db
        .prepare("update catalog_relocation set phase = 'done', done_at = ? where id = 1 and phase = 'staged'")
        .run(at);
      handle.db.exec("commit");
    } catch (error) {
      try {
        handle.db.exec("rollback");
      } catch {
      }
      throw error;
    }
  } finally {
    handle.close();
  }
  return readCatalogRelocationReceipt(context);
}

async function advanceExecutionSchema(
  context: StoreContext,
  operator: string,
  attestation: MigrationContext["attestation"],
): Promise<void> {
  const dbPath = storeDbPath(context);
  if (!existsSync(dbPath)) {
    const initialized = await initializeStore(context, { attestation, operator });
    initialized.close();
    return;
  }
  await upgradeStore(context, { attestation, operator });
}

/**
 * The write phase for `store upgrade`: one held collaboration transaction from
 * the locked revalidation through the switch. Returns the relocation receipt, or
 * `null` when there is no collaboration lane (a fresh/legacy root).
 */
export async function relocateCatalogHome(
  context: StoreContext,
  options: {
    operator: string;
    attestation?: MigrationContext["attestation"];
    advanceExecution?: () => Promise<unknown>;
  },
): Promise<CatalogRelocationReceipt | null> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote" || !existsSync(location.dbPath)) return null;

  const planned = await preflightUpgrade(context);
  if (planned.action === "none") return planned.receipt;
  if (planned.action === "finalize") return finalizeReceipt(context);

  return withCatalogRelocationLaneHeld(context, async ({ db: laneDb, meta }) => {
    let locked = await readLaneSnapshot(location);
    if (
      locked.storeId !== meta.storeId ||
      locked.epoch !== meta.epoch ||
      locked.revision !== meta.revision ||
      locked.catalogRevision !== meta.catalogRevision
    ) {
      throw new StoreError(
        "store.upgrade-state-changed",
        `The collaboration lane moved between the preflight and the held write lock (store ${meta.storeId} epoch ` +
          `${String(meta.epoch)} revision ${String(meta.revision)} catalog ${String(meta.catalogRevision)} -> store ` +
          `${locked.storeId} epoch ${String(locked.epoch)} revision ${String(locked.revision)} catalog ` +
          `${String(locked.catalogRevision)}). Stop the writers and re-run "mstar store upgrade". Nothing was written.`,
      );
    }
    if (locked.pendingJournals.length > 0) throw pendingJournalRefusal(locked.pendingJournals);
    await assertNoOpenCompositeReservations(context);
    if (!locked.carriesCatalog) locked = await loadCatalogArchive(location, locked);

    if (options.advanceExecution !== undefined) await options.advanceExecution();
    else await advanceExecutionSchema(context, options.operator, options.attestation);

    if (!existsSync(storeDbPath(context))) {
      throw new StoreError("store.not-initialized", "The execution store was not created by the schema advance; nothing was written.");
    }
    let sourceLane = locked;
    let rows: CopyRows;
    if (locked.carriesCatalog) {
      if (!tableNames(laneDb).has("catalog_entities")) {
        throw new StoreError("store.corrupt", "The lane lost its catalog tables under the relocation lock; nothing was written.");
      }
      rows = normalizeRows(readLaneRows(laneDb));
    } else {
      const archive = locked.archive;
      if (archive === null) {
        throw new StoreError(
          "store.upgrade-state-changed",
          "The collaboration lane lost its catalog and carries no relocation archive under the relocation lock. " +
            "Restore the verified pair; nothing was written.",
        );
      }
      rows = archive.rows;
      sourceLane = {
        ...locked,
        storeId: archive.sourceStoreId,
        epoch: archive.sourceEpoch,
        revision: archive.sourceRevision,
        catalogRevision: archive.sourceCatalogRevision,
      };
    }
    const digest = digestOfRows(rows);
    relocationBeforeStageForTest?.();
    if (await stageOn(context, sourceLane, rows, digest, !locked.carriesCatalog)) relocationStageGapForTest?.();

    if (locked.carriesCatalog) {
      applyCollaborationLadder(laneDb, location.dbPath);
      writeCatalogArchive(laneDb, locked, rows, digest, nowRfc3339());
      const current = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
      laneDb
        .prepare(
          "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
            "values ('standalone', ?, ?, ?, ?)",
        )
        .run(
          `upgrade:collaboration:${String(current)}:${meta.storeId}:${String(meta.epoch)}`,
          createHash("sha256").update("catalog-relocation-switch").digest("hex"),
          JSON.stringify({
            version: 1,
            operator: options.operator,
            fromVersion: locked.schemaVersion,
            toVersion: current,
            storeId: meta.storeId,
            epoch: meta.epoch,
            relocation: true,
          }),
          nowRfc3339(),
        );
    }
    return null;
  }).then(async () => finalizeReceipt(context));
}

/** Finalize a staged receipt whose lane already switched (a crash after step 3). */
export async function completeCatalogRelocation(context: StoreContext): Promise<CatalogRelocationReceipt | null> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote" || !existsSync(location.dbPath)) return null;
  const receipt = await readCatalogRelocationReceipt(context);
  if (receipt === null) return null;
  let lane = await readLaneSnapshot(location);
  if (receipt.phase === "done") {
    if (lane.carriesCatalog) throw completedReceiptBesideCatalog(receipt);
    lane = await loadCatalogArchive(location, lane);
    validatedArchiveForReceipt(receipt, lane);
    return receipt;
  }
  if (lane.carriesCatalog) return receipt;
  lane = await loadCatalogArchive(location, lane);
  validatedArchiveForReceipt(receipt, lane);
  const execution = await readExecutionSnapshot(context);
  if (
    // hash-gate: authorized — staged_digest is the frozen copy this relocation receipt recorded; a different destination proves an execution-only writer landed after the stage, which the protocol never merges.
    execution.digest !== receipt.stagedDigest
  ) {
    throw divergedStage(receipt);
  }
  return finalizeReceipt(context);
}
