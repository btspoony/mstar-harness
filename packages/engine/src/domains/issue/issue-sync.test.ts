// see skills/mstar-collaboration/references/linear-mirror.md — minimal issue_sync_state ledger primitives: transitions, replay, CAS and transaction ownership.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import { initializeCollaborationStore, writeCollaborationBinding } from "../../kernel/collaboration-store.js";
import { busyTimeoutMs, connect, type StoreContext, type StoreDb } from "../../kernel/sqlite-runtime.js";
import {
  associateItem,
  claimItem,
  markApplied,
  markFailed,
  markUnconfirmed,
  planItem,
  readItem,
  readLedgerSummary,
  SyncError,
  withSyncWrite,
} from "./issue-sync.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-issue-sync-test-"));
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

function context(name: string): StoreContext {
  const checkoutRoot = mkdtempSync(join(ROOT, name));
  execFileSync("git", ["init", "-q"], { cwd: checkoutRoot, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["config", "user.name", "Sync Ledger Test"], { cwd: checkoutRoot });
  execFileSync("git", ["config", "user.email", "sync@example.test"], { cwd: checkoutRoot });
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${basename(checkoutRoot)}.git`], {
    cwd: checkoutRoot,
  });
  execFileSync(
    "git",
    ["config", `url.${checkoutRoot}.insteadOf`, `https://github.com/acme/${basename(checkoutRoot)}.git`],
    { cwd: checkoutRoot },
  );
  writeFileSync(join(checkoutRoot, ".mstarc"), "[collaboration]\nmode=local\n");
  const harnessDir = join(checkoutRoot, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { harnessDir, checkoutRoot };
}

function activate(storeContext: StoreContext): void {
  const location = resolveCollaborationLocation(storeContext);
  const db = new DatabaseSync(location.dbPath);
  let storeId = "";
  let epoch = 0;
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
    const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    if (typeof row?.store_id === "string") storeId = row.store_id;
    if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
  } finally {
    db.close();
  }
  writeCollaborationBinding(storeContext, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
}

async function openedStore(name: string): Promise<{ context: StoreContext; db: StoreDb; close: () => void }> {
  const storeContext = context(name);
  const location = resolveCollaborationLocation(storeContext);
  await initializeCollaborationStore(location);
  activate(storeContext);
  const db = await connect(location.dbPath, "write", busyTimeoutMs(), { noCreate: true, keepJournalMode: true });
  const insertIssue = db.prepare(
    "insert into issues(id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key, issue_ref)" +
      " values (?, 'Issue', 'bug', 'high', 'impact', 'acceptance', 'now', 'now', ?, ?)",
  );
  for (const [index, id] of ["I-000301", "I-000302", "I-000303"].entries()) {
    insertIssue.run(id, `sync-issue-${id}`, `mstar:issue:00000000-0000-4000-8000-00000000030${String(index + 1)}`);
  }
  return { context: storeContext, db, close: () => db.close() };
}

const KEY = { direction: "push" as const, localId: "I-000301" };
const PLAN = {
  ...KEY,
  externalId: "EXT-1",
  remoteUpdatedAt: "2026-10-31T00:00:00Z",
  requestHash: "hash-1",
  target: "create",
  operationId: "op-plan-1",
};

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof SyncError) return error.code;
    throw error;
  }
  throw new Error("expected the call to throw a SyncError");
}

function rowOf(db: StoreDb): { item_state: string; revision: number; last_request_hash: string | null } | undefined {
  return db
    .prepare("select item_state, revision, last_request_hash from issue_sync_state where direction = ? and local_id = ?")
    .get(KEY.direction, KEY.localId) as { item_state: string; revision: number; last_request_hash: string | null } | undefined;
}

function receiptCount(db: StoreDb): number {
  return (db.prepare("select count(*) as n from collaboration_operations where key_space = 'standalone'").get() as {
    n: number;
  }).n;
}

function conflictingDb(db: StoreDb): StoreDb {
  let armed = true;
  const real = db;
  return {
    exec: (sql: string) => real.exec(sql),
    close: () => real.close(),
    prepare(sql: string) {
      const stmt = real.prepare(sql);
      if (armed && sql.trim().startsWith("select") && sql.includes("issue_sync_state")) {
        return {
          get: (...args: unknown[]) => {
            const row = stmt.get(...(args as never[])) as
              | { binding_id: string; direction: string; local_id: string }
              | undefined;
            if (row) {
              armed = false;
              real.prepare("update issue_sync_state set revision = revision + 1 where binding_id=? and direction=? and local_id=?")
                .run(row.binding_id, row.direction, row.local_id);
            }
            return row;
          },
        };
      }
      return stmt;
    },
  } as unknown as StoreDb;
}

