/**
 * catalog-relocation.ts — the reviewed move of the document catalog out of the
 * collaboration lane and into the execution store.
 *
 * Until schema v8 the lane was the catalog home. v8 promotes project identity
 * to the lane's own `projects` table and drops the three `catalog_*` tables, so
 * the rows they hold must already live in `store.db` before that migration
 * runs. This module owns that move as three ordered steps over two files:
 *
 * 1. stage    — one execution transaction copies the non-project entities,
 *               every link, the committed journal rows and the counter, rewrites
 *               the recorded pin store ids and records `catalog_relocation`.
 * 2. switch   — the caller advances the collaboration lane through v8/v9; this
 *               module never applies it, so the lane's own upgrade keeps its
 *               binding and ladder proofs.
 * 3. finalize — one execution transaction marks the receipt `done`.
 *
 * Each step is atomic on one file, so re-running `store upgrade` after a crash
 * resumes where the committed state says: a `staged` receipt with a v7 lane
 * runs the switch, a `staged` receipt with a v8+ lane finalizes.
 *
 * Nothing here merges two catalogs. A lane that still holds catalog rows while
 * the execution catalog is already populated refuses, and a pending catalog
 * journal refuses before either file is written.
 */
import { existsSync } from "node:fs";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import {
  StoreError,
  assertNoOpenCompositeReservations,
  busyTimeoutMs,
  connect,
  nowRfc3339,
  openStore,
  storeDbPath,
  type StoreContext,
  type StoreDb,
} from "./store-db.js";

/** The receipt a `store upgrade` records for the one relocation it performs. */
export type CatalogRelocationReceipt = Readonly<{
  version: 1;
  phase: "staged" | "done";
  sourceStoreId: string;
  sourceEpoch: number;
  sourceCatalogRevision: number;
  entityCount: number;
  linkCount: number;
  catalogRevision: number;
  stagedAt: string;
  doneAt: string | null;
}>;

const CATALOG_ENTITIES = "catalog_entities";
const CATALOG_LINKS = "catalog_links";
const CATALOG_OPERATIONS = "catalog_operations";

const ENTITY_COLUMNS = [
  "kind", "id", "title", "description", "root_kind", "relative_path", "document_kind", "lifecycle",
  "revision", "registered_at", "updated_at", "source_hash",
] as const;
const LINK_COLUMNS = ["from_kind", "from_id", "relation", "to_kind", "to_id", "ordinal"] as const;
const OPERATION_COLUMNS = [
  "operation_id", "request_hash", "phase", "catalog_delta_json", "before_versions_json", "after_versions_json",
  "result_json", "created_at", "updated_at",
] as const;

type LaneSnapshot = Readonly<{
  schemaVersion: number;
  state: string;
  storeId: string;
  epoch: number;
  catalogRevision: number;
  entities: readonly unknown[][];
  links: readonly unknown[][];
  operations: readonly unknown[][];
  pendingJournals: readonly string[];
  carriesCatalog: boolean;
}>;

function tableNames(db: StoreDb): Set<string> {
  const rows = db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name?: unknown }>;
  return new Set(rows.map((row) => String(row.name)));
}

function columnsOf(db: StoreDb, table: string): Set<string> {
  return new Set(
    (db.prepare(`pragma table_info(${table})`).all() as Array<{ name?: unknown }>).map((row) => String(row.name)),
  );
}

function scalarOf(db: StoreDb, sql: string, ...args: unknown[]): number {
  const row = db.prepare(sql).get(...args) as { n?: unknown } | undefined;
  return typeof row?.n === "number" ? row.n : 0;
}

function laneRefusal(dbPath: string, detail: string): StoreError {
  return new StoreError(
    "collaboration.unreadable",
    `The collaboration lane at ${dbPath} cannot be read for the catalog relocation (${detail}). Nothing was written.`,
  );
}

