/**
 * store-upgrade-guards.test.ts -- the public `upgradeStoreMinimal` boundary
 * refuses an unsafe collaboration lane BEFORE it creates or advances the
 * execution store. The readiness gate is no longer only a command-surface
 * check: a direct engine caller meets the same refusal and leaves no execution
 * state behind. Every case runs the real modules against real sqlite files.
 */
import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { COLLABORATION_MIGRATIONS, initializeCollaborationStore } from "./collaboration-store.js";
import { storeDbPath, type StoreContext } from "./store-db.js";
import { upgradeStoreMinimal } from "./store-upgrade-minimal.js";

const roots: string[] = [];

function workspace(prefix: string): StoreContext {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(
    join(root, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { harnessDir };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function refusalOf(work: () => Promise<unknown>): Promise<{ code?: string }> {
  try {
    await work();
  } catch (error) {
    return error as { code?: string };
  }
  throw new Error("expected a refusal");
}

async function withLane(prefix: string, mutate: (lane: DatabaseSync) => void): Promise<StoreContext> {
  const context = workspace(prefix);
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const lane = new DatabaseSync(location.dbPath);
  try {
    mutate(lane);
  } finally {
    lane.close();
  }
  return context;
}

function upgradeAt(context: StoreContext, operationId: string): Promise<unknown> {
  return upgradeStoreMinimal({ context, operator: "fixture-operator", operationId });
}

test("a non-ACTIVE collaboration lane refuses before the execution store is created", async () => {
  const context = await withLane("mstar-upgrade-guard-lane-", (lane) => {
    lane.prepare("update collaboration_meta set authority_state = 'staged' where id = 1").run();
  });

  const refusal = await refusalOf(() => upgradeAt(context, "guard-inactive-lane"));

  expect(refusal.code).toBe("collaboration.not-active");
  expect(existsSync(storeDbPath(context))).toBe(false);
});

test("a collaboration lane newer than this build refuses before the execution store is created", async () => {
  const current = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
  const context = await withLane("mstar-upgrade-guard-newer-lane-", (lane) => {
    lane.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run();
    lane
      .prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)")
      .run(current + 1, "fixture-future-generation", "fixture-checksum", "2026-12-03T00:00:00.000Z");
  });

  const refusal = await refusalOf(() => upgradeAt(context, "guard-newer-lane"));

  expect(refusal.code).toBe("collaboration.upgrade-required");
  expect(existsSync(storeDbPath(context))).toBe(false);
});
