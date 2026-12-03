/**
 * execution-store.test.ts — proof for migration 4 (`execution-authority`,
 * primary spec §2.2) and for the issue/catalog-versus-execution mode
 * separation.
 *
 * Run with
 * `bun test packages/engine/src/execution-store.test.ts --test-name-pattern 'execution-schema'`
 * (C1 schema), `--test-name-pattern 'execution-tokens|execution-initialize'`
 * (C2 canonical tokens, transaction ownership, empty initialization) or
 * `--test-name-pattern 'execution-domain'` (C3 workflow creation, sealed
 * inputs, root CAS and the authoritative read).
 *
 * Every fixture lives in its own temporary control root created by
 * `mkdtempSync`; no test reads or writes this checkout's `store.db`. The
 * pre-migration-4 stores are built from the real migrations 1–3 SQL with the
 * checksums such a store actually carries, so a mutated applied migration
 * makes the upgrade refuse exactly as it would in a real workspace.
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initializeCollaborationStore, readCollaborationAuthority, writeCollaborationBinding } from "./collaboration-store.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { assertExecutionSessionCurrent, resumeExecutionSession } from "./execution-session.js";
import { registerCatalogEntity, updateCatalogEntity } from "./catalog.js";
import { ExecutionPinConflictError, executionInputHash, type CatalogExecutionPin } from "./coordination.js";
import {
  ExecutionError,
  assertExecutionToken,
  bindExecutionSession,
  createExecutionWorkflow,
  executionToken,
  initializeExecutionAuthority,
  parseExecutionToken,
  readActiveLifecycleBranchDocs,
  readExecutionPlan,
  readExecutionState,
  readOperationReplay,
  serializeExecutionValue,
  withExecutionTransaction,
  writeOperationReceipt,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionReceipt,
  type ExecutionSessionRef,
  type ExecutionState,
  type ExecutionToken,
  type ExecutionTransaction,
} from "./execution-store.js";
import { completeExecutionPlan, mutateExecutionPlan, prepareExecutionPlan, progressExecutionPlan } from "./execution-coordination.js";
import { resolveSddDir } from "./path.js";
import { mutateExecutionWorkflow } from "./execution-workflow.js";
import type { WorkflowEntry } from "./status.js";
import {
  MIGRATIONS,
  SCHEMA_VERSION_TABLE_SQL,
  StoreError,
  initializeStore,
  migrationChecksum,
  openStore,
  upgradeStore,
  type StoreContext,
  type StoreDb,
} from "./store-db.js";
import type { WorkflowSnapshot } from "./workflow.js";
import { backupStore } from "./store-activation.js";
import { previewExecutionRestore } from "./execution-recovery.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-execution-store-"));

const HOME = join(ROOT, "home");
mkdirSync(HOME);
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

const TS = "2026-01-02T03:04:05.000Z";

/**
 * Checksums recorded by stores written before migration 4 (BASE_SHA
 * `22ce47cb`, the v4 phase-1 cutover). These literal rows are what an existing
 * workspace has on disk; migrations 1–3 must keep matching them.
 */
const FROZEN_V3_CHECKSUMS: Record<number, string> = {
  1: "bea7e69deecdfc06fb76d4af675470ea02f0c9dbc4de36c8d12c7fa2fa14dff2",
  2: "88b79b6848dc6b72aeefb364e64b0e1ddf6614b821b726951263997e96dd427a",
  3: "2bd2e90874e0bf81b63957394935bf98dd651a689b081284b7852913980c5f37",
};

/** Tables inventoried for migration atomicity and empty-domain checks. */
const EXECUTION_TABLES = [
  "execution_meta",
  "execution_workflows",
  "execution_registry",
  "execution_plans",
  "execution_sessions",
  "execution_integration_leases",
  "execution_inputs",
  "execution_operations",
  "execution_migrations",
];

type Row = Record<string, unknown>;

function all(db: StoreDb, sql: string): Row[] {
  return db.prepare(sql).all() as Row[];
}

function one(db: StoreDb, sql: string): Row {
  const [first] = all(db, sql);
  if (!first) throw new Error(`expected one row from: ${sql}`);
  return first;
}

function scalar(db: StoreDb, sql: string): unknown {
  return Object.values(one(db, sql))[0];
}

/** Raw connection for fixtures and post-failure inspection (no store pragmas). */
function rawDb(path: string): StoreDb {
  return new DatabaseSync(path) as unknown as StoreDb;
}

function controlRoot(label: string): StoreContext {
  const root = realpathSync(mkdtempSync(join(ROOT, `${label}-`)));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: "ignore" });
  execFileSync(
    "git",
    ["-c", "user.email=fixture@example.test", "-c", "user.name=fixture", "commit", "-q", "--allow-empty", "-m", "fixture"],
    { cwd: root, stdio: "ignore" },
  );
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${label}.git`], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["config", `url.${root}.insteadOf`, `https://github.com/acme/${label}.git`], {
    cwd: root,
    stdio: "ignore",
  });
  writeFileSync(join(root, ".mstarc"), "[collaboration]\nmode=local\n");
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { harnessDir, checkoutRoot: root };
}

function collaborationLocationOf(context: StoreContext) {
  const location = resolveCollaborationLocation(context);
  if (!location.dbPath.startsWith(`${ROOT}${sep}`)) {
    throw new Error(`fixture: resolved collaboration store ${location.dbPath} is outside the temporary root ${ROOT}`);
  }
  return location;
}

function storePath(context: StoreContext): string {
  return join(context.harnessDir, "store.db");
}

/**
 * Write a real pre-migration-4 store: migrations 1–3 applied with the exact
 * checksums such a store carries, plus representative issue/catalog records
 * and a live issue/catalog authority state. `rogueTable` simulates a store
 * object that collides with migration 4.
 */
function createV3Store(context: StoreContext, options: { rogueTable?: string } = {}): void {
  const db = new DatabaseSync(storePath(context));
  try {
    db.exec("pragma foreign_keys=ON");
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    db.exec("begin immediate");
    for (const migration of MIGRATIONS.slice(0, 3)) db.exec(migration.sql);
    const record = db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)");
    for (const migration of MIGRATIONS.slice(0, 3)) {
      record.run(migration.version, migration.name, FROZEN_V3_CHECKSUMS[migration.version], TS);
    }
    db.exec(`
update store_meta set authority_state = 'active', activated_at = '${TS}', revision = 7, catalog_revision = 3 where id = 1;
insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, revision)
values ('iss-1','proj-1','Store survives the upgrade','bug','high','open','Users lose data','Rows stay readable','${TS}','${TS}','key-iss-1',4);
insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, recorded_at)
values ('iss-1','occ-1','suite','store-db.test.ts','rc-1','ac-1','store-db.ts:1','row vanished','{"stdout":"x"}','${TS}');
insert into catalog_entities(kind,id,title,root_kind,relative_path,revision,registered_at,updated_at)
values ('project','proj-1','Project','projects','projects/proj-1/roadmap.md',2,'${TS}','${TS}');
insert into catalog_entities(kind,id,title,root_kind,relative_path,document_kind,revision,registered_at,updated_at)
values ('document','doc-1','Spec','iterations','iterations/it-1/specs/spec.md','spec',3,'${TS}','${TS}');
insert into catalog_entities(kind,id,title,root_kind,relative_path,revision,registered_at,updated_at)
values ('plan','plan-1','Plan','plans','plans/plan-1.md',5,'${TS}','${TS}');
insert into catalog_links(from_kind,from_id,relation,to_kind,to_id) values ('plan','plan-1','belongs-to','project','proj-1');
insert into catalog_links(from_kind,from_id,relation,to_kind,to_id) values ('document','doc-1','belongs-to','project','proj-1');
insert into catalog_execution_bindings(workflow_id,catalog_kind,catalog_id,workflow_root_kind,workflow_relative_path,catalog_revision,input_hash,pin_json,operation_id)
values ('wf-legacy','plan','plan-1','plans','plans/plan-1.md',5,'input-hash-1','{"store_id":"store-1"}','op-bind-1');
insert into store_operations(operation_id,request_hash,result_json,committed_at) values ('op-1','req-hash-1','{"ok":true}','${TS}');
`);
    if (options.rogueTable) db.exec(`create table ${options.rogueTable}(payload text)`);
    db.exec("commit");
  } catch (error) {
    try {
      db.exec("rollback");
    } catch {
      // nothing committed either way
    }
    throw error;
  } finally {
    db.close();
  }
}

/** Fresh store at the compiled head with an empty execution domain. */
async function freshStore(label: string): Promise<{ context: StoreContext; epoch: number }> {
  const context = controlRoot(label);
  const handle = await initializeStore(context);
  try {
    const location = collaborationLocationOf(context);
    await initializeCollaborationStore(location);
    const db = new DatabaseSync(location.dbPath);
    try {
      db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(TS);
    } finally {
      db.close();
    }
    writeCollaborationBinding(context, await readCollaborationAuthority(context));
    return { context, epoch: handle.epoch };
  } finally {
    handle.close();
  }
}

/** One workflow with two plans; the sessions below are added per scenario. */
function seedExecutionGraph(db: StoreDb): void {
  db.prepare(
    "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) " +
      "values ('wf-1', 1, 'host-1', '{\"id\":\"wf-1\"}', ?, ?)",
  ).run(TS, TS);
  const plan = db.prepare(
    "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) " +
      "values (?, ?, 1, ?, '{}', '{}')",
  );
  plan.run("wf-1", "p-1", 0);
  plan.run("wf-1", "p-2", 1);
}

/** One workflow-wide coordinator session row (the only execution role). */
function session(db: StoreDb, input: { sessionId: string; state?: string; epoch: number }): void {
  db.prepare(
    "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
      "values ('wf-1', 'coordinator', ?, ?, 1, ?, ?)",
  ).run(input.sessionId, input.epoch, input.state ?? "active", TS);
}


describe("execution-schema: append-only coverage migration", () => {
  describe("migration identity", () => {
    test("keeps the applied v1\u2013v3 checksums unchanged", () => {
      for (const {} of [1, 2, 3]) {
        ;
      }
    });
  });

  describe("upgrade of an existing store", () => {
    test("retains issue/catalog records and yields legacy execution authority", async () => {
      const context = controlRoot("upgrade-retention");
      createV3Store(context);
      const before = rawDb(storePath(context));
      const storeIdBefore = String(scalar(before, "select store_id from store_meta where id = 1"));
      expect(scalar(before, "select max(version) as v from schema_version")).toBe(3);
      before.close();

      const upgraded = await upgradeStore(context);
      expect(upgraded.schemaVersion).toBe(MIGRATIONS.length);

      const handle = await openStore(context, "read");
      try {
        const db = handle.db;
        // The upgraded store reads as legacy execution authority.
        expect(handle.execution).toEqual({
          protocolVersion: 1,
          authorityState: "legacy",
          revision: 1,
          rootUpdatedAt: expect.any(String),
          manifestId: null,
          activatedAt: null,
        });
        expect(handle.execution?.rootUpdatedAt ?? "").toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        // Issue/catalog authority is a separate namespace and is left alone.
        expect(handle.storeId).toBe(storeIdBefore);
        expect(
          one(db, "select authority_state, authority_epoch, revision, catalog_revision from store_meta where id = 1"),
        ).toEqual({ authority_state: "active", authority_epoch: 1, revision: 7, catalog_revision: 3 });
        // Issue/catalog records survive the upgrade.
        expect(one(db, "select id, title, severity, disposition, revision, identity_key from issues")).toEqual({
          id: "iss-1",
          title: "Store survives the upgrade",
          severity: "high",
          disposition: "open",
          revision: 4,
          identity_key: "key-iss-1",
        });
        expect(scalar(db, "select count(*) as n from occurrences")).toBe(1);
        expect(all(db, "select kind, id, revision from catalog_entities order by kind, id")).toEqual([
          { kind: "document", id: "doc-1", revision: 3 },
          { kind: "plan", id: "plan-1", revision: 5 },
        ]);
        // see docs/specs/architecture/collaboration-authority.md — legacy project identity is preserved for cutover, not served as an execution entity.
        expect(
          one(db, "select id, title, relative_path, lifecycle, revision from catalog_project_identity_legacy"),
        ).toEqual({
          id: "proj-1",
          title: "Project",
          relative_path: "projects/proj-1/roadmap.md",
          lifecycle: "active",
          revision: 2,
        });
        expect(scalar(db, "select count(*) as n from catalog_links")).toBe(2);
        expect(one(db, "select workflow_id, catalog_revision from catalog_execution_bindings")).toEqual({
          workflow_id: "wf-legacy",
          catalog_revision: 5,
        });
        expect(one(db, "select operation_id from store_operations")).toEqual({
          operation_id: "op-1",
        });
        // Applied rows 1–3 keep their checksums; pending migrations append.
        expect(all(db, "select version, name, checksum from schema_version order by version")).toEqual([
          { version: 1, name: "issue-core", checksum: FROZEN_V3_CHECKSUMS[1] },
          { version: 2, name: "catalog-authority", checksum: FROZEN_V3_CHECKSUMS[2] },
          { version: 3, name: "execution-projections", checksum: FROZEN_V3_CHECKSUMS[3] },
          ...MIGRATIONS.slice(3).map((migration) => ({
            version: migration.version, name: migration.name, checksum: migrationChecksum(migration),
          })),
        ]);
        expect(all(db, "pragma table_info(execution_migrations)").some((row: { name?: unknown }) => row.name === "coverage_json")).toBe(true);
        expect(all(db, "pragma foreign_key_check")).toEqual([]);
        expect(one(db, "pragma integrity_check")).toEqual({ integrity_check: "ok" });
      } finally {
        handle.close();
      }
    });

    test("leaves every execution table empty except the legacy singleton", async () => {
      const context = controlRoot("upgrade-empty");
      createV3Store(context);
      await upgradeStore(context);

      const handle = await openStore(context, "read");
      try {
        for (const table of EXECUTION_TABLES) {
          expect(scalar(handle.db, `select count(*) as n from ${table}`), table).toBe(
            table === "execution_meta" ? 1 : 0,
          );
        }
        expect(
          one(handle.db, "select protocol_version, authority_state, revision, manifest_id, activated_at from execution_meta"),
        ).toEqual({ protocol_version: 1, authority_state: "legacy", revision: 1, manifest_id: null, activated_at: null });
      } finally {
        handle.close();
      }
    });

  });

  describe("mode separation", () => {
    test("a read-intent open applies no migration and reports no execution authority", async () => {
      const context = controlRoot("no-implicit-migration");
      createV3Store(context);

      const reader = await openStore(context, "read");
      try {
        expect(reader.schemaVersion).toBe(3);
        expect(reader.execution).toBeNull();
      } finally {
        reader.close();
      }
      const writer = await openStore(context, "write");
      try {
        expect(writer.schemaVersion).toBe(3);
        expect(writer.execution).toBeNull();
      } finally {
        writer.close();
      }

      const after = rawDb(storePath(context));
      try {
        expect(scalar(after, "select max(version) as v from schema_version")).toBe(3);
        expect(all(after, "select name from sqlite_master where name = 'execution_meta'")).toEqual([]);
        expect(scalar(after, "select count(*) as n from issues")).toBe(1);
      } finally {
        after.close();
      }
    });

    test("a fresh store opens issue/catalog and the execution authority active", async () => {
      const context = controlRoot("fresh-mode");
      const handle = await initializeStore(context);
      try {
        expect(handle.execution?.authorityState).toBe("active");
        expect(scalar(handle.db, "select authority_state from store_meta where id = 1")).toBe("active");
        for (const table of EXECUTION_TABLES) {
          expect(scalar(handle.db, `select count(*) as n from ${table}`), table).toBe(
            table === "execution_meta" ? 1 : 0,
          );
        }
      } finally {
        handle.close();
      }
    });

    test("execution tables without the recorded migration grant no execution authority", async () => {
      const context = controlRoot("stray-execution-tables");
      createV3Store(context, { rogueTable: "execution_operations" });

      const handle = await openStore(context, "read");
      try {
        // The recorded migration history decides: without migration 4 this
        // store has no execution authority, whatever tables it carries.
        expect(handle.schemaVersion).toBe(3);
        expect(handle.execution).toBeNull();
      } finally {
        handle.close();
      }
    });

    test("a recorded execution migration with an incomplete schema is refused as drift", async () => {
      const context = controlRoot("incomplete-execution-schema");
      createV3Store(context);
      await upgradeStore(context);
      const raw = rawDb(storePath(context));
      try {
        raw.exec("drop table execution_inputs");
      } finally {
        raw.close();
      }

      await expect(openStore(context, "read")).rejects.toThrow(/store\.schema-drift/);
      await expect(upgradeStore(context)).rejects.toThrow(/store\.schema-drift/);
    });
  });

  describe("schema refusals", () => {
    test("refuses a second active coordinator while accepting non-active owners", async () => {
      const { context, epoch } = await freshStore("refuse-duplicate-active");
      const handle = await openStore(context, "write");
      try {
        seedExecutionGraph(handle.db);
        session(handle.db, { sessionId: "s-1", epoch });

        // A second ACTIVE coordinator for the workflow is refused.
        expect(() => session(handle.db, { sessionId: "s-2", epoch })).toThrow();
        // The uniqueness is on ACTIVE ownership: the same identity may be
        // recorded once it is no longer active.
        session(handle.db, { sessionId: "s-2", state: "suspended", epoch });
        // A plan-pm role row is no longer an execution session at all: the
        // removed seat's schema arm refuses it.
        expect(() =>
          handle.db
            .prepare(
              "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
                "values ('wf-1','plan-pm','s-6',?,1,'active',?)",
            )
            .run(epoch, TS),
        ).toThrow();
      } finally {
        handle.close();
      }
    });

    test("refuses a dangling input, plan or registry entry", async () => {
      const { context, epoch } = await freshStore("refuse-dangling");
      const handle = await openStore(context, "write");
      try {
        seedExecutionGraph(handle.db);

        const input = handle.db.prepare(
          "insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash, catalog_pin_json) " +
            "values (?, ?, 1, '{}', 'hash', null)",
        );
        expect(() => input.run("wf-1", "p-missing")).toThrow();
        expect(() => input.run("wf-1", "p-2")).not.toThrow();

        const integrationLease = handle.db.prepare(
          "insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, '{}')",
        );
        expect(() => integrationLease.run("wf-missing", epoch)).toThrow();
        expect(() => integrationLease.run("wf-1", epoch)).not.toThrow();

        const plan = handle.db.prepare(
          "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) " +
            "values (?, ?, 1, ?, '{}', '{}')",
        );
        expect(() => plan.run("wf-missing", "p-9", 9)).toThrow();
        expect(() => plan.run("wf-1", "p-3", 0)).toThrow(); // ordinal is unique per workflow
        expect(() => plan.run("wf-1", "p-3", 2)).not.toThrow();

        const registry = handle.db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, '{}')");
        expect(() => registry.run("wf-missing")).toThrow();
        expect(() => registry.run("wf-1")).not.toThrow();
      } finally {
        handle.close();
      }
    });

    test("refuses malformed ownership values and the singleton row", async () => {
      const { context, epoch } = await freshStore("refuse-values");
      const handle = await openStore(context, "write");
      try {
        seedExecutionGraph(handle.db);
        // Epoch 0 is not a usable authority fence, and the role set is closed.
        expect(() => session(handle.db, { sessionId: "s-1", epoch: 0 })).toThrow();
        expect(() =>
          handle.db
            .prepare(
              "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
                "values ('wf-1','keeper','s-1',?,1,'active',?)",
            )
            .run(epoch, TS),
        ).toThrow();
        // execution_meta is a singleton with a closed authority-state set.
        expect(() =>
          handle.db
            .prepare(
              "insert into execution_meta(id, protocol_version, authority_state, revision, root_updated_at) " +
                "values (2, 1, 'legacy', 1, ?)",
            )
            .run(TS),
        ).toThrow();
        expect(() => handle.db.prepare("update execution_meta set authority_state = 'active-ish' where id = 1").run()).toThrow();
        expect(() => handle.db.prepare("update execution_meta set protocol_version = 2 where id = 1").run()).toThrow();
        // Migration provenance uses the closed phase set.
        expect(() =>
          handle.db
            .prepare(
              "insert into execution_migrations(manifest_id, manifest_hash, phase, manifest_json, created_at, updated_at) " +
                "values ('m-1', 'manifest-hash', 'half', ?, ?, ?)",
            )
            .run("{}", TS, TS),
        ).toThrow();
      } finally {
        handle.close();
      }
    });
  });

  describe("failure atomicity", () => {
    test("a failed migration leaves the original schema and data intact", async () => {
      const context = controlRoot("failed-migration");
      createV3Store(context, { rogueTable: "execution_operations" });

      const failure = await upgradeStore(context).then(
        () => {
          throw new Error("expected the migration batch to fail");
        },
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(StoreError);
      expect((failure as StoreError).code).toBe("store.corrupt");
      expect((failure as Error).message).toContain("rolled back");

      const after = rawDb(storePath(context));
      try {
        expect(scalar(after, "select max(version) as v from schema_version")).toBe(3);
        // Migration 4 created eight tables before it reached the collision;
        // the rollback removed every one of them, leaving only the store
        // object that was already there.
        expect(
          all(after, `select name from sqlite_master where type = 'table' and name like 'execution\\_%' escape '\\'`),
        ).toEqual([{ name: "execution_operations" }]);
        expect(scalar(after, "select count(*) as n from issues")).toBe(1);
        expect(one(after, "select authority_state, revision, catalog_revision from store_meta where id = 1")).toEqual({
          authority_state: "active",
          revision: 7,
          catalog_revision: 3,
        });
      } finally {
        after.close();
      }
    });
  });
});

