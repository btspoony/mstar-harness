/**
 * catalog-relocation.ts — the reviewed move of the document catalog out of the
 * collaboration lane and into the execution store.
 *
 * v8 promotes project identity to the lane's own `projects` table and drops the
 * three `catalog_*` tables, so the rows they hold must already live in
 * `store.db`. The move is one held collaboration transaction: revalidate under
 * the lock, advance/initialize the execution schema, stage the copy inside an
 * execution transaction, apply v8/v9 in the same held lane transaction, commit,
 * then finalize the receipt.
 *
 * `preflightUpgrade` is the read-only half: it evaluates every precondition and
 * classifies the receipt before any schema advance, so its refusals leave both
 * files exactly as they were. `relocateCatalogHome` is the write half; the lane
 * lock order is lane → execution, held across everything, and a crash after the
 * stage leaves a `staged` receipt that the next run resumes or safely re-stages.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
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
  storeDbPath,
  upgradeStore,
  type MigrationContext,
  type StoreContext,
  type StoreDb,
} from "./store-db.js";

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
  action: "none" | "finalize" | "fresh" | "resume" | "restage";
  lane: LaneSnapshot | null;
  receipt: CatalogRelocationReceipt | null;
  execution: ExecutionSnapshot;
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

function tableNames(db: StoreDb): Set<string> {
  return new Set(
    (db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name?: unknown }>).map((row) =>
      String(row.name),
    ),
  );
}

function scalarOf(db: StoreDb, sql: string): number {
  const row = db.prepare(sql).get() as { n?: unknown } | undefined;
  return typeof row?.n === "number" ? row.n : 0;
}

function occupancyOf(db: StoreDb): number {
  return (
    scalarOf(db, "select count(*) as n from catalog_entities") +
    scalarOf(db, "select count(*) as n from catalog_links") +
    scalarOf(db, "select count(*) as n from catalog_operations")
  );
}

/** Canonical JSON (sorted object keys), so one row set always digests the same. */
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

/** The rows exactly as the execution store will hold them (project excluded, roadmap reclassified). */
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

