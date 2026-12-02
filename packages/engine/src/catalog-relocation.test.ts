/** see packages/engine/src/catalog-relocation.ts for the relocation contract under test. */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { afterAll, expect, test } from "bun:test";
import { readExecutionCatalogPin } from "./coordination.js";
import { registerProject } from "./project.js";
import { resolveCollaborationLocation, type CollaborationLocation } from "./collaboration-identity.js";
import {
  ACTIVATION_PROTOCOL_VERSION,
  backupRepositoryStores,
  restoreCollaborationBackup,
  type ActivationAttestation,
} from "./store-activation.js";
import {
  COLLABORATION_MIGRATIONS,
  COLLABORATION_SOURCE_DROP_TABLES,
  adoptCollaborationBinding,
  upgradeCollaborationStore,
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
import {
  completeCatalogRelocation,
  preflightUpgrade,
  readCatalogRelocationReceipt,
  relocateCatalogHome,
  setCatalogRelocationBeforeStageForTest,
  setCatalogRelocationStageGapForTest,
} from "./catalog-relocation.js";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-catalog-relocation-")));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

let sequence = 0;

function contextAt(name: string, repoId = `catalog-relocation-${randomUUID()}`): StoreContext {
  const checkout = join(ROOT, `${name}-${sequence++}`);
  mkdirSync(checkout, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: checkout, stdio: "ignore" });
  writeFileSync(join(checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoId}\n`);
  const harnessDir = join(checkout, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { harnessDir, checkoutRoot: checkout };
}

const LANE_STORE_ID = "00000000-0000-4000-8000-000000000001";
const LANE_CATALOG_REVISION = 5;
const AT = "2026-11-21T00:00:00.000Z";

function restoreAttestation(): ActivationAttestation {
  return {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: AT,
    operator: { actor: "ops-engineer", authorizationRef: "catalog-relocation-restore-fixture" },
    consumers: [{
      entryId: "coordinator-fixture",
      kind: "coordinator",
      entrypoint: "/fixture/coordinator.js",
      runtime: "node",
      runtimeVersion: "99.0.0",
      version: "0.0.0-fixture",
      current: true,
      disposition: "reloaded",
    }],
    stoppedSessions: [],
  };
}

function writeLane(location: CollaborationLocation, migrations: number, seed?: (db: DatabaseSync) => void): void {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(`${location.dbPath}${suffix}`, { force: true });
  mkdirSync(dirname(location.dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(location.dbPath);
  try {
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of COLLABORATION_MIGRATIONS.slice(0, migrations)) {
      db.exec(migration.sql);
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        migration.version, migration.name, migrationChecksum(migration), AT,
      );
    }
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "catalog_revision, created_at, activated_at) values (1, ?, 'local', ?, 'active', 1, 2, ?, ?, ?)",
    ).run(location.repoKey, LANE_STORE_ID, LANE_CATALOG_REVISION, AT, AT);
    seed?.(db);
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
insert into catalog_execution_bindings(workflow_id, catalog_kind, catalog_id, workflow_root_kind, workflow_relative_path, catalog_revision, input_hash, pin_json, operation_id)
values ('wf-one', 'plan', 'plan-one', 'plans', 'plan-one.md', 4, 'hash', '{"store_id":"${pinStoreId}","entity_revision":4,"document_hash":"d","relation_hash":"r","relativePath":"plans/plan-one.md"}', 'pin-one');
`);
  } finally {
    db.close();
  }
}

const PREVIOUS_SCHEMA = MIGRATIONS.find((migration) => migration.name === "milestone-effort-sessions")!.version;

function fencePreviousCutover(context: StoreContext, storeId: string): void {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    db.exec("pragma foreign_keys = off; begin immediate");
    db.prepare("delete from schema_version where version > ?").run(PREVIOUS_SCHEMA);
    db.exec("drop table catalog_relocation");
    db.exec("drop table catalog_project_identity_legacy");
    db.exec("drop table execution_collaboration_intents_legacy");
    db.exec("drop table legacy_input_retirement");
    db.exec("alter table store_meta drop column legacy_input_retirement");
    for (const table of ["catalog_entities", "catalog_links", "catalog_operations", ...COLLABORATION_SOURCE_DROP_TABLES]) {
      db.exec(`drop table if exists ${table}`);
    }
    db.prepare(
      "insert into collaboration_cutover(id, manifest_id, manifest_digest, source_store_id, source_epoch, " +
        "source_schema_version, source_revision, source_catalog_revision, target_store_id, target_epoch, backup_path, " +
        "fenced_at) values (1, 'manifest', 'digest', ?, 1, ?, 2, 5, ?, 1, '/backup/store.db', ?)",
    ).run(storeId, PREVIOUS_SCHEMA, LANE_STORE_ID, AT);
    db.exec("commit");
  } finally {
    db.close();
  }
}

