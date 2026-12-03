/**
 * Workflows, iterations and projects: the list/detail state machines and the
 * fact sets of IA §8.2.
 *
 * Each module's negative half is asserted here: no leases, no adoption rows, no
 * join badges, no counters. Those members either stay on the DTOs and are
 * carried-but-never-drawn, or no longer exist; a transform that surfaced them
 * would let a screen render what the owner removed.
 */
import { describe, expect, test } from "bun:test";
import type { IterationDTO, IterationListDTO, MilestoneRead, ProjectListDTO, WorkflowDTO, WorkflowListDTO } from "@mstar-harness/engine";

import { branchAnchors, workflowDetailModel, workflowListModel, workflowRow } from "./workflows.ts";
import { iterationDetailModel, iterationListModel, iterationRow } from "./iterations.ts";
import { milestonesArm, projectIdentity, projectListModel, projectRow } from "./projects.ts";

const projection = (generation: number | null) => ({
  generation,
  freshness: "current" as const,
  builtAt: "2026-10-25T05:00:00.000Z",
  checkedAt: "2026-10-25T05:01:00.000Z",
  diagnostics: [],
});

const document = (over: Partial<NonNullable<WorkflowDTO["document"]>> = {}): NonNullable<WorkflowDTO["document"]> => ({
  path: "plans/p.md",
  commit: "0123456789abcdef",
  sha256: "f".repeat(64),
  title: "A plan",
  documentKind: "plan",
  ...over,
});

const workflow = (over: Partial<WorkflowDTO> = {}): WorkflowDTO => ({
  id: "w",
  type: "plan",
  status: "running",
  phase: "phase-2-execute",
  startedAt: "2026-10-25T01:00:00.000Z",
  endedAt: null,
  updatedAt: "2026-10-25T05:00:00.000Z",
  branch: { base: "main", source: "w", integration: "w", target: "main" },
  activeRegistration: true,
  document: document({ path: "workflows/w.md", title: "Workflow document" }),
  plans: [
    {
      workflowId: "w",
      planId: "p1",
      status: "Done",
      progress: null,
      phase: "close",
      doneAt: "2026-10-19T00:00:00.000Z",
      inputPinCommit: "abc123",
      document: document({ title: "Plan one" }),
      leases: [
        {
          workflowId: "w",
          planId: "p1",
          kind: "execution",
          holder: "frontend-dev",
          worktreePath: "/tmp/wt",
          expiresAt: "2026-10-25T12:00:00.000Z",
        },
      ],
      badges: [],
    },
    {
      workflowId: "w",
      planId: "p2",
      status: "InProgress",
      progress: "wiring",
      phase: "implement",
      doneAt: null,
      inputPinCommit: null,
      document: null,
      leases: [],
      badges: [],
    },
  ],
  badges: [],
  ...over,
});

const iteration = (over: Partial<IterationDTO> = {}): IterationDTO => ({
  iterationId: "iter-1",
  document: document({ path: "iterations/iter-1/delivery-compass.md", title: "An iteration", documentKind: "compass" }),
  compass: {
    iterationId: "iter-1",
    summary: "the summary",
    milestones: ["m-1"],
    startedAt: "2026-10-25T01:10:00.000Z",
    endedAt: null,
    status: "locked",
  },
  workflow: { id: "w", status: "running", phase: "phase-2-execute", activeRegistration: true },
  plans: [
    {
      planId: "p1",
      document: document({ title: "Plan one" }),
      execution: { workflowId: "w", status: "Done", progress: null, phase: "close", doneAt: "2026-10-19T00:00:00.000Z" },
      inputPinCommit: "abc123",
      badges: [],
    },
    { planId: "p2", document: null, execution: null, inputPinCommit: null, badges: [] },
  ],
  badges: [],
  gateStep: 3,
  ...over,
}) as IterationDTO;