function readExecutionRows(db: StoreDb): CopyRows {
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
    return {
      schemaVersion,
      state: meta.authority_state,
      storeId: meta.store_id,
      epoch: meta.authority_epoch,
      revision: meta.revision,
      catalogRevision,
      pendingJournals,
      carriesCatalog,
    };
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
    const occupied = occupancyOf(handle.db);
    return {
      present: true,
      active: authority?.authority_state === "active",
      storeId: typeof authority?.store_id === "string" ? authority.store_id : null,
      occupied,
      digest: digestOfRows(readExecutionRows(handle.db)),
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
  const lane = await readLaneSnapshot(location);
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
    if (receipt.sourceStoreId !== lane.storeId || receipt.sourceEpoch !== lane.epoch) throw staleReceipt(receipt, lane);
    if (receipt.phase === "done") {
      if (lane.carriesCatalog) {
        throw new StoreError(
          "store.upgrade-state-changed",
          `The execution store records a completed catalog relocation from lane ${receipt.sourceStoreId} epoch ` +
            `${String(receipt.sourceEpoch)}, but the lane still holds the catalog tables. Restore the verified pair; nothing ` +
            `was copied twice.`,
        );
      }
      return { action: "none", lane, receipt, execution };
    }
    if (lane.carriesCatalog) {
      if (
        // hash-gate: authorized — staged_digest is the frozen copy this relocation receipt recorded; a different destination proves an execution-only writer landed after the stage, which the protocol never merges.
        execution.digest !== receipt.stagedDigest
      ) {
        throw new StoreError(
          "store.upgrade-state-changed",
          `The execution catalog no longer matches the staged digest recorded for lane ${receipt.sourceStoreId} epoch ` +
            `${String(receipt.sourceEpoch)}: something other than the relocation wrote to it after the stage. Reconcile that ` +
            `writer's rows (or restore the store from its verified backup) before re-running "mstar store upgrade". ` +
            `Nothing was written.`,
        );
      }
      const unchanged =
        receipt.sourceRevision === lane.revision && receipt.sourceCatalogRevision === lane.catalogRevision;
      return { action: unchanged ? "resume" : "restage", lane, receipt, execution };
    }
    return { action: "finalize", lane, receipt, execution };
  }

  if (!lane.carriesCatalog) return { action: "none", lane, receipt, execution };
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
): Promise<boolean> {
  const handle = await openStore(context, "write");
  try {
    handle.db.exec("begin immediate");
    try {
      const receiptRow = readReceiptRow(handle.db);
      let stage = true;
      if (receiptRow === undefined) {
        const occupied = occupancyOf(handle.db);
        if (occupied > 0) {
          throw new StoreError(
            "store.upgrade-state-changed",
            `The execution store already holds ${String(occupied)} catalog row(s) while this lane still carries its catalog. ` +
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
        if (receipt.phase === "done") {
          throw new StoreError(
            "store.upgrade-state-changed",
            "The execution store records a completed relocation while the lane still carries its catalog; restore the pair. " +
              "Nothing was written.",
          );
        }
        if (
          // hash-gate: authorized — staged_digest is the frozen copy this relocation receipt recorded; a different destination proves an execution-only writer landed after the stage, which the protocol never merges.
          digestOfRows(readExecutionRows(handle.db)) !== receipt.stagedDigest
        ) {
          throw new StoreError(
            "store.upgrade-state-changed",
            "The execution catalog no longer matches the staged digest recorded for the lane: something other than the " +
              "relocation wrote to it after the stage. Reconcile that writer's rows (or restore the store from its verified " +
              'backup) before re-running "mstar store upgrade". Nothing was written.',
          );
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
    /** The CLI's schema advance (it owns lazy attestation generation). */
    advanceExecution?: () => Promise<unknown>;
  },
): Promise<CatalogRelocationReceipt | null> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote" || !existsSync(location.dbPath)) return null;

  const planned = await preflightUpgrade(context);
  if (planned.action === "none") return planned.receipt;
  if (planned.action === "finalize") return finalizeReceipt(context);

  return withCatalogRelocationLaneHeld(context, async ({ db: laneDb, meta }) => {
    // Step 1 — locked revalidation. The preflight already proved the shape; a
    // writer that landed between preflight and this lock is caught here.
    const locked = await readLaneSnapshot(location);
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

    // Step 2 — execution schema first (inside the held lane), then stage.
    if (options.advanceExecution !== undefined) await options.advanceExecution();
    else await advanceExecutionSchema(context, options.operator, options.attestation);

    if (!existsSync(storeDbPath(context))) {
      throw new StoreError("store.not-initialized", "The execution store was not created by the schema advance; nothing was written.");
    }
    const tables = tableNames(laneDb);
    if (!tables.has("catalog_entities")) {
      throw new StoreError("store.corrupt", "The lane lost its catalog tables under the relocation lock; nothing was written.");
    }
    const rows = normalizeRows(readLaneRows(laneDb));
    relocationBeforeStageForTest?.();
    if (await stageOn(context, locked, rows, digestOfRows(rows))) relocationStageGapForTest?.();

    // Step 3 — switch in the same held transaction; the lane snapshot cannot
    // move while this process holds the write lock.
    applyCollaborationLadder(laneDb, location.dbPath);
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
    return null;
  }).then(async () => finalizeReceipt(context));
}

/** Finalize a staged receipt whose lane already switched (a crash after step 3). */
export async function completeCatalogRelocation(context: StoreContext): Promise<CatalogRelocationReceipt | null> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote" || !existsSync(location.dbPath)) return null;
  const receipt = await readCatalogRelocationReceipt(context);
  if (receipt === null || receipt.phase === "done") return receipt;
  const lane = await readLaneSnapshot(location);
  if (lane.carriesCatalog) return receipt;
  return finalizeReceipt(context);
}