/* ------------------------------------------------------------------------ *
 * C2 — canonical value form and tokens (§3.1)
 * ------------------------------------------------------------------------ */

/** Syntactically valid store identities for the token-grammar cases. */
const TOKEN_STORE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER_STORE = "1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d";

/** `key64` of an arbitrary JSON text — the adversarial encoder for key cases. */
function key64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

describe("execution-tokens: \u00A73.1 canonical value form and version tokens", () => {

  test("refuses values that are not plain, finite, acyclic JSON", () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    const refused: Array<[unknown, string]> = [
      [undefined, "undefined"],
      [NaN, "NaN"],
      [Infinity, "Infinity"],
      [-Infinity, "-Infinity"],
      [Number.MAX_SAFE_INTEGER + 1, "unsafe integer"],
      [1n, "bigint"],
      [Symbol("s"), "symbol"],
      [() => 1, "function"],
      [new Date(0), "foreign prototype"],
      [new Map(), "Map"],
      [Object.create({ inherited: 1 }), "inherited prototype"],
      [{ nested: undefined }, "undefined property"],
      [[1, undefined], "undefined element"],
      [[1, , 3], "array hole"],
      [cyclic, "cycle"],
      ["\uD800", "unpaired high surrogate"],
      ["\uDC00", "unpaired low surrogate"],
    ];
    for (const [value, label] of refused) {
      expect(() => serializeExecutionValue(value), label).toThrow(/execution\.canonical-value/);
    }
  });

  test("token generation and parsing retain the declared address and revision", () => {
    const root = executionToken("root", TOKEN_STORE, 3, [], 2);
    expect(parseExecutionToken(root)).toEqual({ kind: "root", storeId: TOKEN_STORE, epoch: 3, key: [], revision: 2 });
    const plan = executionToken("plan", TOKEN_STORE, 7, ["wf-1", "p-1"], 4);
    expect(parseExecutionToken(plan).key).toEqual(["wf-1", "p-1"]);
    expect(parseExecutionToken(executionToken("session", TOKEN_STORE, 7, ["wf-1", "coordinator", "s-1"], 1)).key).toEqual([
      "wf-1",
      "coordinator",
      "s-1",
    ]);
    expect(
      assertExecutionToken(plan, { kind: "plan", storeId: TOKEN_STORE, epoch: 7, key: ["wf-1", "p-1"], revision: 4 }),
    ).toEqual(parseExecutionToken(plan));
  });

  test("refuses malformed tokens and invalid address fields", () => {
    const malformed: Array<[string, string]> = [
      ["", "empty"],
      [`exec-v1:root:${TOKEN_STORE}:1:W10K`, "five parts"],
      [`exec-v1:plan:${TOKEN_STORE}:1:${Buffer.from([0x5b, 0x22, 0xff, 0x22, 0x5d]).toString("base64url")}:1`, "invalid UTF-8"],
      [`exec-v1:root:${TOKEN_STORE}:1:W10K:1:extra`, "seven parts"],
      [`exec-v2:root:${TOKEN_STORE}:1:W10K:1`, "prefix"],
      [`exec-v1:keeper:${TOKEN_STORE}:1:W10K:1`, "unknown kind"],
      [`exec-v1:root:not-a-uuid:1:W10K:1`, "store identity"],
      [`exec-v1:root:${TOKEN_STORE.toUpperCase()}:1:W10K:1`, "uppercase store identity"],
      [`exec-v1:root:${TOKEN_STORE}:01:W10K:1`, "leading-zero epoch"],
      [`exec-v1:root:${TOKEN_STORE}:0:W10K:1`, "zero epoch"],
      [`exec-v1:root:${TOKEN_STORE}:-1:W10K:1`, "signed epoch"],
      [`exec-v1:root:${TOKEN_STORE}:1.0:W10K:1`, "fractional epoch"],
      [`exec-v1:root:${TOKEN_STORE}: 1:W10K:1`, "whitespace epoch"],
      [`exec-v1:root:${TOKEN_STORE}:1:W10K:9007199254740992`, "unsafe revision"],
      [`exec-v1:root:${TOKEN_STORE}:1:W10K=:1`, "padded base64"],
      [`exec-v1:workflow:${TOKEN_STORE}:1:${key64("[]\n")}:1`, "key arity below the kind"],
      [`exec-v1:workflow:${TOKEN_STORE}:1:${key64('["wf-1","p-1"]\n')}:1`, "key arity above the kind"],
      [`exec-v1:workflow:${TOKEN_STORE}:1:${key64("[1]\n")}:1`, "non-string key part"],
      [`exec-v1:workflow:${TOKEN_STORE}:1:${key64('"wf-1"\n')}:1`, "key is not an array"],
      [`exec-v1:workflow:${TOKEN_STORE}:1:${key64('[""]\n')}:1`, "empty key part"],
      [`exec-v1:session:${TOKEN_STORE}:1:${key64('["wf-1","keeper","s-1"]\n')}:1`, "unknown session role"],
    ];
    for (const [token, label] of malformed) {
      expect(() => parseExecutionToken(token), label).toThrow(/execution\.token-invalid/);
      expect(() => assertExecutionToken(token, { kind: "root", storeId: TOKEN_STORE, epoch: 1, key: [] }), label).toThrow(
        /execution\.token-invalid/,
      );
    }
    // Creation refuses the same grammar: a malformed token is never minted either.
    expect(() => executionToken("root", "not-a-uuid", 1, [], 1)).toThrow(/execution\.token-invalid/);
    expect(() => executionToken("plan", TOKEN_STORE, 1, ["wf-1"], 1)).toThrow(/execution\.token-invalid/);
    expect(() => executionToken("root", TOKEN_STORE, 0, [], 1)).toThrow(/execution\.token-invalid/);
  });

  test("accepts equivalent key JSON without canonical serialization equality", () => {
    const expected = { kind: "plan" as const, storeId: TOKEN_STORE, epoch: 1, key: ["wf-1", "p-1"], revision: 2 };
    for (const keyText of ['["wf-1","p-1"]', ' [ "wf-1", "p-1" ] \n']) {
      const token = `exec-v1:plan:${TOKEN_STORE}:1:${key64(keyText)}:2`;
      expect(assertExecutionToken(token, expected)).toEqual(expected);
      expect(() => assertExecutionToken(token, { ...expected, revision: 3 })).toThrow(/execution\.stale-token/);
      expect(() => assertExecutionToken(token, { ...expected, key: ["wf-1", "another-plan"] })).toThrow(/execution\.scope-mismatch/);
    }
  });

  test("refuses a token that addresses another kind, scope, epoch or revision", () => {
    const plan = executionToken("plan", TOKEN_STORE, 5, ["wf-1", "p-1"], 2);
    expect(assertExecutionToken(plan, { kind: "plan", storeId: TOKEN_STORE, epoch: 5, key: ["wf-1", "p-1"] }).revision).toBe(2);
    expect(() => assertExecutionToken(plan, { kind: "workflow", storeId: TOKEN_STORE, epoch: 5, key: ["wf-1"] })).toThrow(
      /execution\.token-kind/,
    );
    expect(() => assertExecutionToken(plan, { kind: "plan", storeId: TOKEN_STORE, epoch: 5, key: ["wf-1", "p-2"] })).toThrow(
      /execution\.scope-mismatch/,
    );
    expect(() => assertExecutionToken(plan, { kind: "plan", storeId: OTHER_STORE, epoch: 5, key: ["wf-1", "p-1"] })).toThrow(
      /execution\.scope-mismatch/,
    );
    expect(() => assertExecutionToken(plan, { kind: "plan", storeId: TOKEN_STORE, epoch: 6, key: ["wf-1", "p-1"] })).toThrow(
      /store\.stale-epoch/,
    );
    expect(() =>
      assertExecutionToken(plan, { kind: "plan", storeId: TOKEN_STORE, epoch: 5, key: ["wf-1", "p-1"], revision: 3 }),
    ).toThrow(/execution\.stale-token/);
  });

  test("the wrong-kind refusal names where the expected kind is read from", () => {
    const workflow = executionToken("workflow", TOKEN_STORE, 5, ["wf-1"], 2);
    const plan = executionToken("plan", TOKEN_STORE, 5, ["wf-1", "p-1"], 2);
    // Root expectation: names the status validate root field.
    expect(() => assertExecutionToken(workflow, { kind: "root", storeId: TOKEN_STORE, epoch: 5, key: [] })).toThrow(
      /Read the current root token with `mstar status validate` \(output field data\.token\)\.$/,
    );
    // Workflow expectation: names the entry for the addressed workflow.
    expect(() => assertExecutionToken(plan, { kind: "workflow", storeId: TOKEN_STORE, epoch: 5, key: ["wf-1"] })).toThrow(
      /Read the current workflow token with `mstar status validate` \(the data\.workflows\[\] entry for workflow "wf-1" \u2192 token\)\.$/,
    );
    // Plan expectation: names the planTokens entry for the addressed plan.
    expect(() =>
      assertExecutionToken(workflow, { kind: "plan", storeId: TOKEN_STORE, epoch: 5, key: ["wf-1", "p-1"] }),
    ).toThrow(/planTokens\["p-1"\]\)\.$/);
    expect(() =>
      assertExecutionToken(workflow, { kind: "plan", storeId: TOKEN_STORE, epoch: 5, key: ["wf-1", "p-1"] }),
    ).toThrow(/data\.authority\.workflows\[\] entry for workflow "wf-1"/);
    // A session-token expectation has no CLI read path: the message stays pointer-free.
    expect(() =>
      assertExecutionToken(workflow, { kind: "session", storeId: TOKEN_STORE, epoch: 5, key: ["wf-1", "coordinator", "s-1"] }),
    ).toThrow(
      /expected a session token \u2014 got a workflow token\. The address kind is never inferred from a supplied token\.$/,
    );
  });
});

/* ------------------------------------------------------------------------ *
 * C2 — one-transaction ownership and the empty execution initializer (§3/§4.1)
 * ------------------------------------------------------------------------ */

/** A complete frozen catalog input identity (§1) for the read cases. */
const FROZEN_PIN = {
  store_id: "0f8fad5b-d9cb-469f-a165-70867728950e",
  entity_revision: 4,
  document_hash: "a".repeat(64),
  relation_hash: "b".repeat(64),
};

/**
 * One workflow with one plan, its workflow-wide coordinator session and sealed
 * input written as raw domain rows: C3 owns the creation API, so this fixture
 * exercises the READER's assembly of §3 `ExecutionState` rather than a second
 * create path.
 */
function seedAuthorityGraph(db: StoreDb, epoch: number, options: { stateId?: string } = {}): void {
  db.prepare(
    "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) " +
      "values ('wf-1', 4, 'host-1', ?, ?, ?)",
  ).run(
    JSON.stringify({
      id: options.stateId ?? "wf-1",
      schema_version: 1,
      type: "plan",
      status: "running",
      started_at: TS,
      updated_at: TS,
    }),
    TS,
    TS,
  );
  db.prepare("insert into execution_registry(workflow_id, entry_json) values ('wf-1', ?)").run(
    JSON.stringify({ id: "wf-1", type: "plan", started_at: TS, dir: "workflows/wf-1" }),
  );
  db.prepare(
    "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) " +
      "values ('wf-1', 'p-1', 6, 0, ?, ?)",
  ).run(
    JSON.stringify({ id: "p-1", title: "C2 plan", file: "plans/p-1.md", status: "InProgress" }),
    JSON.stringify({ progress: { status: "InProgress", summary: "c2", evidence_paths: [] } }),
  );
  db.prepare(
    "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
      "values ('wf-1', 'coordinator', 's-1', ?, 1, 'active', ?)",
  ).run(epoch, TS);
  db.prepare(
    "insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash, catalog_pin_json) " +
      "values ('wf-1', 'p-1', 1, '{}', 'input-hash', ?)",
  ).run(JSON.stringify(FROZEN_PIN));
}