function failingReceipts(db: StoreDb): StoreDb {
  return {
    exec: (sql: string) => db.exec(sql),
    close: () => db.close(),
    prepare: (sql: string) => {
      if (sql.trim().startsWith("insert into collaboration_operations")) {
        return {
          run: () => {
            throw new Error("simulated crash before the receipt committed");
          },
          get: () => undefined,
          all: () => [],
        };
      }
      return db.prepare(sql);
    },
  } as unknown as StoreDb;
}

describe("sync ledger transitions", () => {
  test("plan -> applied keeps the planned hash, identity and watermark", async () => {
    const { db, close } = await openedStore("legal-applied");
    const planned = planItem(db, PLAN);
    expect(planned).toMatchObject({ itemState: "pending", externalId: "EXT-1", pendingTarget: "create", lastRequestHash: "hash-1" });
    const applied = markApplied(db, { ...KEY, operationId: "op-apply-1", remoteUpdatedAt: "2026-11-01T00:00:00Z" });
    expect(applied).toMatchObject({ itemState: "applied", externalId: "EXT-1", pendingTarget: "create", lastRequestHash: "hash-1" });
    expect(applied.lastRemoteUpdatedAt).toBe("2026-11-01T00:00:00Z");
    close();
  });

  test("failed is retryable and records the error", async () => {
    const { db, close } = await openedStore("failed-retry");
    planItem(db, PLAN);
    const failed = markFailed(db, { ...KEY, operationId: "op-fail-1", error: "[sync.write-refused] remote 500" });
    expect(failed.itemState).toBe("failed");
    expect(failed.lastError).toContain("remote 500");
    const retried = planItem(db, { ...PLAN, operationId: "op-plan-2" });
    expect(retried).toMatchObject({ itemState: "pending", lastError: null });
    close();
  });

  test("ambiguous clears the payload proof and keeps an established identity", async () => {
    const { db, close } = await openedStore("unconfirmed");
    planItem(db, PLAN);
    markApplied(db, { ...KEY, operationId: "op-apply", externalId: "EXT-1" });
    const unconfirmed = markUnconfirmed(db, { ...KEY, operationId: "op-unconfirmed" });
    expect(unconfirmed).toMatchObject({ itemState: "applied", externalId: "EXT-1", lastRequestHash: null });
    close();
  });

  test("markUnconfirmed refuses a create residue with no external identity", async () => {
    const { db, close } = await openedStore("unconfirmed-create");
    planItem(db, { ...PLAN, externalId: null, operationId: "op-create" });
    expect(codeOf(() => markUnconfirmed(db, { ...KEY, operationId: "op-unconfirmed-create" }))).toBe("sync.illegal-transition");
    expect(rowOf(db)?.item_state).toBe("pending");
    close();
  });

  test("a localId absent from issues is refused sync.local-issue-missing", async () => {
    const { db, close } = await openedStore("missing-local");
    expect(codeOf(() => planItem(db, { ...PLAN, localId: "I-999999" }))).toBe("sync.local-issue-missing");
    expect(db.prepare("select count(*) as n from issue_sync_state").get()).toEqual({ n: 0 });
    close();
  });

  test("a skipped row refuses a new plan cycle", async () => {
    const { db, close } = await openedStore("skipped");
    db.prepare(
      "insert into issue_sync_state(binding_id, direction, local_id, external_id, item_state, revision, updated_at)" +
        " values ('linear:repository', 'push', 'I-000301', null, 'skipped', 1, 'now')",
    ).run();
    expect(codeOf(() => planItem(db, { ...PLAN, operationId: "op-skip-plan" }))).toBe("sync.illegal-transition");
    close();
  });

  test("a concurrent writer winning the CAS refuses with sync.revision-conflict", async () => {
    const { db, close } = await openedStore("cas-conflict");
    planItem(db, PLAN);
    expect(codeOf(() => markApplied(conflictingDb(db), { ...KEY, operationId: "op-cas" }))).toBe("sync.revision-conflict");
    expect(rowOf(db)?.item_state).toBe("pending");
    close();
  });
});

