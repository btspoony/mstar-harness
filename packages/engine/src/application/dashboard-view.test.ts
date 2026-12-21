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
import { captureIssue, getIssue, ISSUE_DISPOSITIONS, ISSUE_KINDS, ISSUE_SEVERITIES } from "./issue-use-cases.js";
import { addMilestone } from "./issue-use-cases.js";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { initializeCollaborationStore, readCollaborationAuthority, writeCollaborationBinding } from "../kernel/collaboration-store.js";
import { bindRemoteAuthority, ingestRemoteObservation } from "../domains/collaboration/collaboration-remote.js";
import { completeSnapshot, createRemoteScope, positiveCheck, REMOTE_IDS, submission } from "../remote-scope.fixture.js";
import { initializeStore, openStore } from "../kernel/store-db.js";
import { listDocuments } from "../kernel/documents.js";
import { queryDashboard } from "./store-read.js";
import type { IssueDetail, IssuePage } from "./issue-use-cases.js";
import type { MilestoneRead } from "./issue-use-cases.js";
import type { StoreContext } from "../kernel/store-db.js";
import type {
  DashboardView,
  DashboardViewData,
  OverviewDTO,
  OverviewMember,
  ReadEnvelope,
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
    expect(() => dashboardFilters("issues", { unknown: "2" })).toThrow(/"unknown" is not a supported issues query parameter/);
    expect(() => dashboardFilters("overview", { project: "proj-a" })).toThrow(
      /"project" is not a supported overview query parameter/,
    );
    expect(() => dashboardFilters("milestones", { project: "proj-a" })).toThrow(
      /"project" is not a supported milestones query parameter/,
    );
    expect(() => dashboardFilters("projects" as DashboardView)).toThrow(/unknown dashboard view "projects"/);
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
    expect(() => dashboardFilters("issues", { project: "../elsewhere" })).toThrow(
      /"project" is not a supported issues query parameter/,
    );
  });

  test("refuses a detail view without an id", () => {
    expect(() => dashboardFilters("issue-detail")).toThrow(/the issue-detail route requires an id/);
  });

  test("refuses retired execution dashboard views", () => {
    for (const view of ["workflows", "workflow-detail", "iterations", "iteration-detail", "runtime"]) {
      expect(() => dashboardFilters(view as DashboardView)).toThrow(new RegExp(`unknown dashboard view "${view}"`));
      expect(() => queryDashboard(view as DashboardView)).toThrow(new RegExp(`unknown dashboard view "${view}"`));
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
      dashboardFilters("issues", { disposition: "open", kind: "bug", severity: "high", q: "race", limit: "10", offset: "5" }),
    ).toEqual({ issue: { disposition: "open", kind: "bug", severity: "high", query: "race", limit: 10, offset: 5 } });
    expect(dashboardFilters("overview")).toEqual({});
    expect(dashboardFilters("milestones")).toEqual({});
    expect(dashboardFilters("issue-flow")).toEqual({});
    expect(dashboardFilters("issue-detail", {}, "I-000001")).toEqual({ id: "I-000001" });
  });
});