describe("workflows", () => {
  test("a list row carries the §8.2 facts, including the plan tally", () => {
    const row = workflowRow(workflow());
    expect(row.id).toBe("w");
    expect(row.type).toBe("plan");
    expect(row.status).toBe("running");
    expect(row.phase).toBe("phase-2-execute");
    expect(row.plansDone).toBe(1);
    expect(row.plansTotal).toBe(2);
    expect(row.startedAt).toBe("2026-10-25 01:00");
  });

  test("NEGATIVE: leases, adoption rows and join badges are not surfaced", () => {
    const row = workflowRow(workflow());
    for (const removed of ["leases", "terminalUnregistered", "terminalAdoptions", "plans", "badges"]) {
      expect(Object.keys(row)).not.toContain(removed);
    }
    // The one badge that exists is the reason a state is unavailable, not a chip.
    expect(row.executionUnavailableReason).toBeNull();
    expect(workflowRow(workflow({ badges: ["execution-unavailable"] })).executionUnavailableReason).not.toBeNull();
  });

  test("the four branch anchors survive", () => {
    expect(branchAnchors(workflow().branch)).toEqual({
      base: "main",
      source: "w",
      integration: "w",
      target: "main",
    });
  });

  test("no valid projection is unavailable, never empty", () => {
    const model = workflowListModel({ data: { items: [], total: 0 } as WorkflowListDTO, projection: projection(null) });
    expect(model.rows.kind).toBe("unavailable");
  });

  test("an idle store is empty", () => {
    const model = workflowListModel({ data: { items: [], total: 0 } as WorkflowListDTO, projection: projection(3) });
    expect(model.rows).toEqual({ kind: "empty" });
  });

  test("the detail plan table carries status, progress and the done date", () => {
    const model = workflowDetailModel({ data: workflow(), projection: projection(3) });
    if (model.kind !== "populated") throw new Error("expected the detail");
    expect(model.value.plans).toHaveLength(2);
    expect(model.value.plans[0]).toMatchObject({ planId: "p1", title: "Plan one", status: "Done" });
    expect(model.value.plans[1]).toMatchObject({ planId: "p2", title: null, status: "InProgress", progress: "wiring" });
    // `pin` is carried now: the prototype's plan table has a Pin column, read from the
    // DTO's `inputPinCommit`. Leases stay on the workflow, not on a plan row, and the
    // join badges stay out.
    for (const removed of ["leases", "badges"]) {
      expect(Object.keys(model.value.plans[0] ?? {})).not.toContain(removed);
    }
    expect(model.value.plans[0] ?? {}).toHaveProperty("pin");
    expect(model.value.plans[0]?.pin).toBe("abc123");
  });

  test("a null record is absent, and a failed read is unavailable", () => {
    // The package-wide ruling: `null` cannot also mean "could not read".
    expect(workflowDetailModel({ data: null, projection: projection(3) }).kind).toBe("absent");
    expect(workflowDetailModel({ data: null, projection: projection(null) }).kind).toBe("unavailable");
  });
});

describe("iterations", () => {
  test("a list row carries compass status, the proven step and the plan tally", () => {
    const row = iterationRow(iteration());
    expect(row.iterationId).toBe("iter-1");
    expect(row.compassStatus).toBe("locked");
    expect(row.gateStep).toBe(3);
    expect(row.gatePosition).toEqual({ step: 3, of: 5 });
    expect(row.plansDone).toBe(1);
    expect(row.plansTotal).toBe(2);
  });

  test("NEGATIVE: no document inventory, no project membership and no compass milestone list", () => {
    const row = iterationRow(iteration());
    for (const removed of ["documents", "projects", "lifecycle", "milestones", "revision", "counters"]) {
      expect(Object.keys(row)).not.toContain(removed);
    }
    // The compass document's own title is the row's title.
    expect(row.title).toBe("An iteration");
  });

  test("a store with no iterations is empty", () => {
    const data: IterationListDTO = { items: [], total: 0 };
    const empty = iterationListModel({ data, projection: projection(3) });
    expect(empty.rows).toEqual({ kind: "empty" });
  });

  test("the detail marks exactly one of the five steps", () => {
    const model = iterationDetailModel({ data: iteration(), projection: projection(3) });
    if (model.kind !== "populated") throw new Error("expected the detail");
    expect(model.value.steps.filter((step) => step.position === "current")).toHaveLength(1);
    expect(model.value.steps[2]?.position).toBe("current");
    // Step 5 is never current: the store proves no merge.
    expect(model.value.steps[4]?.position).toBe("ahead");
  });

  test("the detail carries the linked workflow and the plan rows", () => {
    const model = iterationDetailModel({ data: iteration(), projection: projection(3) });
    if (model.kind !== "populated") throw new Error("expected the detail");
    expect(model.value.workflowId).toBe("w");
    expect(model.value.summary).toBe("the summary");
    expect(model.value.plans.map((plan) => plan.planId)).toEqual(["p1", "p2"]);
    // A plan with no execution row is `not started`, not an error.
    expect(model.value.plans[1]?.status).toBeNull();
  });

  test("an iteration that records no compass is absent", () => {
    expect(iterationDetailModel({ data: null, projection: projection(3) }).kind).toBe("absent");
  });
});