describe("replay semantics", () => {
  test("same operationId and request replays; a different request conflicts", async () => {
    const { db, close } = await openedStore("replay");
    const first = planItem(db, PLAN);
    expect(planItem(db, PLAN)).toEqual(first);
    expect(rowOf(db)?.revision).toBe(1);
    expect(codeOf(() => planItem(db, { ...PLAN, externalId: "EXT-OTHER" }))).toBe("sync.operation-conflict");
    expect(codeOf(() => markApplied(db, { ...KEY, operationId: PLAN.operationId }))).toBe("sync.operation-conflict");
    close();
  });

  test("claimItem reports a new send right only once while the cycle stays pending", async () => {
    const { db, close } = await openedStore("claim");
    expect(claimItem(db, PLAN).claimed).toBe(true);
    expect(claimItem(db, PLAN).claimed).toBe(false);
    close();
  });
});

describe("marker association", () => {
  test("associateItem creates an applied row and refuses a second local holder for one remote id", async () => {
    const { db, close } = await openedStore("associate");
    const associated = associateItem(db, {
      localId: "I-000301",
      externalId: "EXT-9",
      remoteUpdatedAt: "2026-11-02T00:00:00Z",
      operationId: "op-associate-1",
    });
    expect(associated).toMatchObject({ itemState: "applied", externalId: "EXT-9", lastRemoteUpdatedAt: "2026-11-02T00:00:00Z" });
    expect(
      codeOf(() =>
        associateItem(db, {
          localId: "I-000302",
          externalId: "EXT-9",
          remoteUpdatedAt: "2026-11-02T00:00:00Z",
          operationId: "op-associate-2",
        }),
      ),
    ).toBe("sync.identity-conflict");
    expect(readItem(db, { direction: "push", localId: "I-000302" })).toBeNull();
    close();
  });

  test("an existing row with a different identity refuses association", async () => {
    const { db, close } = await openedStore("associate-conflict");
    planItem(db, PLAN);
    markApplied(db, { ...KEY, operationId: "op-apply-conflict" });
    expect(
      codeOf(() =>
        associateItem(db, {
          localId: "I-000301",
          externalId: "EXT-2",
          remoteUpdatedAt: "2026-11-02T00:00:00Z",
          operationId: "op-associate-conflict",
        }),
      ),
    ).toBe("sync.identity-conflict");
    close();
  });
});

describe("transaction ownership and summary", () => {
  test("withSyncWrite advances the revision once and rolls back with a failing receipt", async () => {
    const { context: store, db, close } = await openedStore("tx");
    const revisionOf = (): number =>
      (db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision;
    await withSyncWrite(store, (guarded) => [
      planItem(guarded, PLAN),
      planItem(guarded, { ...PLAN, localId: "I-000302", externalId: null, operationId: "op-tx-2" }),
    ]);
    expect(revisionOf()).toBe(1);
    await expect(
      withSyncWrite(store, (guarded) => markApplied(failingReceipts(guarded), { ...KEY, operationId: "op-tx-apply" })),
    ).rejects.toThrow(/simulated crash/);
    expect(rowOf(db)?.item_state).toBe("pending");
    expect(receiptCount(db)).toBe(2);
    close();
  });

  test("summary counts states and reports the last failure, not a skip reason", async () => {
    const { db, close } = await openedStore("summary");
    planItem(db, PLAN);
    markFailed(db, { ...KEY, operationId: "op-sum-fail", error: "boom last" });
    expect(readLedgerSummary(db, { direction: "push" })).toEqual({
      counts: { unbound: 0, pending: 0, applied: 0, failed: 1, skipped: 0 },
      lastError: "boom last",
    });
    expect(readItem(db, KEY)?.lastError).toBe("boom last");
    close();
  });

  test("a refusal carries [code] prefix, .code and .name", async () => {
    const { db, close } = await openedStore("error-shape");
    let thrown: unknown;
    try {
      markApplied(db, { ...KEY, operationId: "op-missing" });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SyncError);
    expect((thrown as SyncError).code).toBe("sync.not-found");
    expect((thrown as Error).name).toBe("SyncError");
    expect((thrown as Error).message.startsWith("[sync.not-found] ")).toBe(true);
    close();
  });
});
