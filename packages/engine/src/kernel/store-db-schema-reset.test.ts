/**
 * store-db-schema-reset.test.ts - the fresh execution schema and the refusal
 * of every earlier execution generation.
 *
 * Execution state is disposable: this build creates one version-1 base schema
 * with no document catalog, and a store written by an earlier generation is
 * refused as `store.schema-unsupported` rather than upgraded. Run with
 * `bun test packages/engine/src/kernel/store-db-schema-reset.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  MIGRATIONS,
  StoreError,
  initializeStore,
  migrationChecksum,
  openStore,
  type StoreContext,
  withDshWriteTransaction,
} from "./store-db.js";

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function harness(): StoreContext {
  const root = mkdtempSync(join(tmpdir(), "mstar-base-schema-"));
  roots.push(root);
  return { harnessDir: root };
}

function dbPath(context: StoreContext): string {
  return join(context.harnessDir, "store.db");
}

async function freshStore(context: StoreContext): Promise<void> {
  const handle = await initializeStore(context);
  handle.close();
}

function openDb(context: StoreContext): DatabaseSync {
  return new DatabaseSync(dbPath(context));
}

function tableNames(db: DatabaseSync): string[] {
  return (db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name: string }>).map(
    (row) => row.name,
  );
}

function columnNames(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name);
}

/** see docs/specs/architecture/store-authority.md - the file's current journal mode, read without asserting a row shape. */
function journalMode(db: DatabaseSync): string | undefined {
  const row: unknown = db.prepare("pragma journal_mode").get();
  return row !== null && typeof row === "object" && "journal_mode" in row && typeof row.journal_mode === "string"
    ? row.journal_mode
    : undefined;
}

/** see docs/specs/architecture/store-authority.md - every table the active-only base schema creates besides `schema_version`. */
const KEPT_TABLES = [
  "store_meta",
  "legacy_input_retirement",
  "execution_meta",
  "execution_workflows",
  "execution_registry",
  "execution_plans",
  "execution_sessions",
  "execution_integration_leases",
  "execution_inputs",
  "execution_operations",
  "execution_collaboration_intents",
  "projection_meta",
  "projection_sources",
  "projection_workflows",
  "projection_plans",
  "projection_leases",
  "projection_compasses",
  "dsh_ledger_events",
  "dsh_accepted_identities",
  "dsh_scan_bounds",
  "dsh_session_bindings",
  "dsh_status_emissions",
];