function seedReceipt(
  context: StoreContext,
  overrides: Partial<{
    sourceStoreId: string;
    sourceEpoch: number;
    sourceCatalogRevision: number;
    sourceRevision: number;
    stagedDigest: string;
    phase: "staged" | "done";
  }> = {},
): void {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    db.prepare(
      "insert or replace into catalog_relocation(id, source_store_id, source_epoch, source_catalog_revision, " +
        "source_revision, entity_count, link_count, staged_digest, phase, staged_at, done_at) " +
        "values (1, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)",
    ).run(
      overrides.sourceStoreId ?? LANE_STORE_ID,
      overrides.sourceEpoch ?? 1,
      overrides.sourceCatalogRevision ?? LANE_CATALOG_REVISION - 1,
      overrides.sourceRevision ?? 2,
      overrides.stagedDigest ?? "fixture-digest",
      overrides.phase ?? "staged",
      AT,
      overrides.phase === "done" ? AT : null,
    );
  } finally {
    db.close();
  }
}

async function laneAndContext(name: string, seed?: (db: DatabaseSync) => void, migrations = 7, repoId?: string): Promise<{
  context: StoreContext;
  location: CollaborationLocation;
}> {
  const context = contextAt(name, repoId);
  const location = resolveCollaborationLocation(context);
  writeLane(location, migrations, seed);
  writeCollaborationBinding(context, {
    repoKey: location.repoKey,
    mode: location.mode,
    storeId: LANE_STORE_ID,
    epoch: 1,
    binding: "active",
  });
  return { context, location };
}

async function sharedLaneClones(name: string): Promise<{
  cloneA: { context: StoreContext; location: CollaborationLocation };
  cloneBContext: StoreContext;
}> {
  const repoId = `catalog-relocation-${randomUUID()}`;
  const cloneA = await laneAndContext(`${name}-a`, seedCatalog, 7, repoId);
  const cloneBContext = contextAt(`${name}-b`, repoId);
  expect(resolveCollaborationLocation(cloneBContext).dbPath).toBe(cloneA.location.dbPath);
  writeCollaborationBinding(cloneBContext, {
    repoKey: cloneA.location.repoKey,
    mode: cloneA.location.mode,
    storeId: LANE_STORE_ID,
    epoch: 1,
    binding: "active",
  });
  return { cloneA, cloneBContext };
}

function removeCatalogArchive(location: CollaborationLocation): void {
  const db = new DatabaseSync(location.dbPath);
  try {
    db.prepare("delete from collaboration_operations where operation_id like 'upgrade:catalog-archive:%'").run();
  } finally {
    db.close();
  }
}

async function laneVersion(location: CollaborationLocation): Promise<number> {
  const db = new DatabaseSync(location.dbPath, { readOnly: true });
  try {
    return (db.prepare("select max(version) as v from schema_version").get() as { v: number }).v;
  } finally {
    db.close();
  }
}

async function expectPinProof(context: StoreContext, storeId: string): Promise<void> {
  const execution = await openStore(context, "read");
  let pin: unknown;
  try {
    const input = execution.db
      .prepare("select catalog_pin_json as p from execution_inputs where workflow_id = 'wf-one' and plan_id = 'plan-one'")
      .get() as { p: string };
    const binding = execution.db
      .prepare("select pin_json as p from catalog_execution_bindings where workflow_id = 'wf-one' and catalog_id = 'plan-one'")
      .get() as { p: string };
    pin = JSON.parse(input.p);
    expect(pin).toMatchObject({ store_id: storeId, entity_revision: 4 });
    expect(JSON.parse(binding.p)).toMatchObject({ store_id: storeId, entity_revision: 4 });
  } finally {
    execution.close();
  }
  const state = await readExecutionCatalogPin({
    harnessRoot: context.harnessDir,
    workflowId: "wf-one",
    planId: "plan-one",
    row: {
      id: "wf-one",
      plan_id: "plan-one",
      title: "Plan One",
      file: "plans/plan-one.md",
      metadata: { catalog_pin: pin },
    },
  });
  expect(state).toMatchObject({
    source: "row",
    store: "active",
    current_revision: 4,
    catalog_moved: false,
    conflict: null,
  });
}

