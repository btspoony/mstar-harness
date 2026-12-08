/**
 * remote-read-identity.test.ts -- the real remote read path, not a hand-built view.
 *
 * The suite binds one fixture checkout to a published selector, admits a complete
 * observation into a fresh cache lane and then reads it back through
 * `openRemoteReadView`. It proves the two authority rules end to end:
 * a current provider identity overrides a retained local row, and a stored
 * observation that predates the snapshot contract refuses the read instead of
 * serving it as current until a re-observe replaces it.
 *
 * Run with `bun test packages/engine/src/domains/collaboration/remote-read-identity.test.ts`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, test } from "bun:test";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import { bindRemoteAuthority, ingestRemoteObservation } from "./collaboration-remote.js";
import {
  currentProjectIdentity,
  openRemoteReadView,
  remoteProjectListItem,
} from "./collaboration-remote-read.js";
import { initializeRemoteCacheStore } from "../../kernel/collaboration-store.js";
import { completeSnapshot, createRemoteScope, positiveCheck, REMOTE_IDS, submission } from "../../remote-scope.fixture.js";
import type { StoreContext } from "../../kernel/store-db.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-remote-read-identity-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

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

  test("a stored observation that predates the snapshot contract refuses the read until it is re-observed", async () => {
    const { context, dbPath, commit } = await admittedScope("pre-cutover");
    retainProjectRow(dbPath, "active");
    dropStoredIdentity(dbPath);

    await expect(openRemoteReadView(context)).rejects.toMatchObject({
      code: "collaboration.unreadable",
      message: expect.stringMatching(/predates the current snapshot contract[\s\S]*remote observe/),
    });

    await ingestRemoteObservation(context, submission(commit, positiveCheck(), completeSnapshot(), 1));
    const view = await openRemoteReadView(context);
    expect(currentProjectIdentity(view, REMOTE_IDS.projectId)).toMatchObject({
      id: REMOTE_IDS.projectId,
      title: "Fixture project",
      lifecycle: "active",
    });
  });
});
