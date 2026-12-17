/** Remote reads expose repository evidence and milestones, never local project identity. see packages/engine/src/domains/collaboration/collaboration-remote-read.ts */
import { describe, expect, test } from "bun:test";
import { remoteObserveDocumentSchema } from "./remote-documents.js";
import {
  remoteIssueFlow,
  remoteIssuePage,
  remoteIssueRead,
  remoteMilestoneNames,
  remoteMilestones,
  remoteResidualCounts,
  type RemoteEvidence,
  type RemoteReadView,
} from "./collaboration-remote-read.js";
import type { RemoteSnapshot } from "./collaboration-remote.js";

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
const MARKED = "66666666-6666-4666-8666-666666666666";
const NATIVE = "77777777-7777-4777-8777-777777777777";
const ISSUE_REF = `mstar:issue:${MARKED}`;

function snapshot(): RemoteSnapshot {
  return {
    asOf: new Date().toISOString(),
    coverage: { kind: "complete" },
    project: {
      head: null,
      binding: SCOPE,
      milestones: [MILESTONE],
    },
    issues: [
      {
        identity: { ...SCOPE, issueId: MARKED },
        nativeTitle: "Native title",
        nativeStatus: "Todo",
        providerUpdatedAt: "2026-12-03T09:00:00Z",
        mstar: {
          issueRef: ISSUE_REF,
          head: [],
          fields: {
            title: "Finding",
            kind: "bug",
            severity: "high",
            disposition: "open",
            impact: "impact",
            acceptance: "acceptance",
            owner: null,
            registeredAt: "2026-12-03T09:00:00Z",
            closedAt: null,
            closureNote: null,
            createdAt: "2026-12-03T09:00:00Z",
            updatedAt: "2026-12-03T09:00:00Z",
            revision: 1,
            milestoneId: MILESTONE.milestoneId,
          },
          occurrences: [],
          transitions: [],
          relations: [],
          provenance: [],
          projectMoves: [],
        },
      },
      {
        identity: { ...SCOPE, issueId: NATIVE },
        nativeTitle: "Native only",
        nativeStatus: "Todo",
        providerUpdatedAt: "2026-12-03T09:00:00Z",
        mstar: null,
      },
    ],
  };
}

function evidence(overrides: Partial<RemoteEvidence> = {}): RemoteEvidence {
  return {
    scope: SCOPE,
    journalIssueId: "44444444-4444-4444-8444-444444444444",
    revision: 3,
    asOf: new Date().toISOString(),
    completeness: "complete",
    code: null,
    freshness: "fresh",
    asOfFresh: true,
    snapshot: snapshot(),
    ...overrides,
  };
}

function view(entry = evidence()): RemoteReadView {
  return {
    repoKey: "repo-key",
    storeId: "store-id",
    epoch: 1,
    selectorCommit: "a".repeat(40),
    generation: 2,
    phase: "active",
    evidence: entry,
    revision: entry.revision,
  };
}

describe("remote repository evidence", () => {
  test("issue reads resolve provider UUIDs and refs without a local project", () => {
    const read = view();
    expect(remoteIssueRead(read, MARKED).kind).toBe("mstar");
    expect(remoteIssueRead(read, ISSUE_REF).kind).toBe("mstar");
    expect(remoteIssueRead(read, NATIVE).kind).toBe("native");
    expect(() => remoteIssueRead(read, "I-000001")).toThrow(/\[issue\.scope-refused\]/);
  });

  test("pages, counts and flows use singleton evidence and no project fan-out", () => {
    const read = view();
    expect(remoteIssuePage(read, {}).items.map((issue) => issue.issueRef)).toEqual([ISSUE_REF]);
    expect(remoteIssuePage(read, {}).providerIssues?.map((issue) => issue.identity.issueId)).toEqual([NATIVE]);
    expect(remoteResidualCounts(read).open).toBe(1);
    expect(remoteIssueFlow(read).currentOpen).toBe(1);
    expect("projectId" in remoteIssuePage(read, {}).items[0]!).toBe(false);
  });

  test("milestones are repository scoped", () => {
    const read = view();
    expect(remoteMilestones(read).milestones.map((milestone) => milestone.name)).toEqual(["First delivery"]);
    expect(remoteMilestoneNames(read)).toEqual({ milestones: [{ name: "First delivery" }] });
    expect(() => remoteMilestones(read, "missing")).toThrow(/\[milestone\.not-found\]/);
  });

  test("partial, expired and unavailable evidence refuse required reads", () => {
    expect(() => remoteMilestones(view(evidence({ completeness: "partial", code: "gap" }))))
      .toThrow(/\[collaboration\.observation-incomplete\]/);
    expect(() => remoteMilestones(view(evidence({ freshness: "expired" }))))
      .toThrow(/\[collaboration\.observation-stale\]/);
    expect(() => remoteMilestones(view(evidence({ snapshot: null, completeness: "unavailable" }))))
      .toThrow(/\[remote\.unavailable\]/);
  });

  test("observation input accepts exactly one check and no local project ids", () => {
    const check = {
      scope: SCOPE,
      journalIssueId: "44444444-4444-4444-8444-444444444444",
      checkedAt: "2026-12-03T10:00:00Z",
      outcome: { kind: "unavailable" as const },
    };
    const base = {
      version: 1 as const,
      selectorCommit: "a".repeat(40),
      generation: 2,
      check,
      expectRevision: 0,
      snapshot: {
        asOf: "2026-12-03T10:00:00Z",
        coverage: { kind: "complete" as const },
        project: { head: null, binding: SCOPE, milestones: [MILESTONE] },
        issues: [],
      },
    };
    expect(remoteObserveDocumentSchema.safeParse(base).success).toBe(true);
    expect(remoteObserveDocumentSchema.safeParse({ ...base, check: { ...check, projectId: "p-alpha" } }).success).toBe(false);
    expect(remoteObserveDocumentSchema.safeParse({
      ...base,
      snapshot: { ...base.snapshot, project: { ...base.snapshot.project, projectId: "p-alpha" } },
    }).success).toBe(false);
  });
});