describe("fresh execution base schema", () => {
  test("creates exactly the active-only tables and no catalog table, column or counter", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      const applied = db.prepare("select version, name, checksum from schema_version").all() as Array<{
        version: number;
        name: string;
        checksum: string;
      }>;
      expect(applied).toEqual([
        { version: 1, name: "execution-base-active-only", checksum: migrationChecksum(MIGRATIONS[0]!) },
      ]);
      expect(MIGRATIONS).toHaveLength(1);

      const tables = tableNames(db).filter((name) => name !== "schema_version" && name !== "sqlite_sequence");
      // see docs/specs/architecture/store-authority.md
      // Exact set equality: a fresh store owns the kept set and nothing else.
      expect([...tables].sort()).toEqual([...KEPT_TABLES].sort());
      expect(tables.filter((name) => name.startsWith("catalog_"))).toEqual([]);
      for (const table of tables) {
        expect(columnNames(db, table).filter((column) => column.toLowerCase().includes("catalog"))).toEqual([]);
      }
      expect(columnNames(db, "execution_inputs")).toContain("input_pin_json");
      expect(columnNames(db, "projection_plans")).not.toContain("catalog_pin_revision");
    } finally {
      db.close();
    }
  });

  test("keeps the active-only semantics in the base schema", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      expect(columnNames(db, "store_meta")).toContain("legacy_input_retirement");
      expect(tableNames(db)).toContain("legacy_input_retirement");

      const intents = db.prepare("select sql from sqlite_master where name = 'execution_collaboration_intents'").get() as {
        sql: string;
      };
      for (const kind of ["residual-add", "residual-close", "issue-move"]) expect(intents.sql).toContain(`'${kind}'`);
      expect(intents.sql).not.toContain("execution-register");
      expect(intents.sql).not.toContain("execution-import");

      // see docs/specs/architecture/store-authority.md
      // The discard ledger is the only retention contract the base schema keeps.
      expect(columnNames(db, "legacy_input_retirement")).toEqual(
        expect.arrayContaining(["from_path", "kind", "to_path", "sha256", "state", "cause", "moved_at"]),
      );
    } finally {
      db.close();
    }
  });

  test("retains the active execution foreign keys and unique guards", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    const foreignKeys = (table: string): string[] =>
      (db.prepare(`pragma foreign_key_list(${table})`).all() as Array<{ table: string; from: string }>).map(
        (row) => `${row.from}->${row.table}`,
      );
    const uniqueIndexes = (table: string): string[] =>
      (db.prepare(`pragma index_list(${table})`).all() as Array<{ name: string; unique: number }>)
        .filter((row) => row.unique === 1)
        .map((row) => row.name);
    try {
      expect(foreignKeys("execution_plans")).toContain("workflow_id->execution_workflows");
      expect(foreignKeys("execution_sessions")).toContain("workflow_id->execution_workflows");
      expect(foreignKeys("execution_registry")).toContain("workflow_id->execution_workflows");
      expect(foreignKeys("execution_integration_leases")).toContain("workflow_id->execution_workflows");
      expect(foreignKeys("execution_inputs")).toContain("workflow_id->execution_plans");
      expect(foreignKeys("execution_inputs")).toContain("plan_id->execution_plans");
      expect(uniqueIndexes("execution_sessions")).toContain("execution_sessions_active_coordinator");
      expect(uniqueIndexes("execution_collaboration_intents")).toContain("execution_collaboration_intents_pending_plan");

      expect(columnNames(db, "dsh_ledger_events")).toEqual(
        expect.arrayContaining(["workflow_id", "event_json", "recorded_at"]),
      );
      expect(columnNames(db, "dsh_ledger_events")).not.toContain("legacy_source_digest");
      expect(columnNames(db, "projection_compasses")).toContain("plans_json");
      expect(columnNames(db, "execution_integration_leases")).toContain("lease_json");
    } finally {
      db.close();
    }
  });

  test("a fresh store opens at the base version and is create-only", async () => {
    const context = harness();
    await freshStore(context);
    const handle = await openStore(context, "read");
    try {
      expect(handle.schemaVersion).toBe(1);
      expect(handle.execution?.authorityState).toBe("active");
    } finally {
      handle.close();
    }
    await expect(initializeStore(context)).rejects.toMatchObject({ code: "store.already-exists" });
  });
});