test("a fresh relocation copies the catalog, rewrites pins, keeps project identity and finalizes", async () => {
  const { context, location } = await laneAndContext("happy", seedCatalog);
  const { storeId } = await initExecution(context);
  seedExecutionPin(context, LANE_STORE_ID);

  expect((await preflightUpgrade(context)).action).toBe("fresh");
  const receipt = await relocateCatalogHome(context, { operator: "ops-engineer" });
  expect(receipt).toMatchObject({ phase: "done", entityCount: 2, linkCount: 2 });
  expect((await preflightUpgrade(context)).action).toBe("none");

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
  } finally {
    execution.close();
  }
  await expectPinProof(context, storeId);

  const lane = new DatabaseSync(location.dbPath);
  try {
    const tables = (lane.prepare("select name from sqlite_master where type='table'").all() as Array<{ name: string }>).map(
      (row) => row.name,
    );
    expect(tables.filter((table) => table.startsWith("catalog_"))).toEqual([]);
    expect(lane.prepare("select project_id, title, revision from projects").all()).toEqual([
      { project_id: "p-one", title: "Project One", revision: 3 },
    ]);
    expect(
      lane.prepare("select count(*) as n from collaboration_operations where operation_id like 'upgrade:catalog-archive:%'").get(),
    ).toEqual({ n: 1 });
  } finally {
    lane.close();
  }
});

test("a later clone imports the shared archive once and keeps the original catalog and pin proof", async () => {
  const { cloneA, cloneBContext } = await sharedLaneClones("clone");
  const storeA = await initExecution(cloneA.context);
  const storeB = await initExecution(cloneBContext);
  expect(storeA.storeId).not.toBe(storeB.storeId);
  seedExecutionPin(cloneA.context, LANE_STORE_ID);
  seedExecutionPin(cloneBContext, LANE_STORE_ID);

  const receiptA = await relocateCatalogHome(cloneA.context, { operator: "ops-engineer" });
  expect(receiptA).toMatchObject({ phase: "done", entityCount: 2, linkCount: 2 });
  expect((await preflightUpgrade(cloneBContext)).action).toBe("import");

  const receiptB = await relocateCatalogHome(cloneBContext, { operator: "ops-engineer" });
  expect(receiptB).toMatchObject({
    phase: "done",
    sourceStoreId: receiptA?.sourceStoreId,
    sourceEpoch: receiptA?.sourceEpoch,
    sourceCatalogRevision: receiptA?.sourceCatalogRevision,
    sourceRevision: receiptA?.sourceRevision,
    entityCount: 2,
    linkCount: 2,
    stagedDigest: receiptA?.stagedDigest,
  });
  await expectPinProof(cloneA.context, storeA.storeId);
  await expectPinProof(cloneBContext, storeB.storeId);

  for (const context of [cloneA.context, cloneBContext]) {
    const execution = await openStore(context, "read");
    try {
      expect(
        execution.db.prepare("select kind, id from catalog_entities order by kind, id").all(),
      ).toEqual([{ kind: "document", id: "doc-one" }, { kind: "plan", id: "plan-one" }]);
      expect(execution.db.prepare("select count(*) as n from catalog_links").get()).toEqual({ n: 2 });
      expect(execution.db.prepare("select operation_id from catalog_operations").all()).toEqual([{ operation_id: "op-committed" }]);
      expect(execution.db.prepare("select catalog_revision as r from store_meta where id = 1").get()).toEqual({
        r: LANE_CATALOG_REVISION,
      });
    } finally {
      execution.close();
    }
  }

  expect((await preflightUpgrade(cloneBContext)).action).toBe("none");
  const replay = await relocateCatalogHome(cloneBContext, { operator: "ops-engineer" });
  expect(replay?.doneAt).toBe(receiptB?.doneAt);
  const lane = new DatabaseSync(cloneA.location.dbPath, { readOnly: true });
  try {
    expect(
      lane.prepare("select count(*) as n from collaboration_operations where operation_id like 'upgrade:catalog-archive:%'").get(),
    ).toEqual({ n: 1 });
  } finally {
    lane.close();
  }
});

