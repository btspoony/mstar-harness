/**
 * CLI store-read transport -- the dashboard API surface (P6).
 *
 * Every case runs the real adapter against the real engine read boundary and a
 * real temporary store (`node:sqlite`), asserting observable contracts: the
 * route table, the query-parameter refusals, and the envelopes each view
 * answers with. No mocked database exists anywhere in this proof.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import * as storeDb from "@mstar-harness/engine/kernel";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { RemoteCollaborationFixture, REMOTE_PROJECT, TRACKED_BRANCH } from "./support/remote-collaboration-fixture";
import { MIGRATION_MANIFEST_VERSION, MIGRATION_VOCABULARY, activateStore, applyStoreMigration, ensureCollaborationAuthority, refreshProjections, withStoreRead, type IssueFlow, type IterationListDTO, type MigrationEntryMapping, type MigrationManifest, type WorkflowListDTO } from "@mstar-harness/engine/application";
import { captureIssue, closeIssue, getIssue, listIssues } from "@mstar-harness/engine/application/issue";
import { ACTIVATION_PROTOCOL_VERSION, initializeCollaborationStore, initializeStore, openCollaborationStore, openStore, resolveCollaborationLocation, type ActivationAttestation, type CaptureInput, type IssueDetail, type IssuePage, type StoreContext } from "@mstar-harness/engine/kernel";
import { readExecutionAuthority } from "@mstar-harness/engine/workflow";
import {
  dashboardFailure,
  dashboardFilters,
  readDashboardView,
  resolveDashboardRoute,
} from "../../commands/src/dashboard/store-read";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-store-read-cli-"));
const RECORDED_AT = "2026-09-18T02:00:00.000Z";

const LANE_HOME = join(ROOT, "lane-home");
mkdirSync(LANE_HOME, { recursive: true });
let laneHomeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  laneHomeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => LANE_HOME);
});
afterAll(() => {
  laneHomeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

let repoSequence = 0;

async function workspace(name: string, initialize = true, lane = true): Promise<{ dir: string; harness: string; context: StoreContext }> {
  const dir = mkdtempSync(join(ROOT, name));
  execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(join(dir, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${repoSequence++}\n`);
  const harness = join(dir, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context: StoreContext = { harnessDir: harness, checkoutRoot: dir };
  if (lane) await ensureCollaborationAuthority(context);
  if (initialize) {
    const handle = await initializeStore(context);
    handle.close();
  }
  return { dir, harness, context };
}

async function laneRevision(context: StoreContext): Promise<number> {
  const handle = await openCollaborationStore(context, "read");
  try {
    const row = handle.db.prepare("select revision from collaboration_meta where id = 1").get();
    if (row === null || typeof row !== "object" || !("revision" in row) || typeof row.revision !== "number") {
      throw new Error("the fixture lane records no readable collaboration_meta singleton");
    }
    return row.revision;
  } finally {
    handle.close();
  }
}

function activationAttestation(): ActivationAttestation {
  return {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: "2026-09-18T00:00:00.000Z",
    operator: { actor: "fixture-operator", authorizationRef: "store-read fixture" },
    consumers: [
      {
        entryId: "coordinator-omp",
        kind: "coordinator",
        entrypoint: "/Users/op/.omp/plugins/mstar/packages/cli/dist/index.js",
        runtime: "node",
        runtimeVersion: "99.0.0",
        version: "0.0.0-synthetic",
        current: true,
        disposition: "reloaded",
      },
    ],
    stoppedSessions: [],
  };
}

async function seedIssue(context: StoreContext, title: string, severity: CaptureInput["severity"], disposition: "open" | "resolved" = "open"): Promise<void> {
  const captured = await captureIssue(context, {
    title, severity, kind: "bug",
    impact: "Dashboard consumer observes this issue", acceptance: "Dashboard returns its stored disposition",
    sourceIdentity: title, rootCauseKey: title, acceptanceKey: title, occurrenceKey: title,
    sourceKind: "test", location: "store-read.test.ts", observedBehavior: title,
    evidence: ["isolated fixture"], discoveredAt: RECORDED_AT,
  }, { actor: "project-manager", operationId: `capture-${title}` });
  if (disposition === "resolved") {
    await closeIssue(context, captured.issueId, disposition, {
      reason: "Fixture acceptance met", references: ["fixture"], alignmentRef: "QA gate: Approve — fixture",
    }, { actor: "project-manager", operationId: `close-${title}`, expectedRevision: captured.revision });
  }
}

describe("route table", () => {
  test("resolves exactly the fixed API routes", () => {
    expect(resolveDashboardRoute("/api/issues")).toEqual({ view: "issues" });
    expect(resolveDashboardRoute("/api/issue-flow")).toEqual({ view: "issue-flow" });
    expect(resolveDashboardRoute("/api/workflows")).toEqual({ view: "workflows" });
    expect(resolveDashboardRoute("/api/iterations")).toEqual({ view: "iterations" });
    expect(resolveDashboardRoute("/api/milestones")).toEqual({ view: "milestones" });
    expect(resolveDashboardRoute("/api/runtime")).toEqual({ view: "runtime" });
    // see packages/engine/src/application/store-read.ts — The aggregated read is a list-shaped route with no detail form, so its path takes no id decode.
    expect(resolveDashboardRoute("/api/overview")).toEqual({ view: "overview" });
    expect(resolveDashboardRoute("/api/issues/I-000001")).toEqual({ view: "issue-detail", id: "I-000001" });
    expect(resolveDashboardRoute("/api/issues/I%2D1")).toEqual({ view: "issue-detail", id: "I-1" });
    expect(resolveDashboardRoute("/api/workflows/wf-read")).toEqual({ view: "workflow-detail", id: "wf-read" });
    expect(resolveDashboardRoute("/api/iterations/iter-read")).toEqual({ view: "iteration-detail", id: "iter-read" });
  });

  test("refuses or ignores everything else instead of guessing a view", () => {
    for (const pathname of [
      "/",
      "/api",
      "/api/",
      "/api/issues/",
      "/api/issue-flow/I-1",
      "/api/roadmap/deep/path",
      "/api/overview/proj-a",
      "/api/project",
      "/api/projects",
      "/api/issues/../../etc/passwd",
      "//api/issues",
    ]) {
      expect(resolveDashboardRoute(pathname)).toBeNull();
    }
    // A single segment that decodes to a traversal id is refused, not mapped.
    expect(() => resolveDashboardRoute("/api/issues/%2e%2e")).toThrow(/single safe id/);
    expect(() => resolveDashboardRoute("/api/issues/a%2Fb")).toThrow(/single safe id/);
  });
});

describe("query-parameter refusals", () => {
  test("accepts the contract's fields with the contract's defaults", () => {
    expect(dashboardFilters("issues")).toEqual({ issue: {} });
    expect(dashboardFilters("issues", { disposition: "open", kind: "bug", severity: "high", q: "race", limit: "10", offset: "5" })).toEqual({
      issue: { disposition: "open", kind: "bug", severity: "high", query: "race", limit: 10, offset: 5 },
    });
    expect(dashboardFilters("workflows", { limit: "2", offset: "0" })).toEqual({ limit: 2, offset: 0 });
    for (const view of ["workflows", "iterations", "overview", "milestones", "issue-flow"] as const) {
      expect(() => dashboardFilters(view, { project: "proj-a" })).toThrow(/not a supported .* query parameter/);
    }
    expect(dashboardFilters("iteration-detail", {}, "iter-read")).toEqual({ id: "iter-read" });
    expect(dashboardFilters("milestones", {})).toEqual({});
    expect(dashboardFilters("overview", {})).toEqual({});
    expect(() => dashboardFilters("projects" as never, {})).toThrow(/unknown dashboard view "projects"/);
    expect(dashboardFilters("issue-flow", {})).toEqual({});
  });

  test("rejects unknown enums, bad pages, excessive search and unknown fields", () => {
    const cases: Array<[() => unknown, RegExp]> = [
      [() => dashboardFilters("issues", { disposition: "fixed" }), /disposition must be one of/],
      [() => dashboardFilters("issues", { kind: "toString" }), /kind must be one of/],
      [() => dashboardFilters("issues", { severity: "blocker" }), /severity must be one of/],
      [() => dashboardFilters("issues", { limit: "201" }), /limit must be an integer between 1 and 200/],
      [() => dashboardFilters("issues", { limit: "0" }), /limit must be an integer between 1 and 200/],
      [() => dashboardFilters("issues", { limit: "1.5" }), /limit must be a nonnegative integer/],
      [() => dashboardFilters("issues", { offset: "-1" }), /offset must be a nonnegative integer/],
      [() => dashboardFilters("issues", { q: "x".repeat(201) }), /at most 200 characters/],
      [() => dashboardFilters("issues", { unknown: "1" }), /not a supported issues query parameter/],
      [() => dashboardFilters("issues", { project: "proj-a" }), /not a supported issues query parameter/],
      [() => dashboardFilters("issue-detail"), /requires an id/],
      [() => dashboardFilters("milestones", { project: "proj-a" }), /not a supported milestones query parameter/],
      [() => dashboardFilters("projects" as never, { project: "proj-a" }), /unknown dashboard view "projects"/],
    ];
    for (const [run, message] of cases) {
      expect(run).toThrow(message);
    }
    expect(dashboardFilters("issues", { q: "x".repeat(200) })).toEqual({ issue: { query: "x".repeat(200) } });
  });
});

describe("a document edit during the read is never paired with a stale page", () => {
  function documentQuery(run: (context: StoreContext) => { title: string }) {
    return {
      view: "document-race",
      needsProjection: false,
      documents: "required" as const,
      collaboration: null,
      execution: "not-requested" as const,
      run: (sources: { context: StoreContext }) => ({ data: run(sources.context) }),
    } as never;
  }

  // see packages/engine/src/application/store-read.ts - discovery reads the roots the workflow and
  // iteration views consume (`plans`, `iterations`), so a token-moving fixture lives in one of those.
  function writePlan(plans: string, title: string): void {
    mkdirSync(plans, { recursive: true });
    writeFileSync(
      join(plans, "plan-race.md"),
      `---\nplan_id: plan-race\ntitle: ${title}\n---\n\n# ${title}\n`,
    );
  }

  type ProbeEnvelope = { data: { title: string }; documentToken?: string };

  test("an edit between the row scan and the token scan is retried, not joined", async () => {
    const { context } = await workspace("document-race-");
    const plans = storeDb.resolvePlanDir(context.harnessDir);
    writePlan(plans, "Old title");

    let attempts = 0;
    const titles: string[] = [];
    const envelope = (await withStoreRead(
      context,
      documentQuery((readContext) => {
        attempts += 1;
        const title = storeDb.listDocuments(readContext, { rootKinds: ["plans"] })[0]?.title ?? "";
        titles.push(title);
        if (attempts === 1) writePlan(plans, "New title");
        return { title };
      }),
    )) as ProbeEnvelope;

    expect(attempts).toBe(2);
    expect(titles).toEqual(["Old title", "New title"]);
    expect(envelope.data.title).toBe("New title");
    const settled = (await withStoreRead(context, documentQuery(() => ({ title: "probe" })))) as ProbeEnvelope;
    expect(envelope.documentToken).toBe(settled.documentToken);
  });

  test("a document set that keeps moving is refused, not answered", async () => {
    const { context } = await workspace("document-race-always-");
    const plans = storeDb.resolvePlanDir(context.harnessDir);
    let attempts = 0;
    const pending = withStoreRead(
      context,
      documentQuery(() => {
        attempts += 1;
        writePlan(plans, `Attempt ${attempts}`);
        return { title: "row" };
      }),
    );
    await expect(pending).rejects.toThrow(/store\.read-unstable/);
    expect(attempts).toBe(2);
  });
});

describe("dashboard views over a real store", () => {
  test("the envelope carries a document token that moves with a document edit under a consumed root", async () => {
    const { context } = await workspace("document-token-");
    const first = await readDashboardView({ context, view: "iterations" });
    const token = first.documentToken ?? "";
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect((await readDashboardView({ context, view: "iterations" })).documentToken).toBe(token);

    // see packages/engine/src/application/store-read.ts - discovery reads the roots the workflow and
    // iteration views consume (`plans`, `iterations`), so the edit lands in one of those.
    const iterations = join(context.harnessDir, "iterations", "iter-token");
    mkdirSync(iterations, { recursive: true });
    writeFileSync(
      join(iterations, "delivery-compass.md"),
      "---\niteration_id: iter-token\nstatus: active\nstart_date: 2026-09-18\nplans: []\n---\n\n# iter-token delivery compass\n",
    );

    const edited = await readDashboardView({ context, view: "iterations" });
    expect(edited.documentToken).not.toBe(token);
    expect(edited.storeRevision).toBe(first.storeRevision);
  });

  test("issues answers the default open-only page with the envelope and the issue domain's own reader", async () => {
    const { context } = await workspace("issues-");
    await seedIssue(context, "critical open", "critical");
    await seedIssue(context, "medium open", "medium");
    await seedIssue(context, "resolved", "high", "resolved");

    const envelope = await readDashboardView({ context, view: "issues" });
    const page = envelope.data as IssuePage;
    const direct = await listIssues(context, {});
    const { collaboration: pageEvidence, ...directPage } = direct;
    expect(page).toEqual(directPage);
    expect(pageEvidence).toMatchObject({ completeness: "complete", revision: direct.storeRevision });
    expect(page.items.map((item) => item.id)).toEqual(["I-000001", "I-000002"]);
    expect(envelope.storeRevision).toBe(await laneRevision(context));
    expect(envelope.projection.freshness).toBe("unavailable");

    const filtered = await readDashboardView({
      context,
      view: "issues",
      params: { disposition: "resolved", severity: "high", q: "resolv" },
    });
    expect((filtered.data as IssuePage).items.map((item) => item.id)).toEqual(["I-000003"]);
  });

  test("issue-detail answers the issue domain's own reader and refuses an unknown id", async () => {
    const { context } = await workspace("detail-");
    await seedIssue(context, "detail row", "low");

    const envelope = await readDashboardView({ context, view: "issue-detail", id: "I-000001" });
    const direct = await getIssue(context, "I-000001");
    const { collaboration: detailEvidence, ...directDetail } = direct;
    expect(envelope.data as IssueDetail).toEqual(directDetail);
    expect(detailEvidence).toMatchObject({
      completeness: "complete",
      revision: envelope.storeRevision,
      scope: { kind: "query", key: "issue:I-000001" },
    });

    const failure = await readDashboardView({ context, view: "issue-detail", id: "I-999999" }).catch((error: unknown) => error);
    expect(dashboardFailure(failure)).toMatchObject({ code: "issue.not-found" });
  });

  test("issue-flow returns the dated buckets, the unknown-date counts and the current open total", async () => {
    const { context, harness } = await workspace("flow-", true, false);
    await initializeCollaborationStore(resolveCollaborationLocation(context));
    const relativePath = "proj-a/residuals.json";
    const projectDir = join(harness, "projects", "proj-a");
    mkdirSync(projectDir, { recursive: true });
    const entry = (overrides: Record<string, unknown>) => ({
      source: "fixture", scope: "plan-scope", decision: "defer", owner: "pm",
      target: "next-iteration", tracking: "issue", source_plan: "plan-fixture",
      ...overrides,
    });
    const entries = [
      entry({ id: "R1", title: "dated", severity: "high", registered_at: "2026-09-01" }),
      entry({ id: "R2", title: "undated", severity: "high" }),
      entry({ id: "R3", title: "retired", severity: "low", lifecycle: "wont-fix", registered_at: "2026-09-02", closed_at: "2026-09-03" }),
    ];
    writeFileSync(join(projectDir, "residuals.json"), JSON.stringify({ entries: { "plan-fixture": entries } }));
    const manifest: MigrationManifest = {
      version: MIGRATION_MANIFEST_VERSION,
      controlRoot: harness,
      sources: [{
        project: "proj-a",
        relativePath,
        sha256: "synthetic-source-input",
        bytes: Buffer.byteLength(JSON.stringify(entries), "utf8"),
        entryCount: entries.length,
        openCount: 2,
        closedCount: 1,
      }],
      sourceSetDigest: "synthetic-source-set-input",
      mappings: entries.map((raw, index) => {
        const lifecycle = typeof raw.lifecycle === "string" ? raw.lifecycle : "open";
        return {
          source: { registerPath: relativePath, project: "proj-a", bucket: "plan-fixture", entryId: String(raw.id) },
          classification: "issue",
          rationale: null,
          disposition: MIGRATION_VOCABULARY.lifecycle[lifecycle] ?? "open",
          severity: MIGRATION_VOCABULARY.severity[String(raw.severity)] ?? "medium",
          kind: MIGRATION_VOCABULARY.kind,
          proposedIssueId: `I-${String(index + 1).padStart(6, "0")}`,
          legacy: {
            lifecycle: typeof raw.lifecycle === "string" ? raw.lifecycle : null,
            decision: typeof raw.decision === "string" ? raw.decision : null,
            severity: typeof raw.severity === "string" ? raw.severity : null,
            closedAt: typeof raw.closed_at === "string" ? raw.closed_at : null,
          },
          legacyJson: JSON.stringify(raw),
        } satisfies MigrationEntryMapping;
      }),
      unresolved: [],
      vocabulary: MIGRATION_VOCABULARY,
      retirement: { registers: [{ project: "proj-a", relativePath, sha256: "synthetic-source-input" }] },
      blocksApply: false,
    };
    const applied = await applyStoreMigration(context, manifest);
    await activateStore(context, applied, activationAttestation());

    const envelope = await readDashboardView({ context, view: "issue-flow" });
    const flow = envelope.data as IssueFlow;
    expect(flow.unknownCaptureDates).toBe(1);
    expect(flow.unknownClosureDates).toBe(0);
    expect(flow.currentOpen).toBe(2);
    expect(flow.incompleteHistory).toBe(true);
    expect(flow.buckets.map((bucket) => bucket.date)).toEqual(["2026-09-01", "2026-09-02", "2026-09-03"]);
    expect(flow.buckets[flow.buckets.length - 1]).toEqual({
      date: "2026-09-03",
      capturedCumulative: 2,
      retiredCumulative: 1,
      openDifference: 1,
      origin: "register-history",
    });

    await expect(readDashboardView({ context, view: "issue-flow", params: { project: "proj-a" } })).rejects.toThrow(
      /"project" is not a supported issue-flow query parameter/,
    );
    const overview = await readDashboardView({ context, view: "overview" });
    expect(overview.collaboration?.scope).toEqual({ kind: "query", key: "overview:repository" });
  });

  test("the retired roadmap view is an unknown dashboard view", async () => {
    const { context } = await workspace("roadmap-authority-");
    await expect(readDashboardView({ context, view: "roadmap" as never, params: { project: "proj-roadmap" } })).rejects.toMatchObject({
      exitCode: 2,
    });
  });

  test("projection views answer the published generation and disclose it", async () => {
    const { context } = await workspace("projection-");
    await readExecutionAuthority(context);
    const report = await refreshProjections(context);
    expect(report.freshness).toBe("current");

    const workflows = await readDashboardView({ context, view: "workflows" });
    expect(workflows.projection.freshness).toBe("current");
    // A projection view refreshes before it reads, so this request publishes
    // the current generation itself. The disclosure must match the generation
    // the store holds now, not the fixture's earlier count.
    const reader = await openStore(context, "read");
    let published: number | null;
    try {
      const row = reader.db.prepare("select generation from projection_meta where id = 1").get();
      published = typeof row === "object" && row !== null && "generation" in row && typeof row.generation === "number"
        ? row.generation
        : null;
    } finally {
      reader.close();
    }
    expect(workflows.projection.generation).toBe(published);
    expect(workflows.data as WorkflowListDTO).toEqual({ items: [], total: 0 });

    const iterations = await readDashboardView({ context, view: "iterations" });
    expect(iterations.data as IterationListDTO).toEqual({ items: [], total: 0 });

    // see packages/cli/test/store-read.test.ts - // note: The retired roadmap view is not a view any more: it refuses as an unknown view.
    await expect(readDashboardView({ context, view: "roadmap" as never })).rejects.toMatchObject({ exitCode: 2 });
  });

  test("a missing or staged authority fails with a structured code, never an empty page", async () => {
    const identified = await workspace("no-lane-", true);
    await rmSync(resolveCollaborationLocation(identified.context).dbPath, { force: true });
    const uninitialized = await readDashboardView({ context: identified.context, view: "issues" }).catch((error: unknown) => error);
    expect(dashboardFailure(uninitialized)).toMatchObject({ code: "collaboration.not-initialized" });

    const stagedFixture = await workspace("staged-", true, false);
    await initializeCollaborationStore(resolveCollaborationLocation(stagedFixture.context));
    const staged = await readDashboardView({ context: stagedFixture.context, view: "issue-flow" }).catch((error: unknown) => error);
    expect(dashboardFailure(staged)).toMatchObject({ code: "collaboration.not-active" });
  });

  test("failures are reported as code/message, usage separately, and never as raw payloads", async () => {
    expect(dashboardFailure(new Error("boom"))).toEqual({ code: "internal-error", message: "boom" });
    const caught = (() => {
      try {
        dashboardFilters("issues", { disposition: "fixed" });
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(dashboardFailure(caught)).toEqual({
      code: "usage",
      message: expect.stringContaining("disposition must be one of"),
    });
    expect(Object.keys(dashboardFailure(caught)).sort()).toEqual(["code", "message"]);
  });

  test("collaboration command evidence: direct domain reads carry the lane observation", async () => {
    const { context } = await workspace("command-evidence-");
    await seedIssue(context, "evidence row", "low");
    const revision = await laneRevision(context);

    const page = await listIssues(context, {});
    expect(page.collaboration).toMatchObject({ completeness: "complete", revision });
    expect(page.collaboration.scope.kind).toBe("query");
    expect(page.collaboration.scope.key.startsWith("issues:")).toBe(true);
    expect(Number.isNaN(Date.parse(page.collaboration.asOf))).toBe(false);

    const issueId = page.items[0]?.id;
    if (issueId === undefined) throw new Error("the evidence fixture seeded no issue");
    const detail = await getIssue(context, issueId);
    expect(detail.collaboration).toMatchObject({
      completeness: "complete",
      revision,
      scope: { kind: "query", key: `issue:${issueId}` },
    });

    const milestonePage = await readDashboardView({ context, view: "milestones" });
    expect(milestonePage.collaboration).toMatchObject({ completeness: "complete", revision });
    expect(milestonePage.collaboration.scope).toEqual({ kind: "milestone", key: "milestones:repository" });
  });

  test("each source observation is stamped at its own snapshot, not at request time", async () => {
    const { context } = await workspace("as-of-");
    await seedIssue(context, "as-of row", "low");
    const realOpen = storeDb.openStore;
    const realOpenCollaboration = storeDb.openCollaborationStore;
    const pause = () => new Promise((resolve) => setTimeout(resolve, 40));

    let collaborationOpenedAt: string | null = null;
    let collaborationOpens = 0;
    const collaborationSpy = spyOn(storeDb, "openCollaborationStore").mockImplementation(async (ctx, mode, expected) => {
      await pause();
      const handle = await realOpenCollaboration(ctx, mode, expected);
      collaborationOpens += 1;
      collaborationOpenedAt = new Date().toISOString();
      return handle;
    });
    let overview;
    try {
      overview = await readDashboardView({ context, view: "overview" });
    } finally {
      collaborationSpy.mockRestore();
    }
    // see docs/specs/architecture/store-authority.md - `overview` is a collaboration-only aggregate: it opens no
    // execution store, so this read publishes no execution observation.
    expect(overview.execution).toBeNull();
    expect(collaborationOpens).toBe(1);
    const collaborationAsOf = Date.parse(overview.collaboration!.asOf!);
    expect(Number.isNaN(collaborationAsOf)).toBe(false);
    expect(collaborationAsOf).toBeGreaterThanOrEqual(Date.parse(collaborationOpenedAt!));

    // see docs/specs/architecture/store-authority.md - `runtime` is the execution-only display read, so it proves the
    // same property on the source the Overview does not open.
    let executionOpenedAt: string | null = null;
    let executionOpens = 0;
    const executionSpy = spyOn(storeDb, "openStore").mockImplementation(async (ctx, mode, options) => {
      await pause();
      const handle = await realOpen(ctx, mode, options);
      executionOpens += 1;
      executionOpenedAt = new Date().toISOString();
      return handle;
    });
    let runtime;
    try {
      runtime = await readDashboardView({ context, view: "runtime" });
    } finally {
      executionSpy.mockRestore();
    }
    expect(runtime.collaboration).toBeNull();
    expect(executionOpens).toBe(1);
    const executionAsOf = Date.parse(runtime.execution!.asOf as string);
    expect(Number.isNaN(executionAsOf)).toBe(false);
    expect(executionAsOf).toBeGreaterThanOrEqual(Date.parse(executionOpenedAt!));
  });
});
test("dashboard issue-detail takes no project selector", () => {
  expect(() => dashboardFilters("issue-detail", { project: "fixture-project" }, "11111111-1111-4111-8111-111111111111")).toThrow(
    /"project" is not a supported issue-detail query parameter/,
  );
  expect(dashboardFilters("issue-detail", {}, "I-000001")).toEqual({ id: "I-000001" });
});

describe("remote collaboration bootstrap at the CLI boundary", () => {
  const hosts: RemoteCollaborationFixture[] = [];

  function host(): RemoteCollaborationFixture {
    const created = new RemoteCollaborationFixture("remote-bootstrap-cli");
    hosts.push(created);
    return created;
  }

  afterEach(() => {
    for (const created of hosts.splice(0)) created.dispose();
  });

  function rowCount(db: DatabaseSync, table: string): number {
    const row = db.prepare(`select count(*) as n from ${table}`).get();
    return row !== null && typeof row === "object" && "n" in row && typeof row.n === "number" ? row.n : -1;
  }

  function seedPriorExecutionLane(storePath: string): void {
    const db = new DatabaseSync(storePath);
    const at = "2026-11-21T00:00:00.000Z";
    try {
      db.prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) " +
          "values ('wf-sandbox-a', 1, 'session-a', ?, ?, ?)",
      ).run(JSON.stringify({ schema_version: 2, id: "wf-sandbox-a", type: "plan", status: "running" }), at, at);
      db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
          "values ('wf-sandbox-a', 'coordinator', 'session-a', 1, 1, 'active', ?)",
      ).run(at);
      db.prepare(
        "insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values ('wf-sandbox-a', 1, 1, ?)",
      ).run(JSON.stringify({ owner: "sandbox-a" }));
    } finally {
      db.close();
    }
  }

  test("remote bootstrap: an unbound checkout refuses and creates no execution state", () => {
    const fixture = host();
    fixture.publish(1);
    const sandbox = fixture.sandbox("unbound");

    expect(sandbox.status().data.binding).toMatchObject({ state: "unbound" });
    const refused = sandbox.init();
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("collaboration.stale-binding");
    expect(refused.recovery).toContain("mstar store collaboration remote bind --harness <abs> --input <file|->");
    expect(refused.recovery).toContain("mstar store init --harness <abs>");
    expect(existsSync(join(sandbox.harness, "store.db"))).toBe(false);
    expect(sandbox.bind(fixture.verify()).exitCode).toBe(0);
    expect(sandbox.init().exitCode).toBe(0);
  });

  test("remote observation: a fresh sandbox bootstraps from Git and a host snapshot, then reads it", () => {
    const fixture = host();
    fixture.publish(1);
    const sandboxA = fixture.sandbox("a");
    const sandboxB = fixture.sandbox("b");

    expect(sandboxA.bind(fixture.verify()).ok).toBe(true);
    const aInitialized = sandboxA.init();
    expect(aInitialized.exitCode).toBe(0);
    const aExecutionId = aInitialized.data.storeId;
    seedPriorExecutionLane(join(sandboxA.harness, "store.db"));

    const bound = sandboxB.bind(fixture.verify());
    expect(bound.exitCode).toBe(0);
    expect(bound.data.binding).toMatchObject({ version: 3, mode: "remote", generation: 1 });
    const awaitingSnapshot = sandboxB.status();
    expect(awaitingSnapshot.data.available).toBe(false);
    expect(awaitingSnapshot.data.project).toEqual(expect.objectContaining({
      scope: expect.objectContaining({ provider: "linear", projectId: REMOTE_PROJECT.projectId }),
      revision: 0,
      completeness: "unavailable",
    }));

    const initialized = sandboxB.init();
    expect(initialized.exitCode).toBe(0);
    expect(initialized.data.collaboration).toMatchObject({ mode: "remote", state: "active" });
    expect(initialized.data.storeId).not.toBe(aExecutionId);
    const bStore = new DatabaseSync(join(sandboxB.harness, "store.db"));
    try {
      for (const table of ["execution_workflows", "execution_sessions", "execution_integration_leases"]) {
        expect(rowCount(bStore, table)).toBe(0);
      }
    } finally {
      bStore.close();
    }

    const observed = sandboxB.observe(fixture.observe(REMOTE_PROJECT, 0));
    expect(observed.exitCode).toBe(0);
    expect(observed.data).toMatchObject({ revision: 1, completeness: "complete" });

    const status = sandboxB.status();
    expect(status.data.available).toBe(true);
    expect(status.data.project).toEqual(expect.objectContaining({
      scope: expect.objectContaining({ provider: "linear", projectId: REMOTE_PROJECT.projectId }),
      revision: 1,
      completeness: "complete",
      freshness: "fresh",
    }));

    const listed = sandboxB.runJson(["issue", "list", "--harness", sandboxB.harness]);
    expect(listed.exitCode).toBe(0);
    expect(listed.data.total).toBe(0);
    expect(listed.data.providerIssues).toEqual([
      expect.objectContaining({ nativeStatus: "Todo", title: "Observed native issue", kind: "provider-only" }),
    ]);

    expect(sandboxB.environment.HOME).toBe(sandboxB.home);
    expect(Object.keys(sandboxB.environment).sort()).toEqual(["HOME", "PATH", "TMPDIR", "TZ"]);
    for (const value of Object.values(sandboxB.environment)) {
      expect(value.includes(sandboxA.repo)).toBe(false);
      expect(value.includes(sandboxA.home)).toBe(false);
    }
    expect(fixture.cachePath(sandboxB)).not.toBe(fixture.cachePath(sandboxA));
  }, 15_000);

  test("remote bootstrap: each sandbox is a fresh clone of the tracked branch", () => {
    const fixture = host();
    fixture.publish(1);
    const sandbox = fixture.sandbox("clone");
    const git = (args: readonly string[]): string =>
      execFileSync("git", [...args], { cwd: sandbox.repo, encoding: "utf8" }).trim();

    expect(git(["rev-parse", "--abbrev-ref", "HEAD"])).toBe(TRACKED_BRANCH);
    expect(git(["config", "--get", "remote.origin.url"])).toBe(`https://${fixture.repoKey}.git`);
    expect(git(["ls-files", "--error-unmatch", ".mstarc"])).toBe(".mstarc");
  });

  test("remote bootstrap: children run the locally built CLI", () => {
    const fixture = host();
    fixture.publish(1);
    const sandbox = fixture.sandbox("built");

    expect(sandbox.entry.endsWith(join("cli", "dist", "mstar-harness.js"))).toBe(true);
    expect(existsSync(sandbox.entry)).toBe(true);
    const help = sandbox.run(["--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("mstar");
  });

  test("remote bootstrap: a moved selector refuses before execution state exists", () => {
    const fixture = host();
    fixture.publish(1);
    const sandbox = fixture.sandbox("moved");
    expect(sandbox.bind(fixture.verify()).ok).toBe(true);
    const successor = fixture.publish(2);
    expect(successor.generation).toBe(2);

    const refused = sandbox.init();
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("collaboration.stale-binding");
    expect(refused.recovery).toContain("mstar store collaboration remote bind --harness <abs> --input <file|->");
    expect(existsSync(join(sandbox.harness, "store.db"))).toBe(false);
  });

  test("remote bootstrap: an absent cache lane refuses instead of rebuilding it", () => {
    const fixture = host();
    fixture.publish(1);
    const sandbox = fixture.sandbox("absent");
    expect(sandbox.bind(fixture.verify()).ok).toBe(true);
    const cache = fixture.cachePath(sandbox);
    rmSync(cache, { force: true });
    rmSync(`${cache}-wal`, { force: true });
    rmSync(`${cache}-shm`, { force: true });

    const refused = sandbox.init();
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("remote.unavailable");
    expect(refused.message).toContain("absent");
    expect(refused.recovery).toContain("mstar store collaboration remote bind --harness <abs> --input <file|->");
    expect(existsSync(cache)).toBe(false);
    expect(existsSync(join(sandbox.harness, "store.db"))).toBe(false);
  });
});