describe("readDashboardView over a real store", () => {
  test("answers a detail view with the store read boundary's envelope", async () => {
    const context = await workspace("detail-");
    await captureIssue(
      context,
      {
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
  test("overview is a repository collaboration-only view: no projection refresh, no execution store, no selector", () => {
    const query = queryDashboard("overview");
    expect(query.view).toBe("overview");
    // see docs/specs/architecture/store-authority.md - It joins non-projected collaboration tables (issues, milestones),
    // so it takes no refresh and never opens the execution authority.
    expect(query.needsProjection).toBe(false);
    expect(query.documents).toBe("not-requested");
    expect(query.execution).toBe("not-requested");
    expect(query.collaboration).not.toBeNull();
    expect(dashboardFilters("overview")).toEqual({});
    for (const field of ["project", "limit", "offset", "severity", "disposition", "kind", "q"]) {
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
      residuals: { state: "read", data: { open: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } },
      milestones: { state: "read", data: { milestones: [], issues: [], unassignedIssues: 0 } },
      issueFlow: { state: "unavailable", reason: "the store answered with an error" },
    } satisfies OverviewDTO;
    expect(Object.keys(overview)).toEqual(["residuals", "milestones", "issueFlow"]);
    expect(overview.milestones.state).toBe("read");
    const declared: DashboardViewData["overview"] = overview;
    expect(declared.issueFlow).toEqual({ state: "unavailable", reason: "the store answered with an error" });
  });
});

const STARTED_AT = "2026-09-18T00:00:00.000Z";

function readMember<T>(member: OverviewMember<T>): T {
  if (member.state !== "read") throw new Error(`expected a read member, received ${member.state}: ${member.reason}`);
  return member.data;
}

async function storeRevision(context: StoreContext): Promise<number> {
  return (await readCollaborationAuthority(context)).revision;
}

/**
 * A repository collaboration store with one milestone and issues across three
 * of the five severities.
 */
async function scopedOverviewWorkspace(name: string): Promise<StoreContext> {
  const context = await workspace(name);

  await addMilestone(
    context,
    { name: "Read boundary", effortSessions: 3, ordinal: 0 },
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
    const envelope = await readDashboardView({ context, view: "overview" });
    const overview = envelope.data as OverviewDTO;

    expect(Object.keys(overview)).toEqual(["residuals", "milestones", "issueFlow"]);
    // Residuals: all five severity literals, the two empty ones as 0, and
    // `open` equals their sum (D20: the total is never a second query).
    expect(overview.residuals).toEqual({
      state: "read",
      data: { open: 6, bySeverity: { critical: 2, high: 1, medium: 0, low: 0, nit: 3 } },
    });

    const milestones: MilestoneRead = readMember(overview.milestones);
    expect(milestones.milestones.map((milestone) => milestone.name)).toEqual(["Read boundary"]);
    expect(milestones.milestones.map((milestone) => milestone.effortSessions)).toEqual([3]);

    // Issue flow: the repository series reconciles with the open total. see packages/engine/src/application/dashboard-view.ts
    expect(readMember(overview.issueFlow).currentOpen).toBe(6);

    // One envelope, one revision: every member came from the same read.
    expect(typeof envelope.storeRevision).toBe("number");
    // see docs/specs/architecture/store-authority.md - Collaboration-only: the projection and the execution store were never
    // observed, so the envelope reports no execution evidence at all.
    expect(envelope.projection.observed).toBe(false);
    expect(envelope.execution).toBeNull();
  });

  test("overview exposes only repository members and refuses project selectors", async () => {
    const context = await workspace("overview-repository-");
    await captureIssue(
      context,
      {
        title: "Residual I-1",
        severity: "high",
        kind: "bug",
        impact: "The overview states one repository scope",
        acceptance: "The overview exposes repository members only",
        sourceIdentity: "I-1",
        rootCauseKey: "I-1",
        acceptanceKey: "I-1",
        occurrenceKey: "I-1",
        sourceKind: "test",
        location: "dashboard-view.test.ts",
        observedBehavior: "Residual I-1",
        evidence: ["isolated fixture"],
        discoveredAt: RECORDED_AT,
      },
      { actor: "project-manager", operationId: "capture-I-1" },
    );
    const overview = (await readDashboardView({ context, view: "overview" })).data as OverviewDTO;
    expect(overview).not.toHaveProperty("projectId");
    expect(overview).not.toHaveProperty("projects");
    expect(readMember(overview.residuals).open).toBe(1);
    expect(readMember(overview.milestones)).toEqual({ milestones: [], issues: [], unassignedIssues: 1 });
    await expect(
      readDashboardView({ context, view: "overview", params: { project: "proj-a" } }),
    ).rejects.toThrow(/"project" is not a supported overview query parameter/);
  });

  test("an empty repository overview answers every member with data", async () => {
    const context = await workspace("overview-empty-repository-");

    const overview = (await readDashboardView({ context, view: "overview" })).data as OverviewDTO;
    expect(Object.keys(overview)).toEqual(["residuals", "milestones", "issueFlow"]);
    expect(readMember(overview.residuals)).toEqual({
      open: 0,
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 },
    });
    expect(readMember(overview.milestones)).toEqual({ milestones: [], issues: [], unassignedIssues: 0 });
    expect(readMember(overview.issueFlow).currentOpen).toBe(0);
  });

  test("an unreadable execution projection cannot empty the overview", async () => {
    const context = await workspace("overview-projection-unavailable-");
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

    const envelope = await readDashboardView({ context, view: "overview" });
    const overview = envelope.data as OverviewDTO;
    expect(envelope.projection.observed).toBe(false);
    expect(envelope.projection.generation).toBeNull();
    expect(envelope.execution).toBeNull();
    for (const member of [overview.residuals, overview.milestones, overview.issueFlow] as const) {
      expect(member.state).toBe("read");
    }
  });

  test("a collaboration store missing a required table refuses the overview instead of claiming zero", async () => {
    const context = await workspace("overview-unavailable-");
    const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      lane.exec("drop table milestones");
      lane.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    } finally {
      lane.close();
    }

    const failure = await readDashboardView({ context, view: "overview" }).catch((error: unknown) => error);
    expect(dashboardFailure(failure)).toMatchObject({ code: "collaboration.unreadable" });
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
    expect((envelope.data as OverviewDTO).milestones).toMatchObject({ state: "read" });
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

    const detail = await readDashboardView({ context, view: "issue-detail", id: REMOTE_IDS.providerOnlyIssueId });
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