test("restore lineage preserves the original clone receipt and lets a later clone import", async () => {
  const repoId = `catalog-relocation-${randomUUID()}`;
  const cloneA = await laneAndContext("restore-a", seedCatalog, 7, repoId);
  const storeA = await initExecution(cloneA.context);
  seedExecutionPin(cloneA.context, LANE_STORE_ID);
  const receiptA = await relocateCatalogHome(cloneA.context, { operator: "ops-engineer" });
  expect(receiptA).toMatchObject({ phase: "done", sourceStoreId: LANE_STORE_ID, sourceEpoch: 1 });

  const out = join(ROOT, `restore-pair-${sequence++}.json`);
  const backup = await backupRepositoryStores(cloneA.context, { out });
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(`${cloneA.location.dbPath}${suffix}`, { force: true });
  const firstRestore = await restoreCollaborationBackup(cloneA.context, backup, {
    operator: "ops-engineer",
    attestation: restoreAttestation(),
  });
  expect(firstRestore.storeId).not.toBe(backup.collaboration.authority.storeId);
  expect(firstRestore.epoch).toBe(backup.collaboration.authority.epoch + 1);

  const secondOut = join(ROOT, `restore-pair-${sequence++}.json`);
  const secondBackup = await backupRepositoryStores(cloneA.context, { out: secondOut });
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(`${cloneA.location.dbPath}${suffix}`, { force: true });
  const restored = await restoreCollaborationBackup(cloneA.context, secondBackup, {
    operator: "ops-engineer",
    attestation: restoreAttestation(),
  });
  expect(restored.storeId).not.toBe(firstRestore.storeId);
  expect(restored.epoch).toBe(firstRestore.epoch + 1);

  await registerProject(
    cloneA.context,
    { projectId: "p-setup", title: "Project Setup", relativePath: "projects/p-setup" },
    { operationId: "restore:project-setup" },
  );
  const callerOwned = new DatabaseSync(cloneA.location.dbPath);
  try {
    callerOwned
      .prepare(
        "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
          "values ('standalone', 'restore:lookalike', ?, ?, ?)",
      )
      .run(
        "0".repeat(64),
        JSON.stringify({
          version: 2,
          imageSha256: "0".repeat(64),
          authority: { storeId: "caller-owned", epoch: 1 },
        }),
        AT,
      );
  } finally {
    callerOwned.close();
  }

  expect((await preflightUpgrade(cloneA.context)).action).toBe("none");
  const staged = new DatabaseSync(storeDbPath(cloneA.context));
  try {
    staged.prepare("update catalog_relocation set phase = 'staged', done_at = NULL where id = 1").run();
  } finally {
    staged.close();
  }
  expect((await preflightUpgrade(cloneA.context)).action).toBe("finalize");
  expect((await completeCatalogRelocation(cloneA.context))?.phase).toBe("done");
  await expectPinProof(cloneA.context, storeA.storeId);

  const cloneBContext = contextAt("restore-b", repoId);
  await adoptCollaborationBinding(cloneBContext, { expectStoreId: restored.storeId });
  const storeB = await initExecution(cloneBContext);
  seedExecutionPin(cloneBContext, LANE_STORE_ID);
  expect((await preflightUpgrade(cloneBContext)).action).toBe("import");
  const receiptB = await relocateCatalogHome(cloneBContext, { operator: "ops-engineer" });
  expect(receiptB).toMatchObject({
    phase: "done",
    sourceStoreId: receiptA?.sourceStoreId,
    sourceEpoch: receiptA?.sourceEpoch,
    stagedDigest: receiptA?.stagedDigest,
    entityCount: 2,
    linkCount: 2,
  });
  await expectPinProof(cloneBContext, storeB.storeId);

  const tamperedHistory = new DatabaseSync(cloneA.location.dbPath);
  const restoreReceipt = tamperedHistory
    .prepare(
      "select operation_id, request_hash, result_json from collaboration_operations " +
        "where operation_id like 'restore:%' and result_json like '%\"restoredFrom\"%' " +
        "order by operation_id limit 1",
    )
    .get() as { operation_id: string; request_hash: string; result_json: string };
  try {
    tamperedHistory
      .prepare("update collaboration_operations set result_json = replace(result_json, ?, ?) where operation_id = ?")
      .run(
        `"imageSha256":"${restoreReceipt.request_hash}"`,
        `"imageSha256":"${"f".repeat(64)}"`,
        restoreReceipt.operation_id,
      );
  } finally {
    tamperedHistory.close();
  }
  await expect(preflightUpgrade(cloneBContext)).rejects.toMatchObject({ code: "store.corrupt" });
  await expect(completeCatalogRelocation(cloneBContext)).rejects.toMatchObject({ code: "store.corrupt" });
  const repairedHistory = new DatabaseSync(cloneA.location.dbPath);
  try {
    repairedHistory
      .prepare("update collaboration_operations set result_json = ? where operation_id = ?")
      .run(restoreReceipt.result_json, restoreReceipt.operation_id);
  } finally {
    repairedHistory.close();
  }

  const corruptedHistory = new DatabaseSync(cloneA.location.dbPath);
  try {
    corruptedHistory.prepare("delete from collaboration_operations where operation_id like 'restore:%'").run();
    corruptedHistory
      .prepare(
        "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
          "values ('standalone', 'restore:cycle:fixture', ?, ?, ?)",
      )
      .run(
        "0".repeat(64),
        JSON.stringify({
          version: 2,
          imageSha256: "0".repeat(64),
          authority: { storeId: restored.storeId, epoch: restored.epoch },
          restoredFrom: { storeId: restored.storeId, epoch: restored.epoch, revision: 0 },
        }),
        AT,
      );
  } finally {
    corruptedHistory.close();
  }
  await expect(preflightUpgrade(cloneBContext)).rejects.toMatchObject({ code: "store.corrupt" });
  await expect(completeCatalogRelocation(cloneBContext)).rejects.toMatchObject({ code: "store.corrupt" });
});