/** One consistent read of the lane: meta, applied version, catalog rows. */
async function readLane(location: Readonly<{ dbPath: string }>): Promise<LaneSnapshot> {
  const db = await connect(location.dbPath, "read", busyTimeoutMs(), { noCreate: true, keepJournalMode: true });
  try {
    db.exec("begin");
    try {
      const tables = tableNames(db);
      if (!tables.has("collaboration_meta") || !tables.has("schema_version")) {
        throw laneRefusal(location.dbPath, "its meta or schema ledger is missing");
      }
      const meta = db
        .prepare("select store_id, authority_state, authority_epoch from collaboration_meta where id = 1")
        .get() as { store_id?: unknown; authority_state?: unknown; authority_epoch?: unknown } | undefined;
      if (typeof meta?.store_id !== "string" || typeof meta.authority_state !== "string" || typeof meta.authority_epoch !== "number") {
        throw laneRefusal(location.dbPath, "collaboration_meta is missing or malformed");
      }
      const versionRow = db.prepare("select max(version) as n, count(*) as c from schema_version").get() as
        | { n?: unknown; c?: unknown }
        | undefined;
      const schemaVersion = typeof versionRow?.n === "number" ? versionRow.n : 0;
      if (schemaVersion < 1 || versionRow?.c !== schemaVersion) {
        throw laneRefusal(location.dbPath, "its schema ledger is not contiguous");
      }
      const carriesCatalog = tables.has(CATALOG_ENTITIES);
      const catalogRevision = columnsOf(db, "collaboration_meta").has("catalog_revision")
        ? scalarOf(db, "select catalog_revision as n from collaboration_meta where id = 1")
        : 0;
      const entities: unknown[][] = [];
      const links: unknown[][] = [];
      const operations: unknown[][] = [];
      let pendingJournals: string[] = [];
      if (carriesCatalog) {
        for (const row of db
          .prepare(`select ${ENTITY_COLUMNS.join(", ")} from catalog_entities order by kind, id`)
          .all() as Array<Record<string, unknown>>) {
          entities.push(ENTITY_COLUMNS.map((column) => row[column]));
        }
        if (tables.has(CATALOG_LINKS)) {
          for (const row of db
            .prepare(`select ${LINK_COLUMNS.join(", ")} from catalog_links order by ${LINK_COLUMNS.join(", ")}`)
            .all() as Array<Record<string, unknown>>) {
            links.push(LINK_COLUMNS.map((column) => row[column]));
          }
        }
        if (tables.has(CATALOG_OPERATIONS)) {
          for (const row of db
            .prepare(
              `select ${OPERATION_COLUMNS.join(", ")} from catalog_operations where phase = 'committed' ` +
                "order by operation_id",
            )
            .all() as Array<Record<string, unknown>>) {
            operations.push(OPERATION_COLUMNS.map((column) => row[column]));
          }
          pendingJournals = (
            db
              .prepare(
                "select operation_id from catalog_operations where phase in ('prepared','execution-written') " +
                  "order by operation_id",
              )
              .all() as Array<{ operation_id?: unknown }>
          ).map((row) => String(row.operation_id));
        }
      }
      db.exec("commit");
      return {
        schemaVersion,
        state: meta.authority_state,
        storeId: meta.store_id,
        epoch: meta.authority_epoch,
        catalogRevision,
        entities,
        links,
        operations,
        pendingJournals,
        carriesCatalog,
      };
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error;
    }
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
    entityCount: Number(row.entity_count),
    linkCount: Number(row.link_count),
    catalogRevision,
    stagedAt: String(row.staged_at),
    doneAt: typeof row.done_at === "string" ? row.done_at : null,
  };
}

function receiptRowOn(db: StoreDb): Record<string, unknown> | undefined {
  if (!tableNames(db).has("catalog_relocation")) return undefined;
  return db
    .prepare(
      "select source_store_id, source_epoch, source_catalog_revision, entity_count, link_count, phase, staged_at, done_at " +
        "from catalog_relocation where id = 1",
    )
    .get() as Record<string, unknown> | undefined;
}

/** The recorded relocation receipt, or `null` when this store never relocated. */
export async function readCatalogRelocationReceipt(context: StoreContext): Promise<CatalogRelocationReceipt | null> {
  if (!existsSync(storeDbPath(context))) return null;
  const handle = await openStore(context, "read");
  try {
    const row = receiptRowOn(handle.db);
    if (row === undefined) return null;
    const catalogRevision = scalarOf(handle.db, "select catalog_revision as n from store_meta where id = 1");
    return receiptFromRow(row, catalogRevision);
  } finally {
    handle.close();
  }
}

