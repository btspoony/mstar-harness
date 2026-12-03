/**
 * store-activation.test.ts - backup and activation metadata on the single base
 * execution schema.
 *
 * The historical migration/activation ladder cases are gone with the schema
 * reset; this suite keeps the recovery-point contract that still applies: a
 * consistent copy carries the execution identity, no catalog counter, refuses
 * another generation, and is evidence only for the store it describes.
 */
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readDeclaredNodeFloor } from "./core.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { initializeCollaborationStore, mintIssueRef, readCollaborationStage, withCollaborationWrite, writeCollaborationStage } from "./collaboration-store.js";
import { applyStoreMigration, planStoreMigration } from "./store-migrate.js";
import {
  ACTIVATION_PROTOCOL_VERSION,
  activateStore,
  assertBackupDescribesStore,
  backupRepositoryStores,
  backupStore,
  ensureCollaborationAuthority,
  restoreCollaborationBackup,
  type ActivationAttestation,
  type RepositoryBackupReceipt,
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

const FIXTURE_ROOT = mkdtempSync(join(tmpdir(), "mstar-activation-flow-"));
const LANE_HOME = join(FIXTURE_ROOT, "lane-home");
mkdirSync(LANE_HOME, { recursive: true });
let laneHomeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  laneHomeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => LANE_HOME);
});
afterAll(() => {
  laneHomeSpy?.mockRestore();
  rmSync(FIXTURE_ROOT, { recursive: true, force: true });
});

let repoSequence = 0;

type ActivationFixture = {
  context: StoreContext;
  location: ReturnType<typeof resolveCollaborationLocation>;
  applied: Awaited<ReturnType<typeof applyStoreMigration>>;
};