test("a no-op upgrade ignores malformed restore history when no archive is needed", async () => {
  const { context, location } = await laneAndContext("lazy-noop", undefined, 7);
  await initExecution(context);
  await upgradeCollaborationStore(context, "ops-engineer");
  const historical = new DatabaseSync(location.dbPath);
  try {
    historical
      .prepare(
        "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
          "values ('standalone', 'restore:historical-malformed', ?, ?, ?)",
      )
      .run("0".repeat(64), "{not-json", AT);
  } finally {
    historical.close();
  }

  expect((await preflightUpgrade(context)).action).toBe("none");
  expect(await relocateCatalogHome(context, { operator: "ops-engineer" })).toBeNull();
  expect(await completeCatalogRelocation(context)).toBeNull();
});

test("a shared archive refuses a populated later execution store instead of merging", async () => {
  const { cloneA, cloneBContext } = await sharedLaneClones("archive-occupied");
  await initExecution(cloneA.context);
  await initExecution(cloneBContext);
  await relocateCatalogHome(cloneA.context, { operator: "ops-engineer" });
  const foreign = new DatabaseSync(storeDbPath(cloneBContext));
  try {
    foreign.exec(
      `insert into catalog_entities(kind, id, title, root_kind, relative_path, revision, registered_at, updated_at)
       values ('plan', 'foreign-plan', 'Foreign', 'plans', 'foreign.md', 1, '${AT}', '${AT}')`,
    );
  } finally {
    foreign.close();
  }

  await expect(relocateCatalogHome(cloneBContext, { operator: "ops-engineer" })).rejects.toMatchObject({
    code: "store.upgrade-state-changed",
  });
  const execution = await openStore(cloneBContext, "read");
  try {
    expect(execution.db.prepare("select id from catalog_entities").all()).toEqual([{ id: "foreign-plan" }]);
    expect(execution.db.prepare("select count(*) as n from catalog_relocation").get()).toEqual({ n: 0 });
  } finally {
    execution.close();
  }
});

test("a shared archive with a mismatched digest refuses before a later clone writes", async () => {
  const { cloneA, cloneBContext } = await sharedLaneClones("archive-corrupt");
  await initExecution(cloneA.context);
  await initExecution(cloneBContext);
  await relocateCatalogHome(cloneA.context, { operator: "ops-engineer" });
  const lane = new DatabaseSync(cloneA.location.dbPath);
  try {
    lane
      .prepare(
        "update collaboration_operations set request_hash = ? where operation_id like 'upgrade:catalog-archive:%'",
      )
      .run("0".repeat(64));
  } finally {
    lane.close();
  }

  await expect(preflightUpgrade(cloneBContext)).rejects.toMatchObject({ code: "store.corrupt" });
  const execution = await openStore(cloneBContext, "read");
  try {
    expect(execution.db.prepare("select count(*) as n from catalog_entities").get()).toEqual({ n: 0 });
    expect(execution.db.prepare("select count(*) as n from catalog_relocation").get()).toEqual({ n: 0 });
  } finally {
    execution.close();
  }
});

test("a done receipt refuses when its switched lane has no shared archive", async () => {
  const { context, location } = await laneAndContext("done-missing-archive", seedCatalog);
  await initExecution(context);
  expect((await relocateCatalogHome(context, { operator: "ops-engineer" }))?.phase).toBe("done");
  removeCatalogArchive(location);

  await expect(preflightUpgrade(context)).rejects.toMatchObject({ code: "store.corrupt" });
  await expect(completeCatalogRelocation(context)).rejects.toMatchObject({ code: "store.corrupt" });
  expect((await readCatalogRelocationReceipt(context))?.phase).toBe("done");
  expect(await laneVersion(location)).toBe(COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version);
});

test("a done receipt beside a catalog-bearing lane refuses in preflight and completion", async () => {
  const { context, location } = await laneAndContext("done-beside-catalog", seedCatalog);
  await initExecution(context);
  seedReceipt(context, { phase: "done" });

  await expect(preflightUpgrade(context)).rejects.toMatchObject({ code: "store.upgrade-state-changed" });
  await expect(completeCatalogRelocation(context)).rejects.toMatchObject({ code: "store.upgrade-state-changed" });
  expect((await readCatalogRelocationReceipt(context))?.phase).toBe("done");
  expect(await laneVersion(location)).toBe(7);
});