/**
 * Step 1 of the public `store upgrade` order: run the preconditions and copy the
 * lane's catalog into the execution store. A lane that already lost its catalog
 * tables, or that is not ACTIVE, is not a relocation source and answers the
 * existing receipt (or `null`).
 *
 * Preconditions, evaluated before any write:
 * - the Task 2 legacy-composite guard (`store.upgrade-composite-open`);
 * - no pending catalog journal (`collaboration.cutover-not-quiescent`);
 * - an empty execution catalog (`store.upgrade-state-changed`, never a merge).
 */
export async function prepareCatalogRelocation(context: StoreContext): Promise<CatalogRelocationReceipt | null> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote" || !existsSync(location.dbPath)) return null;
  const lane = await readLane(location);
  if (!lane.carriesCatalog) {
    const receipt = await readCatalogRelocationReceipt(context);
    if (receipt !== null && receipt.phase === "staged") return receipt;
    return receipt !== null && receipt.phase === "done" ? receipt : null;
  }
  if (lane.state !== "active") return null;
  const receipt = await readCatalogRelocationReceipt(context);
  if (receipt !== null) {
    if (receipt.phase === "done") {
      throw new StoreError(
        "store.corrupt",
        `The execution store records a completed catalog relocation from generation ${receipt.sourceStoreId} epoch ` +
          `${String(receipt.sourceEpoch)}, but the collaboration lane still holds the catalog tables. The lane was replaced ` +
          `or restored from a pre-relocation image after the move committed; nothing was copied twice.`,
      );
    }
    if (
      receipt.sourceStoreId !== lane.storeId ||
      receipt.sourceEpoch !== lane.epoch ||
      receipt.sourceCatalogRevision !== lane.catalogRevision
    ) {
      throw new StoreError(
        "store.upgrade-state-changed",
        `The staged catalog relocation was taken from lane ${receipt.sourceStoreId} epoch ${String(receipt.sourceEpoch)} ` +
          `catalog revision ${String(receipt.sourceCatalogRevision)}, while the lane now reads ${lane.storeId} epoch ` +
          `${String(lane.epoch)} catalog revision ${String(lane.catalogRevision)}. Those rows were never copied as staged, so ` +
          `the switch would lose them; reconcile the lane (or restore the store from its verified backup) before re-running ` +
          `"mstar store upgrade". Nothing was written.`,
      );
    }
    return receipt;
  }
  return stageCatalogRelocation(context, location, lane);
}

