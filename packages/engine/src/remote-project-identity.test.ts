/**
 * remote-project-identity.test.ts -- proof that a remote read never invents a
 * project identity.
 *
 * A remote selection proves which projects are IN SCOPE; only a collaboration
 * `projects` row (this checkout's cache lane) says what a project is and whether
 * it is archived. The suite drives the read boundary directly with view
 * fixtures, so a lane without the table (empty row map) and a lane without the
 * row are the same contract: no identity.
 *
 * Run with `bun test packages/engine/src/remote-project-identity.test.ts`.
 */
import { describe, expect, test } from "bun:test";
import {
  remoteProjectIdentities,
  remoteProjectListItem,
  remoteProjectList,
  type RemoteProjectEvidence,
  type RemoteProjectIdentity,
  type RemoteReadView,
} from "./collaboration-remote-read.js";
import type { RemoteSnapshot } from "./collaboration-remote.js";

const PROJECT = "p-alpha";
const SCOPE = {
  provider: "linear" as const,
  workspaceId: "11111111-1111-4111-8111-111111111111",
  teamId: "22222222-2222-4222-8222-222222222222",
  projectId: "33333333-3333-4333-8333-333333333333",
};

function evidence(projectId: string): RemoteProjectEvidence {
  const snapshot = {
    asOf: "2026-12-03T10:00:00Z",
    coverage: { kind: "complete" as const },
    project: { projectId, head: null, binding: SCOPE, milestones: [] },
    issues: [],
  } as unknown as RemoteSnapshot;
  return {
    projectId,
    scope: SCOPE,
    journalIssueId: "44444444-4444-4444-8444-444444444444",
    revision: 3,
    asOf: "2026-12-03T10:00:00Z",
    completeness: "complete",
    code: null,
    freshness: "fresh",
    asOfFresh: true,
    snapshot,
  };
}

/** One selected project's cache lane; `projectRows` empty means the lane holds no such row (or no table). */
function view(projectRows: ReadonlyMap<string, RemoteProjectIdentity>): RemoteReadView {
  return {
    repoKey: "repo-key",
    storeId: "store-id",
    epoch: 1,
    selectorCommit: "a".repeat(40),
    generation: 2,
    phase: "active",
    projectIds: [PROJECT],
    projects: new Map([[PROJECT, evidence(PROJECT)]]),
    projectRows,
    revision: 3,
  };
}

const STORED: RemoteProjectIdentity = {
  id: PROJECT,
  title: "Alpha delivery",
  description: "the alpha project",
  lifecycle: "archived",
  revision: 7,
};

describe("remote project identity", () => {
  test("a stored project row supplies the identity and keeps its archived lifecycle", () => {
    const read = view(new Map([[PROJECT, STORED]]));

    expect(remoteProjectIdentities(read, [PROJECT])).toEqual([STORED]);
    expect(remoteProjectListItem(read, PROJECT)?.project).toEqual({
      id: PROJECT,
      title: "Alpha delivery",
      description: "the alpha project",
      lifecycle: "archived",
    });
    expect(remoteProjectList(read).items).toEqual([
      {
        project: { id: PROJECT, title: "Alpha delivery", description: "the alpha project", lifecycle: "archived" },
        openIssues: 0,
      },
    ]);
  });

  test("a lane without a project row answers absence, never a synthesized active project", () => {
    const read = view(new Map());

    expect(remoteProjectIdentities(read, [PROJECT])).toEqual([]);
    expect(remoteProjectListItem(read, PROJECT)).toBeNull();
    expect(remoteProjectList(read).items).toEqual([{ project: null, openIssues: 0 }]);
  });

  test("a selected id outside the selection is a scope error, not an absence", () => {
    const read = view(new Map());

    expect(() => remoteProjectListItem(read, "p-other")).toThrow(/\[remote\.scope-mismatch\]/);
    expect(remoteProjectIdentities(read, ["p-other"])).toEqual([]);
  });
});