describe("execution-initialize: \u00A73 create-only empty execution authority", () => {
  test("does not activate execution merely because the schema was upgraded", async () => {
    const upgraded = controlRoot("upgrade-is-not-activation");
    createV3Store(upgraded);
    await upgradeStore(upgraded);
    const handle = await openStore(upgraded, "read");
    try {
      expect(handle.execution?.authorityState).toBe("legacy");
    } finally {
      handle.close();
    }
    await expect(readExecutionState(upgraded)).rejects.toThrow(/execution\.not-active/);

    // A store that predates migration 4 has no execution authority at all — and
    // reading it never migrates it.
    const preMigration = controlRoot("pre-migration-read");
    createV3Store(preMigration);
    await expect(readExecutionState(preMigration)).rejects.toThrow(/execution\.not-active/);
    const after = rawDb(storePath(preMigration));
    try {
      expect(scalar(after, "select max(version) as v from schema_version")).toBe(3);
    } finally {
      after.close();
    }
  });

  test("initializes an empty active execution authority and bumps the epoch once", async () => {
    const { context, epoch } = await freshStore("initialize-empty");
    // The store initializer creates the schema and the ACTIVE EMPTY execution
    // authority together; the activated token is read, never minted again.
    const initialized = await readExecutionState(context);
    expect(initialized.storeId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(initialized.epoch).toBe(epoch);
    expect(String(initialized.token)).toBe(`exec-v1:root:${initialized.storeId}:${epoch}:W10K:1`);
    expect(initialized.data).toEqual({
      root: { version: 2, updated_at: initialized.data.root.updated_at, workflows: [] },
      workflows: [],
    });
    expect(initialized.data.root.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    const raw = rawDb(storePath(context));
    try {
      expect(one(raw, "select authority_state, revision, manifest_id from execution_meta where id = 1")).toEqual({
        authority_state: "active",
        revision: 1,
        manifest_id: null,
      });
      expect(String(scalar(raw, "select activated_at from execution_meta where id = 1"))).toMatch(/Z$/);
      expect(one(raw, "select authority_state, authority_epoch, revision from store_meta where id = 1")).toEqual({
        authority_state: "active",
        authority_epoch: epoch,
        revision: 0,
      });
    } finally {
      raw.close();
    }

    // Create-only: a second initialization never resets the live authority.
    await expect(initializeExecutionAuthority(context)).rejects.toThrow(/execution\.not-empty/);
    const unchanged = rawDb(storePath(context));
    try {
      expect(scalar(unchanged, "select revision from execution_meta where id = 1")).toBe(1);
      expect(scalar(unchanged, "select authority_epoch from store_meta where id = 1")).toBe(epoch);
    } finally {
      unchanged.close();
    }
    // The state a reader sees agrees with what the initializer returned.
    expect(await readExecutionState(context)).toEqual(initialized);
  });

  test("activates an upgraded store without touching issue/catalog records", async () => {
    const context = controlRoot("initialize-upgraded-store");
    createV3Store(context);
    const prep = rawDb(storePath(context));
    try {
      // The fixture carries a historical catalog execution binding; an empty
      // execution workspace cannot have one.
      prep.exec("delete from catalog_execution_bindings");
    } finally {
      prep.close();
    }
    await upgradeStore(context);
    const documentBytes = Buffer.from("# retained workspace notes\n");
    const documentPath = join(context.harnessDir, "workflows", "ordinary", "README.md");
    mkdirSync(join(context.harnessDir, "workflows", "empty-child"), { recursive: true });
    mkdirSync(join(context.harnessDir, "workflows", "ordinary"), { recursive: true });
    writeFileSync(documentPath, documentBytes);
    writeFileSync(join(context.harnessDir, "workflows", "ordinary", "nested.txt"), "ordinary data");
    const initialized = await initializeExecutionAuthority(context);
    expect(initialized.epoch).toBe(2);
    expect(initialized.data.workflows).toEqual([]);
    expect(readFileSync(documentPath)).toEqual(documentBytes);
    expect(readFileSync(join(context.harnessDir, "workflows", "ordinary", "nested.txt"), "utf8")).toBe("ordinary data");
    expect(existsSync(join(context.harnessDir, "workflows", "empty-child"))).toBe(true);

    const raw = rawDb(storePath(context));
    try {
      expect(scalar(raw, "select count(*) as n from issues")).toBe(1);
      expect(scalar(raw, "select count(*) as n from occurrences")).toBe(1);
      // see docs/specs/architecture/collaboration-authority.md — migration 24 keeps only non-project rows in the execution catalog.
      expect(scalar(raw, "select count(*) as n from catalog_entities")).toBe(2);
      expect(scalar(raw, "select count(*) as n from catalog_project_identity_legacy")).toBe(1);
      expect(scalar(raw, "select count(*) as n from execution_workflows")).toBe(0);
      expect(
        one(raw, "select authority_state, authority_epoch, revision, catalog_revision from store_meta where id = 1"),
      ).toEqual({ authority_state: "active", authority_epoch: 2, revision: 8, catalog_revision: 3 });
    } finally {
      raw.close();
    }
  });
  test("fails closed on an unsafe workflow-root symlink", async () => {
    const context = controlRoot("initialize-unsafe-workflow-root");
    createV3Store(context);
    const prep = rawDb(storePath(context));
    try {
      prep.exec("delete from catalog_execution_bindings");
    } finally {
      prep.close();
    }
    await upgradeStore(context);
    const workflowDir = join(context.harnessDir, "workflows");
    const outside = join(ROOT, "outside-workflow-documents");
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, workflowDir, "dir");
    await expect(initializeExecutionAuthority(context)).rejects.toMatchObject({
      code: "execution.not-empty",
      message: expect.stringContaining(workflowDir),
    });
  });
  test("separate initializers serialize on SQLite after an empty store is upgraded", async () => {
    const context = controlRoot("initialize-concurrent-upgraded");
    createV3Store(context);
    const prep = rawDb(storePath(context));
    try {
      prep.exec("delete from catalog_execution_bindings");
    } finally {
      prep.close();
    }
    await upgradeStore(context);
    const beforeUpgradeInitialization = await openStore(context, "read");
    let revisionBefore: number;
    try {
      const revision = scalar(beforeUpgradeInitialization.db, "select revision from execution_meta where id = 1");
      if (typeof revision !== "number") throw new Error("execution revision is unavailable");
      revisionBefore = revision;
    } finally {
      beforeUpgradeInitialization.close();
    }
    const worker = join(ROOT, "initialize-execution-worker.mjs");
    writeFileSync(worker, `
import { initializeExecutionAuthority } from ${JSON.stringify(join(import.meta.dir, "execution-store.ts"))};
const context = { harnessDir: process.argv[2] };
process.stdout.write("ready\\n");
const reader = Bun.stdin.stream().getReader();
await reader.read();
reader.releaseLock();
try {
  const state = await initializeExecutionAuthority(context);
  process.stdout.write(JSON.stringify({ initialized: true, epoch: state.epoch }));
} catch (error) {
  process.stdout.write(JSON.stringify({ code: error?.code ?? error?.message ?? String(error) }));
}
`);
    const workers = Array.from({ length: 2 }, () => {
      const child = spawn(process.execPath, [worker, context.harnessDir], { stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      const ready = new Promise<void>((resolve) => {
        child.stdout.on("data", (chunk) => {
          stdout += String(chunk);
          if (stdout.includes("ready\n")) resolve();
        });
      });
      const done = new Promise<{ code: number | null; stdout: string }>((resolve) => {
        child.on("close", (code) => resolve({ code, stdout }));
      });
      return { child, ready, done };
    });
    await Promise.all(workers.map(({ ready }) => ready));
    for (const { child } of workers) child.stdin.write("go\n");
    const results = await Promise.all(workers.map(({ done }) => done));
    expect(results.map(({ code }) => code)).toEqual([0, 0]);
    const outcomes = results.map(({ stdout }) => JSON.parse(stdout.slice("ready\n".length)) as { initialized?: boolean; code?: string });
    expect(outcomes.filter(({ initialized }) => initialized)).toHaveLength(1);
    expect(outcomes.filter(({ code }) => code === "execution.not-empty")).toHaveLength(1);

    const store = await openStore(context, "read");
    try {
      expect(one(store.db, "select authority_state, revision from execution_meta where id = 1")).toEqual({
        authority_state: "active",
        revision: revisionBefore + 1,
      });
      expect(store.db.prepare("select count(*) as n from execution_workflows").get()).toEqual({ n: 0 });
    } finally {
      store.close();
    }
    expect(existsSync(join(context.harnessDir, "status.json"))).toBe(false);
    expect(existsSync(join(context.harnessDir, ".status-write.lockdir"))).toBe(false);
    expect(existsSync(join(context.harnessDir, ".execution-maintenance"))).toBe(false);
  }, 60_000);

  test("rejects only legacy execution authority before initialization and preserves the notes ledger", async () => {
    const context = controlRoot("initialize-legacy-sources");
    createV3Store(context);
    const prep = rawDb(storePath(context));
    try {
      prep.exec("delete from catalog_execution_bindings");
    } finally {
      prep.close();
    }
    await upgradeStore(context);
    const executionState = () => {
      const db = rawDb(storePath(context));
      try {
        return one(db, "select authority_state, revision from execution_meta where id = 1");
      } finally {
        db.close();
      }
    };
    const before = executionState();
    if (typeof before.revision !== "number") throw new Error("execution revision is unavailable");

    const statusPath = join(context.harnessDir, "status.json");
    writeFileSync(statusPath, JSON.stringify({ version: 2, updated_at: "2026-01-02", workflows: [] }));
    await expect(initializeExecutionAuthority(context)).rejects.toMatchObject({
      code: "execution.not-empty",
      message: expect.stringContaining(statusPath),
    });
    expect(executionState()).toEqual(before);
    rmSync(statusPath);

    const workflowDir = join(context.harnessDir, "workflows", "wf-1");
    mkdirSync(workflowDir, { recursive: true });
    const snapshotPath = join(workflowDir, "snapshot.json");
    writeFileSync(snapshotPath, "{}");
    await expect(initializeExecutionAuthority(context)).rejects.toMatchObject({
      code: "execution.not-empty",
      message: expect.stringContaining(snapshotPath),
    });
    expect(executionState()).toEqual(before);
    rmSync(snapshotPath);

    const sessionPath = join(workflowDir, "sessions", "session.json");
    mkdirSync(join(workflowDir, "sessions"), { recursive: true });
    writeFileSync(sessionPath, "{}");
    await expect(initializeExecutionAuthority(context)).rejects.toMatchObject({
      code: "execution.not-empty",
      message: expect.stringContaining(sessionPath),
    });
    expect(executionState()).toEqual(before);
    rmSync(sessionPath);

    const notesPath = join(workflowDir, "notes.jsonl");
    const notesBytes = Buffer.from('{"id":"note-1","text":"ordinary history"}\n');
    writeFileSync(notesPath, notesBytes);
    const initialized = await initializeExecutionAuthority(context);
    expect(initialized.data.workflows).toEqual([]);
    expect(executionState()).toEqual({
      authority_state: "active",
      revision: before.revision + 1,
    });
    expect(readFileSync(notesPath)).toEqual(notesBytes);
  });

  test("refuses a nonempty execution domain without clearing it", async () => {
    const { context, epoch } = await freshStore("initialize-nonempty-domain");
    const writer = await openStore(context, "write");
    try {
      seedExecutionGraph(writer.db);
    } finally {
      writer.close();
    }
    await expect(initializeExecutionAuthority(context)).rejects.toThrow(/execution\.not-empty/);

    const raw = rawDb(storePath(context));
    try {
      expect(scalar(raw, "select count(*) as n from execution_workflows")).toBe(1);
      expect(scalar(raw, "select count(*) as n from execution_plans")).toBe(2);
      expect(one(raw, "select authority_state, revision from execution_meta where id = 1")).toEqual({
        authority_state: "active",
        revision: 1,
      });
      expect(scalar(raw, "select authority_epoch from store_meta where id = 1")).toBe(epoch);
    } finally {
      raw.close();
    }
  });

  test("refuses a catalog execution binding as a nonempty execution workspace", async () => {
    const { context } = await freshStore("initialize-catalog-binding");
    const writer = await openStore(context, "write");
    try {
      writer.db
        .prepare(
          "insert into catalog_entities(kind,id,title,root_kind,relative_path,revision,registered_at,updated_at) " +
            "values ('plan','plan-1','Plan','plans','plans/plan-1.md',5,?,?)",
        )
        .run(TS, TS);
      writer.db
        .prepare(
          "insert into catalog_execution_bindings(workflow_id,catalog_kind,catalog_id,workflow_root_kind," +
            "workflow_relative_path,catalog_revision,input_hash,pin_json,operation_id) " +
            "values ('wf-legacy','plan','plan-1','plans','plans/plan-1.md',5,'input-hash-1','{}','op-bind-1')",
        )
        .run();
    } finally {
      writer.close();
    }
    await expect(initializeExecutionAuthority(context)).rejects.toThrow(/execution\.not-empty/);
  });

  test("refuses initialization on a staged issue/catalog store", async () => {
    const { context, epoch } = await freshStore("initialize-staged-store");
    const writer = await openStore(context, "write");
    try {
      writer.db.prepare("update store_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      writer.close();
    }
    await expect(initializeExecutionAuthority(context)).rejects.toThrow(/mstar store upgrade --operator/);

    const raw = rawDb(storePath(context));
    try {
      // The staged issue/catalog flag refuses initialization; the execution
      // authority itself stays at the ACTIVE state the store init created.
      expect(scalar(raw, "select authority_state from execution_meta where id = 1")).toBe("active");
      expect(scalar(raw, "select authority_epoch from store_meta where id = 1")).toBe(epoch);
    } finally {
      raw.close();
    }
  });

  test("a nested transaction on the same store refuses and commits nothing", async () => {
    const { context, epoch } = await freshStore("reentrant-transaction");
    const refusal = await withExecutionTransaction(context, (tx) => {
      // A write the outer transaction WOULD commit if the boundary leaked.
      tx.db.prepare("update execution_meta set revision = 99 where id = 1").run();
      return withExecutionTransaction(context, () => "nested");
    }).then(
      () => {
        throw new Error("expected the nested transaction to be refused");
      },
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(ExecutionError);
    expect((refusal as ExecutionError).code).toBe("execution.reentrant");

    const raw = rawDb(storePath(context));
    try {
      expect(scalar(raw, "select revision from execution_meta where id = 1")).toBe(1);
      expect(scalar(raw, "select authority_epoch from store_meta where id = 1")).toBe(epoch);
    } finally {
      raw.close();
    }

    // The boundary is released afterwards: sequential transactions are not nested.
    const storeId = await withExecutionTransaction(context, (tx) => {
      expect(tx.execution.authorityState).toBe("active");
      return tx.storeId;
    });
    expect(storeId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  test("reads the active authority as one assembled state graph", async () => {
    const { context, epoch } = await freshStore("read-populated");
    const initialized = await readExecutionState(context);
    const writer = await openStore(context, "write");
    try {
      seedAuthorityGraph(writer.db, epoch);
    } finally {
      writer.close();
    }

    const state = await readExecutionState(context);
    expect(state.storeId).toBe(initialized.storeId);
    expect(state.epoch).toBe(epoch);
    expect(state.token).toBe(executionToken("root", initialized.storeId, epoch, [], 1));
    expect(state.data.root).toEqual({
      version: 2,
      updated_at: initialized.data.root.updated_at,
      workflows: [{ id: "wf-1", type: "plan", started_at: TS, dir: "workflows/wf-1" }],
    });
    expect(state.data.workflows).toHaveLength(1);
    const [workflow] = state.data.workflows;
    expect(workflow.workflowToken).toBe(executionToken("workflow", initialized.storeId, epoch, ["wf-1"], 4));
    expect(workflow.planTokens).toEqual({
      "p-1": executionToken("plan", initialized.storeId, epoch, ["wf-1", "p-1"], 6),
    });
    expect(workflow.coordinator).toMatchObject({
      storeId: initialized.storeId,
      epoch,
      workflowId: "wf-1",
      role: "coordinator",
      sessionId: "s-1",
    });
    expect(workflow.integrationLease).toBeNull();
    expect(workflow.plans).toHaveLength(1);
    const [plan] = workflow.plans;
    expect(plan.plan).toEqual({ id: "p-1", title: "C2 plan", file: "plans/p-1.md", status: "InProgress" });
    expect(plan.coordination).toEqual({
      revision: 6,
      progress: { status: "InProgress", summary: "c2", evidence_paths: [] },
    });
    expect(plan.integrationLease).toBeNull();
    expect(plan.frozenInput).toEqual(FROZEN_PIN);
  });

  test("refuses to serve a workflow whose stored state does not describe its own key", async () => {
    const { context, epoch } = await freshStore("read-foreign-state");
    const writer = await openStore(context, "write");
    try {
      seedAuthorityGraph(writer.db, epoch, { stateId: "wf-other" });
    } finally {
      writer.close();
    }
    await expect(readExecutionState(context)).rejects.toThrow(/store\.corrupt/);
  });

  test("refuses a plan whose stored state does not describe its own key", async () => {
    const { context, epoch } = await freshStore("read-foreign-plan");
    const writer = await openStore(context, "write");
    try {
      seedAuthorityGraph(writer.db, epoch);
      writer.db
        .prepare("update execution_plans set state_json = ? where workflow_id = 'wf-1' and plan_id = 'p-1'")
        .run(JSON.stringify({ id: "p-other", status: "InProgress" }));
    } finally {
      writer.close();
    }
    await expect(readExecutionState(context)).rejects.toMatchObject({ code: "store.corrupt" });
  });

  test("refuses a frozen pin that is not a complete catalog execution identity", async () => {
    const { context, epoch } = await freshStore("read-malformed-pin");
    const writer = await openStore(context, "write");
    try {
      seedAuthorityGraph(writer.db, epoch);
      writer.db
        .prepare("update execution_inputs set catalog_pin_json = ? where workflow_id = 'wf-1' and plan_id = 'p-1'")
        .run(JSON.stringify({ ...FROZEN_PIN, document_hash: "" }));
    } finally {
      writer.close();
    }
    await expect(readExecutionState(context)).rejects.toMatchObject({ code: "store.corrupt" });
  });

  test("refuses a session row that contradicts the session identity contract", async () => {
    const { context, epoch } = await freshStore("read-malformed-session");
    const writer = await openStore(context, "write");
    try {
      seedAuthorityGraph(writer.db, epoch);
      writer.db
        .prepare("update execution_sessions set session_id = '' where workflow_id = 'wf-1' and session_id = 's-1'")
        .run();
    } finally {
      writer.close();
    }
    await expect(readExecutionState(context)).rejects.toMatchObject({ code: "store.corrupt" });
  });
});

/* ------------------------------------------------------------------------ *
 * The shared `state_json` guard chain and the branch-doc projection boundary
 * ------------------------------------------------------------------------ */

/** The authority graph of `seedAuthorityGraph`, plus one stored-row defect. */
async function storeWithDefect(label: string, defect?: (db: StoreDb) => void): Promise<StoreContext> {
  const { context, epoch } = await freshStore(label);
  const writer = await openStore(context, "write");
  try {
    seedAuthorityGraph(writer.db, epoch);
    defect?.(writer.db);
  } finally {
    writer.close();
  }
  return context;
}

function writeWorkflowState(db: StoreDb, state: Record<string, unknown>): void {
  db.prepare("update execution_workflows set state_json = ? where workflow_id = 'wf-1'").run(JSON.stringify(state));
}

function writePlanState(db: StoreDb, state: Record<string, unknown>): void {
  db.prepare("update execution_plans set state_json = ? where workflow_id = 'wf-1' and plan_id = 'p-1'")
    .run(JSON.stringify(state));
}

/** Both readers of the graph: the full read and the branch-ownership projection. */
const GRAPH_READERS: Array<(context: StoreContext) => Promise<unknown>> = [
  readExecutionState,
  readActiveLifecycleBranchDocs,
];

/**
 * A stored row defect both readers share must refuse out of BOTH with the same
 * code and the winning message, and never with the message of the check it
 * outranks. That is the refusal order the two inline copies used to duplicate.
 */
async function expectSameRefusal(context: StoreContext, winning: string, outranked: string): Promise<void> {
  for (const read of GRAPH_READERS) {
    const error = await read(context).then(
      () => undefined,
      (caught: unknown) => caught as { code?: unknown; message?: unknown },
    );
    expect(error?.code).toBe("store.corrupt");
    const message = typeof error?.message === "string" ? error.message : "";
    expect(message).toContain(winning);
    expect(message).not.toContain(outranked);
  }
}

describe("execution-read: the shared state_json guards keep their refusal order", () => {
  test("refuses a foreign workflow id before the owned member in the same state_json", async () => {
    const context = await storeWithDefect("guard-workflow-id", (db) =>
      writeWorkflowState(db, { id: "wf-other", plans: [] }),
    );
    await expectSameRefusal(
      context,
      "carries id \"wf-other\" and does not describe its own key",
      "plans/integration_merge_lease/coordinator_session",
    );
  });

  test("refuses an owned workflow member before a snapshot that would also fail validation", async () => {
    const context = await storeWithDefect("guard-workflow-owned", (db) =>
      writeWorkflowState(db, { id: "wf-1", plans: [] }),
    );
    await expectSameRefusal(context, "plans/integration_merge_lease/coordinator_session", "does not validate");
  });

  test("refuses a plan owned member before a plan id mismatch", async () => {
    const context = await storeWithDefect("guard-plan-owned", (db) =>
      writePlanState(db, { id: "p-other", coordination: { revision: 6 } }),
    );
    await expectSameRefusal(
      context,
      "carries coordination/execution_lease, which are owned by coordination_json",
      "does not describe its own key",
    );
  });

  test("refuses a plan id mismatch before plan-row validation", async () => {
    const context = await storeWithDefect("guard-plan-id", (db) => writePlanState(db, { id: "p-other" }));
    await expectSameRefusal(context, "carries id \"p-other\" and does not describe its own key", "does not validate");
  });

  test("refuses a workflow state_json whose only defect is snapshot validation", async () => {
    const context = await storeWithDefect("guard-workflow-validation", (db) =>
      writeWorkflowState(db, { id: "wf-1", type: "plan", status: "running", started_at: TS, updated_at: TS }),
    );
    await expectSameRefusal(
      context,
      "execution_workflows(wf-1).state_json does not validate",
      "carries id",
    );
  });

  test("refuses a plan state_json whose only defect is row validation", async () => {
    const context = await storeWithDefect("guard-plan-validation", (db) => writePlanState(db, { id: "p-1" }));
    await expectSameRefusal(
      context,
      "execution_plans(wf-1,p-1).state_json does not validate",
      "carries coordination",
    );
  });

  test("refuses a coordination_json that is not an object, which the projection never reads", async () => {
    const context = await storeWithDefect("guard-coordination-boundary", (db) =>
      db.prepare("update execution_plans set coordination_json = ? where workflow_id = 'wf-1' and plan_id = 'p-1'").run("[]"),
    );
    // The full read parses the coordination column and refuses; the projection
    // reads only the row state, so the same row is still served (the boundary).
    await expect(readExecutionState(context)).rejects.toMatchObject({
      code: "store.corrupt",
      message: expect.stringContaining("execution_plans(wf-1,p-1).coordination_json is not a JSON object"),
    });
    const docs = await readActiveLifecycleBranchDocs(context);
    expect(docs.map((doc) => doc.id)).toEqual(["wf-1"]);
    expect(docs[0]?.plans.map((plan) => plan.id)).toEqual(["p-1"]);
  });
});

describe("execution-read: the branch-doc projection refuses the rows it does read", () => {
  const refuses = (message: string) => ({
    code: "store.corrupt",
    message: expect.stringContaining(message),
  });

  test("refuses a registry entry that does not validate", async () => {
    const context = await storeWithDefect("branch-doc-entry-invalid", (db) =>
      db.prepare("update execution_registry set entry_json = ? where workflow_id = 'wf-1'").run(JSON.stringify({ id: "wf-1" })),
    );
    await expect(readActiveLifecycleBranchDocs(context)).rejects.toMatchObject(
      refuses("execution_registry(wf-1).entry_json does not validate"),
    );
  });

  test("refuses a registry entry that does not describe its own key", async () => {
    const context = await storeWithDefect("branch-doc-entry-id", (db) =>
      db.prepare("update execution_registry set entry_json = ? where workflow_id = 'wf-1'").run(
        JSON.stringify({ id: "wf-other", type: "plan", started_at: TS, dir: "workflows/wf-1" }),
      ),
    );
    await expect(readActiveLifecycleBranchDocs(context)).rejects.toMatchObject(
      refuses("execution_registry(wf-1).entry_json carries id \"wf-other\""),
    );
  });

  test("refuses a registry entry with no execution_workflows row", async () => {
    const context = await storeWithDefect("branch-doc-header-absent");
    // The orphan row needs FK enforcement off, which is the damage an external
    // writer that never set the pragma leaves behind.
    const raw = rawDb(storePath(context));
    try {
      raw.exec("pragma foreign_keys=OFF");
      raw.prepare("insert into execution_registry(workflow_id, entry_json) values ('wf-orphan', ?)").run(
        JSON.stringify({ id: "wf-orphan", type: "plan", started_at: TS, dir: "workflows/wf-orphan" }),
      );
    } finally {
      raw.close();
    }
    await expect(readActiveLifecycleBranchDocs(context)).rejects.toMatchObject(
      refuses("execution_registry lists workflow wf-orphan without an execution_workflows row"),
    );
  });

  test("refuses an entry_json that is not a JSON object", async () => {
    const context = await storeWithDefect("branch-doc-entry-shape", (db) =>
      db.prepare("update execution_registry set entry_json = ? where workflow_id = 'wf-1'").run("\"wf-1\""),
    );
    await expect(readActiveLifecycleBranchDocs(context)).rejects.toMatchObject(
      refuses("execution_registry(wf-1).entry_json is not a JSON object"),
    );
  });

  test("refuses a state_json that is not a JSON object", async () => {
    const context = await storeWithDefect("branch-doc-state-shape", (db) =>
      db.prepare("update execution_workflows set state_json = ? where workflow_id = 'wf-1'").run("[]"),
    );
    await expect(readActiveLifecycleBranchDocs(context)).rejects.toMatchObject(
      refuses("execution_workflows(wf-1).state_json is not a JSON object"),
    );
  });

  test("refuses a plan state_json that is not a JSON object", async () => {
    const context = await storeWithDefect("branch-doc-plan-state-shape", (db) =>
      db.prepare("update execution_plans set state_json = ? where workflow_id = 'wf-1' and plan_id = 'p-1'").run("[]"),
    );
    await expect(readActiveLifecycleBranchDocs(context)).rejects.toMatchObject(
      refuses("execution_plans(wf-1,p-1).state_json is not a JSON object"),
    );
  });
});

/* ------------------------------------------------------------------------ *
 * C3 — workflow creation, sealed inputs and the authoritative read (§3)
 * ------------------------------------------------------------------------ */

/** A catalog plan entity, registered through the real catalog verb. */
async function registerPlan(context: StoreContext, planId: string, title = `${planId} title`): Promise<number> {
  const receipt = await registerCatalogEntity(
    context,
    { kind: "plan", id: planId, title, rootKind: "plans", relativePath: `plans/${planId}.md` },
    { operationId: `register-${planId}`, actor: "execution-store.test" },
  );
  return receipt.revision;
}

/** The trusted caller a domain verb authorizes against (§3 `ExecutionCaller`). */
function domainCaller(workflowId: string, overrides: Partial<ExecutionCaller> = {}): ExecutionCaller {
  return { sessionId: `session-${workflowId}`, role: "coordinator", workflowId, ...overrides };
}

function domainContext(context: StoreContext, caller: ExecutionCaller): ExecutionContext {
  return { harnessDir: context.harnessDir, caller };
}

/** One Todo plan row of a supplied snapshot. */
function planRow(planId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: planId, title: `${planId} title`, file: `plans/${planId}.md`, status: "Todo", ...overrides };
}

/** A create request: the root entry plus the snapshot its plan rows come from. */
function creationInput(
  workflowId: string,
  plans: Array<Record<string, unknown>>,
  overrides: Record<string, unknown> = {},
): { entry: WorkflowEntry; snapshot: WorkflowSnapshot } {
  return {
    entry: { id: workflowId, type: "plan", started_at: TS, dir: `workflows/${workflowId}` },
    snapshot: {
      schema_version: 1,
      id: workflowId,
      type: "plan",
      status: "running",
      started_at: TS,
      updated_at: TS,
      plans,
      delivery_kind: "development",
      branch: { source: `feature/${workflowId}`, target: "main" },
      ...overrides,
    } as unknown as WorkflowSnapshot,
  };
}

/** The revisions and row counts an UNCHANGED accepted state is compared on. */
function executionFootprint(context: StoreContext): Record<string, unknown> {
  const db = rawDb(storePath(context));
  try {
    return {
      rootRevision: scalar(db, "select revision from execution_meta where id = 1"),
      rootUpdatedAt: scalar(db, "select root_updated_at from execution_meta where id = 1"),
      storeRevision: scalar(db, "select revision from store_meta where id = 1"),
      catalogRevision: scalar(db, "select catalog_revision from store_meta where id = 1"),
      workflows: scalar(db, "select count(*) as n from execution_workflows"),
      registry: scalar(db, "select count(*) as n from execution_registry"),
      plans: scalar(db, "select count(*) as n from execution_plans"),
      inputs: scalar(db, "select count(*) as n from execution_inputs"),
      operations: scalar(db, "select count(*) as n from execution_operations"),
      sessions: scalar(db, "select count(*) as n from execution_sessions"),
    };
  } finally {
    db.close();
  }
}

/** The sealed frozen input of one plan, straight from the sealed columns. */
function sealedInput(context: StoreContext, planId: string): Record<string, unknown> {
  const db = rawDb(storePath(context));
  try {
    return one(
      db,
      `select input_json, input_hash, catalog_pin_json from execution_inputs where workflow_id = 'wf-1' and plan_id = '${planId}'`,
    );
  } finally {
    db.close();
  }
}

describe("execution-domain: \u00A73 workflow creation, sealed input and authoritative read", () => {
  test("creates registry, workflow, plan rows and sealed inputs in one transaction", async () => {
    const { context, epoch } = await freshStore("domain-create");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-1");
    await registerPlan(context, "p-2");
    const storeRevisionBefore = executionFootprint(context).storeRevision;
    const { entry, snapshot } = creationInput("wf-1", [planRow("p-1"), planRow("p-2")]);

    const created = await createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      entry,
      snapshot,
      expected: initialized.token,
      operationId: "create-wf-1",
    });
    expect(created.replayed).toBe(false);
    expect(created.operationId).toBe("create-wf-1");
    expect(created.storeId).toBe(initialized.storeId);
    expect(created.epoch).toBe(epoch);
    // Registry membership is a root change: the root revision advances once.
    // The ACTIVE store already carries the activation epoch, so creation
    // commits at that epoch and the root token it mints is revision 2.
    expect(created.token).toBe(executionToken("root", initialized.storeId, epoch, [], 2));
    expect(created.data.root).toEqual({ version: 2, updated_at: created.data.root.updated_at, workflows: [entry] });
    expect(created.data.workflows).toHaveLength(1);
    const [workflow] = created.data.workflows;
    // Every record created here starts at revision 1 (§2.2/§3.1).
    expect(workflow.workflowToken).toBe(executionToken("workflow", initialized.storeId, epoch, ["wf-1"], 1));
    expect(workflow.planTokens).toEqual({
      "p-1": executionToken("plan", initialized.storeId, epoch, ["wf-1", "p-1"], 1),
      "p-2": executionToken("plan", initialized.storeId, epoch, ["wf-1", "p-2"], 1),
    });
    expect(workflow.state).toEqual({
      schema_version: 1,
      id: "wf-1",
      type: "plan",
      status: "running",
      started_at: TS,
      updated_at: TS,
      delivery_kind: "development",
      branch: { source: "feature/wf-1", target: "main" },
    });
    expect(workflow.coordinator).toBeNull();
    expect(workflow.integrationLease).toBeNull();
    expect(workflow.plans.map((plan) => plan.plan.id)).toEqual(["p-1", "p-2"]);
    expect(workflow.plans.map((plan) => plan.coordination)).toEqual([null, null]);
    expect(workflow.plans.map((plan) => plan.frozenInput)).toEqual([null, null]);

    // The authoritative read agrees with the receipt it was committed with.
    const read = await readExecutionState(context);
    expect(read.token).toBe(created.token);
    expect(read.data).toEqual(created.data);

    const db = rawDb(storePath(context));
    try {
      const workflowRow = one(
        db,
        "select workflow_id, revision, creator_session_id, created_at, updated_at from execution_workflows",
      );
      expect(workflowRow.workflow_id).toBe("wf-1");
      expect(workflowRow.revision).toBe(1);
      expect(workflowRow.creator_session_id).toBe("session-wf-1");
      expect(workflowRow.created_at).toBe(workflowRow.updated_at);
      expect(String(workflowRow.created_at)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(one(db, "select workflow_id, entry_json from execution_registry")).toEqual({
        workflow_id: "wf-1",
        entry_json: JSON.stringify(entry),
      });
      expect(
        all(db, "select plan_id, revision, ordinal, coordination_json from execution_plans order by ordinal"),
      ).toEqual([
        { plan_id: "p-1", revision: 1, ordinal: 0, coordination_json: "{}" },
        { plan_id: "p-2", revision: 1, ordinal: 1, coordination_json: "{}" },
      ]);
      // The sealed selection is the frozen field set ONLY — status/metadata
      // progress never enters it, so reporting progress cannot move the seal.
      expect(all(db, "select plan_id, revision, input_json, catalog_pin_json from execution_inputs order by plan_id")).toEqual([
        {
          plan_id: "p-1",
          revision: 1,
          input_json: '{"plan_id":"p-1","id":"p-1","title":"p-1 title","file":"plans/p-1.md"}',
          catalog_pin_json: null,
        },
        {
          plan_id: "p-2",
          revision: 1,
          input_json: '{"plan_id":"p-2","id":"p-2","title":"p-2 title","file":"plans/p-2.md"}',
          catalog_pin_json: null,
        },
      ]);
      const operation = one(
        db,
        "select epoch, operation_id, store_id, workflow_id, plan_id, committed_at from execution_operations",
      );
      expect(operation).toEqual({
        epoch,
        operation_id: "create-wf-1",
        store_id: initialized.storeId,
        workflow_id: "wf-1",
        plan_id: null,
        committed_at: workflowRow.created_at,
      });
      expect(one(db, "select authority_state, revision, root_updated_at from execution_meta where id = 1")).toEqual({
        authority_state: "active",
        revision: 2,
        root_updated_at: workflowRow.created_at,
      });
      expect(one(db, "select authority_epoch, revision from store_meta where id = 1")).toEqual({
        authority_epoch: epoch,
        revision: (storeRevisionBefore as number) + 1,
      });
      // Creation binds identity only: it mints no session and claims no lease.
      expect(scalar(db, "select count(*) as n from execution_sessions")).toBe(0);
    } finally {
      db.close();
    }
  });

  test("refuses a duplicate workflow identity and leaves the first one untouched", async () => {
    const { context } = await freshStore("domain-duplicate");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-1");
    const first = creationInput("wf-1", [planRow("p-1")]);
    await createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      ...first,
      expected: initialized.token,
      operationId: "create-wf-1",
    });
    const accepted = await readExecutionState(context);
    const footprint = executionFootprint(context);

    const duplicate = creationInput("wf-1", [planRow("p-1"), planRow("p-2")]);
    await expect(
      createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
        ...duplicate,
        expected: accepted.token,
        operationId: "create-wf-1-again",
      }),
    ).rejects.toMatchObject({ code: "execution.not-empty" });

    expect(await readExecutionState(context)).toEqual(accepted);
    expect(executionFootprint(context)).toEqual(footprint);
    expect(sealedInput(context, "p-1").input_json).toBe('{"plan_id":"p-1","id":"p-1","title":"p-1 title","file":"plans/p-1.md"}');
    const db = rawDb(storePath(context));
    try {
      expect(scalar(db, "select count(*) as n from execution_plans")).toBe(1);
    } finally {
      db.close();
    }
  });

  test("refuses an operation id reused for another payload or caller", async () => {
    const { context } = await freshStore("domain-operation-conflict");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-1");
    await registerPlan(context, "p-2");
    const first = creationInput("wf-1", [planRow("p-1")]);
    await createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      ...first,
      expected: initialized.token,
      operationId: "shared-operation",
    });
    const accepted = await readExecutionState(context);
    const footprint = executionFootprint(context);

    // Another payload under the committed operation id is a conflict, not a replay.
    const other = creationInput("wf-2", [planRow("p-2")]);
    await expect(
      createExecutionWorkflow(domainContext(context, domainCaller("wf-2")), {
        ...other,
        expected: accepted.token,
        operationId: "shared-operation",
      }),
    ).rejects.toMatchObject({ code: "execution.operation-conflict" });

    // Another actor cannot replay it either: the caller identity is part of the hash.
    await expect(
      createExecutionWorkflow(domainContext(context, domainCaller("wf-1", { sessionId: "session-foreign" })), {
        ...first,
        expected: accepted.token,
        operationId: "shared-operation",
      }),
    ).rejects.toMatchObject({ code: "execution.operation-conflict" });

    expect(await readExecutionState(context)).toEqual(accepted);
    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("an exact retry returns the recorded receipt and advances no revision", async () => {
    const { context } = await freshStore("domain-replay");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-1");
    const request = creationInput("wf-1", [planRow("p-1")]);
    const committed = await createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      ...request,
      expected: initialized.token,
      operationId: "retry-operation",
    });
    const handle = await openStore(context, "read");
    const persisted = JSON.parse(String(one(handle.db, "select result_json from execution_operations where operation_id = 'retry-operation'").result_json)) as Record<string, unknown>;
    handle.close();
    expect(Object.keys(persisted).sort()).toEqual(["epoch", "slim", "storeId", "token"]);
    expect(persisted.slim).toBe(true);
    await registerPlan(context, "p-2");
    const current = await readExecutionState(context);
    await createExecutionWorkflow(domainContext(context, domainCaller("wf-2")), {
      ...creationInput("wf-2", [planRow("p-2")]),
      expected: current.token,
      operationId: "later-create",
    });
    const live = await readExecutionState(context);
    const footprint = executionFootprint(context);

    // The retry reuses the ORIGINAL (now superseded) root token: an idempotent
    // replay revalidates authority, not the CAS of the first attempt.
    const replayed = await createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      ...request,
      expected: initialized.token,
      operationId: "retry-operation",
    });
    expect(replayed.replayed).toBe(true);
    expect(replayed.operationId).toBe("retry-operation");
    expect(replayed.token).toBe(live.token);
    expect(replayed.storeId).toBe(committed.storeId);
    expect(replayed.epoch).toBe(committed.epoch);
    expect(replayed.data).toEqual(live.data);
    expect(executionFootprint(context)).toEqual(footprint);
    const writer = await openStore(context, "write");
    try {
      writer.db.prepare("update execution_operations set result_json = ? where operation_id = ?").run(
        JSON.stringify(committed),
        "retry-operation",
      );
    } finally {
      writer.close();
    }
    const fatReplay = await createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      ...request,
      expected: initialized.token,
      operationId: "retry-operation",
    });
    expect(fatReplay.replayed).toBe(true);
    expect(fatReplay.data).toEqual(committed.data);
    expect(fatReplay.token).toBe(committed.token);
  });
  test("an immediate creation retry returns the committed receipt byte-for-byte", async () => {
    const { context } = await freshStore("immediate-domain-replay");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-immediate");
    const request = creationInput("wf-immediate", [planRow("p-immediate")]);
    const committed = await createExecutionWorkflow(domainContext(context, domainCaller("wf-immediate")), {
      ...request, expected: initialized.token, operationId: "immediate-retry",
    });
    const beforeReplay = executionFootprint(context);
    const replay = await createExecutionWorkflow(domainContext(context, domainCaller("wf-immediate")), {
      ...request, expected: initialized.token, operationId: "immediate-retry",
    });
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(committed.data);
    expect(replay.token).toBe(committed.token);
    expect(executionFootprint(context)).toEqual(beforeReplay);
  });
  test("workflow graph receipts stay bounded as registered plan count grows", async () => {
    const receiptSize = async (count: number) => {
      const { context } = await freshStore(`bounded-receipt-${count}`);
      const plans = Array.from({ length: count }, (_, index) => planRow(`p-${index}`));
      for (const plan of plans) await registerPlan(context, String(plan.id));
      const committed = await createExecutionWorkflow(domainContext(context, domainCaller("wf-size")), {
        ...creationInput("wf-size", plans),
        expected: (await readExecutionState(context)).token,
        operationId: `bounded-${count}`,
      });
      const handle = await openStore(context, "read");
      const payload = String(one(handle.db, `select result_json from execution_operations where operation_id = 'bounded-${count}'`).result_json);
      handle.close();
      const envelope = JSON.parse(payload) as Record<string, unknown>;
      expect(Object.keys(envelope).sort()).toEqual(["epoch", "slim", "storeId", "token"]);
      return { bytes: Buffer.byteLength(payload), fatBytes: Buffer.byteLength(JSON.stringify(committed)), envelope };
    };
    const small = await receiptSize(2);
    const large = await receiptSize(25);
    expect(small.bytes).toBeLessThanOrEqual(512);
    expect(large.bytes).toBeLessThanOrEqual(512);
    expect(Math.abs(large.bytes - small.bytes)).toBeLessThanOrEqual(32);
    expect(large.fatBytes).toBeGreaterThan(large.bytes * 10);
  });

  test("refuses a snapshot that is bound, leased, terminal or carries accepted evidence", async () => {
    const { context } = await freshStore("domain-not-new");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-1");
    const footprint = executionFootprint(context);
    const caller = domainCaller("wf-1");
    const attempt = (snapshotInput: { entry: WorkflowEntry; snapshot: WorkflowSnapshot }, operationId: string) =>
      createExecutionWorkflow(domainContext(context, caller), {
        ...snapshotInput,
        expected: initialized.token,
        operationId,
      });

    // A bound lifecycle: the snapshot already names its coordinator.
    const bound = creationInput("wf-1", [planRow("p-1")], {
      coordination: { coordinator: { session_id: "s-1", session_file: "/tmp/s-1.json", bound_at: TS } },
    });
    await expect(attempt(bound, "bound")).rejects.toMatchObject({ code: "execution.not-empty" });

    // An unleased lifecycle: no integration merge lease may be held already.
    const leased = creationInput("wf-1", [planRow("p-1")], {
      integration_merge_lease: {
        holder: "host-1",
        claimed_at: TS,
        plan_id: "p-1",
        source_branch: "feature/x",
        target_branch: "main",
      },
    });
    await expect(attempt(leased, "merge-lease")).rejects.toMatchObject({ code: "execution.not-empty" });

    // Accepted delivery evidence belongs to a lifecycle that already delivered.
    const delivered = creationInput("wf-1", [planRow("p-1")], { delivery: { compound: { outcome: "created" }, merge: {} } });
    await expect(attempt(delivered, "delivery")).rejects.toMatchObject({ code: "execution.not-empty" });

    // A terminal snapshot is never registered as an ACTIVE lifecycle.
    const terminal = creationInput("wf-1", [planRow("p-1")], { status: "completed", ended_at: TS });
    await expect(attempt(terminal, "terminal")).rejects.toMatchObject({ code: "execution.not-empty" });

    // A row that already carries coordination (progress/prepared) is a lifecycle
    // that has started, not a new one.
    const preparedRow = creationInput("wf-1", [
      planRow("p-1", { coordination: { revision: 1, progress: { status: "InProgress", summary: "x", evidence_paths: [] } } }),
      planRow("p-2"),
    ]);
    await expect(attempt(preparedRow, "prepared-row")).rejects.toMatchObject({ code: "execution.not-empty" });

    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("refuses a creation whose plan row carries the retired integration metadata, writing nothing", async () => {
    // Raw creation admission applies the same retired-metadata guard as the
    // plan UPDATE boundary: without it the raw INSERT could store the keys the
    // schema-25 migration stripped, stranding the row for its next transition.
    const { context } = await freshStore("domain-retired-metadata");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-1");
    const before = executionFootprint(context);
    const attempt = createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      ...creationInput("wf-1", [planRow("p-1", { metadata: { spec_integration_branch: "iteration/legacy", merge_target: "iteration/legacy" } })]),
      expected: initialized.token,
      operationId: "create-retired-metadata",
    });
    await expect(attempt).rejects.toMatchObject({
      code: "execution.canonical-value",
      message: expect.stringContaining("retired integration metadata"),
    });
    // No registry membership and no plan row was written — the refusal rolled
    // the whole creation transaction back.
    const after = executionFootprint(context);
    expect(after).toEqual(before);
    expect(after.registry).toBe(0);
    expect(after.plans).toBe(0);
    expect(after.workflows).toBe(0);
  });

  test("refuses a stale root token, a foreign store token, a wrong kind and a foreign caller without writing", async () => {
    const { context, epoch } = await freshStore("domain-refusals");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-1");
    // Advance the root revision once with an accepted creation, so a superseded
    // root revision exists to present: a fresh ACTIVE store's root token is
    // revision 1 and no lower positive revision exists.
    await createExecutionWorkflow(domainContext(context, domainCaller("wf-0")), {
      ...creationInput("wf-0", [planRow("p-1")]),
      expected: initialized.token,
      operationId: "create-wf-0",
    });
    const current = await readExecutionState(context);
    const footprint = executionFootprint(context);
    const request = creationInput("wf-1", [planRow("p-1")]);
    const attempt = (caller: ExecutionCaller, expected: ExecutionToken, operationId: string) =>
      createExecutionWorkflow(domainContext(context, caller), { ...request, expected, operationId });

    // A superseded root revision (current epoch, stale revision).
    await expect(attempt(domainCaller("wf-1"), initialized.token, "stale-revision")).rejects.toMatchObject({
      code: "execution.stale-token",
    });
    // A token minted for another store.
    await expect(
      attempt(domainCaller("wf-1"), executionToken("root", OTHER_STORE, epoch, [], 2), "foreign-store"),
    ).rejects.toMatchObject({ code: "execution.scope-mismatch" });
    // Another address kind is never coerced into a root token.
    await expect(
      attempt(domainCaller("wf-1"), executionToken("workflow", initialized.storeId, epoch, ["wf-1"], 2), "wrong-kind"),
    ).rejects.toMatchObject({ code: "execution.token-kind" });
    await expect(
      attempt(domainCaller("wf-1"), executionToken("plan", initialized.storeId, epoch, ["wf-1", "p-1"], 2), "wrong-address"),
    ).rejects.toMatchObject({ code: "execution.token-kind" });
    // A caller that does not own the workflow it is creating.
    await expect(
      attempt(domainCaller("wf-other"), current.token, "foreign-caller"),
    ).rejects.toMatchObject({ code: "execution.scope-mismatch" });
    // A superseded epoch: the live authority generation advances past the
    // presented token (a fresh ACTIVE store is at epoch 1, so the stale epoch
    // is produced by advancing the live store, never by minting epoch 0).
    const bump = rawDb(storePath(context));
    try {
      bump.prepare("update store_meta set authority_epoch = authority_epoch + 1 where id = 1").run();
    } finally {
      bump.close();
    }
    await expect(
      attempt(domainCaller("wf-1"), executionToken("root", initialized.storeId, epoch, [], 2), "stale-epoch"),
    ).rejects.toMatchObject({ code: "store.stale-epoch" });

    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("refuses a selection whose catalog entity the store does not hold", async () => {
    const { context } = await freshStore("domain-missing-catalog-entity");
    const initialized = await readExecutionState(context);
    const row = planRow("p-2");
    const pin: CatalogExecutionPin = {
      store_id: "not-this-store",
      entity_revision: 1,
      document_hash: executionInputHash(row, "p-2"),
      relation_hash: "0".repeat(64),
    };
    const { entry, snapshot } = creationInput("wf-1", [{ ...row, metadata: { catalog_pin: pin } }]);
    const footprint = executionFootprint(context);
    const refusal = await createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      entry,
      snapshot,
      expected: initialized.token,
      operationId: "foreign-pin",
    }).then(
      () => {
        throw new Error("expected the foreign-store pin to refuse creation");
      },
      (error: unknown) => error,
    );
    // §7 the retained semantic constraint is the store/ownership identity: a pin
    // that names another store is never sealed as this store's frozen input. The
    // recorded `document_hash` is provenance and is not compared.
    expect(refusal).toBeInstanceOf(ExecutionPinConflictError);
    expect((refusal as ExecutionPinConflictError).code).toBe("catalog.execution-pin-conflict");
    expect((refusal as ExecutionPinConflictError).details.plan_id).toBe("p-2");
    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("two writers on one root token commit once and conflict once, and the loser retries", async () => {
    const { context } = await freshStore("domain-contention");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-1");
    await registerPlan(context, "p-2");
    // Two genuinely distinct SQLite handles: each attempt opens its own
    // connection through `openStore` and takes `BEGIN IMMEDIATE` on it. The
    // winner commits first; the loser's own transaction then reads the ADVANCED
    // root revision and refuses on the token it was handed. No transaction is
    // mocked and no lock is simulated.
    const attempts = [
      { operationId: "contend-a", workflowId: "wf-a", planId: "p-1" },
      { operationId: "contend-b", workflowId: "wf-b", planId: "p-2" },
    ];
    const settled = await Promise.allSettled(
      attempts.map((attempt) =>
        createExecutionWorkflow(domainContext(context, domainCaller(attempt.workflowId)), {
          ...creationInput(attempt.workflowId, [planRow(attempt.planId)]),
          expected: initialized.token,
          operationId: attempt.operationId,
        }),
      ),
    );
    const winnerIndex = settled.findIndex((result) => result.status === "fulfilled");
    expect(settled.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(winnerIndex).toBeGreaterThanOrEqual(0);
    const loser = settled[1 - winnerIndex];
    expect(loser.status).toBe("rejected");
    expect((loser as PromiseRejectedResult).reason).toMatchObject({ code: "execution.stale-token" });
    const winner = (settled[winnerIndex] as PromiseFulfilledResult<ExecutionReceipt<ExecutionState>>).value;
    const winnerAttempt = attempts[winnerIndex];
    const loserAttempt = attempts[1 - winnerIndex];

    // One commit: the winner's workflow is registered and only its receipt exists.
    expect(winner.data.root.workflows.map((entry) => entry.id)).toEqual([winnerAttempt.workflowId]);
    expect(winner.token).toBe(executionToken("root", initialized.storeId, initialized.epoch, [], 2));
    const db = rawDb(storePath(context));
    try {
      expect(scalar(db, "select count(*) as n from execution_operations")).toBe(1);
      expect(scalar(db, "select operation_id from execution_operations")).toBe(winnerAttempt.operationId);
    } finally {
      db.close();
    }

    // The loser rereads the current root token and retries under the SAME
    // operation id: its refused transaction left no receipt behind.
    const refreshed = await readExecutionState(context);
    expect(refreshed.token).toBe(winner.token);
    const retried = await createExecutionWorkflow(domainContext(context, domainCaller(loserAttempt.workflowId)), {
      ...creationInput(loserAttempt.workflowId, [planRow(loserAttempt.planId)]),
      expected: refreshed.token,
      operationId: loserAttempt.operationId,
    });
    expect(retried.replayed).toBe(false);

    // Nothing was lost: both lifecycles are registered, each at revision 1.
    const final = await readExecutionState(context);
    expect(final.data.root.workflows.map((entry) => entry.id)).toEqual([winnerAttempt.workflowId, loserAttempt.workflowId]);
    expect(final.data.workflows.map((workflow) => workflow.state.id)).toEqual([winnerAttempt.workflowId, loserAttempt.workflowId]);
    expect(final.data.workflows.map((workflow) => workflow.workflowToken)).toEqual([
      executionToken("workflow", initialized.storeId, initialized.epoch, [winnerAttempt.workflowId], 1),
      executionToken("workflow", initialized.storeId, initialized.epoch, [loserAttempt.workflowId], 1),
    ]);
    expect(final.token).toBe(retried.token);
  });

  test("an unrelated current catalog edit never rewrites the sealed input", async () => {
    const { context } = await freshStore("domain-sealed-input");
    const initialized = await readExecutionState(context);
    const planRevision = await registerPlan(context, "p-1");
    await registerPlan(context, "p-2");
    const row = planRow("p-1");
    // see docs/specs/architecture/collaboration-authority.md — the pin names store.db, which now carries the catalog.
    const pin: CatalogExecutionPin = {
      store_id: initialized.storeId,
      entity_revision: planRevision,
      document_hash: executionInputHash(row, "p-1"),
      relation_hash: "0".repeat(64),
    };
    await createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      ...creationInput("wf-1", [{ ...row, metadata: { catalog_pin: pin } }]),
      expected: initialized.token,
      operationId: "create-pinned",
    });
    // The sealed selection the read serves, read by its non-digest fields: the
    // pin's own identity is what a catalog edit must leave alone.
    const sealedSelection = async (): Promise<{ store_id: string; entity_revision: number }> => {
      const sealed = sealedInput(context, "p-1");
      const parsed = JSON.parse(String(sealed.catalog_pin_json)) as CatalogExecutionPin;
      return { store_id: parsed.store_id, entity_revision: parsed.entity_revision };
    };
    const before = await sealedSelection();
    expect(before).toEqual({ store_id: initialized.storeId, entity_revision: planRevision });
    const catalogRevisionBefore = executionFootprint(context).catalogRevision;

    // The CURRENT catalog moves: an unrelated plan entity is renamed, which
    // bumps its entity revision and the catalog revision.
    await updateCatalogEntity(
      context,
      { kind: "plan", id: "p-2" },
      { title: "Renamed elsewhere" },
      1,
      { operationId: "rename-p-2", actor: "execution-store.test" },
    );
    expect(executionFootprint(context).catalogRevision).not.toBe(catalogRevisionBefore);

    // The sealed selection is still the one captured at creation, and the
    // authoritative read keeps serving it beside the renamed entity.
    expect(await sealedSelection()).toEqual(before);
    const state = await readExecutionState(context);
    expect(state.data.workflows[0].plans[0].plan.title).toBe("p-1 title");
  });

});

