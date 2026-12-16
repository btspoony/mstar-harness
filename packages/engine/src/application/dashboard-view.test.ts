/**
 * Dashboard view layer -- the generic request half of the dashboard read
 * transport (view -> validated filters -> one `withStoreRead` envelope).
 *
 * This suite pins the refusals the CLI transport asserted before the layer
 * moved here, so a second transport (the dsh panel) inherits exactly one
 * validation implementation. Every case runs the layer against the real store
 * boundary; nothing is mocked.
 */
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { MAX_DASHBOARD_SEARCH_LENGTH, dashboardFailure, dashboardFilters, readDashboardView } from "./dashboard-view.js";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  readExecutionPlan,
  readExecutionState,
} from "../domains/workflow/execution-store.js";
import { progressExecutionPlan } from "./execution-coordination.js";
import { captureIssue, getIssue, ISSUE_DISPOSITIONS, ISSUE_KINDS, ISSUE_SEVERITIES } from "./issue-use-cases.js";
import { addMilestone } from "./issue-use-cases.js";
import { registerProject as registerProjectIdentity } from "../domains/collaboration/project.js";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { initializeCollaborationStore, readCollaborationAuthority, writeCollaborationBinding } from "../kernel/collaboration-store.js";
import { bindRemoteAuthority, ingestRemoteObservation } from "../domains/collaboration/collaboration-remote.js";
import { completeSnapshot, createRemoteScope, positiveCheck, REMOTE_IDS, submission } from "../remote-scope.fixture.js";
import { initializeStore, openStore } from "../kernel/store-db.js";
import { resolvePlanDir } from "../kernel/path.js";
import { listDocuments } from "../kernel/documents.js";
import { refreshProjections } from "./projection.js";
import { queryDashboard, withStoreRead } from "./store-read.js";
import type { IssueDetail, IssuePage } from "./issue-use-cases.js";
import type { MilestoneRead } from "./issue-use-cases.js";
import type { StoreContext } from "../kernel/store-db.js";
import type {
  DashboardView,
  DashboardViewData,
  IterationDTO,
  IterationGateStep,
  IterationListDTO,
  OverviewDTO,
  OverviewMember,
  ReadEnvelope,
  RuntimeDTO,
  WorkflowListDTO,
} from "./store-read.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-dashboard-view-"));
const TEST_HOME = join(ROOT, "home");
mkdirSync(TEST_HOME, { recursive: true });
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => TEST_HOME);
});
const RECORDED_AT = "2026-10-22T00:00:00.000Z";

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

async function workspace(name: string): Promise<StoreContext> {
  const dir = mkdtempSync(join(ROOT, name));
  execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${name.replace(/[^a-z0-9._-]/gi, "-")}.git`], {
    cwd: dir,
    stdio: ["ignore", "ignore", "ignore"],
  });
  execFileSync(
    "git",
    ["config", `url.${dir}.insteadOf`, `https://github.com/acme/${name.replace(/[^a-z0-9._-]/gi, "-")}.git`],
    { cwd: dir, stdio: ["ignore", "ignore", "ignore"] },
  );
  writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n");
  const harness = join(dir, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context: StoreContext = { harnessDir: harness };
  const handle = await initializeStore(context);
  handle.close();
  await initializeCollaborationStore(resolveCollaborationLocation(context));
  activateCollaboration(context);
  return context;
}

function activateCollaboration(context: StoreContext): void {
  const location = resolveCollaborationLocation(context);
  const lane = new DatabaseSync(location.dbPath);
  let storeId = "";
  let epoch = 0;
  try {
    lane
      .prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1")
      .run(new Date().toISOString());
    const row = lane.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    if (typeof row?.store_id === "string") storeId = row.store_id;
    if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
  } finally {
    lane.close();
  }
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
}

describe("dashboardFilters refusals", () => {
  test("refuses an unknown view", () => {
    expect(() => dashboardFilters("not-a-view" as DashboardView)).toThrow(/unknown dashboard view "not-a-view"/);
  });

  test("refuses an unsupported query field per view", () => {
    expect(() => dashboardFilters("projects", { limit: "2" })).toThrow(/"limit" is not a supported projects query parameter/);
    expect(() => dashboardFilters("projects", { project: "proj-a" })).toThrow(
      /"project" is not a supported projects query parameter/,
    );
  });

  test("refuses a limit outside 1-200 and a non-numeric limit", () => {
    expect(() => dashboardFilters("issues", { limit: "201" })).toThrow(/limit must be an integer between 1 and 200/);
    expect(() => dashboardFilters("issues", { limit: "0" })).toThrow(/limit must be an integer between 1 and 200/);
    expect(() => dashboardFilters("issues", { limit: "1.5" })).toThrow(/limit must be a nonnegative integer/);
    expect(() => dashboardFilters("issues", { offset: "-1" })).toThrow(/offset must be a nonnegative integer/);
  });

  test("accepts a search of exactly the maximum length and refuses one character more", () => {
    expect(MAX_DASHBOARD_SEARCH_LENGTH).toBe(200);
    expect(dashboardFilters("issues", { q: "x".repeat(MAX_DASHBOARD_SEARCH_LENGTH) })).toEqual({
      issue: { query: "x".repeat(MAX_DASHBOARD_SEARCH_LENGTH) },
    });
    expect(() => dashboardFilters("issues", { q: "x".repeat(MAX_DASHBOARD_SEARCH_LENGTH + 1) })).toThrow(
      /q must be at most 200 characters/,
    );
  });

  test("refuses an id that could not be a row id", () => {
    for (const unsafe of ["", ".", "..", "/", "\\", "a/b", "a\\b", "a\u0000b"]) {
      expect(() => dashboardFilters("issue-detail", {}, unsafe)).toThrow(/id must be a single safe id/);
    }
    // An empty query value is "not supplied" (queryValue), not an unsafe id.
    for (const unsafe of [".", "..", "/", "\\", "a/b", "a\\b", "a\u0000b"]) {
      expect(() => dashboardFilters("issues", { project: unsafe })).toThrow(/project must be a single safe id/);
    }
  });

  test("refuses a detail view without an id", () => {
    for (const view of ["issue-detail", "workflow-detail", "iteration-detail"] as const) {
      expect(() => dashboardFilters(view)).toThrow(new RegExp(`the ${view} route requires an id`));
    }
  });

  test("accepts every declared disposition and refuses an invented one", () => {
    // The filter vocabulary IS the issue vocabulary: a host cannot offer a value
    // this refuses, and this cannot silently drop one the store accepts.
    for (const disposition of ISSUE_DISPOSITIONS) {
      expect(dashboardFilters("issues", { disposition })).toEqual({ issue: { disposition } });
    }
    expect(() => dashboardFilters("issues", { disposition: "gone" })).toThrow(
      /disposition must be one of .*obsolete/,
    );
  });

  test("accepts every declared kind and severity and refuses an invented one", () => {
    // The filter vocabulary IS the issue vocabulary, so the tuple a capture
    // accepts is exactly the set the dashboard can filter on.
    for (const kind of ISSUE_KINDS) {
      expect(dashboardFilters("issues", { kind })).toEqual({ issue: { kind } });
    }
    expect(() => dashboardFilters("issues", { kind: "invented" })).toThrow(/kind must be one of .*review-obligation/);
    for (const severity of ISSUE_SEVERITIES) {
      expect(dashboardFilters("issues", { severity })).toEqual({ issue: { severity } });
    }
    expect(() => dashboardFilters("issues", { severity: "invented" })).toThrow(/severity must be one of .*nit/);
  });

  test("maps raw query parameters onto the engine's filter shape", () => {
    expect(dashboardFilters("issues")).toEqual({ issue: {} });
    expect(
      dashboardFilters("issues", { project: "proj-a", disposition: "open", kind: "bug", severity: "high", q: "race", limit: "10", offset: "5" }),
    ).toEqual({ issue: { projectId: "proj-a", disposition: "open", kind: "bug", severity: "high", query: "race", limit: 10, offset: 5 } });
    expect(dashboardFilters("overview", { project: "proj-a" })).toEqual({ projectId: "proj-a" });
    expect(dashboardFilters("iteration-detail", {}, "iter-read")).toEqual({ id: "iter-read" });
  });
});

