/**
 * catalog-relocation.test.ts — the reviewed move of the document catalog from
 * the v7 collaboration lane into the execution store.
 *
 * Fixtures build a real v7 lane (the ordered immutable migrations v1..v7, one
 * ledger row each) beside a fresh v24 execution store, then run the public
 * `store upgrade` steps: stage, lane switch, finalize. The assertions read the
 * two databases directly; they never depend on catalog verbs, which move to the
 * execution store in a later task.
 */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { afterAll, expect, test } from "bun:test";
import { resolveCollaborationLocation, type CollaborationLocation } from "./collaboration-identity.js";
import {
  COLLABORATION_MIGRATIONS,
  upgradeCollaborationStore,
  upgradeExistingCollaborationStore,
  writeCollaborationBinding,
} from "./collaboration-store.js";
import {
  MIGRATIONS,
  SCHEMA_VERSION_TABLE_SQL,
  initializeStore,
  migrationChecksum,
  openStore,
  storeDbPath,
  type StoreContext,
} from "./store-db.js";
import { completeCatalogRelocation, prepareCatalogRelocation, readCatalogRelocationReceipt } from "./catalog-relocation.js";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-catalog-relocation-")));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

let sequence = 0;

function contextAt(name: string): StoreContext {
  const checkout = join(ROOT, `${name}-${sequence++}`);
  mkdirSync(checkout, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: checkout, stdio: "ignore" });
  writeFileSync(join(checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=catalog-relocation-${randomUUID()}\n`);
  const harnessDir = join(checkout, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { harnessDir, checkoutRoot: checkout };
}

const LANE_STORE_ID = "lane-store";
const LANE_CATALOG_REVISION = 5;
const AT = "2026-11-21T00:00:00.000Z";

/** A real v7 lane with its own ledger and an ACTIVE meta singleton. */
function writeV7Lane(location: CollaborationLocation, seed: (db: DatabaseSync) => void): void {
  // A fresh repository identity still resolves under the user's home; drop a
  // leftover lane from an earlier run of the same id.
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(`${location.dbPath}${suffix}`, { force: true });
  mkdirSync(dirname(location.dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(location.dbPath);
  try {
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of COLLABORATION_MIGRATIONS.slice(0, 7)) {
      db.exec(migration.sql);
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        migration.version, migration.name, migrationChecksum(migration), AT,
      );
    }
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "catalog_revision, created_at, activated_at) values (1, ?, 'local', ?, 'active', 1, 2, ?, ?, ?)",
    ).run(location.repoKey, LANE_STORE_ID, LANE_CATALOG_REVISION, AT, AT);
    seed(db);
  } finally {
    db.close();
  }
  chmodSync(location.dbPath, 0o600);
}

function seedCatalog(db: DatabaseSync): void {
  db.exec(`
insert into catalog_entities(kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, revision, registered_at, updated_at, source_hash)
values ('project', 'p-one', 'Project One', null, 'projects', 'p-one/roadmap.md', null, 'active', 3, '${AT}', '${AT}', null);
insert into catalog_entities(kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, revision, registered_at, updated_at, source_hash)
values ('plan', 'plan-one', 'Plan One', null, 'plans', 'plan-one.md', null, 'active', 4, '${AT}', '${AT}', 'plan-hash');
insert into catalog_entities(kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, revision, registered_at, updated_at, source_hash)
values ('document', 'doc-one', 'Doc One', null, 'knowledge', 'notes/one.md', 'knowledge', 'active', 2, '${AT}', '${AT}', null);
insert into catalog_links(from_kind, from_id, relation, to_kind, to_id, ordinal)
values ('plan', 'plan-one', 'belongs-to', 'project', 'p-one', null);
insert into catalog_links(from_kind, from_id, relation, to_kind, to_id, ordinal)
values ('plan', 'plan-one', 'documents', 'document', 'doc-one', 0);
insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, after_versions_json, result_json, created_at, updated_at)
values ('op-committed', 'hash', 'committed', '{}', '{}', '{}', '{}', '${AT}', '${AT}');
`);
}

async function initExecution(context: StoreContext): Promise<{ storeId: string }> {
  const handle = await initializeStore(context);
  try {
    return { storeId: handle.storeId };
  } finally {
    handle.close();
  }
}

function seedExecutionPin(context: StoreContext, pinStoreId: string): void {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    db.exec(`
insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at)
values ('wf-one', 1, null, '{}', '${AT}', '${AT}');
insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json)
values ('wf-one', 'plan-one', 1, 0, '{}', '{}');
insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash, catalog_pin_json)
values ('wf-one', 'plan-one', 1, '{}', 'hash', '{"store_id":"${pinStoreId}","entity_revision":4,"document_hash":"d","relation_hash":"r"}');
`);
  } finally {
    db.close();
  }
}

async function laneAndContext(name: string): Promise<{ context: StoreContext; location: CollaborationLocation }> {
  const context = contextAt(name);
  const location = resolveCollaborationLocation(context);
  writeV7Lane(location, seedCatalog);
  writeCollaborationBinding(context, {
    repoKey: location.repoKey,
    mode: location.mode,
    storeId: LANE_STORE_ID,
    epoch: 1,
    binding: "active",
  });
  return { context, location };
}

test("stage copies the non-project catalog, rewrites pins and preserves the counter; the switch then drops the lane tables", async () => {
  const { context, location } = await laneAndContext("happy");
  const { storeId } = await initExecution(context);
  seedExecutionPin(context, LANE_STORE_ID);

  const staged = await prepareCatalogRelocation(context);
  expect(staged).toMatchObject({
    phase: "staged",
    sourceStoreId: LANE_STORE_ID,
    sourceEpoch: 1,
    sourceCatalogRevision: LANE_CATALOG_REVISION,
    entityCount: 2,
    linkCount: 2,
  });

  await upgradeExistingCollaborationStore(context, "ops-engineer");
  const done = await completeCatalogRelocation(context);
  expect(done).toMatchObject({ phase: "done" });
  expect(await readCatalogRelocationReceipt(context)).toMatchObject({ phase: "done" });

  const execution = await openStore(context, "read");
  try {
    const entities = execution.db
      .prepare("select kind, id from catalog_entities order by kind, id")
      .all() as Array<{ kind: string; id: string }>;
    expect(entities.map((row) => `${row.kind}:${row.id}`)).toEqual(["document:doc-one", "plan:plan-one"]);
    expect(execution.db.prepare("select count(*) as n from catalog_links").get()).toEqual({ n: 2 });
    expect(execution.db.prepare("select operation_id from catalog_operations").all()).toEqual([{ operation_id: "op-committed" }]);
    expect(execution.db.prepare("select catalog_revision as r from store_meta where id = 1").get()).toEqual({
      r: LANE_CATALOG_REVISION,
    });
    const pin = execution.db
      .prepare("select catalog_pin_json as p from execution_inputs where workflow_id = 'wf-one' and plan_id = 'plan-one'")
      .get() as { p: string };
    expect(JSON.parse(pin.p)).toMatchObject({ store_id: storeId, entity_revision: 4 });
  } finally {
    execution.close();
  }

  const lane = new DatabaseSync(location.dbPath);
  try {
    const tables = (lane.prepare("select name from sqlite_master where type='table'").all() as Array<{ name: string }>).map(
      (row) => row.name,
    );
    expect(tables.filter((table) => table.startsWith("catalog_"))).toEqual([]);
    expect(lane.prepare("select project_id, title, revision from projects").all()).toEqual([
      { project_id: "p-one", title: "Project One", revision: 3 },
    ]);
  } finally {
    lane.close();
  }
});

test("a pending catalog journal or a non-empty execution catalog refuses before either file is written", async () => {
  const journal = await laneAndContext("pending-journal");
  const journalLane = new DatabaseSync(journal.location.dbPath);
  try {
    journalLane
      .prepare(
        "insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, " +
          "after_versions_json, created_at, updated_at) values ('op-live', 'hash', 'prepared', '{}', '{}', '{}', ?, ?)",
      )
      .run(AT, AT);
  } finally {
    journalLane.close();
  }
  await initExecution(journal.context);
  await expect(prepareCatalogRelocation(journal.context)).rejects.toMatchObject({
    code: "collaboration.cutover-not-quiescent",
  });
  const untouched = await openStore(journal.context, "read");
  try {
    expect(untouched.db.prepare("select count(*) as n from catalog_entities").get()).toEqual({ n: 0 });
    expect(untouched.db.prepare("select count(*) as n from catalog_relocation").get()).toEqual({ n: 0 });
  } finally {
    untouched.close();
  }

  const occupied = await laneAndContext("occupied");
  await initExecution(occupied.context);
  const execution = new DatabaseSync(storeDbPath(occupied.context));
  try {
    execution.exec(
      `insert into catalog_entities(kind, id, title, root_kind, relative_path, revision, registered_at, updated_at)
       values ('plan', 'foreign-plan', 'Foreign', 'plans', 'foreign.md', 1, '${AT}', '${AT}')`,
    );
  } finally {
    execution.close();
  }
  await expect(prepareCatalogRelocation(occupied.context)).rejects.toMatchObject({
    code: "store.upgrade-state-changed",
  });
});

test("a crash after the stage resumes at the switch, and a crash after the switch resumes at the finalize", async () => {
  const { context, location } = await laneAndContext("resume");
  await initExecution(context);

  const staged = await prepareCatalogRelocation(context);
  expect(staged?.phase).toBe("staged");
  // Re-running the stage is a no-op: one receipt, one row set.
  expect((await prepareCatalogRelocation(context))?.phase).toBe("staged");
  const twice = await openStore(context, "read");
  try {
    expect(twice.db.prepare("select count(*) as n from catalog_relocation").get()).toEqual({ n: 1 });
    expect(twice.db.prepare("select count(*) as n from catalog_entities").get()).toEqual({ n: 2 });
  } finally {
    twice.close();
  }

  // Simulate the crash between the switch commit and the finalize: the lane is
  // v9, the receipt still reads `staged`.
  await upgradeCollaborationStore(context, "ops-engineer");
  expect((await readCatalogRelocationReceipt(context))?.phase).toBe("staged");
  expect((await prepareCatalogRelocation(context))?.phase).toBe("staged");
  expect((await completeCatalogRelocation(context))?.phase).toBe("done");
  const lane = new DatabaseSync(location.dbPath);
  try {
    expect((lane.prepare("select max(version) as v from schema_version").get() as { v: number }).v).toBe(
      COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version,
    );
  } finally {
    lane.close();
  }
});

test("a direct lane upgrade cannot drop catalog rows without a staged relocation", async () => {
  const { context } = await laneAndContext("guard");
  await initExecution(context);
  await expect(upgradeCollaborationStore(context, "ops-engineer")).rejects.toMatchObject({
    code: "store.upgrade-state-changed",
  });
  const execution = await openStore(context, "read");
  try {
    expect(execution.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
  } finally {
    execution.close();
  }
});