describe("projects", () => {
  const listItem = (id: string, openIssues: number, description: string | null): ProjectListDTO["items"][number] => ({
    projectId: id,
    project: { id, title: id, lifecycle: "active", description },
    openIssues,
  });

  test("a list row carries id, title, description, lifecycle and the open count", () => {
    const row = projectRow(listItem("engine", 14, "Store, projection and gates"));
    expect(row).toEqual({
      projectId: "engine",
      title: "engine",
      description: "Store, projection and gates",
      lifecycle: "active",
      lifecycleTone: "neutral",
      openIssues: 14,
      openIssuesText: "14 open issues",
    });
  });

  test("the count is singular-aware", () => {
    expect(projectRow(listItem("_default", 1, null)).openIssuesText).toBe("1 open issue");
  });

  test("an issue-only project has a count but no claimed project lifecycle", () => {
    const row = projectRow({ projectId: "default", project: null, openIssues: 2 });
    expect(row.projectId).toBe("default");
    expect(row.title).toBe("default");
    expect(row.openIssues).toBe(2);
    expect(row.lifecycle).toBe("");
    expect(row.lifecycleTone).toBe("neutral");
  });

  test("the identity block carries exactly the list row's facts", () => {
    const identity = projectIdentity(projectRow(listItem("engine", 14, null)));
    expect(identity).toEqual({
      projectId: "engine",
      title: "engine",
      description: null,
      lifecycle: "active",
      lifecycleTone: "neutral",
    });
    // see packages/ui/src/view-model/lists.test.ts - // The source hash and the churn metadata stay out — the screen has no place for them.
    expect(Object.keys(identity)).not.toContain("sourceHash");
    expect(Object.keys(identity)).not.toContain("revision");
  });

  test("the list resolves empty vs unavailable distinctly", () => {
    const data = { items: [], total: 0 } as ProjectListDTO;
    expect(projectListModel({ data, projection: projection(3) }).rows).toEqual({ kind: "empty" });
    // Projects are store-backed: no published generation is not a failure.
    expect(projectListModel({ data, projection: projection(null) }).rows).toEqual({ kind: "empty" });
  });

  test("an empty milestone rollup is the empty arm, not an absence", () => {
    const read: MilestoneRead = { projectId: "om", milestones: [], issues: [], unassignedIssues: 0 };
    expect(milestonesArm({ state: "read", data: read })).toEqual({ kind: "empty" });
  });

  test("a rollup carrying milestone work is populated", () => {
    const read: MilestoneRead = {
      projectId: "engine",
      milestones: [
        {
          milestoneId: "m-1",
          projectId: "engine",
          name: "First",
          effortSessions: null,
          status: "planned",
          ordinal: 0,
          revision: 1,
          createdAt: "2026-10-01T00:00:00.000Z",
          updatedAt: "2026-10-01T00:00:00.000Z",
          totalIssues: 0,
          openIssues: 0,
          resolvedIssues: 0,
          otherRetiredIssues: 0,
        },
      ],
      issues: [],
      unassignedIssues: 0,
    };
    expect(milestonesArm({ state: "read", data: read }).kind).toBe("populated");
  });
});
