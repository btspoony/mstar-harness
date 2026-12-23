import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import { initializeStore, type StoreContext } from "../../kernel/store-db.js";
import { ensureCollaborationAuthority } from "../../application/store-activation.js";
import {
  IssueError,
  assertIssueWriteSeat,
  issueWriteSeat,
  listIssuesLocal,
  showIssueLocal,
  type CaptureInput,
  type OccurrenceInput,
} from "./issue.js";
import {
  addMilestone,
  appendOccurrence,
  assignIssueMilestone,
  captureIssue,
  closeIssue,
  getIssue,
  linkIssue,
  reopenIssue,
  triageIssue,
} from "../../application/issue-use-cases.js";
import { batchIssues } from "../../application/issue-batch.js";

const root = mkdtempSync(join(tmpdir(), "issue-seat-"));
const context: StoreContext = { harnessDir: join(root, ".mstar") };
let milestoneId = "";
let homeSpy: { mockRestore(): void } | undefined;

function identity(seed: string) {
  return { sourceIdentity: `review/${seed}`, rootCauseKey: `root-${seed}`, acceptanceKey: `accept-${seed}` };
}

function capture(occurrenceKey: string, seed: string): CaptureInput {
  return {
    title: "Seat finding",
    kind: "bug",
    severity: "high",
    impact: "impact",
    acceptance: "acceptance",
    ...identity(seed),
    occurrenceKey,
    sourceKind: "test",
    location: "src/seat.ts",
    observedBehavior: "fails",
    evidence: ["repro"],
    discoveredAt: "2026-12-20T00:00:00Z",
  };
}

function occurrence(occurrenceKey: string, seed: string): OccurrenceInput {
  return {
    ...identity(seed),
    occurrenceKey,
    sourceKind: "test",
    location: "src/seat.ts",
    observedBehavior: "recurs",
    evidence: ["repro-2"],
    discoveredAt: "2026-12-20T00:01:00Z",
  };
}

function storeRevision(): number {
  const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    return (lane.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision;
  } finally {
    lane.close();
  }
}

