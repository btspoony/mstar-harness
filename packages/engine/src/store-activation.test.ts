/**
 * store-activation.test.ts - backup and activation metadata on the single base
 * execution schema.
 *
 * The historical migration/activation ladder cases are gone with the schema
 * reset; this suite keeps the recovery-point contract that still applies: a
 * consistent copy carries the execution identity, no catalog counter, refuses
 * another generation, and is evidence only for the store it describes.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  assertBackupDescribesStore,
  backupStore,
  inspectBackupCopy,
  type BackupReceipt,
} from "./store-activation.js";
import { initializeStore, openStore, type StoreContext } from "./store-db.js";

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function harness(): StoreContext {
  const root = mkdtempSync(join(tmpdir(), "mstar-activation-base-"));
  roots.push(root);
  return { harnessDir: root };
}

async function fresh(context: StoreContext): Promise<void> {
  const handle = await initializeStore(context);
  handle.close();
}

function storePath(context: StoreContext): string {
  return join(context.harnessDir, "store.db");
}

function editStore(context: StoreContext, body: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(storePath(context));
  try {
    body(db);
  } finally {
    db.close();
  }
}

function backupPath(context: StoreContext, name = "point.db"): string {
  return join(context.harnessDir, "archived", name);
}

async function receiptOf(context: StoreContext): Promise<BackupReceipt> {
  return backupStore(context, { out: backupPath(context) });
}

describe("execution recovery points on the base schema", () => {
  test("a backup carries the identity, schema and execution state and no catalog counter", async () => {
    const context = harness();
    await fresh(context);
    const receipt = await receiptOf(context);
    expect(receipt.storeId).toBeString();
    expect(receipt.epoch).toBe(1);
    expect(receipt.schemaVersion).toBe(1);
    expect(receipt.authorityState).toBe("active");
    expect(receipt.execution?.protocolVersion).toBe(1);
    expect(receipt.execution?.authorityState).toBe("active");
    expect(Object.hasOwn(receipt, "catalogRevision")).toBe(false);
    expect(receipt.counts).toEqual({ issues: 0, occurrences: 0, transitions: 0, migrationReceipts: 0 });

    const copy = await inspectBackupCopy(receipt.backupPath);
    expect(copy.storeId).toBe(receipt.storeId);
    expect(copy.execution?.authorityState).toBe("active");
    expect(copy.schemaVersion).toBe(1);
  });

  test("a backup refuses an existing destination", async () => {
    const context = harness();
    await fresh(context);
    await receiptOf(context);
    await expect(backupStore(context, { out: backupPath(context) })).rejects.toMatchObject({
      code: "store.activation-stale",
    });
  });

  test("a copy from the retired generation is not a recovery point", async () => {
    const context = harness();
    await fresh(context);
    const receipt = await receiptOf(context);
    const retired = join(context.harnessDir, "archived", "retired.db");
    copyFileSync(receipt.backupPath, retired);
    const db = new DatabaseSync(retired);
    try {
      db.prepare("update schema_version set name = 'issue-core' where version = 1").run();
    } finally {
      db.close();
    }
    await expect(inspectBackupCopy(retired)).rejects.toMatchObject({ code: "store.activation-stale" });
  }, 10_000);
});

describe("a receipt is evidence only for the store it describes", () => {
  test("the reviewed authority must match identity, epoch and schema", async () => {
    const context = harness();
    await fresh(context);
    const receipt = await receiptOf(context);
    await expect(
      assertBackupDescribesStore(context, receipt, {
        storeId: receipt.storeId,
        epoch: receipt.epoch,
        schemaVersion: receipt.schemaVersion,
      }),
    ).resolves.toBeUndefined();

    await expect(
      assertBackupDescribesStore(context, receipt, {
        storeId: receipt.storeId,
        epoch: receipt.epoch + 1,
        schemaVersion: receipt.schemaVersion,
      }),
    ).rejects.toMatchObject({ code: "store.activation-stale" });

    await expect(
      assertBackupDescribesStore(context, receipt, {
        storeId: receipt.storeId,
        epoch: receipt.epoch,
        schemaVersion: receipt.schemaVersion + 1,
      }),
    ).rejects.toMatchObject({ code: "store.activation-stale" });
  });

  test("issue work committed after the point invalidates its row coverage", async () => {
    const context = harness();
    await fresh(context);
    const receipt = await receiptOf(context);
    editStore(context, (db) => {
      db.exec(`
insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key)
  values ('I-000001', 'p', 'after the point', 'bug', 'high', 'i', 'a', 'now', 'now', 'after-point');
`);
    });
    await expect(
      assertBackupDescribesStore(context, receipt, {
        storeId: receipt.storeId,
        epoch: receipt.epoch,
        schemaVersion: receipt.schemaVersion,
      }),
    ).rejects.toMatchObject({ code: "store.activation-stale" });
  });

  test("the live store still opens with its execution authority", async () => {
    const context = harness();
    await fresh(context);
    const handle = await openStore(context, "read");
    try {
      expect(handle.schemaVersion).toBe(1);
      expect(handle.execution?.authorityState).toBe("active");
    } finally {
      handle.close();
    }
  });
});
