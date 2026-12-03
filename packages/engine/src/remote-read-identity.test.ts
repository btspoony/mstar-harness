/**
 * remote-read-identity.test.ts -- the real remote read path, not a hand-built view.
 *
 * The suite binds one fixture checkout to a published selector, admits a complete
 * observation into a fresh cache lane and then reads it back through
 * `openRemoteReadView`. It proves the two authority rules end to end:
 * a current provider identity overrides a retained local row, and a current
 * observation that carries no identity REMOVES that row instead of letting it
 * stand as provider authority.
 *
 * Run with `bun test packages/engine/src/remote-read-identity.test.ts`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, test } from "bun:test";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { bindRemoteAuthority, ingestRemoteObservation } from "./collaboration-remote.js";
import {
  currentProjectIdentity,
  openRemoteReadView,
  remoteProjectListItem,
  remoteProjectList,
} from "./collaboration-remote-read.js";
import { initializeRemoteCacheStore } from "./collaboration-store.js";
import { completeSnapshot, createRemoteScope, positiveCheck, REMOTE_IDS, submission } from "./remote-scope.fixture.js";
import type { StoreContext } from "./store-db.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-remote-read-identity-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

/**
 * A bound remote checkout with one admitted observation. The lane's authority row is
 * flipped to `active` because a freshly initialized cache is staged until the
 * reviewed bind activates it — the same seam the collaboration suite patches.
 */
async function admittedScope(name: string, snapshot = completeSnapshot()): Promise<{
  context: StoreContext;
  dbPath: string;
  commit: string;
}> {
  const scope = createRemoteScope(ROOT, name);
  const commit = scope.publish();
  const context = scope.context();
  const location = resolveCollaborationLocation(context);
  await initializeRemoteCacheStore(location);
  const lane = new DatabaseSync(location.dbPath);
  try {
    lane.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
  } finally {
    lane.close();
  }
  await bindRemoteAuthority(context, scope.batch(commit));
  await ingestRemoteObservation(context, submission(commit, positiveCheck(), snapshot, 0));
  return { context, dbPath: location.dbPath, commit };
}

/** A retained local project row, as a cache that registered projects before the provider moved on. */
function retainProjectRow(dbPath: string, lifecycle: "active" | "archived"): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      "insert or replace into projects(project_id, title, description, relative_path, lifecycle, revision, registered_at, updated_at) " +
        "values (?, ?, ?, ?, ?, 9, ?, ?)",
    ).run(REMOTE_IDS.projectId, "Retained Alpha", null, REMOTE_IDS.projectId, lifecycle, "2026-11-01T00:00:00Z", "2026-11-01T00:00:00Z");
  } finally {
    db.close();
  }
}

/** Rewrite the stored observation as an earlier release froze it: without a provider identity. */
function dropStoredIdentity(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    const rows = db.prepare("select project_key, snapshot_json from remote_observations").all() as Array<{
      project_key: string;
      snapshot_json: string;
    }>;
    for (const row of rows) {
      const snapshot = JSON.parse(row.snapshot_json) as { project: { identity?: unknown } };
      delete snapshot.project.identity;
      db.prepare("update remote_observations set snapshot_json = ? where project_key = ?").run(JSON.stringify(snapshot), row.project_key);
    }
  } finally {
    db.close();
  }
}

describe("remote read project identity", () => {
  test("a current provider identity overrides a retained row through the real read path", async () => {
    const base = completeSnapshot();
    const archived = {
      ...base,
      project: { ...base.project, identity: { title: "Provider Alpha", description: "from the provider", lifecycle: "archived" as const } },
    };
    const { context, dbPath } = await admittedScope("override", archived);
    retainProjectRow(dbPath, "active");

    const view = await openRemoteReadView(context);

    expect(view.projectRows.get(REMOTE_IDS.projectId)).toEqual({
      id: REMOTE_IDS.projectId,
      title: "Provider Alpha",
      description: "from the provider",
      lifecycle: "archived",
      revision: 1,
    });
    expect(remoteProjectListItem(view, REMOTE_IDS.projectId)?.project?.lifecycle).toBe("archived");
    expect(currentProjectIdentity(view, REMOTE_IDS.projectId)?.lifecycle).toBe("archived");
  });

  test("a stored observation without identity removes the retained row instead of serving it", async () => {
    const { context, dbPath } = await admittedScope("pre-fix");
    retainProjectRow(dbPath, "active");
    dropStoredIdentity(dbPath);

    const view = await openRemoteReadView(context);

    // The view carries the deletion, so every consumer sees absence...
    expect(view.projectRows.has(REMOTE_IDS.projectId)).toBe(false);
    expect(remoteProjectList(view).items.map((item) => item.projectId)).toEqual([REMOTE_IDS.projectId]);
    expect(remoteProjectList(view).items[0]?.project).toBeNull();
    expect(remoteProjectListItem(view, REMOTE_IDS.projectId)).toBeNull();
    // ...and the identity read asks for a new observation instead of reporting the row.
    expect(() => currentProjectIdentity(view, REMOTE_IDS.projectId)).toThrow(/\[remote\.unavailable\]/);
    expect(() => currentProjectIdentity(view, REMOTE_IDS.projectId)).toThrow(/Re-observe the scope/);
  });
});