test("a staged receipt refuses to finalize when its switched lane has no shared archive", async () => {
  const { context, location } = await laneAndContext("staged-missing-archive", seedCatalog);
  await initExecution(context);
  await relocateCatalogHome(context, { operator: "ops-engineer" });
  const receiptDb = new DatabaseSync(storeDbPath(context));
  try {
    receiptDb.prepare("update catalog_relocation set phase = 'staged', done_at = NULL where id = 1").run();
  } finally {
    receiptDb.close();
  }
  removeCatalogArchive(location);

  await expect(preflightUpgrade(context)).rejects.toMatchObject({ code: "store.corrupt" });
  await expect(completeCatalogRelocation(context)).rejects.toMatchObject({ code: "store.corrupt" });
  expect((await readCatalogRelocationReceipt(context))?.phase).toBe("staged");
  const execution = await openStore(context, "read");
  try {
    expect(execution.db.prepare("select count(*) as n from catalog_entities").get()).toEqual({ n: 2 });
  } finally {
    execution.close();
  }
});

test("a later clone resumes a staged archive import and finalizes it once", async () => {
  const { cloneA, cloneBContext } = await sharedLaneClones("archive-resume");
  const storeB = await initExecution(cloneBContext);
  await initExecution(cloneA.context);
  seedExecutionPin(cloneBContext, LANE_STORE_ID);
  await relocateCatalogHome(cloneA.context, { operator: "ops-engineer" });

  setCatalogRelocationStageGapForTest(() => {
    throw new Error("archive-stage-crash");
  });
  try {
    await expect(relocateCatalogHome(cloneBContext, { operator: "ops-engineer" })).rejects.toThrow(/archive-stage-crash/);
  } finally {
    setCatalogRelocationStageGapForTest(undefined);
  }
  expect((await readCatalogRelocationReceipt(cloneBContext))?.phase).toBe("staged");
  expect((await preflightUpgrade(cloneBContext)).action).toBe("finalize");
  expect((await completeCatalogRelocation(cloneBContext))?.phase).toBe("done");
  await expectPinProof(cloneBContext, storeB.storeId);
});

test("a store that completed the previous release's cutover upgrades and relocates its catalog", async () => {
  const { context, location } = await laneAndContext("previous-cutover", seedCatalog);
  const { storeId } = await initExecution(context);
  seedExecutionPin(context, LANE_STORE_ID);
  fencePreviousCutover(context, storeId);

  const planned = await preflightUpgrade(context);
  expect(planned.action).toBe("fresh");
  expect(planned.execution.occupied).toBe(0);

  const receipt = await relocateCatalogHome(context, { operator: "ops-engineer" });
  expect(receipt).toMatchObject({ phase: "done", entityCount: 2, linkCount: 2 });
  expect((await preflightUpgrade(context)).action).toBe("none");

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
    expect(execution.db.prepare("select max(version) as n from schema_version").get()).toEqual({ n: MIGRATIONS.length });
    const pin = execution.db
      .prepare("select catalog_pin_json as p from execution_inputs where workflow_id = 'wf-one' and plan_id = 'plan-one'")
      .get() as { p: string };
    expect(JSON.parse(pin.p)).toMatchObject({ store_id: storeId, entity_revision: 4 });
  } finally {
    execution.close();
  }

  const lane = new DatabaseSync(location.dbPath);
  try {
    expect(lane.prepare("select project_id, title from projects").all()).toEqual([{ project_id: "p-one", title: "Project One" }]);
  } finally {
    lane.close();
  }
});

test("a partially present execution catalog refuses before the upgrade writes", async () => {
  const { context } = await laneAndContext("partial-catalog", seedCatalog);
  const { storeId } = await initExecution(context);
  fencePreviousCutover(context, storeId);
  const db = new DatabaseSync(storeDbPath(context));
  try {
    db.exec("create table catalog_entities(kind text not null, id text not null)");
  } finally {
    db.close();
  }
  await expect(preflightUpgrade(context)).rejects.toMatchObject({ code: "store.corrupt" });
});

test("a store with no catalog tables and no recorded fence refuses before the upgrade writes", async () => {
  const { context } = await laneAndContext("unfenced-catalog", seedCatalog);
  const { storeId } = await initExecution(context);
  fencePreviousCutover(context, storeId);
  const db = new DatabaseSync(storeDbPath(context));
  try {
    db.exec("delete from collaboration_cutover");
  } finally {
    db.close();
  }
  await expect(preflightUpgrade(context)).rejects.toMatchObject({ code: "store.corrupt" });
});

test("a cutover fence recorded at this generation does not legitimize a missing catalog", async () => {
  const { context } = await laneAndContext("current-fence-catalog", seedCatalog);
  const { storeId } = await initExecution(context);
  fencePreviousCutover(context, storeId);
  const db = new DatabaseSync(storeDbPath(context));
  try {
    db.prepare("update collaboration_cutover set source_schema_version = ? where id = 1").run(
      MIGRATIONS.find((migration) => migration.name === "catalog-relocation")!.version,
    );
  } finally {
    db.close();
  }
  await expect(preflightUpgrade(context)).rejects.toMatchObject({ code: "store.corrupt" });
});