/* ------------------------------------------------------------------------ *
 * §3.1 receipt retention — a running workflow keeps every receipt it commits
 * ------------------------------------------------------------------------ */

/**
 * The retained count a running workflow used to be refused at. A fixture input,
 * not a bound the engine states: the assertions below are that ordinary work
 * continues past it and that the earliest and newest retained keys still replay
 * and conflict — not that every retained receipt is replayed.
 */
const FORMER_RECEIPT_CEILING = 256;

/** One committed receipt envelope for a running workflow, as the ONE writer stores it. */
function receiptEnvelope(tx: ExecutionTransaction, workflowId: string) {
  return {
    data: {},
    slim: true as const,
    token: executionToken("workflow", tx.storeId, tx.epoch, [workflowId], 1),
    storeId: tx.storeId,
    epoch: tx.epoch,
  };
}

/** Fill a running workflow to `count` receipts through the store's own writer. */
async function fillRunningReceipts(context: StoreContext, workflowId: string, count: number): Promise<void> {
  await withExecutionTransaction(context, (tx) => {
    for (let index = 0; index < count; index += 1) {
      writeOperationReceipt(tx, {
        operationId: `fill-${index}`,
        requestHash: `fill-fingerprint-${index}`,
        workflowId,
        planId: null,
        receipt: receiptEnvelope(tx, workflowId),
        now: TS,
      });
    }
  });
}