async function activationFixture(name: string): Promise<ActivationFixture> {
  const checkout = mkdtempSync(join(FIXTURE_ROOT, name));
  roots.push(checkout);
  execFileSync("git", ["init", "-q"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(join(checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=activation-${repoSequence++}\n`);
  const harness = join(checkout, ".mstar");
  const context: StoreContext = { harnessDir: harness, checkoutRoot: checkout };
  mkdirSync(join(harness, "projects", "_default"), { recursive: true });
  writeFileSync(
    join(harness, "projects", "_default", "residuals.json"),
    JSON.stringify({
      entries: {
        "plan-legacy": [
          {
            id: "R1",
            title: "Activated residual",
            severity: "high",
            source: "qc1.md",
            scope: "plan-scope",
            decision: "defer",
            owner: "pm",
            target: "next-iteration",
            tracking: "issue",
            source_plan: "plan-legacy",
            registered_at: "2026-09-01",
          },
        ],
      },
    }),
  );
  await fresh(context);
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const applied = await applyStoreMigration(context, await planStoreMigration(context));
  return { context, location, applied };
}

function consumerAttestation(overrides: Record<string, unknown> = {}): ActivationAttestation {
  const floor = readDeclaredNodeFloor() ?? "0.0.0";
  return {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: "2026-10-04T00:00:00Z",
    operator: { actor: "fixture-operator", authorizationRef: "activation test" },
    consumers: [
      {
        entryId: "coordinator-fixture",
        kind: "coordinator",
        entrypoint: "/opt/mstar/cli.js",
        runtime: "node",
        runtimeVersion: `${Number.parseInt(floor.split(".")[0]!, 10) + 1}.0.0`,
        version: "0.0.0-synthetic",
        current: true,
        disposition: "reloaded",
      },
    ],
    stoppedSessions: [],
    ...overrides,
  } as ActivationAttestation;
}

async function laneMeta(context: StoreContext) {
  const location = resolveCollaborationLocation(context);
  return readCollaborationStage(location, ({ db }) => ({
    state: (db.prepare("select authority_state from collaboration_meta where id = 1").get() as { authority_state: string })
      .authority_state,
    epoch: (db.prepare("select authority_epoch from collaboration_meta where id = 1").get() as { authority_epoch: number })
      .authority_epoch,
    revision: (db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision,
    activated: (db.prepare("select count(*) as n from collaboration_operations where operation_id like 'migration:activated:%'").get() as {
      n: number;
    }).n,
  }));
}

describe("activation of a reviewed import", () => {
  test("stages the applied import, publishes the lane and keeps its issues", async () => {
    const { context, location, applied } = await activationFixture("activation-happy-");
    expect(applied.counts.issues).toBe(1);

    const receipt = await activateStore(context, applied, consumerAttestation(), {}, { operator: "fixture-operator" });

    expect(receipt.phase).toBe("activated");
    expect(receipt.replayed).toBe(false);
    expect(Object.hasOwn(receipt, "catalogRevision")).toBe(false);
    expect(receipt.backup.authority.state).toBe("staged");
    const lane = await readCollaborationStage(location, ({ db, authority }) => ({
      state: authority.state,
      issues: db.prepare("select title from issues order by id").all(),
    }));
    expect(lane.state).toBe("active");
    expect(lane.issues).toEqual([{ title: "Activated residual" }]);
  }, 60_000);

  test("an attestation without an installed consumer refuses and leaves the lane staged", async () => {
    const { context, applied } = await activationFixture("activation-refusal-");
    const before = await laneMeta(context);
    await expect(
      activateStore(context, applied, consumerAttestation({ consumers: [] }), {}, { operator: "fixture-operator" }),
    ).rejects.toMatchObject({ code: "store.activation-blocked" });
    const after = await laneMeta(context);
    expect(after.state).toBe("staged");
    expect(after.epoch).toBe(before.epoch);
    expect(after.activated).toBe(0);
  }, 60_000);

  test("the epoch flip is atomic, single and idempotent on replay", async () => {
    const { context, applied } = await activationFixture("activation-flip-");
    const staged = await laneMeta(context);

    // A failure after the flip update rolls the whole barrier transaction back.
    const induced = await activateStore(context, applied, consumerAttestation(), {
      afterStage: (stage) => {
        if (stage === "flip") throw new Error("induced activation failure");
      },
    }, { operator: "fixture-operator" }).catch((error: unknown) => error);
    expect(induced).toBeInstanceOf(Error);
    const afterCrash = await laneMeta(context);
    expect(afterCrash).toMatchObject({ state: "staged", epoch: staged.epoch, revision: staged.revision, activated: 0 });

    const activation = await activateStore(context, applied, consumerAttestation(), {}, { operator: "fixture-operator" });
    expect(activation.replayed).toBe(false);
    expect(activation.previousEpoch).toBe(staged.epoch);
    expect(activation.epoch).toBe(staged.epoch + 1);
    expect(activation.revision).toBe(staged.revision + 1);
    expect(activation.backup.counts.issues).toBe(applied.counts.issues);
    expect(await laneMeta(context)).toMatchObject({ state: "active", epoch: staged.epoch + 1, activated: 1 });

    // Replay with the same and with a changed attestation serves the recorded
    // activation: no second epoch bump, history not rewritten.
    const replay = await activateStore(context, applied, consumerAttestation(), {}, { operator: "fixture-operator" });
    expect(replay).toMatchObject({ replayed: true, activationHash: activation.activationHash, epoch: activation.epoch });
    const changed = await activateStore(
      context,
      applied,
      consumerAttestation({ stoppedSessions: [{ sessionId: "sess-old-2", host: "omp", state: "stopped" }] }),
      {},
      { operator: "fixture-operator" },
    );
    expect(changed).toMatchObject({ replayed: true, activationHash: activation.activationHash });
    expect((await laneMeta(context)).epoch).toBe(staged.epoch + 1);
  }, 60_000);
});

async function stagedLane(name: string): Promise<{ context: StoreContext; location: ReturnType<typeof resolveCollaborationLocation> }> {
  const checkout = mkdtempSync(join(FIXTURE_ROOT, name));
  roots.push(checkout);
  execFileSync("git", ["init", "-q"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(join(checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=lane-${repoSequence++}\n`);
  const harness = join(checkout, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context: StoreContext = { harnessDir: harness, checkoutRoot: checkout };
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  return { context, location };
}

describe("bootstrap publication of a staged lane", () => {
  test("a freshly staged lane publishes, while recorded revision evidence still refuses", async () => {
    const fresh = await stagedLane("ensure-fresh-");
    const staged = await readCollaborationStage(fresh.location, ({ authority }) => authority);
    expect(staged).toMatchObject({ state: "staged", revision: 0 });

    const published = await ensureCollaborationAuthority(fresh.context);
    expect(published.state).toBe("active");
    expect(await readCollaborationStage(fresh.location, ({ authority }) => authority.state)).toBe("active");

    const recorded = await stagedLane("ensure-recorded-");
    await writeCollaborationStage(recorded.location, ({ db }) => {
      db.prepare("update collaboration_meta set revision = 3 where id = 1").run();
    });
    await expect(ensureCollaborationAuthority(recorded.context)).rejects.toMatchObject({
      code: "collaboration.not-active",
    });
  });
});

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

async function pairFixture(name: string): Promise<{ context: StoreContext; location: ReturnType<typeof resolveCollaborationLocation> }> {
  const checkout = mkdtempSync(join(FIXTURE_ROOT, name));
  roots.push(checkout);
  execFileSync("git", ["init", "-q"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(join(checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=pair-${repoSequence++}\n`);
  const harness = join(checkout, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context: StoreContext = { harnessDir: harness, checkoutRoot: checkout };
  await fresh(context);
  await ensureCollaborationAuthority(context);
  const location = resolveCollaborationLocation(context);
  await withCollaborationWrite(context, ({ db }) => {
    db.prepare(
      "insert into projects(project_id, title, description, relative_path, lifecycle, revision, registered_at, updated_at, source_hash) " +
        "values ('pair-project', 'Pair project', null, 'pair-project', 'active', 1, 'now', 'now', null)",
    ).run();
    db.prepare(
      "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key, issue_ref) " +
        "values ('I-000001', 'pair-project', 'Pair issue', 'bug', 'high', 'i', 'a', 'now', 'now', 'pair-issue', ?)",
    ).run(mintIssueRef());
  });
  return { context, location };
}

async function laneSnapshot(location: ReturnType<typeof resolveCollaborationLocation>) {
  return readCollaborationStage(location, ({ db, authority }) => ({
    state: authority.state,
    epoch: authority.epoch,
    projects: db.prepare("select project_id from projects order by project_id").all(),
    issues: db.prepare("select title from issues order by id").all(),
    foreignKeys: db.prepare("pragma foreign_key_check").all(),
  }));
}

describe("pair backup and collaboration restore", () => {
  test("a verified pair restores the collaboration project and issue", async () => {
    const { context, location } = await pairFixture("pair-restore-");
    const out = join(context.harnessDir, "archived", "pair.json");
    const receipt: RepositoryBackupReceipt = await backupRepositoryStores(context, { out });
    expect(receipt.execution.schemaVersion).toBe(1);
    expect(receipt.collaboration.authority.state).toBe("active");
    const before = await laneSnapshot(location);
    expect(before.projects).toEqual([{ project_id: "pair-project" }]);
    expect(before.issues).toEqual([{ title: "Pair issue" }]);

    // Collaboration restore is create-only into an absent target.
    rmSync(location.dbPath);
    rmSync(`${location.dbPath}-wal`, { force: true });
    rmSync(`${location.dbPath}-shm`, { force: true });

    const restored = await restoreCollaborationBackup(context, receipt, {
      operator: "fixture-operator",
      attestation: consumerAttestation(),
      manifestPath: receipt.manifestPath,
    });
    expect(restored.state).toBe("active");
    expect(restored.epoch).toBeGreaterThan(before.epoch);
    const after = await laneSnapshot(location);
    expect(after.projects).toEqual([{ project_id: "pair-project" }]);
    expect(after.issues).toEqual([{ title: "Pair issue" }]);
    expect(after.foreignKeys).toEqual([]);
  }, 60_000);

  test("a manifest claiming another collaboration generation is refused", async () => {
    const { context, location } = await pairFixture("pair-changed-generation-");
    const out = join(context.harnessDir, "archived", "pair.json");
    const receipt: RepositoryBackupReceipt = await backupRepositoryStores(context, { out });

    const manifest = JSON.parse(readFileSync(receipt.manifestPath, "utf8")) as RepositoryBackupReceipt;
    const changed: RepositoryBackupReceipt = {
      ...manifest,
      collaboration: {
        ...manifest.collaboration,
        authority: { ...manifest.collaboration.authority, revision: manifest.collaboration.authority.revision + 1 },
      },
    };
    const changedPath = join(dirname(receipt.manifestPath), "pair-changed.json");
    writeFileSync(changedPath, `${JSON.stringify(changed, null, 2)}\n`);

    rmSync(location.dbPath);
    rmSync(`${location.dbPath}-wal`, { force: true });
    rmSync(`${location.dbPath}-shm`, { force: true });
    await expect(
      restoreCollaborationBackup(context, changed, {
        operator: "fixture-operator",
        attestation: consumerAttestation(),
        manifestPath: changedPath,
      }),
    ).rejects.toMatchObject({ code: "collaboration.backup-incomplete" });
  }, 60_000);
});

describe("pair generation stability", () => {
  test("a collaboration revision move during the copy refuses and publishes no pair", async () => {
    const { context } = await pairFixture("pair-generation-move-");
    const out = join(context.harnessDir, "archived", "pair.json");

    const parked = deferred();
    const release = deferred();
    const backingUp = backupRepositoryStores(context, {
      out,
      hooks: {
        afterImage: async () => {
          parked.resolve();
          await release.promise;
        },
      },
    }).then(
      () => null,
      (error: unknown) => error,
    );
    await withTimeout(parked.promise, "pair backup never reached its verified-image point");
    await withCollaborationWrite(context, ({ db }) => {
      db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
      return null;
    });
    release.resolve();
    const refusal = await withTimeout(backingUp, "pair backup never left its copy window");

    expect(refusal).toMatchObject({ code: "collaboration.backup-incomplete" });
    expect((refusal as Error).message).toContain("moved while the pair was copied");
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
    expect(existsSync(`${out}.collaboration.db`)).toBe(false);
  }, 30_000);
});