beforeAll(async () => {
  const home = join(root, "user-home");
  mkdirSync(home, { recursive: true });
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => home);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  writeFileSync(
    join(root, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  mkdirSync(context.harnessDir, { recursive: true });
  const store = await initializeStore(context);
  store.close();
  await ensureCollaborationAuthority(context);
  const milestone = await addMilestone(
    context,
    { name: "Seat Milestone", effortSessions: null, ordinal: 0 },
    { operationId: "seat-milestone-1", expectedStoreRevision: storeRevision() },
  );
  milestoneId = milestone.milestoneId;
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

describe("issue write seat authorization", () => {
  test("assertIssueWriteSeat accepts pm, mgr, and orche including surrounding whitespace", () => {
    expect(() => assertIssueWriteSeat("pm")).not.toThrow();
    expect(() => assertIssueWriteSeat("mgr")).not.toThrow();
    expect(() => assertIssueWriteSeat("orche")).not.toThrow();
    expect(() => assertIssueWriteSeat("  mgr  ")).not.toThrow();
    expect(() => assertIssueWriteSeat("  pm  ")).not.toThrow();
    expect(() => assertIssueWriteSeat("  orche  ")).not.toThrow();
  });

  test("retired project-manager actor refuses with issue.scope-refused and --actor pm recovery", () => {
    let caught: unknown;
    try {
      assertIssueWriteSeat("project-manager");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(IssueError);
    const issueError = caught as IssueError;
    expect(issueError.code).toBe("issue.scope-refused");
    expect(issueError.message).toContain("project-manager");
    expect(issueError.message).toContain("retired");
    expect(issueError.message).toContain("--actor pm");
    expect(issueError.message).toContain("remain readable");
  });

  test("assertIssueWriteSeat refuses non-lead seats and blanks with issue.scope-refused", () => {
    for (const actor of ["fullstack-dev", "code-reviewer", "qc-specialist", "drt"]) {
      let caught: unknown;
      try {
        assertIssueWriteSeat(actor);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(IssueError);
      const issueError = caught as IssueError;
      expect(issueError.code).toBe("issue.scope-refused");
      expect(issueError.message).toContain("pm");
      expect(issueError.message).toContain("mgr");
      expect(issueError.message).toContain("orche");
    }

    for (const blank of ["", "   "]) {
      let caught: unknown;
      try {
        assertIssueWriteSeat(blank);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(IssueError);
      expect((caught as IssueError).code).toBe("issue.scope-refused");
    }
  });

  test("Layer 2 issueWriteSeat stays coordinator -> pm only and refuses orche", () => {
    expect(issueWriteSeat("coordinator")).toBe("pm");
    for (const role of ["mgr", "orche", "drt", "worker", ""]) {
      let caught: unknown;
      try {
        issueWriteSeat(role);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(IssueError);
      expect((caught as IssueError).code).toBe("issue.scope-refused");
    }
  });

  test("mgr actor executes all issue write verbs and records mgr as the actor", async () => {
    const captureInput = capture("seat-occ-1", "seat-1");
    const created = await captureIssue(context, captureInput, { actor: "mgr", operationId: "seat-capture-1" });
    expect(created.created).toBe(true);
    await expect(
      captureIssue(context, captureInput, { actor: "pm", operationId: "seat-capture-1" }),
    ).rejects.toMatchObject({ code: "store.operation-conflict" });

    const occInput = occurrence("seat-occ-2", "seat-1");
    const appended = await appendOccurrence(context, created.issueId, occInput, { actor: "mgr", operationId: "seat-occ-op-1" });
    expect(appended.revision).toBe(created.revision + 1);
    await expect(
      appendOccurrence(context, created.issueId, occInput, { actor: "pm", operationId: "seat-occ-op-1" }),
    ).rejects.toMatchObject({ code: "store.operation-conflict" });

    const linkPayload = { kind: "plan" as const, target: "plan-seat" };
    const linked = await linkIssue(context, created.issueId, linkPayload, {
      actor: "mgr",
      operationId: "seat-link-1",
      expectedRevision: appended.revision,
    });
    expect(linked.revision).toBe(appended.revision + 1);
    await expect(
      linkIssue(context, created.issueId, linkPayload, {
        actor: "pm",
        operationId: "seat-link-1",
        expectedRevision: appended.revision,
      }),
    ).rejects.toMatchObject({ code: "store.operation-conflict" });

    const triagePayload = { reason: "confirmed by mgr", severity: "critical" as const };
    const triaged = await triageIssue(context, created.issueId, triagePayload, {
      actor: "mgr",
      operationId: "seat-triage-1",
      expectedRevision: linked.revision,
    });
    expect(triaged.revision).toBe(linked.revision + 1);
    await expect(
      triageIssue(context, created.issueId, triagePayload, {
        actor: "pm",
        operationId: "seat-triage-1",
        expectedRevision: linked.revision,
      }),
    ).rejects.toMatchObject({ code: "store.operation-conflict" });

    const assignedRev = storeRevision();
    const assigned = await assignIssueMilestone(
      context,
      created.issueId,
      { milestoneId, reason: "planned by mgr" },
      {
        actor: "mgr",
        operationId: "seat-assign-1",
        expectedRevision: triaged.revision,
        expectedStoreRevision: assignedRev,
      },
    );
    expect(assigned.revision).toBe(triaged.revision + 1);
    await expect(
      assignIssueMilestone(
        context,
        created.issueId,
        { milestoneId, reason: "planned by mgr" },
        {
          actor: "pm",
          operationId: "seat-assign-1",
          expectedRevision: triaged.revision,
          expectedStoreRevision: assignedRev,
        },
      ),
    ).rejects.toMatchObject({ code: "store.operation-conflict" });

    const closed = await closeIssue(
      context,
      created.issueId,
      "obsolete",
      { reason: "removed", references: ["commit:deadbeef"] },
      { actor: "mgr", operationId: "seat-close-1", expectedRevision: assigned.revision },
    );
    expect(closed.revision).toBe(assigned.revision + 1);

    const reopened = await reopenIssue(
      context,
      created.issueId,
      { reason: "returned" },
      { actor: "mgr", operationId: "seat-reopen-1", expectedRevision: closed.revision },
    );
    expect(reopened.revision).toBe(closed.revision + 1);

    const detail = await getIssue(context, created.issueId);
    expect(detail.transitions.map((transition) => [transition.toDisposition, transition.actor])).toEqual([
      ["obsolete", "mgr"],
      ["open", "mgr"],
    ]);

    const batchReceipt = await batchIssues(
      context,
      {
        version: 1,
        operations: [
          { op: "add", capture: capture("seat-batch-occ-1", "seat-batch-1") },
        ],
      },
      { actor: "mgr", operationId: "seat-batch-1" },
    );
    expect(batchReceipt.actor).toBe("mgr");
    expect(batchReceipt.results).toHaveLength(1);
  });

  test("orche actor executes repository-scoped issue writes and records orche as the actor", async () => {
    const captureInput = capture("seat-orche-occ-1", "seat-orche-1");
    const created = await captureIssue(context, captureInput, { actor: "orche", operationId: "seat-orche-capture-1" });
    expect(created.created).toBe(true);
    const closed = await closeIssue(
      context,
      created.issueId,
      "obsolete",
      { reason: "removed", references: ["commit:deadbeef"] },
      { actor: "orche", operationId: "seat-orche-close-1", expectedRevision: created.revision },
    );
    expect(closed.revision).toBe(created.revision + 1);
    const detail = await getIssue(context, created.issueId);
    expect(detail.transitions.map((transition) => [transition.toDisposition, transition.actor])).toEqual([
      ["obsolete", "orche"],
    ]);

    const batchReceipt = await batchIssues(
      context,
      {
        version: 1,
        operations: [
          { op: "add", capture: capture("seat-orche-batch-occ-1", "seat-orche-batch-1") },
        ],
      },
      { actor: "orche", operationId: "seat-orche-batch-1" },
    );
    expect(batchReceipt.actor).toBe("orche");
    expect(batchReceipt.results).toHaveLength(1);
  });

  test("historical SQLite actor=project-manager rows stay readable and retired writes refuse", async () => {
    const occurrenceKey = "seat-history-occ";
    const created = await captureIssue(context, capture(occurrenceKey, "seat-history"), {
      actor: "pm",
      operationId: "seat-history-capture",
    });

    const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      lane
        .prepare(
          "insert into issue_transitions(issue_id, from_disposition, to_disposition, actor, occurred_at, recorded_at, reason, evidence_json, imported, issue_revision) values (?, 'open', 'open', 'project-manager', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'historical fixture', '{}', 0, ?)",
        )
        .run(created.issueId, created.revision);
    } finally {
      lane.close();
    }

    const page = await listIssuesLocal(context, {});
    expect(page.items.map((item) => item.id)).toContain(created.issueId);
    const shown = await showIssueLocal(context, created.issueId);
    if (!("transitions" in shown)) throw new Error("expected local issue detail");
    expect(shown.transitions[0]?.actor).toBe("project-manager");

    await expect(
      captureIssue(context, capture("seat-retired-write", "seat-retired"), {
        actor: "project-manager",
        operationId: "seat-retired-capture",
      }),
    ).rejects.toMatchObject({
      code: "issue.scope-refused",
      message: expect.stringContaining("--actor pm"),
    });
  });
});