async function stageCatalogRelocation(
  context: StoreContext,
  location: Readonly<{ dbPath: string }>,
  lane: LaneSnapshot,
): Promise<CatalogRelocationReceipt> {
  await assertNoOpenCompositeReservations(context);
  if (lane.pendingJournals.length > 0) {
    throw new StoreError(
      "collaboration.cutover-not-quiescent",
      `The collaboration lane still holds unsettled catalog journal row(s): ` +
        `${lane.pendingJournals.map((id) => `catalog operation ${id}`).join(", ")}. A catalog operation is settled by the ` +
        `verb that wrote it or by "mstar catalog reconcile --abort --operation-id <id>"; then re-run "mstar store upgrade". ` +
        `Nothing was written.`,
      { operations: lane.pendingJournals },
    );
  }
  const handle = await openStore(context, "write");
  try {
    handle.db.exec("begin immediate");
    try {
      const existing = receiptRowOn(handle.db);
      if (existing !== undefined) {
        handle.db.exec("commit");
        return receiptFromRow(existing, scalarOf(handle.db, "select catalog_revision as n from store_meta where id = 1"));
      }
      const occupied =
        scalarOf(handle.db, "select count(*) as n from catalog_entities") +
        scalarOf(handle.db, "select count(*) as n from catalog_links") +
        scalarOf(handle.db, "select count(*) as n from catalog_operations");
      if (occupied > 0) {
        throw new StoreError(
          "store.upgrade-state-changed",
          `The execution store already holds ${String(occupied)} document-catalog row(s), so it is not an empty destination ` +
            `for the collaboration lane's catalog. Two catalogs are never merged: reconcile the unexpected rows (or restore ` +
            `the store from its verified backup) and re-run "mstar store upgrade". Nothing was written.`,
          { occupied },
        );
      }
      // The lane snapshot this stage copies must be the state the switch reads:
      // re-read it inside the execution transaction so a concurrent lane write
      // cannot slip between the plan and the copy.
      const fresh = await readLane(location);
      if (fresh.storeId !== lane.storeId || fresh.epoch !== lane.epoch || fresh.catalogRevision !== lane.catalogRevision) {
        throw new StoreError(
          "store.upgrade-state-changed",
          `The collaboration lane moved while the catalog relocation was starting (store ${lane.storeId} epoch ` +
            `${String(lane.epoch)} catalog revision ${String(lane.catalogRevision)} -> store ${fresh.storeId} epoch ` +
            `${String(fresh.epoch)} catalog revision ${String(fresh.catalogRevision)}). Stop the writers and re-run ` +
            `"mstar store upgrade". Nothing was written.`,
        );
      }
      const storeId = handle.storeId;
      const insertEntity = handle.db.prepare(
        `insert into catalog_entities(${ENTITY_COLUMNS.join(", ")}) values (${ENTITY_COLUMNS.map(() => "?").join(", ")})`,
      );
      let entityCount = 0;
      for (const row of fresh.entities) {
        const values = [...row];
        if (values[0] === "project") continue;
        const documentKind = values[6];
        if (documentKind === "roadmap") values[6] = "other";
        insertEntity.run(...values);
        entityCount += 1;
      }
      const insertLink = handle.db.prepare(
        `insert into catalog_links(${LINK_COLUMNS.join(", ")}) values (${LINK_COLUMNS.map(() => "?").join(", ")})`,
      );
      for (const row of fresh.links) insertLink.run(...row);
      const insertOperation = handle.db.prepare(
        `insert into catalog_operations(${OPERATION_COLUMNS.join(", ")}) values (${OPERATION_COLUMNS.map(() => "?").join(", ")})`,
      );
      for (const row of fresh.operations) insertOperation.run(...row);
      handle.db.prepare("update store_meta set catalog_revision = ? where id = 1").run(fresh.catalogRevision);
      rewritePins(handle.db, fresh.storeId, storeId);
      handle.db
        .prepare(
          "insert into catalog_relocation(id, source_store_id, source_epoch, source_catalog_revision, entity_count, " +
            "link_count, phase, staged_at) values (1, ?, ?, ?, ?, ?, 'staged', ?)",
        )
        .run(fresh.storeId, fresh.epoch, fresh.catalogRevision, entityCount, fresh.links.length, nowRfc3339());
      handle.db.exec("commit");
      return {
        version: 1,
        phase: "staged",
        sourceStoreId: fresh.storeId,
        sourceEpoch: fresh.epoch,
        sourceCatalogRevision: fresh.catalogRevision,
        entityCount,
        linkCount: fresh.links.length,
        catalogRevision: fresh.catalogRevision,
        stagedAt: nowRfc3339(),
        doneAt: null,
      };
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

/** A pin records the store that owned the selection; the execution store owns it now. */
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
    type Row = Record<string, unknown>;
    const rows = db
      .prepare(`select ${key.join(", ")}, ${column} from ${table} where ${column} is not null and ${column} <> ''`)
      .all() as Row[];
    for (const row of rows) {
      const next = rewrite(row[column]);
      if (next === null) continue;
      const where = key.map((entry) => `${entry} = ?`).join(" and ");
      db.prepare(`update ${table} set ${column} = ? where ${where}`).run(next, ...key.map((entry) => row[entry]));
    }
  }
}

/**
 * Step 3: mark the receipt `done` once the lane no longer carries catalog
 * tables. A lane still at v7 means the switch never committed, so the caller
 * must run it first; answering the staged receipt lets `store upgrade` resume in
 * order.
 */
export async function completeCatalogRelocation(context: StoreContext): Promise<CatalogRelocationReceipt | null> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote" || !existsSync(location.dbPath)) return null;
  const receipt = await readCatalogRelocationReceipt(context);
  if (receipt === null || receipt.phase === "done") return receipt;
  const lane = await readLane(location);
  if (lane.carriesCatalog) return receipt;
  const handle = await openStore(context, "write");
  try {
    handle.db.exec("begin immediate");
    try {
      const at = nowRfc3339();
      const changed = handle.db
        .prepare("update catalog_relocation set phase = 'done', done_at = ? where id = 1 and phase = 'staged'")
        .run(at) as { changes?: number };
      handle.db.exec("commit");
      if (Number(changed.changes ?? 0) === 0) return await readCatalogRelocationReceipt(context);
      return { ...receipt, phase: "done", doneAt: at };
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