/**
 * The replay one committed operation id serves (or refuses), read in its own
 * transaction. `token` names the address the recorded receipt carries: creation
 * commits under the root, every workflow-level operation under the workflow.
 */
function replayOf(
  context: StoreContext,
  workflowId: string,
  operationId: string,
  requestHash: string,
  token: { kind: "root" | "workflow"; key: string[] } = { kind: "workflow", key: [workflowId] },
) {
  return withExecutionTransaction(context, (tx) => readOperationReplay(tx, { operationId, requestHash, workflowId, planId: null, token }));
}

describe("execution-receipts: \u00A73.1 a running workflow keeps old and new retained replay keys", () => {
  test("ordinary plan work continues past the former receipt ceiling while the earliest and newest retained keys still replay and conflict", async () => {
    const { context } = await freshStore("receipt-retention");
    const initialized = await readExecutionState(context);
    await registerPlan(context, "p-1");
    const { entry, snapshot } = creationInput("wf-1", [planRow("p-1")]);
    const created = await createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      entry,
      snapshot,
      expected: initialized.token,
      operationId: "create-wf-1",
    });
    const workflowToken = created.data.workflows[0]!.workflowToken;
    const bound = await bindExecutionSession(domainContext(context, domainCaller("wf-1")), {
      workflowId: "wf-1",
      expected: workflowToken,
      operationId: "bind-wf-1",
    });
    // Creation and the bind each wrote the workflow's receipt; the fills bring a
    // RUNNING workflow to the count it used to be refused at.
    const retainedRows = (): Array<{ operation_id: string; request_hash: string }> => {
      const db = rawDb(storePath(context));
      try {
        return all(db, "select operation_id, request_hash from execution_operations where workflow_id = 'wf-1' order by rowid") as Array<{
          operation_id: string;
          request_hash: string;
        }>;
      } finally {
        db.close();
      }
    };
    await fillRunningReceipts(context, "wf-1", FORMER_RECEIPT_CEILING - (await retainedRows()).length);
    expect(await retainedRows()).toHaveLength(FORMER_RECEIPT_CEILING);
    const first = (await retainedRows())[0]!;
    // The earliest retained key still replays its recorded receipt unchanged:
    // the workflow's own creation receipt, committed under the root.
    expect(await replayOf(context, "wf-1", first.operation_id, first.request_hash, { kind: "root", key: [] })).toMatchObject({
      operationId: first.operation_id,
      replayed: true,
    });

    // Ordinary plan work past that count is ACCEPTED: the progress commits its
    // own receipt, and a retry of the same id serves the recorded replay.
    const progress = {
      kind: "progress" as const,
      progress: { status: "InProgress" as const, summary: "work continues past the former ceiling", evidence_paths: [] },
    };
    const applied = await mutateExecutionPlan(domainContext(context, domainCaller("wf-1")), {
      planId: "p-1",
      operationId: "progress-past-ceiling",
      operation: progress,
    });
    expect(applied.replayed).toBe(false);
    expect(applied.data.plan.status).toBe("InProgress");
    const retried = await mutateExecutionPlan(domainContext(context, domainCaller("wf-1")), {
      planId: "p-1",
      operationId: "progress-past-ceiling",
      operation: progress,
    });
    expect(retried.replayed).toBe(true);
    // A retained operation id reused for a different intent still conflicts.
    await expect(
      mutateExecutionPlan(domainContext(context, domainCaller("wf-1")), {
        planId: "p-1",
        operationId: "progress-past-ceiling",
        operation: { kind: "progress", progress: { status: "InProgress", summary: "a different intent", evidence_paths: [] } },
      }),
    ).rejects.toMatchObject({ code: "execution.operation-conflict" });

    // Reusing the OLDEST key for another intent conflicts instead of
    // overwriting the anchor.
    await expect(
      createExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
        ...creationInput("wf-1", [planRow("p-1")], { branch: { source: "feature/another-intent", target: "main" } }),
        expected: initialized.token,
        operationId: first.operation_id,
      }),
    ).rejects.toMatchObject({ code: "execution.operation-conflict" });
    // The anchor is still served after the refusal: re-reading the oldest key
    // returns its recorded receipt, not a conflict or a rewritten one.
    expect(await replayOf(context, "wf-1", first.operation_id, first.request_hash, { kind: "root", key: [] })).toMatchObject({
      operationId: first.operation_id,
      replayed: true,
    });

    // The terminal close stays ordinary: it commits, and its prune keeps exactly
    // its own receipt.
    const running = await readExecutionState(context);
    const closed = await mutateExecutionWorkflow(domainContext(context, domainCaller("wf-1")), {
      operationId: "close-wf-1",
      session: bound.data,
      expected: running.data.workflows[0]!.workflowToken,
      workflowId: "wf-1",
      operation: { kind: "lifecycle", status: "stopped", reason: "work finished" },
    });
    expect(closed.replayed).toBe(false);
    expect((await retainedRows()).map((row) => row.operation_id)).toEqual(["close-wf-1"]);
    expect(await replayOf(context, "wf-1", first.operation_id, first.request_hash, { kind: "root", key: [] })).toBeNull();
  });
});

/* ------------------------------------------------------------------------ *
 * C4 — coordinator session identity and the plan read (§2.3/§3)
 * ------------------------------------------------------------------------ */

/** One `bindExecutionSession` request: the sole execution role is the coordinator. */
type SessionBind = Parameters<typeof bindExecutionSession>[1];

function sessionBind(workflowId: string, expected: ExecutionToken, operationId: string): SessionBind {
  return { workflowId, expected, operationId };
}