describe("readDashboardView over a real store", () => {
  test("answers a detail view with the store read boundary's envelope", async () => {
    const context = await workspace("detail-");
    await captureIssue(
      context,
      {
        projectId: "proj-a",
        title: "detail row",
        severity: "low",
        kind: "bug",
        impact: "A second transport reads this row through the shared layer",
        acceptance: "The shared layer answers the detail envelope",
        sourceIdentity: "detail row",
        rootCauseKey: "detail row",
        acceptanceKey: "detail row",
        occurrenceKey: "detail row",
        sourceKind: "test",
        location: "dashboard-view.test.ts",
        observedBehavior: "detail row",
        evidence: ["isolated fixture"],
        discoveredAt: RECORDED_AT,
      },
      { actor: "project-manager", operationId: "capture-detail-row" },
    );

    // The declared contract: one envelope carrying the store's own DTO.
    const envelope: ReadEnvelope<DashboardViewData[DashboardView]> = await readDashboardView({
      context,
      view: "issue-detail",
      id: "I-000001",
    });
    const detail: IssueDetail = envelope.data as IssueDetail;
    const direct = await getIssue(context, "I-000001");
    const { collaboration: detailEvidence, ...directDetail } = direct;
    expect(detail).toEqual(directDetail);
    expect(detailEvidence.completeness).toBe("complete");
    expect(typeof envelope.storeRevision).toBe("number");
  });

  test("surfaces a store refusal through dashboardFailure", async () => {
    const dir = mkdtempSync(join(ROOT, "uninitialized-"));
    execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
    execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/uninitialized.git"], {
      cwd: dir,
      stdio: ["ignore", "ignore", "ignore"],
    });
    execFileSync("git", ["config", `url.${dir}.insteadOf`, "https://github.com/acme/uninitialized.git"], {
      cwd: dir,
      stdio: ["ignore", "ignore", "ignore"],
    });
    writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n");
    const harness = join(dir, ".mstar");
    mkdirSync(harness, { recursive: true });
    const failure = await readDashboardView({ context: { harnessDir: harness }, view: "issues" }).catch((error: unknown) => error);
    expect(dashboardFailure(failure)).toMatchObject({ code: "collaboration.not-initialized" });
  });
});

describe("dashboard collaboration disclosure", () => {
  function removeCollaboration(context: StoreContext): void {
    unlinkSync(resolveCollaborationLocation(context).dbPath);
  }

  test("a pure collaboration view refuses when its authority is missing", async () => {
    const context = await workspace("disclosure-pure-");
    removeCollaboration(context);
    const failure = await readDashboardView({ context, view: "issues" }).catch((error: unknown) => error);
    const typed = dashboardFailure(failure);
    expect(typed.code).toBe("collaboration.not-initialized");
    expect(typed.message).toContain("mstar store init");
    expect(typed.message).not.toContain(TEST_HOME);
    expect(typed.message).not.toMatch(/\.db\b/);
  });

  test("a credential-shaped value in a refusal is redacted", () => {
    for (const [scheme, secret] of [
      ["Bearer", "sk-live-bearer"],
      ["Basic", "dXNlcjpwYXNz"],
      ["Token", "tok-live-123"],
    ] as const) {
      const typed = dashboardFailure(new Error(`Authorization: ${scheme} ${secret}`));
      expect(typed.message).not.toContain(secret);
      expect(typed.message).toContain("{REDACTED}");
    }
    for (const [scheme, secret] of [
      ["bearer", "sk-live-456"],
      ["bAsIc", "dXNlcjpwYXNz"],
      ["toKeN", "tok-live-mixed"],
      ["dIgEsT", "nonce=abc"],
    ] as const) {
      const bare = dashboardFailure(new Error(`provider refused ${scheme} ${secret}`));
      expect(bare.message).not.toContain(secret);
      expect(bare.message).toContain("{REDACTED}");
    }
    const digest = dashboardFailure(
      new Error('Authorization: Digest username="Mufasa", realm="test", nonce="abc", response="deadbeef"'),
    );
    for (const leaked of ["Mufasa", "test", "abc", "deadbeef"]) expect(digest.message).not.toContain(leaked);
    expect(digest.message).toContain("Authorization: {REDACTED}");
    const keyed = dashboardFailure(new Error("transport refused token=sk-live-123"));
    expect(keyed.message).not.toContain("sk-live-123");
  });

  test("an execution-only list never opens the collaboration lane", async () => {
    const context = await workspace("disclosure-optional-");
    await createPlanWorkflow(context, "p-disclosure", "Todo");
    const published = await readDashboardView({ context, view: "workflows" });
    expect((published.data as WorkflowListDTO).items.map((item) => item.id)).toContain("p-disclosure");
    removeCollaboration(context);
    const envelope = await readDashboardView({ context, view: "workflows" });
    const list = envelope.data as WorkflowListDTO;
    expect(list.items.map((item) => item.id)).toContain("p-disclosure");
    expect(envelope.collaboration).toBeNull();
    expect(envelope.storeRevision).toBeNull();
    expect(envelope.execution).not.toBeNull();
  });

  test("the mixed overview refuses rather than reporting placeholder totals", async () => {
    const context = await workspace("disclosure-mixed-");
    removeCollaboration(context);
    const failure = await readDashboardView({ context, view: "overview" }).catch((error: unknown) => error);
    expect(dashboardFailure(failure).code).toBe("collaboration.not-initialized");
  });

  test("a complete observation may legitimately report zero", async () => {
    const context = await workspace("disclosure-zero-");
    const envelope = await readDashboardView({ context, view: "issues" });
    const page = envelope.data as IssuePage;
    expect(page.items).toEqual([]);
    expect(page.total).toBe(0);
    expect(envelope.collaboration?.completeness).toBe("complete");
    expect(typeof envelope.storeRevision).toBe("number");
  });
});

