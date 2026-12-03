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
import { remoteObserveDocumentSchema } from "./remote-documents.js";
import {
  currentProjectIdentity,
  projectIdentitiesFromEvidence,
  remoteMilestoneNames,
  remoteProjectIdentities,
  remoteProjectListItem,
  remoteProjectList,
  type RemoteProjectEvidence,
  type RemoteProjectIdentity,
  type RemoteReadView,
} from "./collaboration-remote-read.js";
import type { RemoteProjectIdentityRecord, RemoteSnapshot } from "./collaboration-remote.js";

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

const IDENTITY: RemoteProjectIdentityRecord = { title: "Alpha delivery", description: "the alpha project", lifecycle: "active" };

/** One marked open issue, enough for the project roll-up count. */
function openIssue(projectId: string, issueId: string): Record<string, unknown> {
  return {
    identity: { ...SCOPE, issueId },
    nativeTitle: "Native title",
    nativeStatus: "Todo",
    providerUpdatedAt: "2026-12-03T09:00:00Z",
    mstar: {
      issueRef: `mstar:issue:${issueId}`,
      head: [],
      fields: { disposition: "open" },
      occurrences: [],
      transitions: [],
      relations: [],
      provenance: [],
      projectMoves: [],
    },
  };
}

function evidence(
  projectId: string,
  options: {
    milestones?: Array<typeof MILESTONE>;
    completeness?: "complete" | "partial";
    freshness?: "fresh" | "expired";
    identity?: typeof IDENTITY | null;
    issues?: Record<string, unknown>[];
  } = {},
): RemoteProjectEvidence {
  const completeness = options.completeness ?? "complete";
  const snapshot = {
    asOf: "2026-12-03T10:00:00Z",
    coverage: completeness === "complete" ? { kind: "complete" as const } : { kind: "partial" as const, stream: "issues", nextCursor: null, code: "remote.observation.partial" },
    project: {
      projectId,
      ...(options.identity === null ? {} : { identity: options.identity ?? IDENTITY }),
      head: null,
      binding: SCOPE,
      milestones: options.milestones ?? [],
    },
    issues: options.issues ?? [],
  } as unknown as RemoteSnapshot;
  return {
    projectId,
    scope: SCOPE,
    journalIssueId: "44444444-4444-4444-8444-444444444444",
    revision: 3,
    asOf: "2026-12-03T10:00:00Z",
    completeness,
    code: completeness === "complete" ? null : "remote.observation.partial",
    freshness: options.freshness ?? "fresh",
    asOfFresh: (options.freshness ?? "fresh") === "fresh",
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
        projectId: PROJECT,
        project: { id: PROJECT, title: "Alpha delivery", description: "the alpha project", lifecycle: "archived" },
        openIssues: 0,
      },
    ]);
  });

  test("a lane without a project row answers absence, never a synthesized active project", () => {
    const read = view(new Map());

    expect(remoteProjectIdentities(read, [PROJECT])).toEqual([]);
    expect(remoteProjectListItem(read, PROJECT)).toBeNull();
    expect(remoteProjectList(read).items).toEqual([{ projectId: PROJECT, project: null, openIssues: 0 }]);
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

  test("an observation carries the provider identity a fresh cache rebuilds from", () => {
    const submission = {
      version: 1 as const,
      selectorCommit: "a".repeat(40),
      generation: 2,
      check: {
        projectId: PROJECT,
        scope: SCOPE,
        journalIssueId: "44444444-4444-4444-8444-444444444444",
        checkedAt: "2026-12-03T10:00:00Z",
        outcome: { kind: "unavailable" as const },
      },
      expectRevision: 0,
      snapshot: {
        asOf: "2026-12-03T10:00:00Z",
        coverage: { kind: "complete" as const },
        project: { projectId: PROJECT, identity: { ...IDENTITY, lifecycle: "archived" }, head: null, binding: SCOPE, milestones: [MILESTONE] },
        issues: [],
      },
    };

    const parsed = remoteObserveDocumentSchema.parse(submission);
    expect(parsed.snapshot?.project.identity).toEqual({ ...IDENTITY, lifecycle: "archived" });

    // The identity is evidence, so the read derives it when the lane holds no row.
    const derived = projectIdentitiesFromEvidence(new Map([[PROJECT, evidence(PROJECT, { identity: { ...IDENTITY, lifecycle: "archived" } })]]));
    expect(derived.get(PROJECT)).toEqual({
      id: PROJECT,
      title: "Alpha delivery",
      description: "the alpha project",
      lifecycle: "archived",
      revision: 3,
    });

    // A project-replace journal subject still carries milestones only: identity is provider-native.
    expect("identity" in parsed.snapshot!.project).toBe(true);
    expect(() => remoteObserveDocumentSchema.parse({ ...submission, snapshot: { ...submission.snapshot, project: { ...submission.snapshot.project, identity: undefined } } })).toThrow();
  });

  test("two identity-less projects stay distinguishable by id and count", () => {
    const beta = "p-beta";
    const read: RemoteReadView = {
      ...view(new Map(), [
        evidence(PROJECT, { issues: [openIssue(PROJECT, "55555555-5555-4555-8555-555555555555")] }),
        evidence(beta, { issues: [] }),
      ]),
    };

    expect(remoteProjectList(read).items).toEqual([
      { projectId: PROJECT, project: null, openIssues: 1 },
      { projectId: beta, project: null, openIssues: 0 },
    ]);
  });

  test("a newer provider observation overrides a conflicting retained row", () => {
    const retainedActive: RemoteProjectIdentity = {
      id: PROJECT,
      title: "Alpha delivery",
      description: "the alpha project",
      lifecycle: "active",
      revision: 4,
    };
    const read = view(new Map([[PROJECT, retainedActive]]), [evidence(PROJECT, { identity: { ...IDENTITY, lifecycle: "archived" } })]);

    // The merge the read path performs: the current observation wins, archived included.
    expect(projectIdentitiesFromEvidence(read.projects, read.projectRows).get(PROJECT)?.lifecycle).toBe("archived");
    expect(currentProjectIdentity(read, PROJECT)?.lifecycle).toBe("archived");
    // A retained row proves an identity only where no current observation contradicts it.
    expect(projectIdentitiesFromEvidence(new Map(), new Map([[PROJECT, retainedActive]])).get(PROJECT)?.lifecycle).toBe("active");
  });

  test("an expired observation propagates its gap instead of proving a current identity", () => {
    const retained: RemoteProjectIdentity = { id: PROJECT, title: "Alpha delivery", description: null, lifecycle: "active", revision: 4 };
    const read = view(new Map([[PROJECT, retained]]), [evidence(PROJECT, { freshness: "expired" })]);

    expect(() => currentProjectIdentity(read, PROJECT)).toThrow(/\[collaboration\.observation-stale\]/);
    // The expired snapshot's identity is never applied over the retained row.
    expect(projectIdentitiesFromEvidence(read.projects, read.projectRows).get(PROJECT)).toEqual(retained);
  });

  test("partial evidence propagates its gap instead of proving a current identity", () => {
    const read = view(new Map(), [evidence(PROJECT, { completeness: "partial" })]);

    expect(() => currentProjectIdentity(read, PROJECT)).toThrow(/\[collaboration\.observation-incomplete\]/);
    expect(projectIdentitiesFromEvidence(read.projects)).toEqual(new Map());
  });

  test("a complete observation admitted before identity existed discloses absence, not the retained row", () => {
    const retained: RemoteProjectIdentity = { id: PROJECT, title: "Alpha delivery", description: null, lifecycle: "active", revision: 4 };
    const loaded = view(new Map([[PROJECT, retained]]), [evidence(PROJECT, { identity: null, issues: [openIssue(PROJECT, "55555555-5555-4555-8555-555555555555")] })]);
    // The view the read path hands to its consumers: retained rows merged over by current evidence.
    const read: RemoteReadView = { ...loaded, projectRows: projectIdentitiesFromEvidence(loaded.projects, loaded.projectRows) };

    // The merge drops the retained row: a pre-fix snapshot proves scope, never identity.
    expect(projectIdentitiesFromEvidence(read.projects, read.projectRows).has(PROJECT)).toBe(false);
    // List read discloses absence while keeping the counted id.
    expect(remoteProjectList(read).items).toEqual([{ projectId: PROJECT, project: null, openIssues: 1 }]);
    // Single-project read answers absence too.
    expect(remoteProjectListItem(read, PROJECT)).toBeNull();
    // The identity read refuses with its own recovery instead of reporting a retained row.
    expect(() => currentProjectIdentity(read, PROJECT)).toThrow(/\[remote\.unavailable\]/);
    expect(() => currentProjectIdentity(read, PROJECT)).toThrow(/Re-observe the scope/);
  });
});