describe("earlier execution generations are refused, not upgraded", () => {
  test("a version-1 store from the retired execution-base generation is unsupported and untouched", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      db.prepare("update schema_version set name = 'execution-base' where version = 1").run();
    } finally {
      db.close();
    }
    const refusal = await openStore(context, "read").catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(StoreError);
    expect(refusal).toMatchObject({
      code: "store.schema-unsupported",
      details: { recordedName: "execution-base", compiledName: "execution-base-active-only" },
    });

    const after = openDb(context);
    try {
      const row: unknown = after.prepare("select name from schema_version where version = 1").get();
      const name = row !== null && typeof row === "object" && "name" in row ? row.name : undefined;
      expect(name).toBe("execution-base");
    } finally {
      after.close();
    }
  });

  test("a refused store that still holds collaboration rows states those rows exist only in the file", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      db.prepare("update schema_version set name = 'execution-base' where version = 1").run();
      // see docs/specs/architecture/store-authority.md
      // An earlier combined-generation store carried the collaboration tables beside the
      // execution ones; the current base schema does not create them.
      db.exec("create table issues(id text primary key); insert into issues(id) values ('I-000001')");
    } finally {
      db.close();
    }
    const refusal = await openStore(context, "read").catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(StoreError);
    const message = (refusal as StoreError).message;
    // see docs/specs/architecture/store-authority.md — a retired generation is not something a newer build reads
    // back, so the refusal must not send the operator to an impossible upgrade.
    expect(message).not.toContain("Upgrade the harness");
    // see docs/specs/architecture/store-authority.md — the held rows are the only copy of that collaboration state.
    expect(message).toContain("exist only in this file");
    expect(message).toContain("issues");
    const facts = (refusal as StoreError).details;
    const recovery = typeof facts?.recovery === "string" ? facts.recovery : "";
    // see docs/migration-5.0.md — the usable publisher of a schema-18 combined store is the 5.1.0 bridge, not this build.
    expect(recovery).toContain("5.1.0");
    expect(recovery).toContain("docs/migration-5.0.md");
    // see docs/migration-5.0.md — publication is only a handoff once the activated manifest is verified.
    expect(recovery.indexOf("verify")).toBeGreaterThan(-1);
    expect(recovery.indexOf("verify")).toBeLessThan(recovery.indexOf("moved aside"));
    // see docs/migration-5.0.md — the refused file and its sidecars are moved aside, never deleted, then a plain init starts the active-only store.
    expect(recovery).toContain("-wal/-shm");
    expect(recovery).toContain("mstar store init --harness <abs>");
  });

  test("a store written by a newer build keeps the newer-build recovery and claims no held rows", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      db.prepare("insert into schema_version values (2, 'future', ?, '2026-01-01T00:00:00.000Z')").run("0".repeat(64));
    } finally {
      db.close();
    }
    const refusal = await openStore(context, "read").catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(StoreError);
    const recovery = (refusal as StoreError).details?.recovery;
    expect(recovery).toEqual(expect.stringContaining("Upgrade the harness"));
    expect(recovery).not.toContain("fresh execution store");
  });

  test("a store that records the retired migration ladder refuses at its first unsupported version", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      const insert = db.prepare("insert into schema_version values (?, ?, ?, ?)");
      const ladder: Array<[number, string]> = [
        [2, "catalog-authority"],
        [3, "execution-projections"],
        [4, "execution-authority"],
      ];
      for (const [version, name] of ladder) insert.run(version, name, "0".repeat(64), "2026-01-01T00:00:00.000Z");
    } finally {
      db.close();
    }
    const refusal = await openStore(context, "read").catch((error: unknown) => error);
    expect(refusal).toMatchObject({
      code: "store.schema-unsupported",
      details: { firstUnsupportedMigration: 2, storeSchemaVersion: 4, supportedSchemaMax: 1 },
    });
  });

  test("host-state writes refuse an unsupported generation and change nothing", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    let revisionBefore: unknown;
    try {
      db.prepare("update schema_version set name = 'execution-base' where version = 1").run();
      const row: unknown = db.prepare("select revision from store_meta where id = 1").get();
      revisionBefore = row !== null && typeof row === "object" && "revision" in row ? row.revision : undefined;
    } finally {
      db.close();
    }
    let ran = false;
    await expect(
      Promise.resolve().then(() =>
        withDshWriteTransaction(context, () => {
          ran = true;
        }),
      ),
    ).rejects.toMatchObject({ code: "store.schema-unsupported" });
    expect(ran).toBe(false);

    const after = openDb(context);
    try {
      const row: unknown = after.prepare("select revision from store_meta where id = 1").get();
      const revision = row !== null && typeof row === "object" && "revision" in row ? row.revision : undefined;
      expect(revision).toBe(revisionBefore);
    } finally {
      after.close();
    }
  });

  test("a store written past this build's single version is unsupported", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      db.prepare("insert into schema_version values (2, 'future', ?, '2026-01-01T00:00:00.000Z')").run("0".repeat(64));
    } finally {
      db.close();
    }
    await expect(openStore(context, "read")).rejects.toMatchObject({ code: "store.schema-unsupported" });
  });

  test("a base-version store missing an execution table is schema drift", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      db.exec("drop table execution_inputs");
    } finally {
      db.close();
    }
    await expect(openStore(context, "read")).rejects.toMatchObject({
      code: "store.schema-drift",
      message: expect.stringContaining("execution_inputs"),
    });
  });

  test("a write open refuses an earlier generation before switching its journal mode", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      // see docs/specs/architecture/store-authority.md
      // An earlier-generation image in rollback-journal mode: fold the journal
      // back and record the retired generation name.
      db.exec("pragma journal_mode=delete");
      db.prepare("update schema_version set name = 'execution-base' where version = 1").run();
      expect(journalMode(db)).toBe("delete");
    } finally {
      db.close();
    }

    await expect(openStore(context, "write")).rejects.toMatchObject({
      code: "store.schema-unsupported",
      details: { recordedName: "execution-base", compiledName: "execution-base-active-only" },
    });
    let ran = false;
    await expect(
      Promise.resolve().then(() =>
        withDshWriteTransaction(context, () => {
          ran = true;
        }),
      ),
    ).rejects.toMatchObject({ code: "store.schema-unsupported" });
    expect(ran).toBe(false);

    const after = openDb(context);
    try {
      expect(journalMode(after)).toBe("delete");
      expect(after.prepare("select name from schema_version where version = 1").get()).toEqual({ name: "execution-base" });
    } finally {
      after.close();
    }
  });

  test("corrupt bytes at the store path are refused and left in place", async () => {
    const context = harness();
    writeFileSync(dbPath(context), "not a sqlite database");
    await expect(openStore(context, "read")).rejects.toMatchObject({ code: "store.corrupt" });
  });
});
