/** The real singleton remote read path admits and serves repository evidence. see packages/engine/src/domains/collaboration/collaboration-remote-read.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, test } from "bun:test";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import { bindRemoteAuthority, ingestRemoteObservation } from "./collaboration-remote.js";
import { openRemoteReadView, remoteIssuePage, remoteMilestones } from "./collaboration-remote-read.js";
import { completeSnapshot, createRemoteScope, positiveCheck, REMOTE_IDS, submission } from "../../remote-scope.fixture.js";
import type { StoreContext } from "../../kernel/contracts.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-remote-read-identity-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

async function admittedScope(name: string): Promise<{ context: StoreContext; dbPath: string; commit: string }> {
  const scope = createRemoteScope(ROOT, name);
  const commit = scope.publish();
  const context = scope.context();
  const location = resolveCollaborationLocation(context);
  await bindRemoteAuthority(context, scope.batch(commit));
  await ingestRemoteObservation(context, submission(commit, positiveCheck(), completeSnapshot(), 0));
  return { context, dbPath: location.dbPath, commit };
}

describe("remote read repository evidence", () => {
  test("a fresh cache serves repository issues and milestones without project rows", async () => {
    const { context } = await admittedScope("fresh");
    const view = await openRemoteReadView(context);
    expect(view.evidence.scope).toMatchObject({ provider: "linear", projectId: REMOTE_IDS.providerProjectId });
    expect(view.evidence.completeness).toBe("complete");
    expect("projectIds" in view).toBe(false);
    expect("projects" in view).toBe(false);
    expect(remoteIssuePage(view, {}).items.map((issue) => issue.issueRef)).toEqual([REMOTE_IDS.issueRef]);
    expect(remoteMilestones(view).milestones.map((milestone) => milestone.name)).toEqual(["First delivery"]);
  });

  test("an invalid stored snapshot refuses until a complete re-observation replaces it", async () => {
    const { context, dbPath, commit } = await admittedScope("pre-cutover");
    const db = new DatabaseSync(dbPath);
    try {
      db.prepare("update remote_observations set snapshot_json = '{}' where generation = 3").run();
    } finally {
      db.close();
    }
    await expect(openRemoteReadView(context)).rejects.toMatchObject({
      code: "collaboration.unreadable",
      message: expect.stringMatching(/predates the current snapshot contract[\s\S]*remote observe/),
    });
    await ingestRemoteObservation(context, submission(commit, positiveCheck(), completeSnapshot(), 1));
    expect((await openRemoteReadView(context)).evidence.completeness).toBe("complete");
  });
});