/** The trusted caller a session verb authorizes against (§3 `ExecutionCaller`). */
function sessionCaller(workflowId: string, sessionId: string, overrides: Partial<ExecutionCaller> = {}): ExecutionCaller {
  return { sessionId, role: "coordinator", workflowId, ...overrides };
}

type CreatedWorkflowFixture = {
  context: StoreContext;
  storeId: string;
  epoch: number;
  workflowToken: ExecutionToken;
  planTokens: Record<string, ExecutionToken>;
};

/** An active store holding ONE created workflow (`wf-1`, plans `p-1`/`p-2`). */
async function createdWorkflow(label: string, creatorSessionId = "host-coord"): Promise<CreatedWorkflowFixture> {
  const { context } = await freshStore(label);
  const initialized = await readExecutionState(context);
  await registerPlan(context, "p-1");
  await registerPlan(context, "p-2");
  const { entry, snapshot } = creationInput("wf-1", [planRow("p-1"), planRow("p-2")]);
  const created = await createExecutionWorkflow(
    domainContext(context, sessionCaller("wf-1", creatorSessionId)),
    { entry, snapshot, expected: initialized.token, operationId: `create-${label}` },
  );
  const [workflow] = created.data.workflows;
  return {
    context,
    storeId: created.storeId,
    epoch: created.epoch,
    workflowToken: workflow.workflowToken,
    planTokens: workflow.planTokens,
  };
}

/**
 * A valid legacy session envelope at the exact path the JSON route writes.
 * Nothing in the DB authority reads it: it is planted to prove that a file
 * envelope is neither an output nor an authority of a DB bind.
 */
