/**
 * store-db-schema-reset.test.ts - the fresh execution schema and the refusal
 * of every earlier execution generation.
 *
 * Execution state is disposable: this build creates one version-1 base schema
 * with no document catalog, and a store written by an earlier generation is
 * refused as `store.schema-unsupported` rather than upgraded. Run with
 * `bun test packages/engine/src/store-db-schema-reset.test.ts`.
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

describe("fresh execution base schema", () => {
  test("creates one version-1 base schema and no catalog table, column or counter", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      const applied = db.prepare("select version, name, checksum from schema_version").all() as Array<{
        version: number;
        name: string;
        checksum: string;
      }>;
      expect(applied).toEqual([{ version: 1, name: "execution-base", checksum: migrationChecksum(MIGRATIONS[0]!) }]);
      expect(MIGRATIONS).toHaveLength(1);

      const tables = tableNames(db);
      expect(tables.filter((name) => name.startsWith("catalog_"))).toEqual([]);
      expect(tables.some((name) => name.includes("catalog_revision"))).toBe(false);
      for (const table of tables) {
        expect(columnNames(db, table).filter((column) => column.toLowerCase().includes("catalog"))).toEqual([]);
      }
      expect(columnNames(db, "execution_inputs")).toContain("input_pin_json");
      expect(columnNames(db, "projection_plans")).not.toContain("catalog_pin_revision");
      expect(columnNames(db, "collaboration_cutover")).not.toContain("source_catalog_revision");
    } finally {
      db.close();
    }
  });

  test("keeps the non-catalog migration-24 semantics in the base schema", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      expect(columnNames(db, "store_meta")).toContain("legacy_input_retirement");
      expect(tableNames(db)).toContain("legacy_input_retirement");
      expect(tableNames(db)).toContain("execution_collaboration_intents_legacy");

      const intents = db.prepare("select sql from sqlite_master where name = 'execution_collaboration_intents'").get() as {
        sql: string;
      };
      for (const kind of ["residual-add", "residual-close", "issue-move"]) expect(intents.sql).toContain(`'${kind}'`);
      expect(intents.sql).not.toContain("execution-register");
      expect(intents.sql).not.toContain("execution-import");

      expect(columnNames(db, "project_milestones")).toContain("effort_sessions");
      expect(columnNames(db, "project_milestones")).not.toContain("target");
    } finally {
      db.close();
    }
  });

  test("retains the non-catalog foreign keys and unique guards", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    const foreignKeys = (table: string): string[] =>
      (db.prepare(`pragma foreign_key_list(${table})`).all() as Array<{ table: string; from: string }>).map(
        (row) => `${row.from}->${row.table}`,
      );
    const indexes = (table: string): string[] =>
      (db.prepare(`pragma index_list(${table})`).all() as Array<{ name: string; unique: number }>).map(
        (row) => row.name,
      );
    const uniqueIndexes = (table: string): string[] =>
      (db.prepare(`pragma index_list(${table})`).all() as Array<{ name: string; unique: number }>)
        .filter((row) => row.unique === 1)
        .map((row) => row.name);
    try {
      expect(foreignKeys("execution_plans")).toContain("workflow_id->execution_workflows");
      expect(foreignKeys("execution_sessions")).toContain("workflow_id->execution_workflows");
      expect(foreignKeys("execution_inputs")).toContain("workflow_id->execution_plans");
      expect(foreignKeys("execution_inputs")).toContain("plan_id->execution_plans");
      expect(foreignKeys("issues")).toContain("milestone_id->project_milestones");
      for (const table of ["occurrences", "provenance", "issue_transitions", "issue_project_moves"]) {
        expect(foreignKeys(table)).toContain("issue_id->issues");
      }
      expect(foreignKeys("issue_sync_state")).toContain("local_id->issues");
      expect(uniqueIndexes("execution_sessions")).toContain("execution_sessions_active_coordinator");
      expect(uniqueIndexes("execution_collaboration_intents")).toContain("execution_collaboration_intents_pending_plan");
      expect(uniqueIndexes("issues")).toContain("issues_external_identity");
      expect(indexes("issues")).toContain("issues_milestone_disposition");

      expect(columnNames(db, "issue_sync_state")).toEqual(
        expect.arrayContaining(["pending_target", "last_request_hash", "last_kind_label"]),
      );
      expect(columnNames(db, "dsh_ledger_events")).toEqual(
        expect.arrayContaining(["legacy_source_digest", "legacy_line"]),
      );
      expect(columnNames(db, "execution_migrations")).toContain("coverage_json");
      expect(columnNames(db, "projection_compasses")).toContain("plans_json");
      expect(columnNames(db, "execution_collaboration_intents_legacy")).toContain("archived_at");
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
  test("a version-1 store from the retired issue-core generation is unsupported and untouched", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      db.prepare("update schema_version set name = 'issue-core' where version = 1").run();
    } finally {
      db.close();
    }
    const refusal = await openStore(context, "read").catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(StoreError);
    expect(refusal).toMatchObject({
      code: "store.schema-unsupported",
      details: { recordedName: "issue-core", compiledName: "execution-base" },
    });

    const after = openDb(context);
    try {
      const row: unknown = after.prepare("select name from schema_version where version = 1").get();
      const name = row !== null && typeof row === "object" && "name" in row ? row.name : undefined;
      expect(name).toBe("issue-core");
    } finally {
      after.close();
    }
  });

  test("a refused store that still holds collaboration rows states those rows exist only in the file", async () => {
    const context = harness();
    await freshStore(context);
    const db = openDb(context);
    try {
      db.prepare("update schema_version set name = 'issue-core' where version = 1").run();
      db.prepare(
        "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key)" +
          " values ('I-000001', '_default', 'held issue', 'bug', 'high', 'i', 'a', '2026-01-01T00:00:00.000Z'," +
          " '2026-01-01T00:00:00.000Z', 'held-issue')",
      ).run();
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
    expect((refusal as StoreError).details?.recovery).toEqual(expect.stringContaining("before removing the file"));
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
      db.prepare("update schema_version set name = 'issue-core' where version = 1").run();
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

  test("corrupt bytes at the store path are refused and left in place", async () => {
    const context = harness();
    writeFileSync(dbPath(context), "not a sqlite database");
    await expect(openStore(context, "read")).rejects.toMatchObject({ code: "store.corrupt" });
  });
});