describe("overview read-model contract", () => {
  test("overview is a collaboration-only view: no projection refresh, no execution store, only `project`", () => {
    const query = queryDashboard("overview");
    expect(query.view).toBe("overview");
    // see docs/specs/architecture/store-authority.md - It joins non-projected collaboration tables (projects, issues, milestones),
    // so it takes no refresh and never opens the execution authority.
    expect(query.needsProjection).toBe(false);
    expect(query.documents).toBe("not-requested");
    expect(query.execution).toBe("not-requested");
    expect(query.collaboration).not.toBeNull();
    expect(dashboardFilters("overview", { project: "proj-a" })).toEqual({ projectId: "proj-a" });
    for (const field of ["limit", "offset", "severity", "disposition", "kind", "q"]) {
      expect(() => dashboardFilters("overview", { [field]: "1" })).toThrow(
        new RegExp(`"${field}" is not a supported overview query parameter`),
      );
    }
  });

  test("an unknown view name is still refused by both halves", () => {
    expect(() => dashboardFilters("not-a-view" as DashboardView)).toThrow(/unknown dashboard view "not-a-view"/);
    expect(() => queryDashboard("not-a-view" as DashboardView)).toThrow(/unknown dashboard view "not-a-view"/);
  });

  test("the aggregated DTO is the wrapped members the type contract fixes", () => {
    const overview = {
      projectId: "proj-a",
      projects: { state: "read", data: { items: [], total: 0 } },
      residuals: { state: "read", data: { open: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } },
      milestones: { state: "not-applicable", reason: "no project resolves for this read" },
      issueFlow: { state: "unavailable", reason: "the store answered with an error" },
    } satisfies OverviewDTO;
    expect(Object.keys(overview)).toEqual([
      "projectId",
      "projects",
      "residuals",
      "milestones",
      "issueFlow",
    ]);
    expect(overview.milestones.state).toBe("not-applicable");
    const declared: DashboardViewData["overview"] = overview;
    expect(declared.issueFlow).toEqual({ state: "unavailable", reason: "the store answered with an error" });
  });

  test("a live iterations read answers from the discovered compass document", async () => {
    const context = await workspace("overview-contract-");
    const empty = await readDashboardView({ context, view: "iterations" });
    expect(empty.data as IterationListDTO).toEqual({ items: [], total: 0 });

    writeCompassDocument(context, { iterationId: "iter-contract", status: "active", startDate: "2026-09-01" });
    const detail = await readDashboardView({ context, view: "iteration-detail", id: "iter-contract" });
    expect((detail.data as IterationDTO).gateStep).toBe(1);
    expect((detail.data as IterationDTO).document).toMatchObject({ documentKind: "compass" });
    const listed = await readDashboardView({ context, view: "iterations" });
    expect((listed.data as IterationListDTO).items[0]?.gateStep).toBe(1);
  });
});

const STARTED_AT = "2026-09-18T00:00:00.000Z";

const GATE_CASES: ReadonlyArray<{
  iterationId: string;
  status: string;
  startDate: string;
  endDate?: string;
  planStatus: string;
  gateStep: IterationGateStep;
  /** Compass-declared plan ids (C2 fixture); the linked one is `p-<id>`. */
  plans?: string[];
}> = [
  { iterationId: "iter-open", status: "active", startDate: "2026-09-01", planStatus: "Todo", gateStep: 1 },
  { iterationId: "iter-flight", status: "locked", startDate: "2026-09-20", planStatus: "InProgress", gateStep: 2,
    plans: ["p-iter-flight", "p-ghost"] },
  { iterationId: "iter-close", status: "locked", startDate: "2026-09-10", planStatus: "Done", gateStep: 3 },
  { iterationId: "iter-done", status: "completed", startDate: "2026-09-05", endDate: "2026-09-25", planStatus: "InProgress", gateStep: 4 },
];

function compassDoc(entry: { iterationId: string; status: string; startDate: string; endDate?: string; plans?: string[] }): string {
  const plans = entry.plans ?? [];
  return [
    "---",
    `iteration_id: ${entry.iterationId}`,
    `start_date: ${entry.startDate}`,
    `status: ${entry.status}`,
    ...(entry.endDate === undefined ? [] : [`end_date: ${entry.endDate}`]),
    "iteration_base_branch: main",
    "target_branch: main",
    ...(plans.length === 0
      ? ["plans: []"]
      : ["plans:", ...plans.map((plan) => `  - ${plan}`)]),
    "---",
    "",
    `# ${entry.iterationId} delivery compass`,
    "",
    "The store is the one read authority.",
    "",
  ].join("\n");
}

function writeCompassDocument(
  context: StoreContext,
  entry: { iterationId: string; status: string; startDate: string; endDate?: string; plans?: string[] },
): void {
  mkdirSync(join(context.harnessDir, "iterations", entry.iterationId), { recursive: true });
  writeFileSync(join(context.harnessDir, "iterations", entry.iterationId, "delivery-compass.md"), compassDoc(entry));
}

function readMember<T>(member: OverviewMember<T>): T {
  if (member.state !== "read") throw new Error(`expected a read member, received ${member.state}: ${member.reason}`);
  return member.data;
}

async function storeRevision(context: StoreContext): Promise<number> {
  return (await readCollaborationAuthority(context)).revision;
}

/** One plan workflow per gate case: the plan row's workflow id is the plan id. */
async function createPlanWorkflow(context: StoreContext, planId: string, planStatus: string): Promise<void> {
  const initialized = await readExecutionState(context);
  await createExecutionWorkflow(
    { harnessDir: context.harnessDir, caller: { sessionId: "dashboard-view-fixture", role: "coordinator", workflowId: planId } },
    {
      entry: { id: planId, type: "plan", started_at: STARTED_AT, dir: `workflows/${planId}` },
      snapshot: {
        schema_version: 1,
        id: planId,
        type: "plan",
        status: "running",
        started_at: STARTED_AT,
        updated_at: STARTED_AT,
        phase: "phase-2-execute",
        branch: { base: "main", source: `feature/${planId}`, target: "main" },
        plans: [{ id: planId, title: planId, file: `plans/${planId}.md`, status: planStatus }],
        delivery_kind: "development",
      } as never,
      expected: initialized.token,
      operationId: `create-${planId}`,
    },
  );
}