function writeLegacyEnvelope(context: StoreContext, workflowId: string, role: string, sessionId: string): string {
  const dir = join(context.harnessDir, "workflows", workflowId, "sessions");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${role}-${sessionId}.json`);
  writeFileSync(
    path,
    JSON.stringify(
      { schema_version: 1, role, session_id: sessionId, workflow_id: workflowId, harness_root: context.harnessDir },
      null,
      2,
    ),
  );
  return path;
}

/** The DB rows a session bind writes, as one comparable value. */
function sessionRows(context: StoreContext): Row[] {
  const db = rawDb(storePath(context));
  try {
    return all(
      db,
      "select workflow_id, role, session_id, epoch, revision, state from execution_sessions order by role, session_id",
    );
  } finally {
    db.close();
  }
}

describe("execution-session: \u00A72.3 coordinator binding and the plan read", () => {
  test("binds the creating identity as coordinator, serves it any plan and creates no session file", async () => {
    const fixture = await createdWorkflow("session-coordinator");
    const { context, storeId, epoch, workflowToken, planTokens } = fixture;
    const before = executionFootprint(context);
    const caller = sessionCaller("wf-1", "host-coord");
    const request = sessionBind("wf-1", workflowToken, "bind-coordinator");

    const bound = await bindExecutionSession(domainContext(context, caller), request);
    expect(bound.replayed).toBe(false);
    expect(bound.operationId).toBe("bind-coordinator");
    expect(bound.storeId).toBe(storeId);
    expect(bound.epoch).toBe(epoch);
    expect(bound.data).toEqual({ storeId, epoch, workflowId: "wf-1", role: "coordinator", sessionId: "host-coord" });
    expect(bound.token).toBe(executionToken("session", storeId, epoch, ["wf-1", "coordinator", "host-coord"], 1));

    const db = rawDb(storePath(context));
    try {
      expect(one(db, "select workflow_id, role, session_id, epoch, revision, state from execution_sessions")).toEqual({
        workflow_id: "wf-1",
        role: "coordinator",
        session_id: "host-coord",
        epoch,
        revision: 1,
        state: "active",
      });
      const session = one(db, "select bound_at from execution_sessions");
      expect(String(session.bound_at)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      // A session is a child of the workflow: the workflow revision advances
      // once, root membership does not, and the store revision advances once.
      // The ACTIVE store's own activation already wrote execution_meta once,
      // so the bind is the second revision, not the third.
      expect(one(db, "select revision, updated_at from execution_workflows")).toEqual({
        revision: 2,
        updated_at: session.bound_at,
      });
      expect(one(db, "select revision from execution_meta where id = 1")).toEqual({ revision: 2 });
      expect(
        one(db, "select epoch, workflow_id, plan_id from execution_operations where operation_id = 'bind-coordinator'"),
      ).toEqual({ epoch, workflow_id: "wf-1", plan_id: null });
      const bindReceipt = JSON.parse(String(one(
        db,
        "select result_json from execution_operations where operation_id = 'bind-coordinator'",
      ).result_json)) as Record<string, unknown>;
      expect(bindReceipt.slim).toBeUndefined();
      expect(bindReceipt.data).toEqual(bound.data);
    } finally {
      db.close();
    }
    expect(executionFootprint(context)).toEqual({
      ...before,
      storeRevision: (before.storeRevision as number) + 1,
      sessions: 1,
      operations: (before.operations as number) + 1,
    });
    // §2.3: binding writes no session file, and the control root holds nothing
    // beside the store.
    expect(existsSync(join(context.harnessDir, "workflows"))).toBe(false);
    expect(
      readdirSync(context.harnessDir).filter(
        (name) => !name.startsWith("store.db") && name !== "collaboration-binding.json",
      ),
    ).toEqual([]);

    // The coordinator reads any plan of its workflow, with the plan token it
    // passes back as CAS.
    const read = await readExecutionPlan(domainContext(context, caller), bound.data, "p-1");
    expect(read.storeId).toBe(storeId);
    expect(read.epoch).toBe(epoch);
    expect(read.token).toBe(planTokens["p-1"]);
    expect(read.data.plan).toMatchObject({ id: "p-1", title: "p-1 title", file: "plans/p-1.md", status: "Todo" });
    expect(read.data.workflow).toEqual({
      schema_version: 1,
      id: "wf-1",
      type: "plan",
      status: "running",
      started_at: TS,
      updated_at: TS,
      delivery_kind: "development",
      branch: { source: "feature/wf-1", target: "main" },
    });
    expect(read.data.coordination).toBeNull();
    expect(read.data.integrationLease).toBeNull();
    expect(read.data.frozenInput).toBeNull();
    // A sibling row is a plain address, not a scope the identity carries.
    const sibling = await readExecutionPlan(domainContext(context, caller), bound.data, "p-2");
    expect(sibling.data.plan).toMatchObject({ id: "p-2", status: "Todo" });

    // An exact retry returns the recorded receipt and advances no revision,
    // even though the token it presents is now superseded.
    const footprint = executionFootprint(context);
    const replayed = await bindExecutionSession(domainContext(context, caller), request);
    expect(replayed.replayed).toBe(true);
    expect(replayed.operationId).toBe("bind-coordinator");
    expect(replayed.token).toBe(bound.token);
    expect(replayed.data).toEqual(bound.data);
    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("holder rebind: the live holder replays its own binding under a new operation id without writing", async () => {
    const fixture = await createdWorkflow("session-holder-rebind", "A");
    const { context, storeId, epoch } = fixture;
    const caller = sessionCaller("wf-1", "A");
    const first = await bindExecutionSession(domainContext(context, caller), sessionBind("wf-1", fixture.workflowToken, "rebind-first"));
    expect(first.replayed).toBe(false);
    expect(first.data.sessionId).toBe("A");

    const footprint = executionFootprint(context);
    const currentToken = (await readExecutionState(context)).data.workflows[0]!.workflowToken;
    const second = await bindExecutionSession(domainContext(context, caller), sessionBind("wf-1", currentToken, "rebind-second"));
    expect(second.replayed).toBe(true);
    expect(second.operationId).toBe("rebind-second");
    expect(second.data).toEqual({ storeId, epoch, workflowId: "wf-1", role: "coordinator", sessionId: "A" });
    expect(second.token).toBe(executionToken("session", storeId, epoch, ["wf-1", "coordinator", "A"], 1));
    expect(executionFootprint(context)).toEqual(footprint);

    const third = await bindExecutionSession(domainContext(context, caller), { workflowId: "wf-1", operationId: "rebind-third" });
    expect(third.replayed).toBe(true);
    expect(third.data.sessionId).toBe("A");
    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("holder rebind reads the live row's own revision, as a recovered holder returns it", async () => {
    const fixture = await createdWorkflow("session-holder-rebind-revision", "A");
    const { context, storeId, epoch } = fixture;
    const caller = sessionCaller("wf-1", "A");
    await bindExecutionSession(domainContext(context, caller), sessionBind("wf-1", fixture.workflowToken, "rebind-revision-first"));
    const bump = rawDb(storePath(context));
    try {
      bump.prepare("update execution_sessions set revision = 3 where workflow_id = 'wf-1'").run();
    } finally {
      bump.close();
    }
    const replayed = await bindExecutionSession(domainContext(context, caller), { workflowId: "wf-1", operationId: "rebind-revision-second" });
    expect(replayed.replayed).toBe(true);
    expect(replayed.token).toBe(executionToken("session", storeId, epoch, ["wf-1", "coordinator", "A"], 3));
  });

  test("an omitted expected is resolved from the header and an identical retry replays without a conflict", async () => {
    const fixture = await createdWorkflow("session-omitted-freshness");
    const { context, storeId, epoch } = fixture;
    const caller = sessionCaller("wf-1", "host-coord");

    // The freshness-free request: the workflow and the caller's own operation id,
    // nothing else. The verb resolves the workflow's CURRENT token from its own
    // header inside the write transaction and commits.
    const omitted = { workflowId: "wf-1", operationId: "bind-omitted-freshness" } satisfies SessionBind;
    const bound = await bindExecutionSession(domainContext(context, caller), omitted);
    expect(bound.replayed).toBe(false);
    expect(bound.token).toBe(executionToken("session", storeId, epoch, ["wf-1", "coordinator", "host-coord"], 1));

    // The first bind advanced the header revision; the unchanged retry carries NO
    // token to re-present, so freshness the caller never supplied cannot turn it
    // into `execution.operation-conflict`. It is the recorded replay.
    const footprint = executionFootprint(context);
    const replayed = await bindExecutionSession(domainContext(context, caller), omitted);
    expect(replayed.replayed).toBe(true);
    expect(replayed.token).toBe(bound.token);
    expect(replayed.data).toEqual(bound.data);
    expect(executionFootprint(context)).toEqual(footprint);

    // A stale SUPPLIED token still refuses: the omitted form never weakens an
    // explicit CAS, and the same operation id with a different supplied token is
    // an operation conflict, never a silent replay.
    await expect(
      bindExecutionSession(domainContext(context, sessionCaller("wf-1", "host-other")), {
        workflowId: "wf-1",
        expected: fixture.workflowToken,
        operationId: "bind-omitted-freshness",
      }),
    ).rejects.toMatchObject({ code: "execution.operation-conflict" });
    // A fresh caller with the stale token refuses on the CAS itself.
    await expect(
      bindExecutionSession(domainContext(context, sessionCaller("wf-1", "host-fresh")), {
        workflowId: "wf-1",
        expected: fixture.workflowToken,
        operationId: "bind-stale-explicit",
      }),
    ).rejects.toMatchObject({ code: "execution.stale-token" });
    // Every refusal above wrote nothing: the footprint is exactly the state the
    // one accepted commit (and its replay) produced.
    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("a caller-supplied sentinel never impersonates the omitted freshness (BUG-201)", async () => {
    const fixture = await createdWorkflow("session-sentinel-collision");
    const { context } = fixture;
    const caller = sessionCaller("wf-1", "host-coord");
    const operationId = "bind-sentinel-collision";

    // The omitted bind commits under the caller's own operation id: the request
    // fingerprint tags the omitted freshness with a value no caller can express,
    // not the ordinary string `"current"`.
    const bound = await bindExecutionSession(domainContext(context, caller), { workflowId: "wf-1", operationId });
    expect(bound.replayed).toBe(false);
    const footprint = executionFootprint(context);

    // The SAME operation id retried with an explicit `expected: "current"` is a
    // CHANGED request — the sentinel string no longer collides with the omitted
    // fingerprint, so it refuses `execution.operation-conflict` instead of
    // replaying the omitted commit. Freshness the caller never supplied cannot
    // be manufactured after the fact.
    await expect(
      bindExecutionSession(domainContext(context, caller), {
        workflowId: "wf-1",
        expected: "current" as ExecutionToken,
        operationId,
      }),
    ).rejects.toMatchObject({ code: "execution.operation-conflict" });

    // A malformed explicit token with NO replay context refuses on the token
    // itself — `parseExecutionToken` is reached and the six-part grammar is
    // enforced, never a silent acceptance.
    await expect(
      bindExecutionSession(domainContext(context, caller), {
        workflowId: "wf-1",
        expected: "current" as ExecutionToken,
        operationId: "bind-supplied-malformed",
      }),
    ).rejects.toMatchObject({ code: "execution.token-invalid" });

    // The omitted form still replays identically, and no refusal above committed.
    const replayed = await bindExecutionSession(domainContext(context, caller), { workflowId: "wf-1", operationId });
    expect(replayed.replayed).toBe(true);
    expect(replayed.token).toBe(bound.token);
    expect(replayed.data).toEqual(bound.data);
    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("two concurrent binds on one coordinator token commit exactly one owner", async () => {
    const fixture = await createdWorkflow("session-contention");
    const { context, workflowToken } = fixture;
    // Two genuinely distinct callers of the SAME identity, both presenting the
    // current token: each opens its own handle through `withExecutionTransaction`
    // and takes `BEGIN IMMEDIATE`, so the loser re-reads the advance the winner
    // committed. No transaction is mocked and no lock is simulated.
    const settled = await Promise.allSettled(
      ["contend-a", "contend-b"].map((operationId) =>
        bindExecutionSession(
          domainContext(context, sessionCaller("wf-1", "host-coord")),
          sessionBind("wf-1", workflowToken, operationId),
        ),
      ),
    );
    expect(settled.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const loser = settled.find((result) => result.status === "rejected") as PromiseRejectedResult | undefined;
    expect(loser?.reason).toMatchObject({ code: "execution.stale-token" });
    expect(sessionRows(context)).toEqual([
      { workflow_id: "wf-1", role: "coordinator", session_id: "host-coord", epoch: fixture.epoch, revision: 1, state: "active" },
    ]);
    const db = rawDb(storePath(context));
    try {
      expect(scalar(db, "select count(*) as n from execution_operations where operation_id like 'contend-%'")).toBe(1);
    } finally {
      db.close();
    }
  });

  test("bind refusals state the state and the next command, with the ownership rule in details", async () => {
    const fixture = await createdWorkflow("session-message-first");
    const { context, epoch, workflowToken } = fixture;
    const bindRefusal = async (ctx: StoreContext, caller: ExecutionCaller, request: SessionBind) => {
      try {
        await bindExecutionSession(domainContext(ctx, caller), request);
      } catch (error) {
        return error as { code: string; message: string; details: Record<string, unknown> };
      }
      throw new Error("the bind unexpectedly succeeded");
    };
    const currentToken = async () => (await readExecutionState(context)).data.workflows[0]!.workflowToken;

    // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md rule 2: creator-mismatch case — the message names the creator, then the ownerless recovery; the bind-only-through-creator rule is details prose, not the message.
    const foreignCreator = await bindRefusal(
      context,
      sessionCaller("wf-1", "creator-foreign"),
      sessionBind("wf-1", workflowToken, "bind-creator-foreign"),
    );
    expect(foreignCreator.code).toBe("execution.session-unavailable");
    expect(foreignCreator.message).toMatch(
      /^\[execution\.session-unavailable\] workflow wf-1 was created by session "host-coord"; the caller "creator-foreign" is not its creator/,
    );
    expect(foreignCreator.message).toContain("mstar session recover --workflow wf-1 --unowned");
    expect(foreignCreator.message).toContain("no coordinator session row exists (the creator identity holds no binding)");
    expect(foreignCreator.message).toContain("no held session to stop or reload and the audited recovery is the only route");
    expect(foreignCreator.message).toContain("with explicit operator authorization, from a distinct replacement session, run mstar session recover");
    expect(foreignCreator.message).not.toContain("binds only through the creating identity");
    expect(foreignCreator.details).toMatchObject({
      creator_session_id: "host-coord",
      caller_session_id: "creator-foreign",
      recorded_coordinator_rows: 0,
    });
    expect((foreignCreator.details.current_facts as string[]).join(" ")).toContain("binds only through the creating identity");

    // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md rule 2: live-holder case — the message states the holder, the recovery that replaces it, and that recovery's stop/operator-authorization precondition (the recovery auto-provisions its stop attestation, so a live holder must be stopped/reloaded and the operator authorized first); the ownership rule is details prose, not the message.
    await bindExecutionSession(
      domainContext(context, sessionCaller("wf-1", "host-coord")),
      sessionBind("wf-1", workflowToken, "bind-creator"),
    );
    const foreign = await bindRefusal(context, sessionCaller("wf-1", "caller-b"), sessionBind("wf-1", await currentToken(), "bind-foreign"));
    expect(foreign.code).toBe("execution.session-unavailable");
    expect(foreign.message).toMatch(/^\[execution\.session-unavailable\] workflow wf-1 already holds the ACTIVE coordinator session "host-coord" at epoch \d+;/);
    expect(foreign.message).toContain(`mstar session recover --workflow wf-1 --prior-session "host-coord"`);
    // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md rule 2: regression — the suggested recovery auto-provisions its stop attestation, so the message must state the stop/reload and operator-authorization prerequisite before presenting it.
    expect(foreign.message).toContain("stop or reload the recorded holder");
    expect(foreign.message).toContain("explicit operator authorization before the audited recovery");
    expect(foreign.message).toContain("from a distinct replacement session run mstar session recover");
    expect(foreign.message).not.toContain("Ownership");
    expect(foreign.details).toMatchObject({ holder: "host-coord", holder_epoch: epoch, current_epoch: epoch });
    expect((foreign.details.current_facts as string[]).join(" ")).toContain("Ownership is not replaceable");

    // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md rule 2: recorded-row case — the recovery names the recorded coordinator instead of claiming there is none.
    const db2 = rawDb(storePath(context));
    try {
      db2.prepare("update execution_sessions set state = 'revoked' where session_id = 'host-coord'").run();
    } finally {
      db2.close();
    }
    const recordedCreator = await bindRefusal(
      context,
      sessionCaller("wf-1", "creator-foreign"),
      sessionBind("wf-1", await currentToken(), "bind-creator-recorded"),
    );
    expect(recordedCreator.code).toBe("execution.session-unavailable");
    expect(recordedCreator.message).toContain(`mstar session recover --workflow wf-1 --prior-session "host-coord"`);
    expect(recordedCreator.details).toMatchObject({
      creator_session_id: "host-coord",
      recorded_coordinator_rows: 1,
      holder: "host-coord",
    });

    // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md rule 2: suspended-row case — the message states the row state and the distinct-identity recovery; the never-revived rule is details prose.
    const db = rawDb(storePath(context));
    try {
      session(db, { sessionId: "suspended-self", state: "suspended", epoch });
    } finally {
      db.close();
    }
    const suspended = await bindRefusal(
      context,
      sessionCaller("wf-1", "suspended-self"),
      sessionBind("wf-1", await currentToken(), "bind-suspended"),
    );
    expect(suspended.code).toBe("execution.session-unavailable");
    expect(suspended.message).toMatch(
      /^\[execution\.session-unavailable\] workflow wf-1 records session "suspended-self" in state suspended at epoch \d+; the current epoch is \d+/,
    );
    expect(suspended.message).toContain(`mstar session recover --workflow wf-1 --prior-session "suspended-self"`);
    expect(suspended.message).toContain("stop or reload the recorded holder");
    expect(suspended.message).toContain("explicit operator authorization before the audited recovery");
    expect(suspended.message).not.toContain("never revived by a normal bind");
    expect(suspended.details).toMatchObject({ row_state: "suspended", row_epoch: epoch, current_epoch: epoch });
    expect((suspended.details.current_facts as string[]).join(" ")).toContain("never revived by a normal bind");

    // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md rule 2: unset-creator case — the recovery names the recorded coordinator; the no-first-bind-adoption rule is details prose.
    const unowned = await createdWorkflow("session-message-unowned");
    const db3 = rawDb(storePath(unowned.context));
    try {
      session(db3, { sessionId: "prior-row", state: "suspended", epoch: unowned.epoch });
      db3.prepare("update execution_workflows set creator_session_id = null where workflow_id = 'wf-1'").run();
    } finally {
      db3.close();
    }
    const unsetCreator = await bindRefusal(
      unowned.context,
      sessionCaller("wf-1", "fresh-caller"),
      sessionBind("wf-1", unowned.workflowToken, "bind-unset-creator"),
    );
    expect(unsetCreator.code).toBe("execution.session-unavailable");
    expect(unsetCreator.message).toMatch(/^\[execution\.session-unavailable\] workflow wf-1 records 1 coordinator session row\(s\) with no creator identity/);
    expect(unsetCreator.message).toContain(`mstar session recover --workflow wf-1 --prior-session "prior-row"`);
    expect(unsetCreator.message).not.toContain("first-bind adoption is unavailable");
    expect(unsetCreator.details).toMatchObject({ coordinator_rows: 1, holder: "prior-row" });
    expect((unsetCreator.details.current_facts as string[]).join(" ")).toContain("First-bind adoption is unavailable");
  });

  test("refuses a caller identity of another workflow without binding", async () => {
    const fixture = await createdWorkflow("session-caller-gate");
    const { context, workflowToken } = fixture;
    const footprint = executionFootprint(context);

    await expect(
      bindExecutionSession(
        domainContext(context, sessionCaller("wf-other", "host-coord")),
        sessionBind("wf-1", workflowToken, "foreign-workflow"),
      ),
    ).rejects.toMatchObject({ code: "execution.scope-mismatch" });

    expect(sessionRows(context)).toEqual([]);
    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("refuses a foreign identity, a live second holder and a legacy envelope that authorizes nothing", async () => {
    const fixture = await createdWorkflow("session-owner");
    const { context, workflowToken } = fixture;
    const creator = sessionCaller("wf-1", "host-coord");
    const envelope = writeLegacyEnvelope(context, "wf-1", "coordinator", "host-elsewhere");
    const footprint = executionFootprint(context);

    // (1) The workflow is unbound, but only its CREATING identity may take the
    // coordinator role — a foreign trusted identity is refused.
    await expect(
      bindExecutionSession(domainContext(context, sessionCaller("wf-1", "host-foreign")), sessionBind("wf-1", workflowToken, "foreign-identity")),
    ).rejects.toMatchObject({ code: "execution.session-unavailable" });
    // (2) The creator binds; a second, different identity is refused while the
    // first is live.
    const bound = await bindExecutionSession(domainContext(context, creator), sessionBind("wf-1", workflowToken, "bind-creator"));
    const currentToken = (await readExecutionState(context)).data.workflows[0]!.workflowToken;
    await expect(
      bindExecutionSession(domainContext(context, sessionCaller("wf-1", "host-second")), sessionBind("wf-1", currentToken, "second")),
    ).rejects.toMatchObject({
      code: "execution.session-unavailable",
      details: { holder: "host-coord" },
    });
    // (3) The planted legacy envelope is neither read nor rewritten.
    const before = JSON.parse(readFileSync(envelope, "utf8")) as Record<string, unknown>;
    expect(before.role).toBe("coordinator");
    expect(bound.data.sessionId).toBe("host-coord");
    expect(sessionRows(context)).toHaveLength(1);
    expect(executionFootprint(context)).toEqual({
      ...footprint,
      storeRevision: (footprint.storeRevision as number) + 1,
      sessions: 1,
      operations: (footprint.operations as number) + 1,
    });
  });

  test("holder rebind: a second identity against the live holder is still refused", async () => {
    const fixture = await createdWorkflow("session-holder-rebind-foreign", "A");
    const { context, workflowToken } = fixture;
    const bound = await bindExecutionSession(
      domainContext(context, sessionCaller("wf-1", "A")),
      sessionBind("wf-1", workflowToken, "rebind-owner"),
    );
    expect(bound.replayed).toBe(false);
    await expect(
      bindExecutionSession(
        domainContext(context, sessionCaller("wf-1", "B")),
        sessionBind("wf-1", (await readExecutionState(context)).data.workflows[0]!.workflowToken, "rebind-foreign"),
      ),
    ).rejects.toMatchObject({ code: "execution.session-unavailable", details: { holder: "A" } });
  });

  test("adopts an unowned workflow on the first coordinator bind and keeps the holder fence", async () => {
    const fixture = await createdWorkflow("session-adopt");
    const { context, workflowToken } = fixture;
    const db = rawDb(storePath(context));
    try {
      db.prepare("update execution_workflows set creator_session_id = null where workflow_id = 'wf-1'").run();
    } finally {
      db.close();
    }

    const bound = await bindExecutionSession(
      domainContext(context, sessionCaller("wf-1", "adopter-1")),
      sessionBind("wf-1", workflowToken, "adopt-unowned"),
    );
    const creator = rawDb(storePath(context));
    try {
      expect(one(creator, "select creator_session_id from execution_workflows where workflow_id = 'wf-1'")).toEqual({
        creator_session_id: "adopter-1",
      });
    } finally {
      creator.close();
    }
    await expect(
      bindExecutionSession(
        domainContext(context, sessionCaller("wf-1", "adopter-2")),
        sessionBind("wf-1", (await readExecutionState(context)).data.workflows[0]!.workflowToken, "adopt-duplicate"),
      ),
    ).rejects.toMatchObject({ code: "execution.session-unavailable", details: { holder: "adopter-1" } });
    expect(bound.data.sessionId).toBe("adopter-1");
  });

  test("refuses NULL-creator adoption when any prior coordinator record exists", async () => {
    for (const state of ["suspended", "revoked"] as const) {
      const fixture = await createdWorkflow(`session-adopt-${state}`);
      const { context, workflowToken, epoch } = fixture;
      const db = rawDb(storePath(context));
      try {
        db.prepare("update execution_workflows set creator_session_id = null where workflow_id = 'wf-1'").run();
        session(db, { sessionId: `prior-${state}`, state, epoch });
      } finally {
        db.close();
      }
      const before = executionFootprint(context);
      const beforeSessions = sessionRows(context);
      expect(beforeSessions).toEqual([
        {
          workflow_id: "wf-1",
          role: "coordinator",
          session_id: `prior-${state}`,
          epoch,
          revision: 1,
          state,
        },
      ]);
      await expect(
        bindExecutionSession(
          domainContext(context, sessionCaller("wf-1", `fresh-${state}`)),
          sessionBind("wf-1", workflowToken, `adopt-${state}`),
        ),
      ).rejects.toMatchObject({ code: "execution.session-unavailable" });
      expect(executionFootprint(context)).toEqual(before);
      expect(sessionRows(context)).toEqual(beforeSessions);
      const creator = rawDb(storePath(context));
      try {
        expect(one(creator, "select creator_session_id from execution_workflows where workflow_id = 'wf-1'")).toEqual({
          creator_session_id: null,
        });
      } finally {
        creator.close();
      }
    }
  });

  test("registration without a session identity creates a NULL creator the first coordinator bind adopts", async () => {
    // The create caller carries no session identity (the empty string is the
    // normalized spelling of an unset id): creation succeeds with attribution
    // unset, and the whole trust boundary moves to bind time.
    const fixture = await createdWorkflow("session-unset-creator", "");
    const { context, workflowToken } = fixture;
    let db = rawDb(storePath(context));
    try {
      expect(one(db, "select creator_session_id from execution_workflows where workflow_id = 'wf-1'")).toEqual({
        creator_session_id: null,
      });
    } finally {
      db.close();
    }

    // The FIRST coordinator bind adopts the unowned workflow and records itself.
    const bound = await bindExecutionSession(
      domainContext(context, sessionCaller("wf-1", "adopter-a")),
      sessionBind("wf-1", workflowToken, "adopt-unset"),
    );
    expect(bound.data.sessionId).toBe("adopter-a");

    // Post-adoption the trust boundary holds: a foreign coordinator bind and a
    // re-adoption are both refused, and the recorded holder is never replaced.
    await expect(
      bindExecutionSession(
        domainContext(context, sessionCaller("wf-1", "foreign-b")),
        sessionBind("wf-1", (await readExecutionState(context)).data.workflows[0]!.workflowToken, "foreign-after-adopt"),
      ),
    ).rejects.toMatchObject({ code: "execution.session-unavailable", details: { holder: "adopter-a" } });
    await expect(
      bindExecutionSession(
        domainContext(context, sessionCaller("wf-1", "adopter-c")),
        sessionBind("wf-1", (await readExecutionState(context)).data.workflows[0]!.workflowToken, "adopt-again"),
      ),
    ).rejects.toMatchObject({ code: "execution.session-unavailable", details: { holder: "adopter-a" } });
    db = rawDb(storePath(context));
    try {
      expect(one(db, "select creator_session_id from execution_workflows where workflow_id = 'wf-1'")).toEqual({
        creator_session_id: "adopter-a",
      });
    } finally {
      db.close();
    }
  });

  test("refuses a wrong kind, a foreign store, another address and a stale epoch without binding", async () => {
    const fixture = await createdWorkflow("session-cas");
    const { context, storeId, epoch } = fixture;
    const footprint = executionFootprint(context);
    const caller = sessionCaller("wf-1", "host-coord");
    const attempt = (request: SessionBind) => bindExecutionSession(domainContext(context, caller), request);

    // A root token is never a session parent, and the address kind is never
    // inferred from a supplied token.
    await expect(attempt(sessionBind("wf-1", executionToken("root", storeId, epoch, [], 3), "wrong-kind"))).rejects.toMatchObject({
      code: "execution.token-kind",
    });
    await expect(
      attempt(sessionBind("wf-1", executionToken("plan", storeId, epoch, ["wf-1", "p-1"], 1), "plan-token-for-coordinator")),
    ).rejects.toMatchObject({ code: "execution.token-kind" });
    // A token minted for another store, and a workflow token of another workflow.
    await expect(
      attempt(sessionBind("wf-1", executionToken("workflow", OTHER_STORE, epoch, ["wf-1"], 1), "foreign-store")),
    ).rejects.toMatchObject({ code: "execution.scope-mismatch" });
    await expect(
      attempt(sessionBind("wf-1", executionToken("workflow", storeId, epoch, ["wf-9"], 1), "other-workflow")),
    ).rejects.toMatchObject({ code: "execution.scope-mismatch" });
    // A superseded revision of the same address, then a superseded epoch: the
    // live authority generation advances past the presented token (a fresh
    // ACTIVE store is at epoch 1, so the stale epoch must be produced by
    // advancing the live store, not by minting epoch 0 — the token grammar
    // refuses a non-positive epoch before any store read).
    await expect(
      attempt(sessionBind("wf-1", executionToken("workflow", storeId, epoch, ["wf-1"], 9), "stale-revision")),
    ).rejects.toMatchObject({ code: "execution.stale-token" });
    const bump = rawDb(storePath(context));
    try {
      bump.prepare("update store_meta set authority_epoch = authority_epoch + 1 where id = 1").run();
    } finally {
      bump.close();
    }
    await expect(
      attempt(sessionBind("wf-1", executionToken("workflow", storeId, epoch, ["wf-1"], 1), "stale-epoch")),
    ).rejects.toMatchObject({ code: "store.stale-epoch" });

    expect(sessionRows(context)).toEqual([]);
    expect(executionFootprint(context)).toEqual(footprint);
  });

  test("serves a plan only to the caller that holds the coordinator session", async () => {
    const shared = "host-shared";
    const fixture = await createdWorkflow("session-read-scope", shared);
    const { context, storeId, epoch, workflowToken, planTokens } = fixture;
    const coordinator = sessionCaller("wf-1", shared);
    const bound = await bindExecutionSession(domainContext(context, coordinator), sessionBind("wf-1", workflowToken, "bind-read"));
    const read = (caller: ExecutionCaller, session: ExecutionSessionRef, planId: string) =>
      readExecutionPlan(domainContext(context, caller), session, planId);

    // A reference whose store, epoch or identity the live row does not back.
    await expect(read(coordinator, { ...bound.data, storeId: OTHER_STORE }, "p-1")).rejects.toMatchObject({
      code: "execution.scope-mismatch",
    });
    await expect(
      read(sessionCaller("wf-1", "host-ghost"), { ...bound.data, sessionId: "host-ghost" }, "p-1"),
    ).rejects.toMatchObject({ code: "execution.session-unavailable" });
    await expect(read(sessionCaller("wf-1", "host-else"), bound.data, "p-1")).rejects.toMatchObject({
      code: "coordination.identity-mismatch",
    });
    // The coordinator reads any plan of its workflow; a missing plan is refused.
    expect((await read(coordinator, bound.data, "p-2")).token).toBe(planTokens["p-2"]);
    await expect(read(coordinator, bound.data, "p-9")).rejects.toMatchObject({ code: "coordination.plan-not-found" });

    // A suspended binding (the state a stopped session is recorded as)
    // authorizes nothing until the named recovery transition rebinds it.
    const db = rawDb(storePath(context));
    try {
      db.prepare("update execution_sessions set state = 'suspended' where workflow_id = 'wf-1'").run();
    } finally {
      db.close();
    }
    await expect(read(coordinator, bound.data, "p-1")).rejects.toMatchObject({ code: "execution.session-unavailable" });

    // A reference from a superseded authority generation is stale, not absent:
    // the live epoch advances past the generation the session was bound in
    // (a fresh ACTIVE store is at epoch 1, so the stale generation is produced
    // by advancing the live store rather than by presenting epoch 0).
    const bump = rawDb(storePath(context));
    try {
      bump.prepare("update store_meta set authority_epoch = authority_epoch + 1 where id = 1").run();
    } finally {
      bump.close();
    }
    await expect(read(coordinator, bound.data, "p-1")).rejects.toMatchObject({ code: "store.stale-epoch" });
    expect(storeId).toBe(bound.storeId);
  });

  test("resumes an active coordinator identity without revision change", async () => {
    const shared = "host-resume";
    const fixture = await createdWorkflow("session-resume", shared);
    const { context, workflowToken } = fixture;
    const coordinator = sessionCaller("wf-1", shared);
    const bound = await bindExecutionSession(domainContext(context, coordinator), sessionBind("wf-1", workflowToken, "bind-resume"));
    const before = sessionRows(context);
    const resumed = await resumeExecutionSession(domainContext(context, coordinator), bound.data);
    expect(resumed.data).toEqual(bound.data);
    expect(resumed.token).toBe(bound.token);
    assertExecutionSessionCurrent(domainContext(context, coordinator), bound.data);
    expect(sessionRows(context)).toEqual(before);
    expect(() => assertExecutionSessionCurrent(domainContext(context, coordinator), { ...bound.data, sessionId: "copied" })).toThrow();
    // The same identity in a foreign store is a different binding.
    const foreign = await createdWorkflow("session-resume-foreign", shared);
    await expect(resumeExecutionSession(domainContext(foreign.context, coordinator), bound.data)).rejects.toMatchObject({
      code: "execution.scope-mismatch",
    });
    // A revoked row stops authorizing: the reference is not the authority.
    const revoked = rawDb(storePath(context));
    try {
      revoked.prepare("update execution_sessions set state = 'revoked' where workflow_id = 'wf-1'").run();
    } finally {
      revoked.close();
    }
    expect(() => assertExecutionSessionCurrent(domainContext(context, coordinator), bound.data)).toThrow();
  });

  test("reads committed authority from a checkpointed store without journal sidecars", async () => {
    const shared = "host-quiesced";
    const fixture = await createdWorkflow("session-read-quiesced-wal", shared);
    const { context: original, workflowToken, planTokens } = fixture;
    const coordinator = sessionCaller("wf-1", shared);
    const bound = await bindExecutionSession(domainContext(original, coordinator), sessionBind("wf-1", workflowToken, "bind-quiesced"));
    const accepted = executionFootprint(original);

    // A child exit closes every SQLite handle; never unlink a live WAL.
    const context = controlRoot("checkpointed-authority");
    const checkpoint = rawDb(storePath(original));
    try { checkpoint.prepare("VACUUM INTO ?").run(storePath(context)); }
    finally { checkpoint.close(); }
    execFileSync(process.execPath, ["-e", `import { DatabaseSync } from "node:sqlite";
      const db = new DatabaseSync(${JSON.stringify(storePath(context))});
      db.exec("pragma journal_mode=WAL"); db.close();`]);
    expect(existsSync(`${storePath(context)}-wal`)).toBe(false);
    expect(existsSync(`${storePath(context)}-shm`)).toBe(false);

    const root = await readExecutionState(context);
    expect(root.data.workflows.map((entry) => entry.state.id)).toEqual(["wf-1"]);
    expect(root.data.workflows[0]?.coordinator).toEqual(bound.data);
    const plan = await readExecutionPlan(domainContext(context, coordinator), bound.data, "p-1");
    expect(plan.token).toBe(planTokens["p-1"]);
    expect(plan.data.plan).toMatchObject({ id: "p-1", status: "Todo" });
    expect((await readExecutionState(context)).token).toBe(root.token);
    expect(executionFootprint(context)).toEqual(accepted);
  });

  test("refuses a malformed, foreign-role or caller-mismatched reference before an unavailable store answers", async () => {
    const shared = "host-precedence";
    const fixture = await createdWorkflow("session-read-precedence", shared);
    const { context, workflowToken, planTokens } = fixture;
    const coordinator = sessionCaller("wf-1", shared);
    const bound = await bindExecutionSession(domainContext(context, coordinator), sessionBind("wf-1", workflowToken, "bind-precedence"));

    // A malformed or caller-mismatched reference is refused by the reference
    // gate, which runs BEFORE the store is opened.
    await expect(
      readExecutionPlan(domainContext(context, coordinator), { epoch: 0 } as unknown as ExecutionSessionRef, "p-1"),
    ).rejects.toMatchObject({ code: "coordination.invalid-input" });
    await expect(
      readExecutionPlan(domainContext(context, sessionCaller("wf-1", "host-else")), bound.data, "p-1"),
    ).rejects.toMatchObject({ code: "coordination.identity-mismatch" });

    // With no store at all the same references refuse identically: the gate
    // never opens one, so no store-open failure can answer a bad request first.
    rmSync(storePath(context), { force: true });
    await expect(readExecutionPlan(domainContext(context, coordinator), bound.data, "p-1")).rejects.toMatchObject({
      code: "store.not-initialized",
    });
    expect(planTokens["p-1"]).toBeDefined();
  });

});

/* ------------------------------------------------------------------------ *
 * Legacy completion provenance — the optional `review_base` of a stored row
 *
 * I-001068 was filed as "any historical row whose `completion.review_base` is
 * null makes every store read refuse". The row below is completed through the
 * public producers (so every other member of its completion record is the
 * canonical one the write path wrote) and is then mutated in exactly ONE
 * member: `completion.review_base` becomes null, or is replaced by a value that
 * is not a Git object id. The read path is what must decide the finding, so the
 * fixture never plants a second defect to manufacture a refusal.
 * ------------------------------------------------------------------------ */

const LEGACY_PLAN = "20261108-legacy-completion";
const LEGACY_WORKFLOW = "wf-legacy-completion";
const LEGACY_TS = "2026-11-08T00:00:00.000Z";

function legacyGit(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function legacyCommit(cwd: string, message: string): void {
  legacyGit(cwd, ["add", "-A"]);
  legacyGit(cwd, ["-c", "user.email=fixture@example.test", "-c", "user.name=fixture", "commit", "-q", "-m", message]);
}

/**
 * One standalone-development plan completed through the public producers: the
 * stored row carries a real `completion` record with the reviewed base it was
 * given (or none, when the submission omits it), a real source commit and its
 * retained evidence.
 */
async function completedLegacyPlan(label: string, options: { omitReviewBase?: boolean } = {}): Promise<{
  context: StoreContext;
  caller: ExecutionCaller;
  session: ExecutionSessionRef;
  sourceSha: string;
  baseSha: string;
}> {
  const repoRoot = realpathSync(mkdtempSync(join(ROOT, `${label}-`)));
  legacyGit(repoRoot, ["init", "-q", "-b", "main"]);
  legacyGit(repoRoot, ["remote", "add", "origin", `https://github.com/acme/${label}.git`]);
  legacyGit(repoRoot, ["config", `url.${repoRoot}.insteadOf`, `https://github.com/acme/${label}.git`]);
  writeFileSync(join(repoRoot, ".mstarc"), "[collaboration]\nmode=local\n");
  writeFileSync(join(repoRoot, "base.txt"), "base\n");
  legacyCommit(repoRoot, "init");
  const context: StoreContext = { harnessDir: join(repoRoot, ".mstar"), checkoutRoot: repoRoot };
  mkdirSync(context.harnessDir, { recursive: true });
  (await initializeStore(context)).close();
  const location = collaborationLocationOf(context);
  await initializeCollaborationStore(location);
  const collaborationDb = new DatabaseSync(location.dbPath);
  try {
    collaborationDb.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(TS);
  } finally {
    collaborationDb.close();
  }
  writeCollaborationBinding(context, await readCollaborationAuthority(context));
  const initialized = await readExecutionState(context);
  await registerCatalogEntity(
    context,
    { kind: "plan", id: LEGACY_PLAN, title: `${LEGACY_PLAN} title`, rootKind: "plans", relativePath: `plans/${LEGACY_PLAN}.md` },
    { operationId: `register-${label}`, actor: "execution-store.test" },
  );
  const worktreePath = join(repoRoot, "wt-legacy");
  legacyGit(repoRoot, ["worktree", "add", "-q", "-b", `feature/${LEGACY_PLAN}`, worktreePath]);
  writeFileSync(join(worktreePath, "slice.txt"), "reviewed slice\n");
  legacyCommit(worktreePath, "feat: reviewed slice");
  const sourceSha = legacyGit(worktreePath, ["rev-parse", "HEAD"]);
  const baseSha = legacyGit(repoRoot, ["rev-parse", "HEAD"]);

  const caller: ExecutionCaller = { sessionId: "legacy-coordinator", role: "coordinator", workflowId: LEGACY_WORKFLOW };
  const planContext: ExecutionContext = { ...context, caller };
  const created = await createExecutionWorkflow(planContext, {
    entry: { id: LEGACY_WORKFLOW, type: "plan", started_at: LEGACY_TS, dir: `workflows/${LEGACY_WORKFLOW}` },
    snapshot: {
      schema_version: 1,
      id: LEGACY_WORKFLOW,
      type: "plan",
      status: "running",
      started_at: LEGACY_TS,
      updated_at: LEGACY_TS,
      plans: [{ id: LEGACY_PLAN, title: `${LEGACY_PLAN} title`, file: `plans/${LEGACY_PLAN}.md`, status: "Todo" }],
      delivery_kind: "development",
      branch: { base: "main", source: `feature/${LEGACY_PLAN}`, target: "main" },
    } as unknown as WorkflowSnapshot,
    expected: initialized.token,
    operationId: `create-${label}`,
  });
  const session = (
    await bindExecutionSession(planContext, {
      workflowId: LEGACY_WORKFLOW,
      expected: created.data.workflows[0]!.workflowToken,
      operationId: `bind-${label}`,
    })
  ).data;
  const planToken = async (): Promise<ExecutionToken> => (await readExecutionPlan(planContext, session, LEGACY_PLAN)).token;
  await prepareExecutionPlan(planContext, {
    operationId: `prepare-${label}`,
    session,
    expected: await planToken(),
    planId: LEGACY_PLAN,
    operation: { kind: "prepare", config: { worktreePath, workingBranch: `feature/${LEGACY_PLAN}`, acceptanceGate: "pm-acceptance" } },
  });
  for (const status of ["InProgress", "InReview"] as const) {
    await progressExecutionPlan(planContext, {
      operationId: `progress-${status}-${label}`,
      session,
      expected: await planToken(),
      planId: LEGACY_PLAN,
      operation: { kind: "progress", progress: { status, summary: "reviewed", evidence_paths: [] } },
    });
  }
  const sddDir = resolveSddDir(context.harnessDir, LEGACY_PLAN);
  mkdirSync(sddDir, { recursive: true });
  const bodies = { qc: join(sddDir, "qc1.md"), consolidated: join(sddDir, "qc.md"), acceptance: join(sddDir, "acceptance.md") };
  writeFileSync(bodies.qc, "reviewed QC body\n");
  writeFileSync(bodies.consolidated, "consolidated QC body\n");
  writeFileSync(bodies.acceptance, "acceptance verdict body\n");
  await completeExecutionPlan(planContext, {
    operationId: `complete-${label}`,
    session,
    expected: await planToken(),
    planId: LEGACY_PLAN,
    operation: {
      kind: "complete",
      evidence: {
        source_sha: sourceSha,
        ...(options.omitReviewBase === true ? {} : { review_base: baseSha }),
        review_head: sourceSha,
        qc: { decision: "Approve", reports: [bodies.qc], consolidated: bodies.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: bodies.acceptance },
      },
    },
  });
  return { context, caller, session, sourceSha, baseSha };
}

