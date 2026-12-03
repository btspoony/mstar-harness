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
  remoteMilestoneNames,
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

const MILESTONE = {
  milestoneId: "milestone-1",
  name: "First delivery",
  effortSessions: 3,
  status: "active" as const,
  ordinal: 0,
  revision: 1,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-03T00:00:00Z",
};

function evidence(projectId: string, options: { milestones?: Array<typeof MILESTONE>; completeness?: "complete" | "partial" } = {}): RemoteProjectEvidence {
  const completeness = options.completeness ?? "complete";
  const snapshot = {
    asOf: "2026-12-03T10:00:00Z",
    coverage: completeness === "complete" ? { kind: "complete" as const } : { kind: "partial" as const, stream: "issues", nextCursor: null, code: "remote.observation.partial" },
    project: { projectId, head: null, binding: SCOPE, milestones: options.milestones ?? [] },
    issues: [],
  } as unknown as RemoteSnapshot;
  return {
    projectId,
    scope: SCOPE,
    journalIssueId: "44444444-4444-4444-8444-444444444444",
    revision: 3,
    asOf: "2026-12-03T10:00:00Z",
    completeness,
    code: completeness === "complete" ? null : "remote.observation.partial",
    freshness: "fresh",
    asOfFresh: true,
    snapshot,
  };
}

/** One selected project's cache lane; `projectRows` empty means the lane holds no such row (or no table). */
function view(
  projectRows: ReadonlyMap<string, RemoteProjectIdentity>,
  evidenceRows: RemoteProjectEvidence[] = [evidence(PROJECT)],
): RemoteReadView {
  return {
    repoKey: "repo-key",
    storeId: "store-id",
    epoch: 1,
    selectorCommit: "a".repeat(40),
    generation: 2,
    phase: "active",
    projectIds: evidenceRows.map((row) => row.projectId),
    projects: new Map(evidenceRows.map((row) => [row.projectId, row])),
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

  test("admitted milestones are still named when the lane holds no project row", () => {
    const read = view(new Map(), [evidence(PROJECT, { milestones: [MILESTONE] })]);

    expect(remoteMilestoneNames(read)).toEqual({ milestones: [{ projectId: PROJECT, name: "First delivery" }] });
    // The identity stays absent: evidence proves milestones, never a project row.
    expect(remoteProjectListItem(read, PROJECT)).toBeNull();
    expect(remoteProjectIdentities(read, [PROJECT])).toEqual([]);
  });

  test("an archived project row keeps its identity while its milestones are named", () => {
    const read = view(new Map([[PROJECT, STORED]]), [evidence(PROJECT, { milestones: [MILESTONE] })]);

    expect(remoteMilestoneNames(read)).toEqual({ milestones: [{ projectId: PROJECT, name: "First delivery" }] });
    expect(remoteProjectListItem(read, PROJECT)?.project?.lifecycle).toBe("archived");
  });

  test("incomplete evidence refuses the milestone read instead of answering an empty list", () => {
    const read = view(new Map(), [evidence(PROJECT, { milestones: [MILESTONE], completeness: "partial" })]);

    expect(() => remoteMilestoneNames(read)).toThrow(/\[collaboration\.observation-incomplete\]/);
  });
});