/**
 * A store with one project, four compass-bearing iterations (one per gate step)
 * plus a compass-less one, one active plan workflow per iteration, a milestone
 * and issues across three of the five severities.
 */
async function scopedOverviewWorkspace(name: string): Promise<StoreContext> {
  const context = await workspace(name);
  await registerProjectIdentity(
    context,
    { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
    { operationId: "register-proj-a" },
  );

  for (const entry of GATE_CASES) {
    const plans = entry.plans ?? [`p-${entry.iterationId}`];
    writeCompassDocument(context, { ...entry, plans });
    for (const planId of plans) {
      if (planId === "p-ghost") continue;
      await createPlanWorkflow(context, planId, entry.planStatus);
    }
  }

  writeCompassDocument(context, { iterationId: "iter-no-plan", status: "locked", startDate: "2026-08-20", plans: [] });

  await addMilestone(
    context,
    { projectId: "proj-a", name: "Read boundary", effortSessions: 3, ordinal: 0 },
    { operationId: "add-milestone-read-boundary", expectedStoreRevision: await storeRevision(context) },
  );

  for (const [id, severity] of [
    ["I-critical-1", "critical"],
    ["I-critical-2", "critical"],
    ["I-high-1", "high"],
    ["I-nit-1", "nit"],
    ["I-nit-2", "nit"],
    ["I-nit-3", "nit"],
  ] as const) {
    await captureIssue(
      context,
      {
        projectId: "proj-a",
        title: `Residual ${id}`,
        severity,
        kind: "bug",
        impact: "The overview residual count must reconcile against the issue list",
        acceptance: "Every severity literal is present, zero included",
        sourceIdentity: id,
        rootCauseKey: id,
        acceptanceKey: id,
        occurrenceKey: id,
        sourceKind: "test",
        location: "dashboard-view.test.ts",
        observedBehavior: `Residual ${id}`,
        evidence: ["isolated fixture"],
        discoveredAt: RECORDED_AT,
      },
      { actor: "project-manager", operationId: `capture-${id}` },
    );
  }
  return context;
}

let scopedContext: Promise<StoreContext> | undefined;

/** One store shared by the read-only assertions below (the fixture is expensive). */
function scopedOverview(): Promise<StoreContext> {
  return (scopedContext ??= scopedOverviewWorkspace("overview-scoped-"));
}

describe("overview read model", () => {
  test("every member answers from one store read", async () => {
    const context = await scopedOverview();
    const envelope = await readDashboardView({ context, view: "overview", params: { project: "proj-a" } });
    const overview = envelope.data as OverviewDTO;

    // see docs/specs/architecture/store-authority.md - Projects: the collaboration project list, with each project's open-issue
    // count, so the page states its scope before any project is chosen.
    const projects = readMember(overview.projects);
    expect(projects.total).toBe(1);
    expect(projects.items.map((item) => item.projectId)).toEqual(["proj-a"]);
    expect(projects.items[0]?.openIssues).toBe(6);

    // Residuals: all five severity literals, the two empty ones as 0, and
    // `open` equals their sum (D20: the total is never a second query).
    expect(overview.residuals).toEqual({
      state: "read",
      data: { open: 6, bySeverity: { critical: 2, high: 1, medium: 0, low: 0, nit: 3 } },
    });

    // Milestones: the resolved project's grouping, populated.
    const milestones: MilestoneRead = readMember(overview.milestones);
    expect(milestones.projectId).toBe("proj-a");
    expect(milestones.milestones.map((milestone) => milestone.name)).toEqual(["Read boundary"]);
    expect(milestones.milestones.map((milestone) => milestone.effortSessions)).toEqual([3]);

    // Issue flow: the project-scoped series reconciles with the open total.
    expect(readMember(overview.issueFlow).currentOpen).toBe(6);

    // One envelope, one revision: every member came from the same read.
    expect(typeof envelope.storeRevision).toBe("number");
    // see docs/specs/architecture/store-authority.md - Collaboration-only: the projection and the execution store were never
    // observed, so the envelope reports no execution evidence at all.
    expect(envelope.projection.observed).toBe(false);
    expect(envelope.execution).toBeNull();
  });

  test("a project-scoped overview narrows its project member, total included", async () => {
    const context = await workspace("overview-project-member-");
    for (const [projectId, title] of [
      ["proj-a", "Project A"],
      ["proj-b", "Project B"],
    ] as const) {
      await registerProjectIdentity(
        context,
        { projectId, title, relativePath: projectId },
        { operationId: `register-${projectId}` },
      );
    }
    for (const [projectId, id] of [
      ["proj-a", "I-a1"],
      ["proj-a", "I-a2"],
      ["proj-b", "I-b1"],
    ] as const) {
      await captureIssue(
        context,
        {
          projectId,
          title: `Residual ${id}`,
          severity: "high",
          kind: "bug",
          impact: "The narrowed project member must state the same scope as the other members",
          acceptance: "The scoped read lists the requested project and no other",
          sourceIdentity: id,
          rootCauseKey: id,
          acceptanceKey: id,
          occurrenceKey: id,
          sourceKind: "test",
          location: "dashboard-view.test.ts",
          observedBehavior: `Residual ${id}`,
          evidence: ["isolated fixture"],
          discoveredAt: RECORDED_AT,
        },
        { actor: "project-manager", operationId: `capture-${id}` },
      );
    }

    const scoped = (await readDashboardView({ context, view: "overview", params: { project: "proj-a" } }))
      .data as OverviewDTO;
    const member = readMember(scoped.projects);
    // see docs/specs/architecture/collaboration-authority.md - A scoped read declares one project for the whole
    // response; the local lane narrows the member exactly as the remote lane does.
    expect(member.items.map((item) => item.projectId)).toEqual(["proj-a"]);
    expect(member.total).toBe(1);
    expect(member.items[0]?.openIssues).toBe(2);
    expect(readMember(scoped.residuals).open).toBe(member.items[0]?.openIssues);

    // see packages/engine/src/application/store-read.ts (`readProjectListOn`) - the all-project read is the
    // whole store, so the narrowing above is the scope's and not the member's.
    const whole = (await readDashboardView({ context, view: "overview" })).data as OverviewDTO;
    expect(readMember(whole.projects).items.map((item) => item.projectId)).toEqual(["proj-a", "proj-b"]);
    expect(readMember(whole.projects).total).toBe(2);
  });

  test("gateStep follows the store-provable mapping", async () => {
    const context = await scopedOverview();
    const listed = await readDashboardView({ context, view: "iterations" });
    const list = listed.data as IterationListDTO;
    const byIteration = Object.fromEntries(list.items.map((item) => [item.iterationId, item.gateStep]));
    expect(byIteration).toEqual({
      "iter-close": 3,
      "iter-done": 4,
      "iter-flight": 2,
      // Locked compass with zero plan links: Close is not proven (qc1/qc3 F-002).
      "iter-no-plan": 2,
      "iter-open": 1,
    });
  });

  test("plan membership is the compass-declared list, deduplicated (C2)", async () => {
    const context = await scopedOverview();
    const listed = await readDashboardView({ context, view: "iterations" });
    const row = ((listed.data as IterationListDTO).items).find((item) => item.iterationId === "iter-flight");
    if (row === undefined) throw new Error("fixture: iter-flight missing");
    expect(row.plans.map((plan) => plan.planId)).toEqual(["p-ghost", "p-iter-flight"]);
    const ghost = row.plans.find((plan) => plan.planId === "p-ghost");
    expect(ghost?.execution).toBeNull();
    expect(ghost?.badges).toContain("execution-unavailable");
  });

  test("executionLifecycle answers from the iteration workflow (C1)", async () => {
    const context = await workspace("execution-lifecycle-");
    const register = async (id: string): Promise<void> => {
      writeCompassDocument(context, { iterationId: id, status: "active", startDate: "2026-09-01", plans: [] });
    };
    const activeState = {
      schema_version: 1,
      id: "iter-active",
      type: "iteration",
      status: "running",
      phase: "phase-2-execute",
      started_at: STARTED_AT,
      updated_at: STARTED_AT,
      branch: { base: "main", target: "main" },
      plans: [],
    };
    for (const id of ["iter-active", "iter-completed", "iter-stopped"]) {
      await register(id);
      // The root token's revision advances with every creation, so each
      // creation re-reads it (CAS freshness, not identity).
      const initialized = await readExecutionState(context);
      await createExecutionWorkflow(
        { harnessDir: context.harnessDir, caller: { sessionId: "lifecycle-fixture", role: "coordinator", workflowId: id } },
        {
          entry: { id, type: "iteration", started_at: STARTED_AT, dir: `workflows/${id}` },
          snapshot: { ...activeState, id, compass_ref: `iterations/${id}/delivery-compass.md` } as never,
          expected: initialized.token,
          operationId: `create-${id}`,
        },
      );
    }
    // Two terminal headers: `completed` is planted because the close writer's
    // full evidence ceremony is out of this fixture's scope; the stored end
    // state (terminal header, no registry row) is exactly what a real close
    // leaves, and `executionLifecycle` reads only that state.
    const handle = await openStore(context, "write");
    try {
      for (const [id, status] of [
        ["iter-completed", "completed"],
        ["iter-stopped", "stopped"],
      ] as const) {
        const row = handle.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(id) as {
          state_json: string;
        };
        handle.db
          .prepare("update execution_workflows set state_json = ? where workflow_id = ?")
          .run(JSON.stringify({ ...JSON.parse(row.state_json), status, ended_at: STARTED_AT }), id);
        handle.db.prepare("delete from execution_registry where workflow_id = ?").run(id);
      }
    } finally {
      handle.close();
    }
    await register("iter-none");

    const listed = await readDashboardView({ context, view: "iterations" });
    const lifecycle = Object.fromEntries(
      ((listed.data as IterationListDTO).items).map((item) => [item.iterationId, item.executionLifecycle]),
    );
    expect(lifecycle).toEqual({
      "iter-active": "active",
      "iter-completed": "completed",
      "iter-stopped": "stopped",
      "iter-none": "none",
    });
    const detail = await readDashboardView({ context, view: "iteration-detail", id: "iter-completed" });
    expect((detail.data as IterationDTO).compass?.status).toBe("active");
    expect((detail.data as IterationDTO).executionLifecycle).toBe("completed");

    // The projected status is a free string: a NON-terminal value on a row the
    // registry no longer lists must answer the closed vocabulary's
    // non-terminal arm, never a terminal literal. The row is doctored AFTER a
    // real read and read again WITHOUT the refresh -- the same arm the compass
    // status test uses, because no producer writes this state.
    const write = await openStore(context, "write");
    try {
      write.db.prepare("update projection_workflows set status = 'paused' where id = 'iter-completed'").run();
      write.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    } finally {
      write.close();
    }
    const doctored = await withStoreRead(context, { ...queryDashboard("iterations"), needsProjection: false });
    const paused = ((doctored.data as IterationListDTO).items).find((item) => item.iterationId === "iter-completed");
    expect(paused?.workflow?.status).toBe("paused");
    // `active` is the closed non-terminal arm, not a corruption code.
    expect(paused?.executionLifecycle).toBe("active");
  });

  test("without a project the project-scoped member answers not-applicable only", async () => {
    const context = await workspace("overview-unscoped-");
    writeCompassDocument(context, { iterationId: "iter-loose", status: "active", startDate: "2026-09-01", plans: [] });

    const overview = (await readDashboardView({ context, view: "overview" })).data as OverviewDTO;
    expect(overview.projectId).toBeNull();
    expect(overview.milestones).toEqual({ state: "not-applicable", reason: "no project resolves for this read" });
    // The store-wide members still answer; none of them is project-scoped.
    expect(readMember(overview.projects)).toEqual({ items: [], total: 0 });
    expect(readMember(overview.residuals)).toEqual({
      open: 0,
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 },
    });
    expect(readMember(overview.issueFlow).currentOpen).toBe(0);

    const listed = await readDashboardView({ context, view: "iterations" });
    expect((listed.data as IterationListDTO).items.map((item) => item.iterationId)).toEqual(["iter-loose"]);
  });

  test("a resolved project with no milestones answers milestones with data, never not-applicable", async () => {
    const context = await workspace("overview-empty-project-");
    await registerProjectIdentity(
      context,
      { projectId: "proj-empty", title: "Empty project", relativePath: "proj-empty" },
      { operationId: "register-proj-empty" },
    );

    const overview = (await readDashboardView({ context, view: "overview", params: { project: "proj-empty" } }))
      .data as OverviewDTO;
    expect(readMember(overview.milestones)).toEqual({
      projectId: "proj-empty",
      milestones: [],
      issues: [],
      unassignedIssues: 0,
    });
    expect(readMember(overview.residuals).open).toBe(0);
  });

  test("a compass row with no status answers the least step the store can prove", async () => {
    const context = await scopedOverview();
    // The producer cannot write this row (`validateCompassShape` admits only the
    // closed status values), so the arm is pinned by doctoring one projected
    // column AFTER a real read and reading again WITHOUT the refresh, which
    // would rebuild the row from its compass document.
    await readDashboardView({ context, view: "iterations" });
    const handle = await openStore(context, "write");
    try {
      handle.db.prepare("update projection_compasses set status = null where iteration_id = 'iter-open'").run();
      handle.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    } finally {
      handle.close();
    }

    const listed = await withStoreRead(context, { ...queryDashboard("iterations"), needsProjection: false });
    const row = (listed.data as IterationListDTO).items.find((item) => item.iterationId === "iter-open");
    expect(row?.compass?.status).toBeNull();
    // A compass that records no status proves its own existence and nothing
    // further: step 1, never a step the store cannot show.
    expect(row?.gateStep).toBe(1);
  });

  test("an unreadable execution projection cannot empty the overview", async () => {
    const context = await workspace("overview-projection-unavailable-");
    await registerProjectIdentity(
      context,
      { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
      { operationId: "register-proj-a" },
    );
    // see docs/specs/architecture/store-authority.md - A malformed registry entry makes every projection capture unusable WITHOUT
    // throwing (the refresh retains health, no generation published). The
    // overview no longer reads the projection: its members still answer in
    // full, and the envelope says the projection was never observed.
    const handle = await openStore(context, "write");
    try {
      handle.db
        .prepare(
          "insert into execution_workflows(workflow_id, creator_session_id, revision, state_json, created_at, updated_at) values ('wf-corrupt', null, 1, ?, ?, ?)",
        )
        .run(
          JSON.stringify({ schema_version: 1, id: "wf-corrupt", type: "plan", status: "running", started_at: STARTED_AT, updated_at: STARTED_AT }),
          STARTED_AT,
          STARTED_AT,
        );
      handle.db.prepare("insert into execution_registry(workflow_id, entry_json) values ('wf-corrupt', '{ malformed')").run();
    } finally {
      handle.close();
    }

    const envelope = await readDashboardView({ context, view: "overview", params: { project: "proj-a" } });
    const overview = envelope.data as OverviewDTO;
    expect(envelope.projection.observed).toBe(false);
    expect(envelope.projection.generation).toBeNull();
    expect(envelope.execution).toBeNull();
    for (const member of [overview.projects, overview.residuals, overview.milestones, overview.issueFlow] as const) {
      expect(member.state).toBe("read");
    }
    // see docs/specs/architecture/store-authority.md - The unreadable registry still refuses the execution-only reads: the graph
    // is answered by the domain decoder, never by a degraded page.
    const runtimeFailure = await readDashboardView({ context, view: "runtime" }).catch((error: unknown) => error);
    expect(dashboardFailure(runtimeFailure).code).toBe("store.corrupt");
  });

  test("one throwing reader degrades only its own member", async () => {
    const context = await workspace("overview-unavailable-");
    await registerProjectIdentity(
      context,
      { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
      { operationId: "register-proj-a" },
    );
    const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      lane.exec("delete from projects where project_id = 'proj-a'");
      lane.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    } finally {
      lane.close();
    }

    const overview = (await readDashboardView({ context, view: "overview", params: { project: "proj-a" } }))
      .data as OverviewDTO;
    expect(overview.milestones.state).toBe("unavailable");
    // The reason is the store's own message, not a rewritten one.
    expect(overview.milestones.state === "unavailable" ? overview.milestones.reason : "").toContain(
      "Project proj-a does not exist",
    );
    for (const member of [overview.residuals, overview.issueFlow] as const) {
      expect(member.state).toBe("read");
    }
  });

  test("a malformed knowledge corpus cannot refuse the overview, which reads no document at all", async () => {
    const context = await workspace("overview-corpus-independent-");
    const dir = dirname(context.harnessDir);
    writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n[config]\nknowledge_dir=docs/knowledge\n");
    mkdirSync(join(dir, "docs", "knowledge"), { recursive: true });
    writeFileSync(join(dir, "docs", "knowledge", "broken.md"), ["---", "source: {ITERATION_ID}", "status: active", "---", ""].join("\n"));
    // The fixture is a genuine corpus failure, so the independence assertion below is not vacuous.
    const failures: string[] = [];
    listDocuments(context, { rootKinds: ["knowledge"], onFailure: (failure) => failures.push(failure.code) });
    expect(failures).toEqual(["document.unreadable"]);

    const envelope = await readDashboardView({ context, view: "overview" });
    // see docs/specs/architecture/store-authority.md - `overview` requests no documents, so it carries no token.
    expect(envelope.documentToken).toBeUndefined();
    expect(envelope.collaboration?.completeness).toBe("complete");
    expect((envelope.data as OverviewDTO).projects).toMatchObject({ state: "read" });
  });
});

describe("runtime read model", () => {
  test("the runtime view pages the current graph and takes only `limit`/`offset`", async () => {
    const query = queryDashboard("runtime");
    expect(query.needsProjection).toBe(false);
    expect(query.documents).toBe("not-requested");
    expect(query.collaboration).toBeNull();
    expect(query.execution).toBe("required");
    expect(dashboardFilters("runtime", { limit: "2", offset: "1" })).toEqual({ limit: 2, offset: 1 });
    for (const field of ["project", "severity", "q"]) {
      expect(() => dashboardFilters("runtime", { [field]: "1" })).toThrow(
        new RegExp(`"${field}" is not a supported runtime query parameter`),
      );
    }
  });

  test("each page is a slice of one current graph, and the whole total is disclosed", async () => {
    const context = await workspace("runtime-paged-");
    for (const planId of ["p-runtime-a", "p-runtime-b", "p-runtime-c"]) {
      await createPlanWorkflow(context, planId, "Todo");
    }

    const first = (await readDashboardView({ context, view: "runtime", params: { limit: "2" } })).data as RuntimeDTO;
    expect(first.total).toBe(3);
    expect(first.items).toHaveLength(2);
    const last = (await readDashboardView({ context, view: "runtime", params: { limit: "2", offset: "2" } }))
      .data as RuntimeDTO;
    expect(last.total).toBe(3);
    expect(last.items).toHaveLength(1);
    expect(new Set([...first.items, ...last.items].map((item) => item.id)).size).toBe(3);
  });

  test("a workflow row states identity, lifecycle header, branch anchors and plan rows", async () => {
    const context = await workspace("runtime-row-");
    await createPlanWorkflow(context, "p-runtime-row", "InProgress");

    const runtime = (await readDashboardView({ context, view: "runtime" })).data as RuntimeDTO;
    expect(runtime.items).toEqual([
      {
        id: "p-runtime-row",
        type: "plan",
        status: "running",
        phase: "phase-2-execute",
        startedAt: STARTED_AT,
        endedAt: null,
        updatedAt: STARTED_AT,
        branch: { base: "main", source: "feature/p-runtime-row", target: "main" },
        plans: [{ planId: "p-runtime-row", status: "InProgress", progress: null, doneAt: null, file: "plans/p-runtime-row.md" }],
      },
    ]);
    expect(runtime.terminalUnregistered).toEqual([]);
    expect(runtime.terminalAdoptions).toEqual([]);
  });

  test("a recorded progress summary reaches the plan row, and no coordination credential rides along", async () => {
    const context = await workspace("runtime-progress-");
    const planId = "p-runtime-progress";
    await createPlanWorkflow(context, planId, "Todo");
    // see packages/engine/src/domains/workflow/execution-store.ts (`bindExecutionSession`) - the fixture's creator
    // identity binds the workflow, because a workflow with no coordinator row has no other binding route.
    const caller = { sessionId: "dashboard-view-fixture", role: "coordinator" as const, workflowId: planId };
    const session = await bindExecutionSession({ harnessDir: context.harnessDir, caller }, {
      workflowId: planId,
      operationId: `bind-${planId}`,
    });
    const summary = "Read boundary landed; six findings closed";
    // see packages/engine/src/domains/workflow/coordination.ts (`assertEvidenceInsidePlanArea`) - progress evidence
    // must exist inside the plan's own area, so the fixture records the file before the write.
    const evidencePath = join(resolvePlanDir(context.harnessDir), `${planId}-progress.txt`);
    mkdirSync(dirname(evidencePath), { recursive: true });
    writeFileSync(evidencePath, "six findings closed\n");
    await progressExecutionPlan({ harnessDir: context.harnessDir, caller }, {
      operationId: `progress-${planId}`,
      session: session.data,
      expected: (await readExecutionPlan({ harnessDir: context.harnessDir, caller }, session.data, planId)).token,
      planId,
      operation: {
        kind: "progress",
        progress: { status: "InProgress", summary, evidence_paths: [evidencePath] },
      },
    });

    const runtime = (await readDashboardView({ context, view: "runtime" })).data as RuntimeDTO;
    // see docs/specs/architecture/store-authority.md - The published plan row answers the summary the operation wrote under
    // `coordination.progress`; the block's remaining members stay in the engine.
    expect(runtime.items[0]?.plans[0]).toMatchObject({ planId, status: "InProgress", progress: summary });
    // see docs/specs/architecture/store-authority.md - Graph CAS tokens and session references never reach the DTO.
    expect(JSON.stringify(runtime)).not.toMatch(
      /token|session|coordinator|lease|frozenInput|deliveryRoute|evidence_paths/i,
    );
  });

  test("a terminal lifecycle the registry no longer lists is disclosed, without its token", async () => {
    const context = await workspace("runtime-terminal-");
    await createPlanWorkflow(context, "p-runtime-done", "Done");
    const handle = await openStore(context, "write");
    try {
      const row = handle.db.prepare("select state_json from execution_workflows where workflow_id = 'p-runtime-done'").get() as {
        state_json: string;
      };
      handle.db
        .prepare("update execution_workflows set state_json = ? where workflow_id = 'p-runtime-done'")
        .run(JSON.stringify({ ...JSON.parse(row.state_json), status: "completed", ended_at: STARTED_AT }));
      handle.db.prepare("delete from execution_registry where workflow_id = 'p-runtime-done'").run();
    } finally {
      handle.close();
    }

    const runtime = (await readDashboardView({ context, view: "runtime" })).data as RuntimeDTO;
    expect(runtime.items).toEqual([]);
    expect(runtime.total).toBe(0);
    expect(runtime.terminalUnregistered).toEqual([{ id: "p-runtime-done", status: "completed", revision: 1 }]);
    expect(JSON.stringify(runtime)).not.toMatch(/token|session|coordinator|lease/i);
  });

  test("the envelope is execution-only: no collaboration, no document token, projection unobserved", async () => {
    const context = await workspace("runtime-envelope-");
    await createPlanWorkflow(context, "p-runtime-envelope", "Todo");
    const envelope = await readDashboardView({ context, view: "runtime" });
    expect(envelope.collaboration).toBeNull();
    expect(envelope.storeRevision).toBeNull();
    expect(envelope.documentToken).toBeUndefined();
    expect(envelope.projection.observed).toBe(false);
    expect(envelope.projection.generation).toBeNull();
    expect(envelope.execution).not.toBeNull();
    const observation = envelope.execution as { asOf: string };
    expect(typeof observation.asOf).toBe("string");
    for (const component of ["storeId", "epoch", "revision"]) {
      expect(observation).not.toHaveProperty(component);
    }
    // see docs/specs/architecture/store-authority.md - Graph CAS tokens and session references never reach the DTO.
    expect(JSON.stringify(envelope.data)).not.toMatch(/token|session|coordinator|lease|frozenInput|deliveryRoute/i);
  });

  test("a broken document corpus cannot keep the runtime view from answering", async () => {
    const context = await workspace("runtime-broken-corpus-");
    await createPlanWorkflow(context, "p-runtime-corpus", "Todo");
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md - An unquoted `{ITERATION_ID}` is a YAML
    // flow mapping, so the compass does not parse; discovery isolates it instead of refusing the set.
    mkdirSync(join(context.harnessDir, "iterations", "iter-broken"), { recursive: true });
    writeFileSync(
      join(context.harnessDir, "iterations", "iter-broken", "delivery-compass.md"),
      ["---", "iteration_id: {ITERATION_ID}", "status: active", "start_date: 2026-09-01", "---", ""].join("\n"),
    );

    // The broken compass blocks the projection capture, so the workflow list answers its honest
    // unavailable projection instead of refusing the read: no corpus failure reaches the transport.
    const workflows = await readDashboardView({ context, view: "workflows" });
    expect(workflows.projection.generation).toBeNull();
    expect((workflows.data as WorkflowListDTO).items).toEqual([]);

    const runtime = (await readDashboardView({ context, view: "runtime" })).data as RuntimeDTO;
    expect(runtime.items.map((item) => item.id)).toEqual(["p-runtime-corpus"]);
  });

  test("a malformed knowledge document and a malformed sibling plan never refuse the document views", async () => {
    const context = await workspace("corpus-degradation-");
    writeCompassDocument(context, { iterationId: "iter-good", status: "active", startDate: "2026-09-01", plans: [] });
    await createPlanWorkflow(context, "p-good", "InProgress");
    await createPlanWorkflow(context, "p-broken", "InProgress");
    // A knowledge document outside the roots the document-backed views consume: never addressed by them.
    const knowledge = join(context.harnessDir, "..", ".agents", "knowledge");
    mkdirSync(knowledge, { recursive: true });
    writeFileSync(join(knowledge, "broken.md"), ["---", "source: {ITERATION_ID}", "status: active", "---", ""].join("\n"));
    // The same malformed frontmatter in a sibling plan document the workflow view does read.
    mkdirSync(join(context.harnessDir, "plans"), { recursive: true });
    writeFileSync(join(context.harnessDir, "plans", "p-broken.md"), ["---", "title: {PLAN_ID}", "---", ""].join("\n"));

    // List views serve the survivors; the malformed knowledge document and plan never refuse them.
    const workflows = await readDashboardView({ context, view: "workflows" });
    expect((workflows.data as WorkflowListDTO).items.map((item) => item.id)).toEqual(["p-broken", "p-good"]);
    expect(workflows.documentToken).toMatch(/^[0-9a-f]{64}$/);
    const iterations = await readDashboardView({ context, view: "iterations" });
    expect((iterations.data as IterationListDTO).items.map((item) => item.iterationId)).toEqual(["iter-good"]);
    // The overview is a collaboration aggregate: it reads no document at all.
    const overview = await readDashboardView({ context, view: "overview" });
    expect(overview.documentToken).toBeUndefined();
    expect(overview.data).toMatchObject({ projectId: null });

    // The healthy record still answers its own detail; the broken plan reports its own error.
    expect((await readDashboardView({ context, view: "workflow-detail", id: "p-good" })).data).toMatchObject({ id: "p-good" });
    const failure = await readDashboardView({ context, view: "workflow-detail", id: "p-broken" }).catch((error: unknown) => error);
    expect(dashboardFailure(failure).code).toBe("store.read-corpus-unavailable");
    expect(dashboardFailure(failure).message).toContain("plans/p-broken.md");
  });

  test("a malformed sibling compass degrades the iteration list to the survivors and reports on its own detail", async () => {
    const context = await workspace("corpus-degradation-compass-");
    writeCompassDocument(context, { iterationId: "iter-good", status: "active", startDate: "2026-09-01", plans: [] });
    writeCompassDocument(context, { iterationId: "iter-broken", status: "active", startDate: "2026-09-01", plans: [] });
    // see docs/specs/architecture/store-authority.md - the workflow list is projection-backed, so the degradation
    // contract is its retained generation: publish one while the compass still parses, then let it break.
    const initialized = await readExecutionState(context);
    await createExecutionWorkflow(
      { harnessDir: context.harnessDir, caller: { sessionId: "compass-degradation", role: "coordinator", workflowId: "iter-broken" } },
      {
        entry: { id: "iter-broken", type: "iteration", started_at: STARTED_AT, dir: "workflows/iter-broken" },
        snapshot: {
          schema_version: 1,
          id: "iter-broken",
          type: "iteration",
          status: "running",
          phase: "phase-2-execute",
          started_at: STARTED_AT,
          updated_at: STARTED_AT,
          branch: { base: "main", target: "main" },
          plans: [],
          compass_ref: "iterations/iter-broken/delivery-compass.md",
        } as never,
        expected: initialized.token,
        operationId: "create-iter-broken",
      },
    );
    const published = await refreshProjections(context);
    expect(published.generation).not.toBeNull();
    // The row exists from here on; its own document is now unreadable, which is what the details must report.
    writeFileSync(
      join(context.harnessDir, "iterations", "iter-broken", "delivery-compass.md"),
      ["---", "iteration_id: {ITERATION_ID}", "status: active", "start_date: 2026-09-01", "---", ""].join("\n"),
    );

    const iterations = await readDashboardView({ context, view: "iterations" });
    expect((iterations.data as IterationListDTO).items.map((item) => item.iterationId)).toEqual(["iter-good"]);
    expect(iterations.documentToken).toMatch(/^[0-9a-f]{64}$/);
    const healthyIteration = (await readDashboardView({ context, view: "iteration-detail", id: "iter-good" })).data as IterationDTO;
    expect(healthyIteration.iterationId).toBe("iter-good");

    const failure = await readDashboardView({ context, view: "iteration-detail", id: "iter-broken" }).catch((error: unknown) => error);
    expect(dashboardFailure(failure).code).toBe("store.read-corpus-unavailable");
    expect(dashboardFailure(failure).message).toContain("iter-broken/delivery-compass.md");

    // see packages/engine/src/application/store-read.ts - an iteration workflow's own document is its compass, so the
    // workflow detail addresses the same failure the iteration detail does.
    const workflowFailure = await readDashboardView({ context, view: "workflow-detail", id: "iter-broken" }).catch((error: unknown) => error);
    expect(dashboardFailure(workflowFailure).code).toBe("store.read-corpus-unavailable");
    expect(dashboardFailure(workflowFailure).message).toContain("iter-broken/delivery-compass.md");
  });

  test("a store that was never created refuses rather than answering an empty graph", async () => {
    const dir = mkdtempSync(join(ROOT, "runtime-absent-"));
    execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
    writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n");
    const harness = join(dir, ".mstar");
    mkdirSync(harness, { recursive: true });

    const failure = await readDashboardView({ context: { harnessDir: harness }, view: "runtime" }).catch(
      (error: unknown) => error,
    );
    const typed = dashboardFailure(failure);
    expect(typed.code).toBe("store.not-initialized");
    expect(typed.message).toContain("mstar store init");
  });

  test("a non-ACTIVE execution authority refuses naming its activation recovery", async () => {
    const context = await workspace("runtime-staged-");
    await createPlanWorkflow(context, "p-runtime-staged", "Todo");
    const handle = await openStore(context, "write");
    try {
      handle.db.prepare("update execution_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      handle.close();
    }

    const failure = await readDashboardView({ context, view: "runtime" }).catch((error: unknown) => error);
    const typed = dashboardFailure(failure);
    // see docs/specs/architecture/store-authority.md - The envelope reads the execution observation before the view body runs, so a
    // staged authority refuses with the store's frozen `store.not-active` code --
    // the one every execution-required view publishes -- and still names the
    // reviewed activation as the recovery.
    expect(typed.code).toBe("store.not-active");
    expect(typed.message).toContain("mstar store activate");
  });
});

describe("remote dashboard transport", () => {
  test("a complete remote scope serves the issue page and discloses its source", async () => {
    const fixture = createRemoteScope(ROOT, "remote-dashboard");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));

    const envelope = await readDashboardView({ context, view: "issues" });
    const page = envelope.data as IssuePage;
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ issueRef: REMOTE_IDS.issueRef, severity: "high" });
    expect(page.providerIssues).toEqual([expect.objectContaining({ kind: "provider-only", nativeStatus: "Done" })]);
    expect(envelope.collaboration).toMatchObject({ source: "remote", completeness: "complete" });

    const detail = await readDashboardView({ context, view: "issue-detail", id: REMOTE_IDS.providerOnlyIssueId, params: { project: REMOTE_IDS.projectId } });
    expect(detail.data).toMatchObject({ kind: "provider-only", nativeStatus: "Done" });
  });

  test("an unobserved remote scope refuses instead of answering an empty dashboard", async () => {
    const fixture = createRemoteScope(ROOT, "remote-dashboard-empty");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const failure = await readDashboardView({ context, view: "issues" }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "remote.unavailable" });
  });
});