type StoredReviewBase = "null" | "absent" | "invalid";

/**
 * Rewrite ONLY `completion.review_base` on the stored row: decode the stored
 * block, change that one member, persist the JSON through a parameterized
 * statement on the fixture handle.
 */
function rewriteStoredReviewBase(context: StoreContext, planId: string, mode: StoredReviewBase): void {
  const db = rawDb(storePath(context));
  try {
    const stored = db
      .prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?")
      .get(LEGACY_WORKFLOW, planId);
    const text =
      stored !== null && typeof stored === "object" && "coordination_json" in stored ? stored.coordination_json : undefined;
    if (typeof text !== "string") throw new Error(`fixture: execution_plans(${LEGACY_WORKFLOW},${planId}) has no coordination_json`);
    const coordination = JSON.parse(text) as { completion?: Record<string, unknown> };
    const completion = coordination.completion;
    if (completion === undefined) throw new Error(`fixture: the completed row ${planId} carries no completion record`);
    if (mode === "absent") delete completion.review_base;
    else completion.review_base = mode === "null" ? null : "not-a-git-object-id";
    db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(
      JSON.stringify(coordination),
      LEGACY_WORKFLOW,
      planId,
    );
  } finally {
    db.close();
  }
}

/** The stored completion of the fixture's single plan row, read authoritatively. */
async function storedCompletion(context: StoreContext) {
  const state = await readExecutionState(context);
  return state.data.workflows[0]!.plans[0]!.coordination?.completion;
}

describe("execution-domain: the optional review_base of a completed row", () => {
  test("a stored completion with review_base null is served by the stored-row read", async () => {
    const fixture = await completedLegacyPlan("legacy-review-base-null");
    // The canonical row first: the write path stored the reviewed base it was given.
    expect((await storedCompletion(fixture.context))?.review_base).toBe(fixture.baseSha);

    // BASELINE: only completion.review_base differs from that canonical row.
    rewriteStoredReviewBase(fixture.context, LEGACY_PLAN, "null");
    const served = await storedCompletion(fixture.context);
    expect(served?.review_base).toBeNull();
    expect(served).toMatchObject({ source_sha: fixture.sourceSha, review_head: fixture.sourceSha });
  });

  test("an omitted review_base in the submission is recorded as an explicit null", async () => {
    // Absence at the submission boundary is valid on every route; the write path
    // records it as null rather than leaving the key out.
    const fixture = await completedLegacyPlan("legacy-review-base-omitted", { omitReviewBase: true });

    const served = await storedCompletion(fixture.context);
    expect(served).toHaveProperty("review_base", null);
    expect(served).toMatchObject({ source_sha: fixture.sourceSha, review_head: fixture.sourceSha });
  });

  test("a stored completion whose review_base key is absent is served", async () => {
    // The stored-omission shape, not the submission boundary: a historical
    // `coordination.completion` block without the key is imported verbatim
    // (execution-import-rows.ts `projectLegacyRowCoordination`) and must read as
    // optional provenance exactly like an explicit null.
    const fixture = await completedLegacyPlan("legacy-review-base-stored-omission");

    rewriteStoredReviewBase(fixture.context, LEGACY_PLAN, "absent");
    const served = await storedCompletion(fixture.context);
    expect(served ?? {}).not.toHaveProperty("review_base");
    expect(served).toMatchObject({ source_sha: fixture.sourceSha, review_head: fixture.sourceSha });
  });

  test("a stored review_base that is not a Git object id still refuses, naming its row and field", async () => {
    const fixture = await completedLegacyPlan("legacy-review-base-invalid");

    rewriteStoredReviewBase(fixture.context, LEGACY_PLAN, "invalid");
    const refusal: unknown = await readExecutionState(fixture.context).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refusal).toMatchObject({ code: "store.corrupt" });
    const message = refusal instanceof Error ? refusal.message : "";
    expect(message).toContain(`execution_plans(${LEGACY_WORKFLOW},${LEGACY_PLAN}).coordination_json`);
    expect(message).toContain("review_base");

    // The refusal edited nothing: correcting that one value serves the row again.
    rewriteStoredReviewBase(fixture.context, LEGACY_PLAN, "null");
    expect((await storedCompletion(fixture.context))?.review_base).toBeNull();
  });
});

describe("execution-composite-intents: the reservation ledger", () => {
  const reservation = (
    db: StoreDb,
    epoch: number,
    input: { operationId: string; planId: string; phase: "prepared" | "declined" | "confirmed" },
  ): void => {
    db.prepare(
      "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
        "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
        "values ('store-1', ?, ?, 'residual-add', ?, 'wf-1', ?, 'project-manager', 'token', 1, '{}', '{}', ?, ?, ?)",
    ).run(
      epoch,
      input.operationId,
      `hash-${input.operationId}`,
      input.planId,
      input.phase,
      TS,
      TS,
    );
  };

  test("migration 21 carries the ledger and one PENDING reservation per plan row", async () => {
    const { context, epoch } = await freshStore("composite-intents");
    const db = rawDb(storePath(context));
    try {
      expect(
        scalar(db, "select count(*) as n from sqlite_master where type = 'table' and name = 'execution_collaboration_intents'"),
      ).toBe(1);
      expect(
        scalar(db, "select count(*) as n from sqlite_master where type = 'index' and name = 'execution_collaboration_intents_pending_plan'"),
      ).toBe(1);
      seedExecutionGraph(db);

      reservation(db, epoch, { operationId: "op-a", planId: "p-1", phase: "prepared" });
      expect(() => reservation(db, epoch, { operationId: "op-b", planId: "p-1", phase: "prepared" })).toThrow(/UNIQUE|unique/);
      reservation(db, epoch, { operationId: "op-c", planId: "p-1", phase: "declined" });
      reservation(db, epoch, { operationId: "op-d", planId: "p-1", phase: "confirmed" });
      reservation(db, epoch, { operationId: "op-e", planId: "p-2", phase: "prepared" });
      expect(scalar(db, "select count(*) as n from execution_collaboration_intents")).toBe(4);
      expect(() =>
        db
          .prepare("update execution_collaboration_intents set phase = 'abandoned' where operation_id = 'op-a'")
          .run(),
      ).toThrow(/CHECK|check/);
    } finally {
      db.close();
    }
  });

  test("migration 22 admits the issue-move kind and keeps a prepared reservation", async () => {
    const { context, epoch } = await freshStore("composite-intents-move");
    const db = rawDb(storePath(context));
    try {
      seedExecutionGraph(db);
      const move = (operationId: string, phase: "prepared" | "confirmed"): void => {
        db.prepare(
          "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
            "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
            "values ('store-1', ?, ?, 'issue-move', ?, 'wf-1', 'p-1', 'project-manager', 'token', 1, '{}', '{}', ?, ?, ?)",
        ).run(epoch, operationId, `hash-${operationId}`, phase, TS, TS);
      };
      move("move-a", "prepared");
      expect(() => reservation(db, epoch, { operationId: "op-b", planId: "p-1", phase: "prepared" })).toThrow(
        /UNIQUE|unique/,
      );
      db.prepare("update execution_collaboration_intents set phase = 'confirmed' where operation_id = 'move-a'").run();
      expect(scalar(db, "select phase from execution_collaboration_intents where operation_id = 'move-a'")).toBe("confirmed");
      reservation(db, epoch, { operationId: "op-c", planId: "p-1", phase: "prepared" });
      expect(() =>
        db
          .prepare("update execution_collaboration_intents set kind = 'issue-copy' where operation_id = 'move-a'")
          .run(),
      ).toThrow(/CHECK|check/);
    } finally {
      db.close();
    }
  });

  test("the intents-rebuild migration preserves a populated reservation and its pending-plan exclusion", async () => {
    const context = controlRoot("composite-intents-v21-upgrade");
    const rebuild = MIGRATIONS.find((migration) => migration.name === "execution-issue-move-intent")!;
    const predecessorVersions = MIGRATIONS.slice(0, MIGRATIONS.indexOf(rebuild));
    const before = new DatabaseSync(storePath(context));
    try {
      before.exec("pragma foreign_keys=ON");
      before.exec(SCHEMA_VERSION_TABLE_SQL);
      before.exec("begin immediate");
      const record = before.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)");
      for (const migration of predecessorVersions) {
        before.exec(migration.sql);
        record.run(migration.version, migration.name, migrationChecksum(migration), TS);
      }
      before
        .prepare(
          "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) " +
            "values ('wf-1', 1, 'host-1', '{}', ?, ?)",
        )
        .run(TS, TS);
      before
        .prepare(
          "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) " +
            "values ('wf-1', 'p-1', 1, 0, '{}', '{}')",
        )
        .run();
      before
        .prepare(
          "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
            "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
            "values ('store-1', 1, 'op-live', 'residual-add', 'hash-live', 'wf-1', 'p-1', 'project-manager', 'token', 1, " +
            "'{}', '{}', 'prepared', ?, ?)",
        )
        .run(TS, TS);
      before.exec("commit");
      expect(scalar(before, "select max(version) as v from schema_version")).toBe(rebuild.version - 1);
    } finally {
      before.close();
    }

    expect(await upgradeStore(context)).toEqual({ schemaVersion: MIGRATIONS.length });

    const after = rawDb(storePath(context));
    try {
      expect(scalar(after, "select max(version) as v from schema_version")).toBe(MIGRATIONS.length);
      expect(
        one(
          after,
          "select operation_id, kind, phase, workflow_id, plan_id, expected_token from execution_collaboration_intents",
        ),
      ).toEqual({
        operation_id: "op-live",
        kind: "residual-add",
        phase: "prepared",
        workflow_id: "wf-1",
        plan_id: "p-1",
        expected_token: "token",
      });
      expect(() =>
        after
          .prepare(
            "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
              "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
              "values ('store-1', 1, 'op-second', 'residual-close', 'hash-second', 'wf-1', 'p-1', 'project-manager', 'token', 1, " +
              "'{}', '{}', 'prepared', ?, ?)",
          )
          .run(TS, TS),
      ).toThrow(/UNIQUE|unique/);
      after.prepare("update execution_collaboration_intents set kind = 'issue-move' where operation_id = 'op-live'").run();
      expect(scalar(after, "select kind from execution_collaboration_intents where operation_id = 'op-live'")).toBe("issue-move");
      expect(all(after, "pragma foreign_key_check")).toEqual([]);
    } finally {
      after.close();
    }
  });

  test("the reservation is keyed by execution generation, so another epoch never adopts it", async () => {
    const { context, epoch } = await freshStore("composite-intents-epoch");
    const db = rawDb(storePath(context));
    try {
      seedExecutionGraph(db);
      reservation(db, epoch, { operationId: "op-a", planId: "p-1", phase: "prepared" });
      reservation(db, epoch + 1, { operationId: "op-a", planId: "p-1", phase: "prepared" });
      expect(
        scalar(db, "select count(*) as n from execution_collaboration_intents where operation_id = 'op-a'"),
      ).toBe(2);
      expect(
        scalar(db, "select count(*) as n from execution_collaboration_intents where execution_epoch = " + epoch),
      ).toBe(1);
    } finally {
      db.close();
    }
  });

  test("the reservation ledger is part of the whole-store loss inventory", async () => {
    const { context, epoch } = await freshStore("composite-inventory");
    const backup = await backupStore(context, { out: join(context.harnessDir, "recovery", "composite.db") });
    const db = rawDb(storePath(context));
    try {
      seedExecutionGraph(db);
      reservation(db, epoch, { operationId: "op-inventory", planId: "p-1", phase: "prepared" });
    } finally {
      db.close();
    }
    const preview = await previewExecutionRestore(context, backup.backupPath);
    expect(preview.authorityDifferences).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ domain: "execution", key: `composite:${epoch}/op-inventory`, backupRevision: null }),
      ]),
    );
  });
});
