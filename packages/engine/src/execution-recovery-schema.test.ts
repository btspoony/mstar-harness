/**
 * execution-recovery-schema.test.ts - recovery on the single base schema.
 *
 * The loss inventory and the diagnostic export must enumerate the execution
 * authority tables of a fresh version-1 store, use the Git input pin column and
 * never read a catalog counter or catalog table. Run with
 * `bun test packages/engine/src/execution-recovery-schema.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { exportExecutionState, previewExecutionRestore } from "./execution-recovery.js";
import { backupStore, inspectBackupCopy } from "./store-activation.js";
import { initializeStore, type StoreContext } from "./store-db.js";

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function harness(): StoreContext {
  const root = mkdtempSync(join(tmpdir(), "mstar-recovery-schema-"));
  roots.push(root);
  return { harnessDir: root };
}

function editStore(context: StoreContext, body: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(join(context.harnessDir, "store.db"));
  try {
    body(db);
  } finally {
    db.close();
  }
}

async function populatedStore(context: StoreContext): Promise<void> {
  const handle = await initializeStore(context);
  handle.close();
  editStore(context, (db) => {
    db.exec(`
insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at)
  values ('wf-1', 1, '{"status":"Todo"}', 'now', 'now');
insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json)
  values ('wf-1', 'plan-1', 1, 0, '{"status":"Todo"}', '{}');
insert into execution_registry(workflow_id, entry_json) values ('wf-1', '{"workflowId":"wf-1"}');
insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash, input_pin_json)
  values ('wf-1', 'plan-1', 1, '{}', 'hash', '{"commit":"abc","inputs":[]}');
insert into dsh_ledger_events(workflow_id, event_json, recorded_at) values ('wf-1', '{"seq":1}', 'now');
`);
  });
}

describe("recovery on the base schema", () => {
  test("backup receipts carry the execution identity and no catalog counter", async () => {
    const context = harness();
    await populatedStore(context);
    const out = join(context.harnessDir, "archived", "point.db");
    const receipt = await backupStore(context, { out });
    expect(receipt.execution).not.toBeNull();
    expect(receipt.schemaVersion).toBe(1);
    expect(Object.hasOwn(receipt, "catalogRevision")).toBe(false);
    expect(receipt.counts).toEqual({ issues: 0, occurrences: 0, transitions: 0, migrationReceipts: 0 });

    const copy = await inspectBackupCopy(out);
    expect(copy.execution).not.toBeNull();
    expect(copy.schemaVersion).toBe(1);
  });

  test("the loss inventory enumerates execution authority rows", async () => {
    const context = harness();
    await populatedStore(context);
    const out = join(context.harnessDir, "archived", "point.db");
    await backupStore(context, { out });

    const unchanged = await previewExecutionRestore(context, out);
    expect(unchanged.authorityDifferences).toEqual([]);

    editStore(context, (db) => {
      db.exec("update execution_plans set revision = 2, state_json = '{\"status\":\"InProgress\"}' where workflow_id = 'wf-1'");
      db.exec("update execution_meta set revision = revision + 1 where id = 1");
    });
    const changed = await previewExecutionRestore(context, out);
    const plan = changed.authorityDifferences.find((entry) => entry.key === "plan:wf-1/plan-1");
    expect(plan).toMatchObject({ domain: "execution", liveRevision: 2, backupRevision: 1 });
  });

  test("the diagnostic export reads execution rows and the Git input pin column", async () => {
    const context = harness();
    await populatedStore(context);
    const exported = await exportExecutionState(context);
    expect(exported.canonicalJson).toContain('"workflowId":"wf-1"');
    expect(exported.canonicalJson).toContain('"inputPin":{"commit":"abc","inputs":[]}');
    expect(exported.canonicalJson).not.toContain("catalogPin");
    expect(exported.canonicalJson).not.toContain("catalogRevision");
  });

  test("a backup from the retired generation is not a recovery point", async () => {
    const context = harness();
    await populatedStore(context);
    const out = join(context.harnessDir, "archived", "point.db");
    await backupStore(context, { out });
    const retired = join(context.harnessDir, "archived", "retired.db");
    copyFileSync(out, retired);
    const db = new DatabaseSync(retired);
    try {
      db.prepare("update schema_version set name = 'issue-core' where version = 1").run();
    } finally {
      db.close();
    }
    await expect(inspectBackupCopy(retired)).rejects.toMatchObject({ code: "store.activation-stale" });
  });
});
