/**
 * execution-recovery-schema.test.ts - recovery on the single base schema.
 *
 * The loss inventory and the diagnostic export must enumerate the execution
 * authority tables of a fresh version-1 store, use the Git input pin column and
 * never read a catalog counter or catalog table. Run with
 * `bun test packages/engine/src/execution-recovery-schema.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { exportExecutionState, previewExecutionRestore, restoreExecutionBackup } from "./execution-recovery.js";
import { backupStore, inspectBackupCopy } from "./store-activation.js";
import { initializeStore, openStore, type StoreContext } from "./store-db.js";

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

const RESERVATION = `
insert into execution_collaboration_intents(
  execution_store_id, execution_epoch, operation_id, kind, request_hash, actor, expected_token,
  reserved_revision, target_json, frozen_payload, phase, created_at, updated_at)
values ('live-store', 1, 'op-live', 'issue-move', 'hash', 'operator', 'token', 1, '{}', '{}', 'prepared', 'now', 'now');
`;

const RETIREMENT = `
insert into legacy_input_retirement(from_path, kind, to_path, sha256, state, cause, moved_at)
values ('status.json', 'status', 'retired-legacy/1/status.json', '${"a".repeat(64)}', 'pending', null, null);
`;

async function preparedReservationCount(context: StoreContext): Promise<number> {
  const handle = await openStore(context, "read");
  try {
    return (handle.db.prepare("select count(*) as n from execution_collaboration_intents").get() as { n: number }).n;
  } finally {
    handle.close();
  }
}

function retiredState(context: StoreContext): string | undefined {
  const db = new DatabaseSync(join(context.harnessDir, "store.db"));
  try {
    const row: unknown = db.prepare("select state from legacy_input_retirement where from_path = 'status.json'").get();
    return row !== null && typeof row === "object" && "state" in row ? String(row.state) : undefined;
  } finally {
    db.close();
  }
}

describe("restore refuses an incomplete recovery point", () => {
  test("a backup missing the prepared-reservation ledger cannot erase live reservations", async () => {
    const context = harness();
    await populatedStore(context);
    const out = join(context.harnessDir, "archived", "point.db");
    await backupStore(context, { out });

    // The image is still SQLite-consistent, but the base schema always carries
    // the intent ledger: without it a restore would delete live reservations.
    const copy = new DatabaseSync(out);
    try {
      copy.exec("drop table execution_collaboration_intents");
    } finally {
      copy.close();
    }
    editStore(context, (db) => db.exec(RESERVATION));
    expect(await preparedReservationCount(context)).toBe(1);

    await expect(inspectBackupCopy(out)).rejects.toMatchObject({ code: "store.activation-stale" });
    await expect(previewExecutionRestore(context, out)).rejects.toBeDefined();
    expect(await preparedReservationCount(context)).toBe(1);
  });
});

describe("the retirement ledger is authority", () => {
  test("a changed per-file entry is disclosed and restored with its marker", async () => {
    const context = harness();
    await populatedStore(context);
    editStore(context, (db) => db.exec(RETIREMENT));
    const out = join(context.harnessDir, "archived", "point.db");
    await backupStore(context, { out });

    editStore(context, (db) => {
      db.exec("update legacy_input_retirement set state = 'moved', moved_at = 'now' where from_path = 'status.json'");
    });
    const preview = await previewExecutionRestore(context, out);
    expect(preview.authorityDifferences).toContainEqual(
      expect.objectContaining({ domain: "execution", key: "legacy-input:status.json" }),
    );

    await restoreExecutionBackup(context, { preview, operator: "operator", authorization: "test" });
    expect(retiredState(context)).toBe("pending");
  });
});

describe("restore is an atomic whole-domain replacement", () => {
  test("the point's rows are installed, later rows removed and the epoch advanced", async () => {
    const context = harness();
    await populatedStore(context);
    const out = join(context.harnessDir, "archived", "point.db");
    await backupStore(context, { out });
    editStore(context, (db) => {
      db.exec("delete from execution_inputs");
      db.exec("delete from execution_plans");
      db.exec("delete from execution_registry");
      db.exec("delete from execution_workflows");
      db.exec(`
insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at)
  values ('wf-live', 1, '{"status":"Todo"}', 'now', 'now');
`);
    });

    const preview = await previewExecutionRestore(context, out);
    const receipt = await restoreExecutionBackup(context, { preview, operator: "operator", authorization: "test" });
    expect(receipt.epoch).toBeGreaterThan(preview.liveEpoch);

    const handle = await openStore(context, "read");
    try {
      const workflows = handle.db.prepare("select workflow_id from execution_workflows order by workflow_id").all();
      expect(workflows).toEqual([{ workflow_id: "wf-1" }]);
      expect(handle.db.prepare("select count(*) as n from execution_inputs").get()).toEqual({ n: 1 });
      expect(handle.db.prepare("select count(*) as n from execution_registry").get()).toEqual({ n: 1 });
    } finally {
      handle.close();
    }
  });

  test("a stale preview is refused after the live store moves", async () => {
    const context = harness();
    await populatedStore(context);
    const out = join(context.harnessDir, "archived", "point.db");
    await backupStore(context, { out });
    const preview = await previewExecutionRestore(context, out);
    editStore(context, (db) => {
      db.exec(`
insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at)
  values ('wf-race', 1, '{"status":"Todo"}', 'now', 'now');
`);
    });
    await expect(
      restoreExecutionBackup(context, { preview, operator: "operator", authorization: "test" }),
    ).rejects.toMatchObject({ code: "execution.recovery-loss-unaccepted" });
    const handle = await openStore(context, "read");
    try {
      expect(handle.db.prepare("select 1 as present from execution_workflows where workflow_id = 'wf-race'").get()).toEqual({
        present: 1,
      });
    } finally {
      handle.close();
    }
  });

  test("a failing replacement rolls back without advancing the epoch", async () => {
    const context = harness();
    await populatedStore(context);
    const out = join(context.harnessDir, "archived", "point.db");
    await backupStore(context, { out });
    editStore(context, (db) => {
      db.exec("delete from execution_inputs");
      db.exec("delete from execution_plans");
      db.exec("delete from execution_registry");
      db.exec("delete from execution_workflows");
      db.exec(`
create trigger reject_workflow_insert before insert on execution_workflows
begin
  select raise(abort, 'injected replacement failure');
end;
`);
    });
    const preview = await previewExecutionRestore(context, out);
    await expect(
      restoreExecutionBackup(context, { preview, operator: "operator", authorization: "test" }),
    ).rejects.toBeDefined();

    const handle = await openStore(context, "read");
    try {
      expect(handle.epoch).toBe(preview.liveEpoch);
      expect(handle.db.prepare("select count(*) as n from execution_workflows").get()).toEqual({ n: 0 });
    } finally {
      handle.close();
    }
  });
});

function insertCompetitor(context: StoreContext): boolean {
  const db = new DatabaseSync(join(context.harnessDir, "store.db"));
  try {
    db.exec(`
insert into dsh_ledger_events(workflow_id, event_json, recorded_at)
  values ('wf-1', '{"competitor":true}', 'now')
`);
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

function workflowMark(context: StoreContext): string | undefined {
  const db = new DatabaseSync(join(context.harnessDir, "store.db"));
  try {
    const row: unknown = db.prepare("select state_json from execution_workflows where workflow_id = 'wf-1'").get();
    if (row === null || typeof row !== "object" || !("state_json" in row) || typeof row.state_json !== "string") return undefined;
    const parsed = JSON.parse(row.state_json) as { mark?: string };
    return parsed.mark;
  } finally {
    db.close();
  }
}

async function epochOf(context: StoreContext): Promise<number> {
  const handle = await openStore(context, "read");
  try {
    return handle.epoch;
  } finally {
    handle.close();
  }
}

/** One-shot gate: a test parks the restore and releases it when ready. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function withTimeout<T>(promise: Promise<T>, label: string, ms = 5000): Promise<T> {
  let timer!: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms: ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

describe("restore admission and image integrity", () => {
  test("a competitor commit at the admission boundary is refused as unapproved loss", async () => {
    const context = harness();
    await populatedStore(context);
    const out = join(context.harnessDir, "archived", "point.db");
    await backupStore(context, { out });
    const preview = await previewExecutionRestore(context, out);
    const liveEpoch = preview.liveEpoch;
    const before = (await (async () => {
      const handle = await openStore(context, "read");
      try {
        return handle.db.prepare("select count(*) as n from dsh_ledger_events").get() as { n: number };
      } finally {
        handle.close();
      }
    })()).n;

    const parked = deferred();
    const release = deferred();
    const restoring = restoreExecutionBackup(
      context,
      { preview, operator: "operator", authorization: "test" },
      {
        afterSafetyPoint: async () => {
          parked.resolve();
          await release.promise;
        },
      },
    ).catch((error: unknown) => error);
    await withTimeout(parked.promise, "restore never reached its pre-restore safety point");
    expect(insertCompetitor(context)).toBe(true);
    release.resolve();
    const refusal = await withTimeout(restoring, "restore never left its admission window");

    expect(refusal).toMatchObject({ code: "execution.recovery-loss-unaccepted" });
    expect((refusal as Error).message).toContain("outside the authorized loss inventory");
    expect(await epochOf(context)).toBe(liveEpoch);
    const handle = await openStore(context, "read");
    try {
      expect(handle.db.prepare("select count(*) as n from dsh_ledger_events").get()).toEqual({ n: before + 1 });
    } finally {
      handle.close();
    }

    // The supported retry is a fresh preview: the competitor's work is disclosed
    // as loss, and the restore then replaces it deliberately.
    const current = await previewExecutionRestore(context, out);
    const receipt = await restoreExecutionBackup(context, { preview: current, operator: "operator", authorization: "test" });
    expect(receipt.epoch).toBe(Math.max(liveEpoch, current.backupEpoch) + 1);
    const after = await openStore(context, "read");
    try {
      expect(after.db.prepare("select count(*) as n from dsh_ledger_events").get()).toEqual({ n: before });
    } finally {
      after.close();
    }
  });

  test("the verified image is installed even when the selected backup is replaced during restore", async () => {
    const context = harness();
    await populatedStore(context);
    editStore(context, (db) => {
      db.exec("update execution_workflows set state_json = '{\"mark\":\"A\"}' where workflow_id = 'wf-1'");
    });
    const selected = join(context.harnessDir, "archived", "selected.db");
    await backupStore(context, { out: selected });

    editStore(context, (db) => {
      db.exec("update execution_workflows set state_json = '{\"mark\":\"LIVE\"}' where workflow_id = 'wf-1'");
    });
    const replacement = join(context.harnessDir, "archived", "replacement.db");
    await backupStore(context, { out: replacement });

    const preview = await previewExecutionRestore(context, selected);
    const parked = deferred();
    const release = deferred();
    const restoring = restoreExecutionBackup(
      context,
      { preview, operator: "operator", authorization: "test" },
      {
        afterSafetyPoint: async () => {
          parked.resolve();
          await release.promise;
        },
      },
    );
    await withTimeout(parked.promise, "restore never reached its pre-restore safety point");
    writeFileSync(selected, readFileSync(replacement));
    release.resolve();
    await withTimeout(restoring, "restore never left its admission window");
    expect(workflowMark(context)).toBe("A");
  });

  test("a committed restore reports success when the receipt copy cannot be written", async () => {
    const context = harness();
    await populatedStore(context);
    const out = join(context.harnessDir, "archived", "point.db");
    await backupStore(context, { out });
    editStore(context, (db) => {
      db.exec(`
insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at)
  values ('wf-live', 1, '{"status":"Todo"}', 'now', 'now');
`);
    });
    const preview = await previewExecutionRestore(context, out);

    // A regular file where the operator-facing copy directory belongs: the
    // durable store receipt still commits, and the API must report success.
    mkdirSync(join(context.harnessDir, "archived", "store-migration"), { recursive: true });
    writeFileSync(join(context.harnessDir, "archived", "store-migration", "recovery"), "blocked\n");

    const receipt = await restoreExecutionBackup(context, { preview, operator: "operator", authorization: "test" });
    expect(receipt.epoch).toBe(Math.max(preview.liveEpoch, preview.backupEpoch) + 1);
    expect(receipt.recoveryReceiptPath).toBeNull();
    expect(await epochOf(context)).toBe(receipt.epoch);

    const db = new DatabaseSync(join(context.harnessDir, "store.db"));
    try {
      const row: unknown = db
        .prepare("select result_json from store_operations where operation_id like 'restore-attempt:%'")
        .get();
      const raw = row !== null && typeof row === "object" && "result_json" in row ? row.result_json : undefined;
      expect(typeof raw).toBe("string");
      expect(JSON.parse(String(raw))).toMatchObject({ newEpoch: receipt.epoch, phase: "replaced" });
    } finally {
      db.close();
    }
  });
});