test("a pending journal, a populated destination, a foreign receipt, a done receipt beside v7 and a diverged stage all refuse before writing", async () => {
  const cases: Array<{
    name: string;
    seed: (context: StoreContext, location: CollaborationLocation) => void;
    prepare?: (context: StoreContext) => Promise<void>;
    code: string;
  }> = [
    {
      name: "journal",
      code: "collaboration.cutover-not-quiescent",
      seed: (_context, location) => {
        const lane = new DatabaseSync(location.dbPath);
        try {
          lane
            .prepare(
              "insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, " +
                "after_versions_json, created_at, updated_at) values ('op-live', 'hash', 'prepared', '{}', '{}', '{}', ?, ?)",
            )
            .run(AT, AT);
        } finally {
          lane.close();
        }
      },
    },
    {
      name: "foreign",
      code: "collaboration.stale-binding",
      seed: (context) => seedReceipt(context, { sourceStoreId: "someone-else" }),
    },
    {
      name: "done-beside-v7",
      code: "store.upgrade-state-changed",
      seed: (context) => seedReceipt(context, { phase: "done" }),
    },
    {
      name: "diverged-stage",
      code: "store.upgrade-state-changed",
      seed: (context) => seedReceipt(context, { stagedDigest: "a-different-copy" }),
    },
    {
      name: "occupied-destination",
      code: "store.upgrade-state-changed",
      seed: (context) => {
        const db = new DatabaseSync(storeDbPath(context));
        try {
          db.exec(
            `insert into catalog_entities(kind, id, title, root_kind, relative_path, revision, registered_at, updated_at)
             values ('plan', 'foreign-plan', 'Foreign', 'plans', 'foreign.md', 1, '${AT}', '${AT}')`,
          );
        } finally {
          db.close();
        }
      },
    },
  ];

  for (const entry of cases) {
    const { context, location } = await laneAndContext(`refuse-${entry.name}`, seedCatalog);
    await initExecution(context);
    entry.seed(context, location);
    const before = await laneVersion(location);
    const beforeExecution = await openStore(context, "read");
    let occupiedBefore = 0;
    try {
      occupiedBefore = (beforeExecution.db.prepare("select count(*) as n from catalog_entities").get() as { n: number }).n;
    } finally {
      beforeExecution.close();
    }
    await expect(preflightUpgrade(context)).rejects.toMatchObject({ code: entry.code });
    const execution = await openStore(context, "read");
    try {
      expect(execution.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
      expect(execution.db.prepare("select count(*) as n from catalog_entities").get()).toEqual({ n: occupiedBefore });
    } finally {
      execution.close();
    }
    expect(await laneVersion(location)).toBe(before);
  }
});

test("a crash after the switch resumes at the finalize", async () => {
  const { context, location } = await laneAndContext("finalize-resume", seedCatalog);
  await initExecution(context);
  await relocateCatalogHome(context, { operator: "ops-engineer" });

  const db = new DatabaseSync(storeDbPath(context));
  try {
    db.prepare("update catalog_relocation set phase = 'staged', done_at = NULL where id = 1").run();
  } finally {
    db.close();
  }
  expect((await preflightUpgrade(context)).action).toBe("finalize");
  expect((await completeCatalogRelocation(context))?.phase).toBe("done");
  expect((await readCatalogRelocationReceipt(context))?.phase).toBe("done");
  expect(await laneVersion(location)).toBe(COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version);
});

test("a lane write after the stage makes the destination re-stage instead of switching stale rows", async () => {
  const empty = await laneAndContext("restage-empty");
  await initExecution(empty.context);
  const emptyReceipt = await relocateCatalogHome(empty.context, { operator: "ops-engineer" });
  expect(emptyReceipt?.phase).toBe("done");

  const moved = await laneAndContext("restage-moved", seedCatalog);
  await initExecution(moved.context);
  seedReceipt(moved.context, { stagedDigest: emptyReceipt!.stagedDigest });
  expect((await preflightUpgrade(moved.context)).action).toBe("restage");

  const receipt = await relocateCatalogHome(moved.context, { operator: "ops-engineer" });
  expect(receipt).toMatchObject({ phase: "done", entityCount: 2, linkCount: 2 });
  const execution = await openStore(moved.context, "read");
  try {
    expect(execution.db.prepare("select count(*) as n from catalog_entities").get()).toEqual({ n: 2 });
  } finally {
    execution.close();
  }
  expect(await laneVersion(moved.location)).toBe(COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version);
});

test("a roadmap document survives the stage crash and resumes as the normalized row", async () => {
  const { context, location } = await laneAndContext("roadmap-crash", (db) => {
    seedCatalog(db);
    db.exec(`
insert into catalog_entities(kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, revision, registered_at, updated_at, source_hash)
values ('document', 'doc-roadmap', 'Roadmap', null, 'projects', 'p-one/roadmap.md', 'roadmap', 'active', 5, '${AT}', '${AT}', null);
`);
  }, 6);
  await initExecution(context);
  setCatalogRelocationStageGapForTest(() => {
    throw new Error("stage-crash");
  });
  try {
    await expect(relocateCatalogHome(context, { operator: "ops-engineer" })).rejects.toThrow(/stage-crash/);
  } finally {
    setCatalogRelocationStageGapForTest(undefined);
  }
  expect((await readCatalogRelocationReceipt(context))?.phase).toBe("staged");
  expect(await laneVersion(location)).toBe(6);

  const resumed = await relocateCatalogHome(context, { operator: "ops-engineer" });
  expect(resumed?.phase).toBe("done");
  expect(await laneVersion(location)).toBe(COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version);
  const execution = await openStore(context, "read");
  try {
    expect(
      execution.db.prepare("select document_kind from catalog_entities where kind = 'document' and id = 'doc-roadmap'").get(),
    ).toEqual({ document_kind: "other" });
  } finally {
    execution.close();
  }
});

test("a direct lane upgrade refuses any catalog-bearing lane, even with a staged receipt", async () => {
  const { context } = await laneAndContext("guard", seedCatalog);
  await initExecution(context);
  seedReceipt(context);
  const refusal = await upgradeCollaborationStore(context, "ops-engineer").then(
    () => undefined,
    (error: { code?: string; message?: string }) => error,
  );
  expect(refusal?.code).toBe("store.upgrade-state-changed");
  expect(String(refusal?.message)).toContain("mstar store upgrade");
  expect(String(refusal?.message)).toContain("relocateCatalogHome");
  const execution = await openStore(context, "read");
  try {
    expect(execution.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
  } finally {
    execution.close();
  }
});

test("a legacy lane journal refuses with the release that wrote it and the retry relocates once it is settled", async () => {
  const { context, location } = await laneAndContext("legacy-journal", (db) => {
    seedCatalog(db);
    db.prepare(
      "insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, " +
        "after_versions_json, created_at, updated_at) values ('op-legacy', 'hash', 'prepared', '{}', '{}', '{}', ?, ?)",
    ).run(AT, AT);
  });
  await initExecution(context);
  const refusal = await preflightUpgrade(context).then(
    () => undefined,
    (error: { code?: string; message?: string }) => error,
  );
  expect(refusal?.code).toBe("collaboration.cutover-not-quiescent");
  expect(String(refusal?.message)).toContain("5.0.1");
  expect(String(refusal?.message)).toContain("mstar catalog reconcile --abort");

  const lane = new DatabaseSync(location.dbPath);
  try {
    lane.prepare("update catalog_operations set phase = 'aborted' where operation_id = 'op-legacy'").run();
  } finally {
    lane.close();
  }
  const receipt = await relocateCatalogHome(context, { operator: "ops-engineer" });
  expect(receipt).toMatchObject({ phase: "done", entityCount: 2 });
  const execution = await openStore(context, "read");
  try {
    expect(execution.db.prepare("select count(*) as n from catalog_entities").get()).toEqual({ n: 2 });
  } finally {
    execution.close();
  }
});

test("an execution catalog write landing before the stage blocks the relocation and survives", async () => {
  const { context, location } = await laneAndContext("stage-race", seedCatalog);
  await initExecution(context);
  setCatalogRelocationBeforeStageForTest(() => {
    const db = new DatabaseSync(storeDbPath(context));
    try {
      db.exec(
        `insert into catalog_entities(kind, id, title, root_kind, relative_path, revision, registered_at, updated_at)
         values ('plan', 'writer-plan', 'Writer', 'plans', 'writer.md', 1, '${AT}', '${AT}')`,
      );
    } finally {
      db.close();
    }
  });
  try {
    const refusal = await relocateCatalogHome(context, { operator: "ops-engineer" }).then(
      () => undefined,
      (error: { code?: string; message?: string }) => error,
    );
    expect(refusal?.code).toBe("store.upgrade-state-changed");
  } finally {
    setCatalogRelocationBeforeStageForTest(undefined);
  }
  const execution = await openStore(context, "read");
  try {
    expect(execution.db.prepare("select id from catalog_entities").all()).toEqual([{ id: "writer-plan" }]);
  } finally {
    execution.close();
  }
  expect(await laneVersion(location)).toBe(7);
});
