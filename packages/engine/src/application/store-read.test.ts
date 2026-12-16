/** see packages/engine/src/application/store-read.test.ts - store-read.test.ts -- proof for the issue-store read boundary (contract §6). Every case runs against the real read boundary, the real issue/collaboration modules, the real projection refresh, the real migration runner and the real `node:sqlite` driver in a per-test temporary harness root. No mock database exists anywhere in this proof. Covered here: - one request = one read handle and ONE read transaction: a concurrent writer (its own connection, committing during the transaction) cannot change what the envelope's view data or revisions report; - the issue views answer exactly what the issue domain's own readers answer, with stable ordering and pagination; - old-generation disclosure survives current issue edits, and an issue-only read never triggers the refresh; - unknown historical dates are counted and disclosed, never imputed into a bucket; - every terminal disposition counts as retired (no "fixed"/"resolved" metric), with the authoritative current open count reported separately; - projected workflow/iteration DTOs join the catalog by id and disclose a missing link or pin as a badge instead of guessing; - an unavailable projection is disclosed as unavailable, not as zero work; - a store that cannot be served (missing, staged) fails instead of returning an empty result set. */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs";
import * as nodeOs from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { initializeCollaborationStore, mintIssueRef, writeCollaborationBinding } from "../kernel/collaboration-store.js";
import { bindRemoteAuthority, ingestRemoteObservation, prepareRemoteAdoption, type RemoteSnapshot } from "../domains/collaboration/collaboration-remote.js";
import type { RemoteMilestone } from "../domains/collaboration/collaboration-manifest.js";
import { openRemoteReadView, setRemoteReadSampleGapForTest } from "../domains/collaboration/collaboration-remote-read.js";
import { remoteObserveDocumentSchema } from "../domains/collaboration/remote-documents.js";
import { closeIssue, getIssue, listIssues, showIssue, type Disposition, type Severity } from "./issue-use-cases.js";
import { MAX_DOCUMENT_BYTES } from "../kernel/documents.js";
import { queryMilestones, queryMilestoneNames, type MilestoneRead } from "./issue-use-cases.js";
import { assertPlanFindingsCurrent, findingsCleanupGate, observePlanFindings, readProjectBinding, registerProject as registerProjectIdentity } from "../domains/collaboration/project.js";
import { refreshProjections } from "./projection.js";
import { createExecutionWorkflow, readExecutionState, type ExecutionCaller } from "../domains/workflow/execution-store.js";
import { executionInputHash, executionInputSelection } from "../domains/workflow/coordination.js";
import { planFrontMatter } from "../plan-frontmatter.test-support.js";
import { initializeStore, openStore, storeDbPath, type StoreContext, type StoreDb } from "../kernel/store-db.js";
import {
  completeSnapshot,
  createRemoteScope,
  FIXTURE_AT,
  negativeCheck,
  partialSnapshot,
  positiveCheck,
  REMOTE_IDS,
  SECOND_IDS,
  secondCheck,
  secondSnapshot,
  submission,
} from "../remote-scope.fixture.js";
import {
  queryDashboard,
  queryIssueFlow,
  queryOpenIssueRollup,
  withStoreRead,
  type IssueFlow,
  type IterationListDTO,
  type ReadEnvelope,
  type WorkflowDTO,
} from "./store-read.js";

const ROOT = mkdtempSync(join(nodeOs.tmpdir(), "mstar-store-read-"));
const HOME = join(ROOT, "home");
mkdirSync(HOME, { recursive: true });
let homeSpy: { mockRestore(): void } | undefined;
const STARTED_AT = "2026-09-18T01:00:00.000Z";
const RECORDED_AT = "2026-09-18T02:00:00.000Z";

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

type Fixture = { dir: string; harness: string; context: StoreContext };

function activateCollaboration(context: StoreContext): void {
  const location = resolveCollaborationLocation(context);
  const db = new DatabaseSync(location.dbPath);
  let authority: { storeId: string; epoch: number } | null = null;
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
    const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    if (typeof row?.store_id === "string" && typeof row.authority_epoch === "number") {
      authority = { storeId: row.store_id, epoch: row.authority_epoch };
    }
  } finally {
    db.close();
  }
  if (authority === null) throw new Error("fixture: the staged collaboration lane records no store identity");
  writeCollaborationBinding(context, {
    repoKey: location.repoKey,
    mode: location.mode,
    storeId: authority.storeId,
    epoch: authority.epoch,
    binding: "active",
  });
}

async function workspace(name: string): Promise<Fixture> {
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
  return { dir, harness, context };
}

async function withWrite(context: StoreContext, fn: (db: StoreDb) => void): Promise<void> {
  const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    fn(db);
  } finally {
    db.close();
  }
}

async function withExecutionWrite(context: StoreContext, fn: (db: StoreDb) => void): Promise<void> {
  const handle = await openStore(context, "write");
  try {
    fn(handle.db);
  } finally {
    handle.close();
  }
}

function concurrentWriter(dbPath: string): StoreDb {
  const db = new DatabaseSync(dbPath);
  db.exec("pragma busy_timeout = 5000");
  return db;
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function writeDocument(harness: string, relative: string, content: string): void {
  writeFile(join(harness, relative), content);
}

function countMarkdownReads(): { count(): number; restore(): void } {
  let reads = 0;
  const real = nodeFs.readFileSync;
  const spy = spyOn(nodeFs, "readFileSync").mockImplementation(((path: unknown, options?: never) => {
    if (typeof path === "string" && path.endsWith(".md")) reads += 1;
    return (real as (path: unknown, options?: never) => unknown)(path, options);
  }) as never);
  return { count: () => reads, restore: () => spy.mockRestore() };
}

function planDocument(planId: string, title: string): string {
  return planFrontMatter(planId, `# ${title}\n`, { title });
}

function commitAll(dir: string, message: string): string {
  execFileSync("git", ["add", "-A"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync(
    "git",
    ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", message],
    { cwd: dir, stdio: ["ignore", "ignore", "ignore"] },
  );
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir }).toString().trim();
}

function sha256OfFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function seedGitPin(
  db: StoreDb,
  workflowId: string,
  planId: string,
  pin: { commit: string; path: string; sha256: string },
): void {
  const row = db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(workflowId, planId) as
    | { state_json: string }
    | undefined;
  if (row === undefined) throw new Error(`fixture: execution_plans(${workflowId},${planId}) is missing`);
  const state = JSON.parse(row.state_json);
  db.prepare(
    "insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash, input_pin_json) values (?, ?, 1, ?, ?, ?) " +
      "on conflict(workflow_id, plan_id) do update set input_json = excluded.input_json, input_hash = excluded.input_hash, " +
      "input_pin_json = excluded.input_pin_json",
  ).run(
    workflowId,
    planId,
    JSON.stringify(executionInputSelection(state, planId)),
    executionInputHash(state, planId),
    JSON.stringify({ commit: pin.commit, inputs: [{ path: pin.path, sha256: pin.sha256 }] }),
  );
  db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
}

function compassDocument(iterationId: string, plans: string[]): string {
  return [
    "---",
    `iteration_id: ${iterationId}`,
    "start_date: 2026-09-18",
    "status: active",
    "iteration_base_branch: main",
    "target_branch: main",
    plans.length === 0 ? "plans: []" : "plans:",
    ...plans.map((planId) => `  - ${planId}`),
    "---",
    "",
    `# ${iterationId} Delivery Compass`,
    "",
    "Reading the issue store is the whole point of this iteration.",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Issue fixtures (direct rows: the read side is what this suite proves)
// ---------------------------------------------------------------------------

type SeedIssue = {
  id: string;
  title: string;
  projectId?: string;
  kind?: string;
  severity?: Severity;
  disposition?: Disposition;
  acceptance?: string;
  /** The migration-7 association column; `null` is the unassigned default. */
  milestoneId?: string | null;
  registeredAt?: string | null;
  closedAt?: string | null;
  /** A migrated record: the imported capture occurrence carries the import marker. */
  importedOccurrence?: boolean;
  /** A migrated closure: the imported terminal transition carries the marker. */
  importedTransition?: boolean;
};

function seedIssue(db: StoreDb, seed: SeedIssue): void {
  db.prepare(
    "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, registered_at, closed_at, created_at, updated_at, revision, identity_key, milestone_id, issue_ref) " +
      "values (?, ?, ?, ?, ?, ?, 'impact', ?, ?, ?, ?, ?, 1, ?, ?, ?)",
  ).run(
    seed.id,
    seed.projectId ?? "proj-a",
    seed.title,
    seed.kind ?? "bug",
    seed.severity ?? "medium",
    seed.disposition ?? "open",
    seed.acceptance ?? "acceptance",
    seed.registeredAt ?? null,
    seed.closedAt ?? null,
    RECORDED_AT,
    RECORDED_AT,
    `identity-${seed.id}`,
    seed.milestoneId ?? null,
    mintIssueRef(),
  );
  if (seed.importedOccurrence === true) {
    db.prepare(
      "insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at, imported) " +
        "values (?, ?, 'legacy', 'src', 'rc', 'ac', 'loc', 'obs', '[]', null, ?, 1)",
    ).run(seed.id, `occ-${seed.id}`, RECORDED_AT);
  }
  if (seed.importedTransition === true) {
    db.prepare(
      "insert into issue_transitions(issue_id, from_disposition, to_disposition, occurred_at, recorded_at, reason, evidence_json, imported, issue_revision) " +
        "values (?, 'open', ?, ?, ?, 'migrated', '{}', 1, 1)",
    ).run(seed.id, seed.disposition ?? "resolved", seed.closedAt ?? null, RECORDED_AT);
  }
}

function issueCount(db: StoreDb): number {
  return (db.prepare("select count(*) as n from issues").get() as { n: number }).n;
}

const COMPASS_DOC = [
  "---",
  "iteration_id: iter-read",
  "start_date: 2026-09-18",
  "status: active",
  "iteration_base_branch: main",
  "target_branch: main",
  "plans:",
  "  - wf-read",
  "---",
  "",
  "# iter-read Delivery Compass",
  "",
  "Reading the issue store is the whole point of this iteration.",
  "",
  "## Milestones",
  "",
  "| Milestone | Target date | Status |",
  "|-----------|-------------|--------|",
  "| Read boundary | 2026-09-20 | pending |",
  "",
].join("\n");

async function projectedWorkspace(name: string): Promise<
  Fixture & { generation: number; pin: { commit: string; path: string; sha256: string } }
> {
  const fixture = await workspace(name);
  const { context } = fixture;

  await registerProjectIdentity(
    context,
    { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
    { operationId: "proj" },
  );
  writeDocument(fixture.harness, "plans/wf-read.md", planDocument("wf-read", "Plan wf-read"));
  writeDocument(fixture.harness, "iterations/iter-read/delivery-compass.md", COMPASS_DOC);
  const pin = {
    commit: commitAll(fixture.dir, "fixture: plan and compass documents"),
    path: ".mstar/plans/wf-read.md",
    sha256: sha256OfFile(join(fixture.harness, "plans", "wf-read.md")),
  };

  // The pre-activation file route is retired (issue #428): the projection's
  // execution-ROW source is the ACTIVE execution graph, built here through the
  // real producer rather than by writing status.json / snapshot.json.
  const initialized = await readExecutionState(context);
  const caller: ExecutionCaller = { sessionId: "store-read-coordinator", role: "coordinator", workflowId: "wf-read" };
  await createExecutionWorkflow({ harnessDir: fixture.harness, caller }, {
    entry: { id: "wf-read", type: "plan", started_at: STARTED_AT, dir: "workflows/wf-read" },
    snapshot: {
      schema_version: 1, id: "wf-read", type: "plan", status: "running", started_at: STARTED_AT,
      updated_at: STARTED_AT, phase: "phase-2-execute",
      branch: { base: "main", source: "feature/wf-read", target: "main" },
      plans: [{
        id: "wf-read", title: "Plan wf-read", file: "plans/wf-read.md", status: "InProgress",
        metadata: { worktree_path: "/wt/wf-read", working_branch: "feature/wf-read" },
      }],
      delivery_kind: "development",
    } as never,
    expected: initialized.token,
    operationId: "store-read-create",
  });
  const executionHandle = await openStore(context, "write");
  try {
    executionHandle.db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?")
      .run(JSON.stringify({ progress: { status: "InProgress", summary: "half way", evidence_paths: [] } }), "wf-read", "wf-read");
    executionHandle.db.prepare(
      "insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, 1, ?)",
    ).run("wf-read", JSON.stringify({
      holder: "session-2", claimed_at: STARTED_AT, plan_id: "wf-read",
      source_branch: "feature/wf-read", target_branch: "main",
    }));
    seedGitPin(executionHandle.db, "wf-read", "wf-read", pin);
  } finally { executionHandle.close(); }

  const report = await refreshProjections(context);
  if (report.generation === null) throw new Error(`fixture: projection not published (${report.freshness})`);
  return { ...fixture, generation: report.generation, pin };
}

/** A project's milestone row, inserted directly: the read side is what this suite proves. */
function seedMilestone(
  db: StoreDb,
  seed: { id: string; name: string; projectId?: string; effortSessions?: number | null; status?: string; ordinal?: number },
): void {
  db.prepare(
    "insert into project_milestones(milestone_id, project_id, name, effort_sessions, status, ordinal, revision, created_at, updated_at) " +
      "values (?, ?, ?, ?, ?, ?, 1, ?, ?)",
  ).run(
    seed.id,
    seed.projectId ?? "proj-a",
    seed.name,
    seed.effortSessions ?? null,
    seed.status ?? "planned",
    seed.ordinal ?? 0,
    RECORDED_AT,
    RECORDED_AT,
  );
}

async function registerProject(context: StoreContext, id: string): Promise<void> {
  await registerProjectIdentity(
    context,
    { projectId: id, title: id, relativePath: id },
    { operationId: `proj-${id}` },
  );
}

function milestoneRows(read: MilestoneRead): unknown[] {
  return read.milestones.map((milestone) => [
    milestone.milestoneId,
    milestone.projectId,
    milestone.name,
    milestone.ordinal,
    milestone.totalIssues,
    milestone.openIssues,
    milestone.resolvedIssues,
    milestone.otherRetiredIssues,
  ]);
}

// ---------------------------------------------------------------------------

describe("milestone views", () => {
  test("milestones query groups each project's milestones without cross-project bleed or row multiplication", async () => {
    const { context } = await workspace("milestone-scope-");
    await registerProject(context, "proj-a");
    await registerProject(context, "proj-b");
    await withWrite(context, (db) => {
      seedMilestone(db, { id: "M-A1", name: "A first", ordinal: 0 });
      seedMilestone(db, { id: "M-A2", name: "A second", ordinal: 1, effortSessions: 3, status: "active" });
      seedMilestone(db, { id: "M-B1", name: "B only", projectId: "proj-b", ordinal: 0 });
      // Three issues on one milestone: the join must multiply neither the
      // milestone rows nor the counts.
      seedIssue(db, { id: "I-A1", title: "a1", milestoneId: "M-A1", disposition: "open" });
      seedIssue(db, { id: "I-A2", title: "a2", milestoneId: "M-A1", disposition: "resolved", acceptance: "a2 done" });
      seedIssue(db, { id: "I-A3", title: "a3", milestoneId: "M-A1", disposition: "waived" });
      seedIssue(db, { id: "I-A4", title: "a4" });
      seedIssue(db, { id: "I-B1", title: "b1", projectId: "proj-b", milestoneId: "M-B1", disposition: "resolved" });
    });

    const envelope = await withStoreRead(context, queryMilestones("proj-a"));
    expect(envelope.data.projectId).toBe("proj-a");
    expect(milestoneRows(envelope.data)).toEqual([
      ["M-A1", "proj-a", "A first", 0, 3, 1, 1, 1],
      ["M-A2", "proj-a", "A second", 1, 0, 0, 0, 0],
    ]);
    expect(envelope.data.issues.map((issue) => [issue.id, issue.milestoneId, issue.disposition])).toEqual([
      ["I-A1", "M-A1", "open"],
      ["I-A2", "M-A1", "resolved"],
      ["I-A3", "M-A1", "waived"],
    ]);
    expect(envelope.data.issues.find((issue) => issue.id === "I-A2")?.acceptance).toBe("a2 done");
    expect(envelope.data.unassignedIssues).toBe(1);
    expect(JSON.stringify(envelope.data)).not.toContain("M-B1");

    // The other project's grouping is its own, and an absent project refuses
    // instead of answering an empty one.
    const other = await withStoreRead(context, queryMilestones("proj-b"));
    expect(milestoneRows(other.data)).toEqual([["M-B1", "proj-b", "B only", 0, 1, 0, 1, 0]]);
    expect(other.data.unassignedIssues).toBe(0);
    await expect(withStoreRead(context, queryMilestones("proj-absent"))).rejects.toMatchObject({ code: "milestone.project-not-found" });
  });

  test("a milestone status query filters one milestone and refuses without its project or id", async () => {
    const { context } = await workspace("milestone-status-");
    await registerProject(context, "proj-b");
    await registerProject(context, "proj-a");
    await withWrite(context, (db) => {
      seedMilestone(db, { id: "M-1", name: "One", ordinal: 0 });
      seedMilestone(db, { id: "M-2", name: "Two", ordinal: 1 });
      seedIssue(db, { id: "I-1", title: "first", milestoneId: "M-1" });
      seedIssue(db, { id: "I-2", title: "second", milestoneId: "M-2" });
      seedMilestone(db, { id: "M-B1", name: "Foreign", projectId: "proj-b" });
      seedIssue(db, { id: "I-3", title: "unassigned" });
    });

    const one = await withStoreRead(context, queryMilestones("proj-a", "M-1"));
    expect(milestoneRows(one.data)).toEqual([["M-1", "proj-a", "One", 0, 1, 1, 0, 0]]);
    expect(one.data.issues.map((issue) => issue.id)).toEqual(["I-1"]);
    // The unassigned count is the project's, not the filtered milestone's.
    expect(one.data.unassignedIssues).toBe(1);

    // Unknown and cross-project IDs refuse instead of answering an empty or foreign result.
    await expect(withStoreRead(context, queryMilestones("proj-a", "M-missing"))).rejects.toMatchObject({ code: "milestone.not-found" });
    await expect(withStoreRead(context, queryMilestones("proj-a", "M-B1"))).rejects.toMatchObject({ code: "milestone.project-mismatch" });
    // The standalone query is a real view request: it refuses to run outside
    // the boundary's single read transaction.
    await expect(withStoreRead(context, { view: "milestones", needsProjection: false } as never)).rejects.toMatchObject({ exitCode: 2 });
  });

  test("milestone reads neither refresh nor consume the projection, and disclose its health", async () => {
    const { context, harness } = await workspace("milestone-freshness-");
    await registerProject(context, "proj-a");
    await withWrite(context, (db) => {
      seedMilestone(db, { id: "M-1", name: "One" });
      seedIssue(db, { id: "I-1", title: "first", milestoneId: "M-1" });
    });
    writeFile(join(harness, "status.json"), "{ not json");
    const unavailable = await withStoreRead(context, queryMilestones("proj-a"));
    expect(unavailable.projection.observed).toBe(false);
    expect(unavailable.projection.generation).toBeNull();
    expect(unavailable.projection.freshness).toBe("unavailable");
    expect(unavailable.data.milestones).toHaveLength(1);
    expect(unavailable.data.milestones[0]?.totalIssues).toBe(1);

    // A project with no milestones at all is a successful empty result.
    await registerProject(context, "proj-empty");
    const empty = await withStoreRead(context, queryMilestones("proj-empty"));
    expect(empty.data).toEqual({ projectId: "proj-empty", milestones: [], issues: [], unassignedIssues: 0 });
    expect(empty.projection.freshness).toBe("unavailable");
  });

  test("milestone assignment and disposition updates are visible without a projection refresh", async () => {
    const { context, generation } = await projectedWorkspace("milestone-live-");
    await withWrite(context, (db) => {
      seedMilestone(db, { id: "M-1", name: "Live", ordinal: 0 });
      seedIssue(db, { id: "I-1", title: "unassigned yet" });
    });
    const before = await withStoreRead(context, queryMilestones("proj-a"));
    expect(before.projection.observed).toBe(false);
    expect(before.projection.generation).toBeNull();
    const beforeRevision = before.storeRevision;
    if (beforeRevision === null) throw new Error("fixture: a complete collaboration read reports its revision");
    expect(before.data.milestones[0]?.totalIssues).toBe(0);
    expect(before.data.unassignedIssues).toBe(1);

    await withWrite(context, (db) => {
      db.prepare("update issues set milestone_id = 'M-1', revision = revision + 1 where id = 'I-1'").run();
      db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    });
    const assigned = await withStoreRead(context, queryMilestones("proj-a"));
    expect(assigned.data.milestones[0]).toMatchObject({ totalIssues: 1, openIssues: 1 });
    expect(assigned.data.unassignedIssues).toBe(0);
    expect(assigned.storeRevision).toBe(beforeRevision + 1);

    await withWrite(context, (db) => {
      db.prepare("update issues set disposition = 'resolved', closed_at = ?, revision = revision + 1 where id = 'I-1'").run(RECORDED_AT);
      db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    });
    const resolved = await withStoreRead(context, queryMilestones("proj-a"));
    expect(resolved.data.milestones[0]).toMatchObject({ totalIssues: 1, openIssues: 0, resolvedIssues: 1 });

    // A milestone-only read needs no projection refresh, so a later
    // projection-consuming read adopts the unchanged published generation and
    // the milestone grouping is answered from the committed rows either way
    // (issue #428: the retired file route's status.json is no longer a
    // projection source).
    const refreshed = await withStoreRead(context, queryDashboard("workflows"));
    expect(refreshed.projection.freshness).toBe("current");
    expect(refreshed.projection.generation).toBeGreaterThanOrEqual(generation);
    const after = await withStoreRead(context, queryMilestones("proj-a"));
    expect(after.data).toEqual(resolved.data);
  });

  test("a concurrent assignment cannot change the milestone counts or revisions one read reports", async () => {
    const { context } = await workspace("milestone-snapshot-");
    await registerProject(context, "proj-a");
    await withWrite(context, (db) => {
      seedMilestone(db, { id: "M-1", name: "Snapshot" });
      seedIssue(db, { id: "I-1", title: "counted", milestoneId: "M-1" });
    });
    const dbPath = resolveCollaborationLocation(context).dbPath;
    const beforeRevision = (await withStoreRead(context, queryMilestones("proj-a"))).storeRevision;
    if (beforeRevision === null) throw new Error("fixture: a complete collaboration read reports its revision");
    const base = queryMilestones("proj-a");

    const envelope = await withStoreRead(context, {
      view: base.view,
      needsProjection: base.needsProjection,
      documents: base.documents,
      collaboration: base.collaboration,
      execution: base.execution,
      run: (sources) => {
        const first = base.run(sources).data;
        const second = base.run(sources).data;
        return { data: { first, second } };
      },
    });
    expect(envelope.storeRevision).toBe(beforeRevision);
    expect(envelope.data.first.milestones[0]?.totalIssues).toBe(1);
    expect(envelope.data.second.milestones[0]?.totalIssues).toBe(1);
    expect(envelope.data.first.issues.map((issue) => issue.id)).toEqual(["I-1"]);
    expect(envelope.data.first).toEqual(envelope.data.second);

    const writer: StoreDb = concurrentWriter(dbPath);
    try {
      seedIssue(writer, { id: "I-2", title: "late", milestoneId: "M-1" });
      writer.exec("update collaboration_meta set revision = revision + 3 where id = 1");
    } finally {
      writer.close();
    }

    const later = await withStoreRead(context, queryMilestones("proj-a"));
    expect(later.data.milestones[0]?.totalIssues).toBe(2);
    expect(later.storeRevision).toBe(beforeRevision + 3);
  });

  test("the milestone grouping answers even after the source text is gone, and an unknown project refuses", async () => {
    const { context, harness } = await projectedWorkspace("milestone-grouping-");
    await withWrite(context, (db) => {
      seedMilestone(db, { id: "M-1", name: "Read boundary", ordinal: 0, effortSessions: 3, status: "active" });
      seedMilestone(db, { id: "M-2", name: "Dashboard", ordinal: 1 });
      seedIssue(db, { id: "I-1", title: "read store", milestoneId: "M-1", acceptance: "read proof" });
      seedIssue(db, { id: "I-2", title: "render", milestoneId: "M-2" });
      seedIssue(db, { id: "I-3", title: "loose" });
    });
    const present = await withStoreRead(context, queryMilestones("proj-a"));
    expect(present.data.milestones.map((milestone) => [milestone.name, milestone.effortSessions, milestone.status, milestone.ordinal])).toEqual([
      ["Read boundary", 3, "active", 0],
      ["Dashboard", null, "planned", 1],
    ]);
    expect(present.data.issues.map((issue) => [issue.id, issue.milestoneId])).toEqual([
      ["I-1", "M-1"],
      ["I-2", "M-2"],
    ]);
    expect(present.data.unassignedIssues).toBe(1);

    // see packages/engine/src/application/store-read.test.ts - // invariant: The grouping is collaboration data read from the committed rows, and
    // the view never opens the disposable execution projection at all.
    expect(existsSync(join(harness, "projects/proj-a/roadmap.md"))).toBe(false);
    const again = await withStoreRead(context, queryMilestones("proj-a"));
    expect(again.data).toEqual(present.data);
    const { checkedAt: _checkedAt, ...againProjection } = again.projection;
    const { checkedAt: _presentCheckedAt, ...presentProjection } = present.projection;
    expect(againProjection).toEqual(presentProjection);
    expect(again.projection.observed).toBe(false);

    // see packages/engine/src/application/store-read.test.ts - // A registered project with no milestones still answers empty grouping -- never null.
    await registerProjectIdentity(
      context,
      { projectId: "proj-known-empty", title: "Known empty", relativePath: "proj-known-empty" },
      { operationId: "known-empty" },
    );
    const noContent = await withStoreRead(context, queryMilestones("proj-known-empty"));
    expect(noContent.data).toEqual({ projectId: "proj-known-empty", milestones: [], issues: [], unassignedIssues: 0 });
    await expect(withStoreRead(context, queryMilestones("proj-absent"))).rejects.toMatchObject({ code: "milestone.project-not-found" });
  });

  test("a milestone-only read of a project with no milestones answers an empty grouping", async () => {
    const { context } = await workspace("milestone-absent-");
    await registerProject(context, "proj-solo");
    await withWrite(context, (db) => {
      seedMilestone(db, { id: "M-S1", name: "Solo milestone", projectId: "proj-solo", ordinal: 0 });
      seedIssue(db, { id: "I-S1", title: "solo issue", projectId: "proj-solo", milestoneId: "M-S1", disposition: "duplicate", acceptance: "dup" });
      seedIssue(db, { id: "I-S2", title: "loose", projectId: "proj-solo" });
    });
    const envelope = await withStoreRead(context, queryMilestones("proj-solo"));
    expect(envelope.data.milestones[0]).toMatchObject({ name: "Solo milestone", totalIssues: 1, otherRetiredIssues: 1 });
    expect(envelope.data.issues[0]).toMatchObject({ id: "I-S1", disposition: "duplicate", acceptance: "dup" });
    expect(envelope.data.unassignedIssues).toBe(1);
    expect(envelope.data.projectId).toBe("proj-solo");
    // A milestone belongs to exactly one project: the other project's view
    // cannot observe it even by id.
    await registerProjectIdentity(
      context,
      { projectId: "proj-other", title: "Other", relativePath: "proj-other" },
      { operationId: "proj-other" },
    );
    const other = await withStoreRead(context, queryMilestones("proj-other"));
    expect(other.data).toEqual({ projectId: "proj-other", milestones: [], issues: [], unassignedIssues: 0 });
  });
});

// ---------------------------------------------------------------------------

describe("read envelope and transaction", () => {
  test("an execution observation publishes only its timestamp", async () => {
    const { context } = await projectedWorkspace("envelope-");
    const envelope = await withStoreRead(context, queryDashboard("workflows"));
    expect(envelope.storeRevision).toBeNull();
    expect(envelope.execution).toEqual({ asOf: expect.any(String) });
    for (const component of ["storeId", "epoch", "revision"]) {
      expect(envelope.execution).not.toHaveProperty(component);
    }
    // A projection view refreshes before it reads, so this request publishes
    // the current generation itself. The disclosure must name exactly the
    // generation the store holds now, not the fixture's earlier count.
    const handle = await openStore(context, "read");
    try {
      const published = handle.db.prepare("select generation from projection_meta where id = 1").get() as {
        generation: number | null;
      };
      expect(envelope.projection.generation).toBe(published.generation);
    } finally {
      handle.close();
    }
    expect(envelope.projection.freshness).toBe("current");
    expect(envelope.projection.builtAt).not.toBeNull();
    expect(envelope.projection.diagnostics).toEqual([]);
    expect(envelope.data.items.map((item) => item.id)).toEqual(["wf-read"]);
  });

  test("an unavailable execution observation publishes only a null timestamp and code", async () => {
    const { context } = await workspace("envelope-unavailable-");
    rmSync(storeDbPath(context), { force: true });
    const envelope = await withStoreRead(context, {
      view: "unavailable-execution",
      needsProjection: false,
      documents: "not-requested",
      collaboration: null,
      execution: "optional",
      run: () => ({ data: 0 }),
    });
    expect(envelope.execution).toEqual({ asOf: null, code: "store.not-initialized" });
    for (const component of ["storeId", "epoch", "revision"]) {
      expect(envelope.execution).not.toHaveProperty(component);
    }
  });

  test("a concurrent writer cannot change what the open read transaction reports", async () => {
    const { context } = await workspace("snapshot-");
    await withWrite(context, (db) => seedIssue(db, { id: "I-000001", title: "before", registeredAt: "2026-09-01" }));
    const dbPath = resolveCollaborationLocation(context).dbPath;
    const beforeRevision = (await withStoreRead(context, queryDashboard("issues"))).storeRevision;
    if (beforeRevision === null) throw new Error("fixture: a complete collaboration read reports its revision");

    const envelope = await withStoreRead(context, {
      view: "concurrency-probe",
      needsProjection: false,
      documents: "not-requested",
      collaboration: { scope: { kind: "query", key: "concurrency-probe" }, required: true },
      execution: "not-requested",
      run: ({ collaboration }) => {
        if (collaboration === null) throw new Error("fixture: the probe declares a required collaboration source");
        const first = issueCount(collaboration.db);
        const second = issueCount(collaboration.db);
        return { data: { first, second } };
      },
    });
    expect(envelope.data.first).toBe(1);
    expect(envelope.data.second).toBe(1);
    expect(envelope.storeRevision).toBe(beforeRevision);

    const writer: StoreDb = concurrentWriter(dbPath);
    try {
      seedIssue(writer, { id: "I-000002", title: "after", registeredAt: "2026-09-02" });
      writer.exec("update collaboration_meta set revision = revision + 7 where id = 1");
    } finally {
      writer.close();
    }

    const later = await withStoreRead(context, queryDashboard("issues", { issue: { disposition: "open" } }));
    expect(later.data.total).toBe(2);
    expect(later.storeRevision).toBe(beforeRevision + 7);
  });

  test("a missing store fails instead of returning empty findings", async () => {
    const dir = mkdtempSync(join(ROOT, "no-store-"));
    execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
    execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/no-store.git"], {
      cwd: dir,
      stdio: ["ignore", "ignore", "ignore"],
    });
    execFileSync("git", ["config", `url.${dir}.insteadOf`, "https://github.com/acme/no-store.git"], {
      cwd: dir,
      stdio: ["ignore", "ignore", "ignore"],
    });
    writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n");
    mkdirSync(join(dir, ".mstar"), { recursive: true });
    const context: StoreContext = { harnessDir: join(dir, ".mstar") };
    await expect(withStoreRead(context, queryDashboard("issues"))).rejects.toMatchObject({ code: "collaboration.not-initialized" });
    await expect(withStoreRead(context, queryIssueFlow())).rejects.toMatchObject({ code: "collaboration.not-initialized" });
    await expect(withStoreRead(context, queryDashboard("workflows"))).rejects.toMatchObject({ code: "store.not-initialized" });
  });

  test("a staged store is refused, never served as read authority", async () => {
    const { context } = await workspace("staged-");
    await withWrite(context, (db) => {
      seedIssue(db, { id: "I-000001", title: "staged finding", registeredAt: "2026-09-01" });
      db.exec("update collaboration_meta set authority_state = 'staged' where id = 1");
    });
    await expect(withStoreRead(context, queryDashboard("issues"))).rejects.toMatchObject({ code: "collaboration.not-active" });
  });

  test("a store without the projection schema refuses with the fresh-store recovery", async () => {
    const { context } = await workspace("pre-projection-");
    await withExecutionWrite(context, (db) => {
      for (const table of [
        "projection_compasses",
        "projection_leases",
        "projection_plans",
        "projection_workflows",
        "projection_sources",
        "projection_meta",
      ]) {
        db.exec(`drop table ${table}`);
      }
    });
    const failure = await withStoreRead(context, queryDashboard("workflows")).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "projection.schema-outdated" });
    expect((failure as Error).message).toContain("initialize a fresh execution store");
    expect(await withStoreRead(context, queryDashboard("issues"))).toMatchObject({ data: { total: 0 } });
  });

  test("request shapes outside the contract are usage refusals, not empty pages", async () => {
    const { context } = await workspace("usage-");
    expect(() => queryDashboard("nope" as never)).toThrow(/unknown dashboard view/);
    await expect(withStoreRead(context, { view: "issues" } as never)).rejects.toMatchObject({ exitCode: 2 });
    expect(() => queryDashboard("issue-detail")).toThrow();
    expect(() => queryDashboard("workflow-detail")).toThrow();
    expect(() => queryDashboard("issues", { issue: { limit: 201 } })).toThrow();
    expect(() => queryDashboard("issues", { issue: { offset: -1 } })).toThrow();
    await expect(withStoreRead(context, queryDashboard("issues", { issue: { kind: "toString" as never } }))).rejects.toMatchObject({
      exitCode: 2,
    });
    await expect(withStoreRead(context, queryDashboard("issues", { issue: { disposition: "fixed" as never } }))).rejects.toMatchObject({
      exitCode: 2,
    });
  });
});

describe("document discovery snapshot", () => {
  test("one request scans the corpus once before and once after the view", async () => {
    const { context } = await workspace("document-snapshot-");
    writeDocument(context.harnessDir, "iterations/iter-read/delivery-compass.md", compassDocument("iter-read", []));
    const reads = countMarkdownReads();
    try {
      const envelope = await withStoreRead(context, { ...queryDashboard("iterations"), needsProjection: false });
      expect(envelope.documentToken).toMatch(/^[0-9a-f]{64}$/);
      expect(envelope.data.items).toMatchObject([
        { iterationId: "iter-read", document: { path: ".mstar/iterations/iter-read/delivery-compass.md" } },
      ]);
    } finally {
      reads.restore();
    }
    expect(reads.count()).toBe(2);
  });

  test("a corpus edit during the read settles on one retry, and a corpus that keeps moving refuses", async () => {
    const { context } = await workspace("document-snapshot-change-");
    const base = queryDashboard("iterations");
    let invocation = 0;
    const settled = await withStoreRead(context, {
      view: base.view,
      needsProjection: false,
      documents: base.documents,
      collaboration: base.collaboration,
      execution: base.execution,
      run: (sources) => {
        if (invocation === 0) {
          writeDocument(context.harnessDir, "iterations/iter-late/delivery-compass.md", compassDocument("iter-late", []));
        }
        invocation += 1;
        return base.run(sources);
      },
    });
    expect(invocation).toBe(2);
    expect(settled.data.items).toMatchObject([{ iterationId: "iter-late" }]);
    const stable = await withStoreRead(context, { ...base, needsProjection: false });
    expect(settled.documentToken).toBe(stable.documentToken);

    let moving = 0;
    await expect(
      withStoreRead(context, {
        view: base.view,
        needsProjection: false,
        documents: base.documents,
        collaboration: base.collaboration,
        execution: base.execution,
        run: (sources) => {
          moving += 1;
          writeDocument(context.harnessDir, `iterations/iter-moving-${moving}/delivery-compass.md`, compassDocument(`iter-moving-${moving}`, []));
          return base.run(sources);
        },
      }),
    ).rejects.toMatchObject({ code: "store.read-unstable" });
  });

  test("a corpus root the document views never scan cannot refuse them", async () => {
    const { context, dir } = await workspace("document-snapshot-root-");
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n[config]\nknowledge_dir=docs/knowledge\n");
    symlinkSync(join(dir, "docs"), join(dir, "docs", "knowledge"));

    // see packages/engine/src/application/store-read.ts - a view that asks for no document fact never walks the corpus.
    const issues = await withStoreRead(context, queryDashboard("issues"));
    expect(issues.data).toMatchObject({ total: 0 });
    expect(issues.documentToken).toBeUndefined();
    expect((await withStoreRead(context, queryDashboard("projects"))).data).toMatchObject({ total: 0 });
    expect((await withStoreRead(context, queryMilestoneNames())).data).toMatchObject({ milestones: [] });

    // see packages/engine/src/application/store-read.ts - discovery reads the roots the workflow and
    // iteration views consume (`plans`, `iterations`), so a broken knowledge root is never addressed.
    const iterations = await withStoreRead(context, { ...queryDashboard("iterations"), needsProjection: false });
    expect(iterations.data).toMatchObject({ items: [], total: 0 });
    expect(iterations.documentToken).toMatch(/^[0-9a-f]{64}$/);
  });

  test("an unreadable document under a consumed root degrades to the survivors, and its own detail reports it", async () => {
    const { context, harness } = await workspace("document-snapshot-oversize-");
    writeDocument(harness, "iterations/iter-good/delivery-compass.md", compassDocument("iter-good", []));
    mkdirSync(join(harness, "iterations", "iter-huge"), { recursive: true });
    writeFileSync(join(harness, "iterations", "iter-huge", "delivery-compass.md"), Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 0x61));

    const iterations = await withStoreRead(context, { ...queryDashboard("iterations"), needsProjection: false });
    expect((iterations.data as IterationListDTO).items.map((item) => item.iterationId)).toEqual(["iter-good"]);

    const failure = await withStoreRead(context, { ...queryDashboard("iteration-detail", { id: "iter-huge" }), needsProjection: false }).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "store.read-corpus-unavailable" });
    expect(String((failure as Error).message)).toContain("iter-huge/delivery-compass.md");
  });

  test("a refused corpus entry that is not a document still refuses the read", async () => {
    const { context, harness, dir } = await workspace("document-snapshot-entry-");
    mkdirSync(join(harness, "plans"), { recursive: true });
    writeDocument(harness, "plans/plan-x.md", planDocument("plan-x", "Plan X"));
    mkdirSync(join(dir, "docs"), { recursive: true });
    symlinkSync(join(dir, "docs"), join(harness, "plans", "linked"));

    const failure = await withStoreRead(context, { ...queryDashboard("iterations"), needsProjection: false }).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "store.read-corpus-unavailable" });
    expect(String((failure as Error).message)).toContain("linked");
  });
});

describe("issue views", () => {
  test("the issues view answers the issue domain's own reader, with stable paging and filters", async () => {
    const { context } = await workspace("issues-");
    await withWrite(context, (db) => {
      seedIssue(db, { id: "I-000001", title: "critical old", severity: "critical", registeredAt: "2026-09-01" });
      seedIssue(db, { id: "I-000002", title: "high newer", severity: "high", registeredAt: "2026-09-10" });
      seedIssue(db, { id: "I-000003", title: "high older", severity: "high", registeredAt: "2026-09-02" });
      seedIssue(db, { id: "I-000004", title: "unknown activity", severity: "high", registeredAt: null });
      seedIssue(db, { id: "I-000005", title: "retired", disposition: "resolved", registeredAt: "2026-09-03", closedAt: "2026-09-04" });
      seedIssue(db, { id: "I-000006", title: "risk item", kind: "risk", severity: "low", registeredAt: "2026-09-05" });
      db.prepare(
        "insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at, imported) " +
          "values ('I-000006', 'occ-6', 'audit', 'src', 'rc', 'ac', 'src/writer.ts', 'Race in writer', '[]', '2026-09-05T00:00:00.000Z', ?, 0)",
      ).run(RECORDED_AT);
    });

    const full = await withStoreRead(context, queryDashboard("issues"));
    const domain = await listIssues(context, {});
    const { collaboration: domainEvidence, ...domainPage } = domain;
    expect(full.data).toEqual(domainPage);
    expect(domainEvidence.completeness).toBe("complete");
    // Severity rank desc, then last real activity desc with a null date last.
    expect(full.data.items.map((item) => item.id)).toEqual(["I-000001", "I-000002", "I-000003", "I-000004", "I-000006"]);

    const first = await withStoreRead(context, queryDashboard("issues", { issue: { limit: 2, offset: 0 } }));
    const second = await withStoreRead(context, queryDashboard("issues", { issue: { limit: 2, offset: 2 } }));
    const third = await withStoreRead(context, queryDashboard("issues", { issue: { limit: 2, offset: 4 } }));
    expect([...first.data.items, ...second.data.items, ...third.data.items].map((item) => item.id)).toEqual(
      full.data.items.map((item) => item.id),
    );
    expect(first.data.total).toBe(5);

    const filtered = await withStoreRead(
      context,
      queryDashboard("issues", { issue: { disposition: "open", severity: "high", kind: "bug" } }),
    );
    expect(filtered.data.items.map((item) => item.id)).toEqual(["I-000002", "I-000003", "I-000004"]);

    const searched = await withStoreRead(context, queryDashboard("issues", { issue: { query: "HIGH" } }));
    expect(searched.data.items.map((item) => item.id)).toEqual(["I-000002", "I-000003"]);

    const byEvidence = await withStoreRead(context, queryDashboard("issues", { issue: { query: "race in writer" } }));
    expect(byEvidence.data.items.map((item) => item.id)).toEqual(["I-000006"]);

    const retired = await withStoreRead(context, queryDashboard("issues", { issue: { disposition: "resolved" } }));
    expect(retired.data.items.map((item) => item.id)).toEqual(["I-000005"]);
  });

  test("issue-detail answers the issue domain's own reader", async () => {
    const { context } = await workspace("detail-");
    await withWrite(context, (db) => {
      seedIssue(db, { id: "I-000001", title: "detail", registeredAt: "2026-09-01" });
      db.prepare(
        "insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at, imported) " +
          "values ('I-000001', 'occ-1', 'audit', 'src', 'rc', 'ac', 'loc', 'obs', '[\"a note\"]', '2026-09-01T00:00:00.000Z', ?, 0)",
      ).run(RECORDED_AT);
      db.prepare("insert into provenance(issue_id, kind, target, source_hash, origin) values ('I-000001', 'capture', 'audit/x.md', 'hash', 'unscoped')").run();
    });
    const envelope = await withStoreRead(context, queryDashboard("issue-detail", { id: "I-000001" }));
    const direct = await getIssue(context, "I-000001");
    const { collaboration: detailEvidence, ...directDetail } = direct;
    expect(envelope.data).toEqual(directDetail);
    expect(detailEvidence.completeness).toBe("complete");
    if (!("occurrences" in envelope.data)) throw new Error("a local issue detail must carry its occurrence history");
    expect(envelope.data.occurrences).toHaveLength(1);
    await expect(withStoreRead(context, queryDashboard("issue-detail", { id: "I-999999" }))).rejects.toMatchObject({
      code: "issue.not-found",
    });
  });

  test("issue-detail carries issueRef and the unresolved relation shape", async () => {
    const { context } = await workspace("detail-unresolved-");
    await withWrite(context, (db) => {
      seedIssue(db, { id: "I-000001", title: "first", registeredAt: "2026-09-01" });
      seedIssue(db, { id: "I-000002", title: "second", registeredAt: "2026-09-01" });
      db.prepare("insert into relations(from_issue, relation, to_issue) values ('I-000001', 'blocks', 'I-000002')").run();
      db.prepare(
        "insert into relations(from_issue, relation, to_ref) values ('I-000002', 'related', 'mstar:issue:cccccccc-cccc-4ccc-8ccc-cccccccccccc')",
      ).run();
    });
    const detail = (await withStoreRead(context, queryDashboard("issue-detail", { id: "I-000002" }))).data;
    if (!("relations" in detail)) throw new Error("a local issue detail must carry its relations");
    expect(detail.issueRef).toMatch(/^mstar:issue:/);
    expect(detail.relations).toEqual([
      { fromIssue: "I-000001", relation: "blocks", toIssue: "I-000002", toRef: null, title: "first" },
      { fromIssue: "I-000002", relation: "related", toIssue: null, toRef: "mstar:issue:cccccccc-cccc-4ccc-8ccc-cccccccccccc", title: null },
    ]);
  });

  test("issue-detail refuses a switched source record with collaboration.operation-partial", async () => {
    const { context } = await workspace("detail-switched-");
    await withWrite(context, (db) => {
      seedIssue(db, { id: "I-000001", title: "moved", registeredAt: "2026-09-01" });
      const ref = db.prepare("select issue_ref from issues where id = 'I-000001'").get() as { issue_ref: string };
      db.prepare(
        "insert into issue_moves(operation_id, role, request_hash, issue_ref, source_issue_id, destination_issue_id, " +
          "source_authority, destination_authority, destination_project, actor, reason, phase, payload_json, payload_digest, " +
          "staged_counts, source_store_id, source_epoch, created_at, updated_at) " +
          "values ('move-switched', 'source', 'hash', ?, 'I-000001', 'I-000001', ?, 'github.com/acme/elsewhere', 'p-dest', " +
          "'project-manager', 'moved on', 'switched', '{}', 'digest', '{}', 'store-one', 1, ?, ?)",
      ).run(ref.issue_ref, resolveCollaborationLocation(context).repoKey, RECORDED_AT, RECORDED_AT);
    });
    await expect(withStoreRead(context, queryDashboard("issue-detail", { id: "I-000001" }))).rejects.toMatchObject({
      code: "collaboration.operation-partial",
    });
  });
});

describe("collaboration rollup snapshot", () => {
  async function seededRollup(name: string): Promise<StoreContext> {
    const { context } = await workspace(name);
    await registerProject(context, "proj-a");
    await registerProject(context, "proj-b");
    await withWrite(context, (db) => {
      for (let index = 1; index <= 12; index += 1) {
        seedIssue(db, {
          id: `I-${String(index).padStart(2, "0")}`,
          title: `open ${index}`,
          projectId: index % 3 === 0 ? "proj-b" : "proj-a",
          severity: index % 4 === 0 ? "critical" : index % 2 === 0 ? "low" : "nit",
          registeredAt: `2026-09-${String(10 + index).padStart(2, "0")}T00:00:00.000Z`,
        });
      }
      seedIssue(db, { id: "I-RETIRED", title: "retired", disposition: "resolved", severity: "critical" });
      db.prepare("update collaboration_meta set revision = revision + 7 where id = 1").run();
    });
    return context;
  }

  test("collaboration rollup snapshot: totals, grouping and the ten-row preview name one snapshot", async () => {
    const context = await seededRollup("rollup-snapshot-");
    const before = await withStoreRead(context, queryOpenIssueRollup());
    if (before.storeRevision === null) throw new Error("fixture: a complete collaboration read reports its revision");
    expect(before.data.totalOpen).toBe(12);
    expect(before.data.bySeverity).toEqual({ critical: 3, high: 0, medium: 0, low: 3, nit: 6 });
    expect(before.data.byProject).toEqual({ "proj-a": 8, "proj-b": 4 });
    expect(before.data.recent.map((issue) => issue.id)).toEqual([
      "I-12", "I-08", "I-04", "I-10", "I-06", "I-02", "I-11", "I-09", "I-07", "I-05",
    ]);
    expect(before.data.recent.every((issue) => issue.disposition === "open")).toBe(true);
    expect(Object.values(before.data.bySeverity).reduce((sum, count) => sum + count, 0)).toBe(before.data.totalOpen);
    expect(Object.values(before.data.byProject).reduce((sum, count) => sum + count, 0)).toBe(before.data.totalOpen);
    expect(before.storeRevision).toBeGreaterThan(7);

    const writer = concurrentWriter(resolveCollaborationLocation(context).dbPath);
    try {
      seedIssue(writer, { id: "I-13", title: "late critical", severity: "critical", registeredAt: "2026-10-01T00:00:00.000Z" });
      seedIssue(writer, { id: "I-14", title: "late nit", severity: "nit", registeredAt: "2026-10-02T00:00:00.000Z" });
      writer.exec("update collaboration_meta set revision = revision + 2 where id = 1");
    } finally {
      writer.close();
    }
    const after = await withStoreRead(context, queryOpenIssueRollup());
    expect(after.data.totalOpen).toBe(14);
    expect(after.data.bySeverity.critical).toBe(4);
    expect(after.data.bySeverity.nit).toBe(7);
    expect(after.data.byProject).toEqual({ "proj-a": 10, "proj-b": 4 });
    expect(after.data.recent).toHaveLength(10);
    expect(after.storeRevision).toBe(before.storeRevision + 2);
  });

  test("collaboration rollup snapshot: a project scope keeps its own counts, and a legitimate zero is empty", async () => {
    const context = await seededRollup("rollup-scope-");
    const whole = await withStoreRead(context, queryOpenIssueRollup());
    const scoped = await withStoreRead(context, queryOpenIssueRollup("proj-b"));
    expect(scoped.data.totalOpen).toBe(4);
    expect(scoped.data.byProject).toEqual({ "proj-b": 4 });
    expect(scoped.data.recent.map((issue) => issue.projectId)).toEqual(["proj-b", "proj-b", "proj-b", "proj-b"]);
    expect(scoped.storeRevision).toBe(whole.storeRevision);
    expect(whole.collaboration?.scope).toEqual({ kind: "repository", key: "open-issues:repository" });
    expect(scoped.collaboration?.scope).toEqual({ kind: "project", key: "proj-b" });
    expect(scoped.collaboration?.scope).not.toEqual(whole.collaboration?.scope);

    await registerProject(context, "proj-empty");
    const zero = await withStoreRead(context, queryOpenIssueRollup("proj-empty"));
    expect(zero.data).toEqual({
      totalOpen: 0,
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 },
      byProject: {},
      recent: [],
    });
    expect(() => queryOpenIssueRollup(" ")).toThrow();
  });

  test("collaboration rollup snapshot: a missing or staged lane refuses instead of totalling zero", async () => {
    const { context: staged } = await workspace("rollup-staged-");
    await withWrite(staged, (db) => db.exec("update collaboration_meta set authority_state = 'staged' where id = 1"));
    await expect(withStoreRead(staged, queryOpenIssueRollup())).rejects.toMatchObject({ code: "collaboration.not-active" });

    const dir = mkdtempSync(join(ROOT, "rollup-missing-"));
    execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
    execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/rollup-missing.git"], {
      cwd: dir,
      stdio: ["ignore", "ignore", "ignore"],
    });
    execFileSync("git", ["config", `url.${dir}.insteadOf`, "https://github.com/acme/rollup-missing.git"], {
      cwd: dir,
      stdio: ["ignore", "ignore", "ignore"],
    });
    writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n");
    mkdirSync(join(dir, ".mstar"), { recursive: true });
    await expect(withStoreRead({ harnessDir: join(dir, ".mstar") }, queryOpenIssueRollup())).rejects.toMatchObject({
      code: "collaboration.not-initialized",
    });
  });
});

describe("issue flow", () => {
  test("unknown historical dates are disclosed, never imputed into a bucket", async () => {
    const { context } = await workspace("flow-unknown-");
    await withWrite(context, (db) => {
      seedIssue(db, { id: "I-000001", title: "dated capture", registeredAt: "2026-09-01" });
      seedIssue(db, {
        id: "I-000002",
        title: "imported, no capture date",
        disposition: "resolved",
        registeredAt: null,
        closedAt: "2026-09-05",
        importedOccurrence: true,
        importedTransition: true,
      });
      seedIssue(db, { id: "I-000003", title: "closure date unknown", disposition: "resolved", registeredAt: "2026-09-10" });
    });

    const flow = await withStoreRead(context, queryIssueFlow());
    expect(flow.data.buckets.map((bucket) => bucket.date)).toEqual(["2026-09-01", "2026-09-05", "2026-09-10"]);
    expect(flow.data.unknownCaptureDates).toBe(1);
    expect(flow.data.unknownClosureDates).toBe(1);
    expect(flow.data.incompleteHistory).toBe(true);
    expect(flow.data.currentOpen).toBe(1);
    // The undated capture is counted, never placed on a "today" bucket.
    expect(flow.data.buckets.some((bucket) => bucket.date === new Date().toISOString().slice(0, 10))).toBe(false);
    expect(Object.keys(flow.data).sort()).toEqual([
      "buckets",
      "currentOpen",
      "incompleteHistory",
      "unknownCaptureDates",
      "unknownClosureDates",
    ]);
  });

  test("every terminal disposition counts as retired, never as fixed", async () => {
    const { context } = await workspace("flow-terminal-");
    await withWrite(context, (db) => {
      seedIssue(db, { id: "I-000001", title: "resolved", disposition: "resolved", registeredAt: "2026-09-01", closedAt: "2026-09-02" });
      seedIssue(db, { id: "I-000002", title: "waived", disposition: "waived", registeredAt: "2026-09-01", closedAt: "2026-09-02" });
      seedIssue(db, { id: "I-000003", title: "duplicate", disposition: "duplicate", registeredAt: "2026-09-01", closedAt: "2026-09-03" });
      seedIssue(db, {
        id: "I-000004",
        title: "superseded",
        disposition: "superseded",
        registeredAt: "2026-09-01",
        closedAt: "2026-09-03",
        importedOccurrence: true,
        importedTransition: true,
      });
      // A removed subject retires like any other terminal disposition: it leaves
      // `open` and joins the retired count without being reported as a fix.
      seedIssue(db, { id: "I-000006", title: "obsolete", disposition: "obsolete", registeredAt: "2026-09-01", closedAt: "2026-09-04" });
      seedIssue(db, { id: "I-000005", title: "still open", registeredAt: "2026-09-04" });
    });

    const flow = await withStoreRead(context, queryIssueFlow());
    const last = flow.data.buckets[flow.data.buckets.length - 1] as IssueFlow["buckets"][number];
    expect(flow.data.buckets.map((bucket) => bucket.retiredCumulative)).toEqual([0, 2, 4, 5]);
    expect(last.retiredCumulative).toBe(5);
    expect(last.capturedCumulative).toBe(6);
    expect(last.openDifference).toBe(1);
    expect(flow.data.currentOpen).toBe(1);
    expect(flow.data.unknownClosureDates).toBe(0);
    // No per-disposition breakdown and no invented metric ever appears.
    const serialized = JSON.stringify(flow.data);
    for (const forbidden of ["resolvedCumulative", "fixed", "velocity", "severityDrift", "statusDuration"]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  test("register-history days are distinguishable from local store days", async () => {
    const { context } = await workspace("flow-origin-");
    await withWrite(context, (db) => {
      seedIssue(db, {
        id: "I-000001",
        title: "migrated finding",
        disposition: "resolved",
        registeredAt: "2026-08-01",
        closedAt: "2026-08-02",
        importedOccurrence: true,
        importedTransition: true,
      });
      seedIssue(db, { id: "I-000002", title: "new finding", registeredAt: "2026-09-01" });
    });
    const flow = await withStoreRead(context, queryIssueFlow());
    expect(flow.data.buckets).toEqual([
      { date: "2026-08-01", capturedCumulative: 1, retiredCumulative: 0, openDifference: 1, origin: "register-history" },
      { date: "2026-08-02", capturedCumulative: 1, retiredCumulative: 1, openDifference: 0, origin: "register-history" },
      { date: "2026-09-01", capturedCumulative: 2, retiredCumulative: 1, openDifference: 1, origin: "store" },
    ]);
  });

  test("the flow is project-scoped and issue-only (no projection refresh)", async () => {
    const { context } = await workspace("flow-scope-");
    await withWrite(context, (db) => {
      seedIssue(db, { id: "I-000001", projectId: "proj-a", title: "a", registeredAt: "2026-09-01" });
      seedIssue(db, { id: "I-000002", projectId: "proj-b", title: "b", registeredAt: "2026-09-02" });
    });
    const scoped = await withStoreRead(context, queryIssueFlow("proj-b"));
    expect(scoped.data.buckets).toEqual([
      { date: "2026-09-02", capturedCumulative: 1, retiredCumulative: 0, openDifference: 1, origin: "store" },
    ]);
    expect(scoped.data.currentOpen).toBe(1);
    // The projection was never published by this read.
    const handle = await openStore(context, "read");
    try {
      expect((handle.db.prepare("select generation, freshness from projection_meta where id = 1").get() as {
        generation: number | null;
        freshness: string;
      })).toEqual({ generation: null, freshness: "unavailable" });
    } finally {
      handle.close();
    }
  });
});

describe("projection views", () => {
  test("old-generation disclosure survives current issue edits", async () => {
    const { context } = await projectedWorkspace("old-generation-");
    const published = await withStoreRead(context, queryDashboard("workflows"));
    // The projection view refreshes before reading, so the generation this
    // request discloses IS the store's current publication.
    const generation = published.projection.generation;
    expect(generation).not.toBeNull();

    await withWrite(context, (db) => seedIssue(db, { id: "I-000001", title: "edited later", registeredAt: "2026-09-18" }));

    const issues = await withStoreRead(context, queryDashboard("issues"));
    expect(issues.data.total).toBe(1);
    expect(issues.projection.observed).toBe(false);
    expect(issues.projection.generation).toBeNull();
    expect(issues.storeRevision).not.toBeNull();

    // A projection read refreshes and ADOPTS the current generation when the
    // source fingerprint is unchanged (no rewrite), so it discloses the store's
    // actual published generation while the data itself is unchanged.
    const refreshed = await withStoreRead(context, queryDashboard("workflows"));
    expect(refreshed.projection.freshness).toBe("current");
    expect(refreshed.data.items.map((item) => item.id)).toEqual(["wf-read"]);
    const handle = await openStore(context, "read");
    try {
      const published = handle.db.prepare("select generation from projection_meta where id = 1").get() as {
        generation: number | null;
      };
      expect(refreshed.projection.generation).toBe(published.generation);
    } finally {
      handle.close();
    }
  });

  test("workflows join their Git plan document by id and never leak a session payload", async () => {
    const { context, pin } = await projectedWorkspace("workflow-join-");
    const envelope = await withStoreRead(context, queryDashboard("workflows"));
    const workflow = envelope.data.items[0] as WorkflowDTO;
    expect(workflow.type).toBe("plan");
    expect(workflow.status).toBe("running");
    expect(workflow.phase).toBe("phase-2-execute");
    expect(workflow.activeRegistration).toBe(true);
    expect(workflow.document).toMatchObject({
      path: ".mstar/plans/wf-read.md",
      title: "Plan wf-read",
      documentKind: "plan",
    });
    expect(workflow.badges).toEqual([]);
    expect(workflow.plans.map((plan) => plan.planId)).toEqual(["wf-read"]);
    expect(workflow.plans[0]?.progress).toBe("half way");
    expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(workflow.plans[0]?.inputPinCommit).toBe(pin.commit);
    expect(workflow.plans[0]?.document).toMatchObject({ title: "Plan wf-read" });
    expect(workflow.plans[0]?.badges).toEqual([]);
    expect(workflow.plans[0]?.leases.map((lease) => lease.kind)).toEqual(["integration-merge"]);

    const detail = await withStoreRead(context, queryDashboard("workflow-detail", { id: "wf-read" }));
    expect(detail.data).toEqual(workflow);
    expect((await withStoreRead(context, queryDashboard("workflow-detail", { id: "nope" }))).data).toBeNull();
  });

  test("a workflow whose plan document is absent reads no document instead of a guessed join", async () => {
    const { context, harness } = await workspace("workflow-unlinked-");
    const created = await readExecutionState(context);
    const caller: ExecutionCaller = { sessionId: "unlinked-coordinator", role: "coordinator", workflowId: "wf-read" };
    await createExecutionWorkflow({ harnessDir: harness, caller }, {
      entry: { id: "wf-read", type: "plan", started_at: STARTED_AT, dir: "workflows/wf-read" },
      snapshot: {
        schema_version: 1, id: "wf-read", type: "plan", status: "running", started_at: STARTED_AT,
        updated_at: STARTED_AT, phase: "phase-2-execute",
        branch: { base: "main", source: "feature/wf-read", target: "main" },
        plans: [{ id: "wf-read", title: "Plan wf-read", file: "plans/wf-read.md", status: "InProgress" }],
        delivery_kind: "development",
      } as never,
      expected: created.token,
      operationId: "unlinked-create",
    });
    await refreshProjections(context);

    const envelope = await withStoreRead(context, queryDashboard("workflows"));
    const workflow = envelope.data.items[0] as WorkflowDTO;
    expect(workflow.document).toBeNull();
    expect(workflow.badges).toEqual([]);
    expect(workflow.plans[0]?.document).toBeNull();
    expect(workflow.plans[0]?.inputPinCommit).toBeNull();
    expect(workflow.plans[0]?.status).toBe("InProgress");
  });

  test("a plan document edited after publication is read from its current bytes", async () => {
    const { context, harness } = await projectedWorkspace("workflow-pin-");
    const before = (await withStoreRead(context, queryDashboard("workflows"))).data.items[0] as WorkflowDTO;
    writeDocument(harness, "plans/wf-read.md", planDocument("wf-read", "Renamed plan"));
    const after = (await withStoreRead(context, queryDashboard("workflows"))).data.items[0] as WorkflowDTO;
    expect(after.document?.path).toBe(before.document?.path);
    expect(after.document?.title).toBe("Renamed plan");
    expect(after.document?.sha256).not.toBe(before.document?.sha256);
    expect(after.plans[0]?.document?.title).toBe("Renamed plan");
  });

  test("an iteration discloses its compass document and compass-declared plan membership before any workflow starts", async () => {
    const { context, harness } = await projectedWorkspace("iteration-");
    const envelope = await withStoreRead(context, queryDashboard("iterations"));
    const iteration = envelope.data.items[0];
    expect(envelope.data.total).toBe(1);
    expect(iteration?.iterationId).toBe("iter-read");
    expect(iteration?.document).toMatchObject({
      path: ".mstar/iterations/iter-read/delivery-compass.md",
      documentKind: "compass",
    });
    expect(iteration?.compass?.summary).toContain("Reading the issue store");
    expect(iteration?.compass?.milestones).toEqual([{ milestone: "Read boundary", target: "2026-09-20", status: "pending" }]);
    expect(iteration?.plans.map((plan) => plan.planId)).toEqual(["wf-read"]);
    expect(iteration?.plans[0]?.execution?.workflowId).toBe("wf-read");
    expect(iteration?.plans[0]?.execution?.progress).toBe("half way");
    expect(iteration?.badges).toEqual([]);

    writeDocument(harness, "iterations/iter-planned/delivery-compass.md", compassDocument("iter-planned", ["plan-planned"]));
    writeDocument(harness, "plans/plan-planned.md", planDocument("plan-planned", "Planned plan"));
    const listed = await withStoreRead(context, queryDashboard("iterations", { limit: 200 }));
    const planned = listed.data.items.find((item) => item.iterationId === "iter-planned");
    expect(planned?.compass).not.toBeNull();
    expect(planned?.plans.map((plan) => plan.planId)).toEqual(["plan-planned"]);
    expect(planned?.plans[0]?.document).toMatchObject({ title: "Planned plan" });
    expect(planned?.plans[0]?.execution).toBeNull();
    expect(planned?.plans[0]?.badges).toEqual(["execution-unavailable"]);
    const ordered = listed.data.items.map((item) => item.document?.title ?? "");
    expect(ordered).toEqual([...ordered].sort());

    const detail = await withStoreRead(context, queryDashboard("iteration-detail", { id: "iter-read" }));
    expect(detail.data?.iterationId).toBe("iter-read");
    expect((await withStoreRead(context, queryDashboard("iteration-detail", { id: "iter-absent" }))).data).toBeNull();
  });

  test("a registered iteration joins by its declared id and reads a compass the iteration root does not hold", async () => {
    const { harness, context } = await workspace("registered-compass-");
    writeDocument(harness, "iterations/package/delivery-compass.md", compassDocument("release-a", []));
    writeDocument(harness, "delivery-compass.md", compassDocument("release-b", []));
    for (const [id, compassRef] of [
      ["release-a", "iterations/package/delivery-compass.md"],
      ["release-b", "delivery-compass.md"],
    ] as const) {
      const seeded = await readExecutionState(context);
      await createExecutionWorkflow(
        { harnessDir: harness, caller: { sessionId: `${id}-coordinator`, role: "coordinator", workflowId: id } },
        {
          entry: { id, type: "iteration", started_at: STARTED_AT, dir: `workflows/${id}` },
          snapshot: {
            schema_version: 1, id, type: "iteration", status: "running", started_at: STARTED_AT, updated_at: STARTED_AT,
            phase: "phase-2-execute", branch: { base: "main", target: "main" },
            plans: [], compass_ref: compassRef,
          } as never,
          expected: seeded.token,
          operationId: `create-${id}`,
        },
      );
    }

    const listed = await withStoreRead(context, queryDashboard("iterations", { limit: 200 }));
    expect(
      Object.fromEntries(listed.data.items.map((item) => [item.iterationId, [item.document?.path, item.workflow?.id, item.executionLifecycle]])),
    ).toEqual({
      "release-a": [".mstar/iterations/package/delivery-compass.md", "release-a", "active"],
      "release-b": [".mstar/delivery-compass.md", "release-b", "active"],
    });

    const detail = await withStoreRead(context, queryDashboard("iteration-detail", { id: "release-b" }));
    expect(detail.data).toMatchObject({
      iterationId: "release-b",
      document: { path: ".mstar/delivery-compass.md", documentKind: "compass" },
      compass: { iterationId: "release-b", status: "active" },
      workflow: { id: "release-b", activeRegistration: true },
    });
  });

  test("a registered iteration reads its own compass pointer over a discovered compass with the same id", async () => {
    const { harness, context } = await workspace("registered-compass-priority-");
    writeDocument(
      harness,
      "iterations/package/delivery-compass.md",
      compassDocument("release-a", []).replace("Reading the issue store is the whole point of this iteration.", "Registered pointer narrative."),
    );
    writeDocument(
      harness,
      "iterations/archive/delivery-compass.md",
      compassDocument("release-a", []).replace("Reading the issue store is the whole point of this iteration.", "Discovered duplicate narrative."),
    );
    const seeded = await readExecutionState(context);
    await createExecutionWorkflow(
      { harnessDir: harness, caller: { sessionId: "release-a-coordinator", role: "coordinator", workflowId: "release-a" } },
      {
        entry: { id: "release-a", type: "iteration", started_at: STARTED_AT, dir: "workflows/release-a" },
        snapshot: {
          schema_version: 1, id: "release-a", type: "iteration", status: "running", started_at: STARTED_AT, updated_at: STARTED_AT,
          phase: "phase-2-execute", branch: { base: "main", target: "main" },
          plans: [], compass_ref: "iterations/package/delivery-compass.md",
        } as never,
        expected: seeded.token,
        operationId: "create-release-a",
      },
    );

    const listed = await withStoreRead(context, queryDashboard("iterations", { limit: 200 }));
    expect(listed.data.items.map((item) => [item.iterationId, item.document?.path, item.compass?.summary])).toEqual([
      ["release-a", ".mstar/iterations/package/delivery-compass.md", "Registered pointer narrative."],
    ]);
  });

  test("a registered compass outside the iterations root stays authoritative over a same-id discovered compass", async () => {
    const { harness, context } = await workspace("registered-compass-outside-");
    writeDocument(
      harness,
      "delivery-compass.md",
      compassDocument("release-b", []).replace("Reading the issue store is the whole point of this iteration.", "Harness root narrative."),
    );
    writeDocument(
      harness,
      "iterations/archive/delivery-compass.md",
      compassDocument("release-b", []).replace("Reading the issue store is the whole point of this iteration.", "Discovered duplicate narrative."),
    );
    const seeded = await readExecutionState(context);
    await createExecutionWorkflow(
      { harnessDir: harness, caller: { sessionId: "release-b-coordinator", role: "coordinator", workflowId: "release-b" } },
      {
        entry: { id: "release-b", type: "iteration", started_at: STARTED_AT, dir: "workflows/release-b" },
        snapshot: {
          schema_version: 1, id: "release-b", type: "iteration", status: "running", started_at: STARTED_AT, updated_at: STARTED_AT,
          phase: "phase-2-execute", branch: { base: "main", target: "main" },
          plans: [], compass_ref: "delivery-compass.md",
        } as never,
        expected: seeded.token,
        operationId: "create-release-b",
      },
    );

    const listed = await withStoreRead(context, queryDashboard("iterations", { limit: 200 }));
    expect(listed.data.items.map((item) => [item.iterationId, item.document?.path, item.compass?.summary])).toEqual([
      ["release-b", ".mstar/delivery-compass.md", "Harness root narrative."],
    ]);
  });

  test("a broken registered compass pointer never serves a same-id discovered compass, and its own detail reports it", async () => {
    const { harness, context } = await workspace("registered-compass-broken-");
    writeDocument(harness, "iterations/archive/delivery-compass.md", compassDocument("release-a", []));
    const seeded = await readExecutionState(context);
    await createExecutionWorkflow(
      { harnessDir: harness, caller: { sessionId: "release-a-coordinator", role: "coordinator", workflowId: "release-a" } },
      {
        entry: { id: "release-a", type: "iteration", started_at: STARTED_AT, dir: "workflows/release-a" },
        snapshot: {
          schema_version: 1, id: "release-a", type: "iteration", status: "running", started_at: STARTED_AT, updated_at: STARTED_AT,
          phase: "phase-2-execute", branch: { base: "main", target: "main" },
          plans: [], compass_ref: "iterations/package/delivery-compass.md",
        } as never,
        expected: seeded.token,
        operationId: "create-release-a",
      },
    );

    // The list serves the survivors: the discovered compass that declares the same iteration is never
    // substituted for the registered pointer, so the broken iteration contributes no row.
    const listed = await withStoreRead(context, queryDashboard("iterations", { limit: 200 }));
    expect((listed.data as IterationListDTO).items).toEqual([]);

    const failure = await withStoreRead(context, queryDashboard("iteration-detail", { id: "release-a" })).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "store.read-corpus-unavailable" });
    expect(String((failure as Error).message)).toContain("iterations/package/delivery-compass.md");
  });

  test("a plan id shared by two workflows keeps each dashboard row's own execution state", async () => {
    const { dir, context, harness } = await workspace("dup-plan-id-");
    writeDocument(harness, "iterations/iter-dup/delivery-compass.md", compassDocument("iter-dup", ["wf-dup"]));
    writeDocument(harness, "plans/wf-dup.md", planDocument("wf-dup", "Plan wf-dup"));
    const firstCommit = commitAll(dir, "fixture: dup documents");
    writeDocument(harness, "notes.txt", "second commit\n");
    const secondCommit = commitAll(dir, "fixture: second commit");
    const dupPinPath = ".mstar/plans/wf-dup.md";
    const dupPinSha = sha256OfFile(join(harness, "plans", "wf-dup.md"));

    // Same plan id under two different workflows: the plan workflow's own
    // execution row and the iteration workflow's row for the same plan. The
    // pre-activation file route is retired (issue #428), so the graph is built
    // through the ACTIVE producer.
    const seeded = await readExecutionState(context);
    await createExecutionWorkflow(
      { harnessDir: harness, caller: { sessionId: "dup-plan-coordinator", role: "coordinator" as const, workflowId: "wf-dup" } },
      {
        entry: { id: "wf-dup", type: "plan", started_at: STARTED_AT, dir: "workflows/wf-dup" },
        snapshot: {
          schema_version: 1, id: "wf-dup", type: "plan", status: "running", started_at: STARTED_AT,
          updated_at: STARTED_AT, phase: "phase-2-execute",
          branch: { base: "main", source: "feature/wf-dup", target: "main" },
          plans: [{
            id: "wf-dup", title: "Plan wf-dup", file: "plans/wf-dup.md", status: "InProgress",
            metadata: { worktree_path: "/wt/wf-dup", working_branch: "feature/wf-dup" },
          }],
          delivery_kind: "development",
        } as never,
        expected: seeded.token,
        operationId: "dup-plan-create",
      },
    );
    const afterPlan = await readExecutionState(context);
    await createExecutionWorkflow(
      { harnessDir: harness, caller: { sessionId: "dup-iter-coordinator", role: "coordinator" as const, workflowId: "iter-dup" } },
      {
        entry: { id: "iter-dup", type: "iteration", started_at: STARTED_AT, dir: "workflows/iter-dup" },
        snapshot: {
          schema_version: 1, id: "iter-dup", type: "iteration", status: "running", started_at: STARTED_AT,
          updated_at: STARTED_AT, phase: "phase-3-close",
          branch: { base: "main", source: "feature/wf-dup", target: "main" },
          plans: [{
            id: "wf-dup", title: "Plan wf-dup", file: "plans/wf-dup.md", status: "Blocked",
            metadata: { worktree_path: "/wt/iter-dup", working_branch: "integrate/iter-dup" },
          }],
        } as never,
        expected: afterPlan.token,
        operationId: "dup-iter-create",
      },
    );
    const dupHandle = await openStore(context, "write");
    try {
      dupHandle.db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?")
        .run(JSON.stringify({ progress: { status: "InProgress", summary: "plan-workflow progress", evidence_paths: [] } }), "wf-dup", "wf-dup");
      seedGitPin(dupHandle.db, "wf-dup", "wf-dup", { commit: firstCommit, path: dupPinPath, sha256: dupPinSha });
      seedGitPin(dupHandle.db, "iter-dup", "wf-dup", { commit: secondCommit, path: dupPinPath, sha256: dupPinSha });
    } finally { dupHandle.close(); }
    await refreshProjections(context);

    const envelope = await withStoreRead(context, queryDashboard("workflows"));
    const planWorkflow = envelope.data.items.find((item) => item.id === "wf-dup") as WorkflowDTO;
    const iterationWorkflow = envelope.data.items.find((item) => item.id === "iter-dup") as WorkflowDTO;

    expect(planWorkflow.plans[0]?.status).toBe("InProgress");
    expect(planWorkflow.plans[0]?.progress).toBe("plan-workflow progress");
    expect(planWorkflow.plans[0]?.inputPinCommit).toBe(firstCommit);
    expect(planWorkflow.plans[0]?.leases).toEqual([]);

    expect(iterationWorkflow.plans[0]?.status).toBe("Blocked");
    expect(iterationWorkflow.plans[0]?.inputPinCommit).toBe(secondCommit);
    expect(iterationWorkflow.plans[0]?.leases).toEqual([]);

    // The iteration view resolves the plan's execution from the iteration's
    // own row, never from the same-id plan workflow's row.
    const detail = await withStoreRead(context, queryDashboard("iteration-detail", { id: "iter-dup" }));
    expect(detail.data?.plans[0]?.execution?.workflowId).toBe("iter-dup");
    expect(detail.data?.plans[0]?.execution?.status).toBe("Blocked");
    expect(detail.data?.plans[0]?.execution?.phase).toBe("phase-3-close");
    expect(detail.data?.plans[0]?.inputPinCommit).toBe(secondCommit);
  });

  test("a milestone read never refreshes projections and answers for an unknown project with a refusal", async () => {
    const { context } = await projectedWorkspace("milestone-noprojection-");
    const before = await withStoreRead(context, queryMilestones("proj-a"));
    expect(before.projection.observed).toBe(false);
    expect(before.projection.generation).toBeNull();
    await expect(withStoreRead(context, queryMilestones("proj-absent"))).rejects.toMatchObject({ code: "milestone.project-not-found" });
  });

  test("an unavailable projection is disclosed as unavailable, not as zero work", async () => {
    const { context } = await workspace("unavailable-");
    const handle = await openStore(context, "write");
    try {
      handle.db.prepare("insert into execution_workflows(workflow_id, creator_session_id, revision, state_json, created_at, updated_at) values ('wf-corrupt', null, 1, ?, ?, ?)")
        .run(JSON.stringify({ schema_version: 1, id: "wf-corrupt", type: "plan", status: "running", started_at: STARTED_AT, updated_at: STARTED_AT }), STARTED_AT, STARTED_AT);
      handle.db.prepare("insert into execution_registry(workflow_id, entry_json) values ('wf-corrupt', '{ malformed')").run();
    } finally { handle.close(); }
    const envelope = await withStoreRead(context, queryDashboard("workflows"));
    expect(envelope.projection.generation).toBeNull();
    expect(envelope.projection.freshness).toBe("unavailable");
    expect(envelope.projection.builtAt).toBeNull();
    expect(envelope.projection.diagnostics.map((diagnostic) => diagnostic.sourceKey)).toContain("root:harness:execution/registry");
    expect(envelope.data).toEqual({ items: [], total: 0 });
  });

  test("a projection view reads only committed store data, never source JSON", async () => {
    const { context } = await projectedWorkspace("no-source-io-");
    // The view layer must not consult sources: corrupt the ACTIVE registry
    // after publication and retain the already-committed generation.
    await withExecutionWrite(context, (db) => {
      db.prepare("update execution_registry set entry_json = '{ malformed' where workflow_id = 'wf-read'").run();
      db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    });
    const envelope = await withStoreRead(context, queryDashboard("workflows"));
    expect(envelope.projection.freshness).toBe("stale");
    expect(envelope.projection.generation).not.toBeNull();
    expect(envelope.data.items.map((item) => item.id)).toEqual(["wf-read"]);
    expect(envelope.projection.diagnostics.some((diagnostic) => diagnostic.reason === "invalid")).toBe(true);
    // The view answers from the retained generation, whose bytes on disk are
    // already gone: no source read could have produced this data.
  });
});

describe("projects view", () => {
  test("registered and issue-only projects sort by displayed title then id", async () => {
    const { context } = await workspace("mixed-project-order-");
    await registerProjectIdentity(context, { projectId: "registered-first", title: "Alpha", relativePath: "first" }, { operationId: "register-first" });
    await registerProjectIdentity(context, { projectId: "a-tie", title: "middle", relativePath: "tie" }, { operationId: "register-tie" });
    await registerProjectIdentity(context, { projectId: "registered-last", title: "zulu", relativePath: "last" }, { operationId: "register-last" });
    await withWrite(context, (db) => {
      seedIssue(db, { id: "middle-issue", title: "Middle", projectId: "middle" });
    });
    const projects = (await withStoreRead(context, queryDashboard("projects"))).data;
    expect(projects.items.map((item) => item.project?.id ?? item.projectId)).toEqual([
      "registered-first",
      "a-tie",
      "middle",
      "registered-last",
    ]);
  });

  test("issue-only projects reconcile with Issues without inventing project metadata", async () => {
    const { context } = await workspace("implicit-projects-");
    await withWrite(context, (db) => {
      seedIssue(db, { id: "implicit-one", title: "One", projectId: "default" });
      seedIssue(db, { id: "implicit-two", title: "Two", projectId: "default" });
      seedIssue(db, { id: "closed-only", title: "Closed", projectId: "other", disposition: "resolved" });
    });
    const projects = (await withStoreRead(context, queryDashboard("projects"))).data;
    const issues = (await withStoreRead(context, queryDashboard("issues", { issue: { projectId: "default", disposition: "open" } }))).data;
    expect(projects.total).toBe(2);
    expect(projects.items.find((item) => item.projectId === "default")).toEqual({
      projectId: "default",
      project: null,
      openIssues: issues.total,
    });
    expect(issues.total).toBe(2);
    expect(projects.items.find((item) => item.projectId === "other")?.openIssues).toBe(0);
    await registerProjectIdentity(context, { projectId: "default", title: "Registered default", relativePath: "default" }, { operationId: "register-default" });
    const registered = (await withStoreRead(context, queryDashboard("projects"))).data;
    expect(registered.total).toBe(projects.total);
    expect(registered.items.find((item) => item.projectId === "default")?.project?.title).toBe("Registered default");
  });

  test("projects returns every project in deterministic title/id order with identity and open issue counts", async () => {
    const { context } = await workspace("projects-");
    await registerProjectIdentity(context, { projectId: "z-project", title: "Same", relativePath: "z" }, { operationId: "project-z" });
    await registerProjectIdentity(context, { projectId: "a-project", title: "Same", relativePath: "a" }, { operationId: "project-a" });
    for (let i = 0; i < 53; i++) {
      await registerProjectIdentity(context, {
        projectId: `project-${String(i).padStart(2, "0")}`, title: `Project ${String(i).padStart(2, "0")}`,
        relativePath: `project-${i}`,
      }, { operationId: `project-${i}` });
    }
    await withWrite(context, (db) => {
      seedIssue(db, { id: "project-issue-open", title: "Open", projectId: "a-project" });
      seedIssue(db, { id: "project-issue-open-2", title: "Open 2", projectId: "a-project" });
      seedIssue(db, { id: "project-issue-closed", title: "Resolved", projectId: "a-project", disposition: "resolved" });
    });
    const first = await withStoreRead(context, queryDashboard("projects", { limit: 1, offset: 3 }));
    const second = await withStoreRead(context, queryDashboard("projects"));
    expect(first.data.items).toHaveLength(55);
    expect(first.data.total).toBe(55);
    expect(first.data.items.map((item) => item.projectId)).toEqual(second.data.items.map((item) => item.projectId));
    expect(first.data.items.filter(({ project }) => project?.title === "Same").map((item) => item.projectId)).toEqual(["a-project", "z-project"]);
    expect(first.data.items.find((item) => item.projectId === "a-project")).toEqual({
      projectId: "a-project",
      project: expect.objectContaining({
        kind: "project", id: "a-project", title: "Same", description: null,
        relativePath: "a", lifecycle: "active", revision: expect.any(Number),
        registeredAt: expect.any(String), updatedAt: expect.any(String),
      }),
      openIssues: 2,
    });
    expect(first.data.items.find((item) => item.projectId === "z-project")?.openIssues).toBe(0);
  });

  test("projects over an empty store answers an empty successful list", async () => {
    const { context } = await workspace("projects-empty-");
    expect((await withStoreRead(context, queryDashboard("projects"))).data).toEqual({ items: [], total: 0 });
  });
});

  test("iteration views read the execution authority without the collaboration lane", async () => {
    const { context } = await projectedWorkspace("iteration-refusal-");
    rmSync(resolveCollaborationLocation(context).dbPath, { force: true });
    const list = await withStoreRead(context, queryDashboard("iterations"));
    expect(list.data.items.map((item) => item.iterationId)).toEqual(["iter-read"]);
    expect(list.collaboration).toBeNull();
    const detail = await withStoreRead(context, queryDashboard("iteration-detail", { id: "iter-read" }));
    expect(detail.data?.iterationId).toBe("iter-read");
    expect(detail.collaboration).toBeNull();
  });

  test("a creation replays its receipt after the collaboration lane becomes unavailable", async () => {
    const { context, harness } = await workspace("creation-replay-");
    const state = await readExecutionState(context);
    const snapshot = {
      schema_version: 1,
      id: "wf-replay",
      type: "plan",
      status: "running",
      started_at: STARTED_AT,
      updated_at: STARTED_AT,
      phase: "phase-2-execute",
      plans: [{ id: "p-replay", title: "Replay plan", file: "plans/p-replay.md", status: "InProgress" }],
      delivery_kind: "development",
    } as never;
    const caller: ExecutionCaller = { sessionId: "replay-coordinator", role: "coordinator", workflowId: "wf-replay" };
    const input = {
      entry: { id: "wf-replay", type: "plan" as const, started_at: STARTED_AT, dir: "workflows/wf-replay" },
      snapshot,
      expected: state.token,
      operationId: "replay-pinned",
    };
    const first = await createExecutionWorkflow({ harnessDir: harness, caller }, input);
    rmSync(resolveCollaborationLocation(context).dbPath, { force: true });
    const replay = await createExecutionWorkflow({ harnessDir: harness, caller }, input);
    expect(replay.replayed).toBe(true);
    expect(replay.storeId).toBe(first.storeId);
    expect(replay.token).toEqual(first.token);
  });

  test("a failed required execution open leaves the collaboration lane usable", async () => {
    const { context } = await workspace("mixed-open-failure-");
    const damaged = new DatabaseSync(storeDbPath(context));
    try {
      damaged.prepare("delete from execution_meta where id = 1").run();
    } finally {
      damaged.close();
    }
    const probe = {
      view: "mixed-open-probe",
      needsProjection: false,
      documents: "not-requested" as const,
      collaboration: { scope: { kind: "query" as const, key: "mixed-open-probe" }, required: true },
      execution: "required" as const,
      run: () => ({ data: 0 }),
    };
    for (const attempt of [1, 2, 3]) {
      const failure = await withStoreRead(context, probe).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(String((failure as { code?: unknown }).code)).toStartWith("store.");
      expect(attempt).toBeGreaterThan(0);
    }
    await withWrite(context, (db) => seedIssue(db, { id: "I-1", title: "still usable", registeredAt: "2026-09-01" }));
    const issues = await withStoreRead(context, queryDashboard("issues"));
    expect(issues.data.total).toBe(1);
  });

describe("collaboration read boundary", () => {
  test("a pure collaboration view never opens the execution lane", async () => {
    const { context } = await workspace("boundary-pure-");
    await withWrite(context, (db) => seedIssue(db, { id: "I-1", title: "only collaboration", registeredAt: "2026-09-01" }));
    rmSync(storeDbPath(context), { force: true });
    const issues = await withStoreRead(context, queryDashboard("issues"));
    expect(issues.data.total).toBe(1);
    expect(issues.execution).toBeNull();
    expect(issues.projection.observed).toBe(false);
    expect(issues.storeRevision).not.toBeNull();
    expect(issues.collaboration).toMatchObject({ completeness: "complete" });
    await expect(withStoreRead(context, queryDashboard("workflows"))).rejects.toMatchObject({ code: "store.not-initialized" });
  });

  test("an execution view never opens the collaboration lane", async () => {
    const { context } = await projectedWorkspace("boundary-optional-");
    rmSync(resolveCollaborationLocation(context).dbPath, { force: true });
    const envelope = await withStoreRead(context, queryDashboard("workflows"));
    expect(envelope.data.items.map((item) => item.id)).toEqual(["wf-read"]);
    expect(envelope.data.items[0]?.document).toMatchObject({ path: ".mstar/plans/wf-read.md", title: "Plan wf-read" });
    expect(envelope.storeRevision).toBeNull();
    expect(envelope.collaboration).toBeNull();
    expect(envelope.execution).toMatchObject({ asOf: expect.any(String) });
    expect(envelope.projection.observed).toBe(true);
  });

  test("a known content gap keeps the source's own code as a partial observation", async () => {
    const { context } = await workspace("boundary-gap-");
    const envelope = await withStoreRead(context, {
      view: "gap-probe",
      needsProjection: false,
      documents: "not-requested",
      collaboration: { scope: { kind: "project", key: "proj-a" }, required: true },
      execution: "not-requested",
      run: () => ({ data: { rows: 0 }, collaborationGap: "document.discovery.missing-plan" }),
    });
    expect(envelope.collaboration).toMatchObject({
      completeness: "partial",
      code: "document.discovery.missing-plan",
      scope: { kind: "project", key: "proj-a" },
    });
    expect(envelope.storeRevision).not.toBeNull();
  });
});

describe("collaboration projection sources", () => {
  test("a missing store refuses instead of publishing empty rows", async () => {
    const { context } = await projectedWorkspace("projection-sources-missing-");
    rmSync(storeDbPath(context), { force: true });
    await expect(refreshProjections(context)).rejects.toMatchObject({ code: "store.not-initialized" });
    await expect(withStoreRead(context, queryDashboard("workflows"))).rejects.toMatchObject({
      code: "store.not-initialized",
    });
  });

  test("a corrupt store is not read as no rows", async () => {
    const { context } = await projectedWorkspace("projection-sources-corrupt-");
    writeFileSync(storeDbPath(context), "not a database");
    await expect(refreshProjections(context)).rejects.toMatchObject({ code: "store.corrupt" });
    await expect(withStoreRead(context, queryDashboard("workflows"))).rejects.toMatchObject({
      code: "store.corrupt",
    });
  });
});

describe("remote read boundary", () => {
  async function boundScope(name: string) {
    const fixture = createRemoteScope(ROOT, name);
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));
    return { fixture, context, commit, check };
  }

  test("the published observation document is the shape the runtime accepts", async () => {
    const { context, commit, check } = await boundScope("remote-milestone-published-shape");
    const document = JSON.parse(
      JSON.stringify(submission(commit, check, completeSnapshot(check), 1)),
    ) as Record<string, unknown>;
    const published = remoteObserveDocumentSchema.safeParse(document);
    expect(published.success).toBe(true);
    const milestone = (document.snapshot as { project: { milestones: Record<string, unknown>[] } }).project.milestones[0]!;
    expect(Object.keys(milestone).sort()).toEqual(
      ["createdAt", "effortSessions", "milestoneId", "name", "ordinal", "revision", "status", "updatedAt"].sort(),
    );
    expect(await ingestRemoteObservation(context, document as never)).toBeDefined();
    const withTarget = JSON.parse(JSON.stringify(document)) as {
      snapshot: { project: { milestones: Record<string, unknown>[] } };
    };
    delete (withTarget.snapshot.project.milestones[0] as Record<string, unknown>).effortSessions;
    withTarget.snapshot.project.milestones[0]!.target = "2026-12-01";
    expect(remoteObserveDocumentSchema.safeParse(withTarget).success).toBe(false);
    await expect(ingestRemoteObservation(context, withTarget as never)).rejects.toMatchObject({
      code: "remote.input-invalid",
      message: expect.stringContaining("submission.snapshot.project.milestones[0].target:"),
    });
  });

  test("a project.roadmap member is refused by path, and its absence is the only accepted shape", async () => {
    const { context, commit, check } = await boundScope("remote-roadmap-removal");
    const document = JSON.parse(
      JSON.stringify(submission(commit, check, completeSnapshot(check), 1)),
    ) as Record<string, unknown>;
    // see packages/engine/src/application/store-read.test.ts - // invariant: The retired member is refused by name at its own path, and the published
    // descriptor refuses it too - the shape was revised in place, so `version` stays 1.
    expect(document.version).toBe(1);
    const withRoadmap = JSON.parse(JSON.stringify(document)) as {
      snapshot: { project: Record<string, unknown> };
    };
    withRoadmap.snapshot.project.roadmap = { contentMarkdown: "# Roadmap\n", revision: 2, updatedAt: RECORDED_AT };
    expect(remoteObserveDocumentSchema.safeParse(withRoadmap).success).toBe(false);
    await expect(ingestRemoteObservation(context, withRoadmap as never)).rejects.toMatchObject({
      code: "remote.input-invalid",
      message: expect.stringContaining("submission.snapshot.project.roadmap: is not a contract field"),
    });
    // see packages/engine/src/application/store-read.test.ts - // invariant: Without the member the same document is accepted.
    expect(remoteObserveDocumentSchema.safeParse(document).success).toBe(true);
    expect(await ingestRemoteObservation(context, document as never)).toBeDefined();
  });

  test("a milestone document carrying target or an invalid effortSessions is refused, and a valid effortSessions is admitted", async () => {
    const { context, commit, check } = await boundScope("remote-milestone-effort");
    const withMilestone = (snapshot: RemoteSnapshot, row: RemoteMilestone): RemoteSnapshot => ({
      ...snapshot,
      project: { ...snapshot.project, milestones: [row] },
    });
    const refusal = async (label: string, mutate: (snapshot: RemoteSnapshot) => RemoteSnapshot) => {
      const snapshot = mutate(structuredClone(completeSnapshot(check)));
      try {
        await ingestRemoteObservation(context, submission(commit, check, snapshot, 1));
        throw new Error(`expected ${label} to be refused`);
      } catch (error) {
        return error as { code?: string; message?: string };
      }
    };

    const retired = await refusal("a target field", (snapshot) =>
      withMilestone(snapshot, Object.assign({}, snapshot.project.milestones[0]!, { target: "2026-12-01" })),
    );
    expect(retired.code).toBe("remote.input-invalid");
    expect(retired.message).toBe(
      `[${retired.code}] submission.snapshot.project.milestones[0].target: \"target\" is retired; submit \"effortSessions\" as null or an integer of at least 1 (a count of standard sessions). Nothing was written.`,
    );

    for (const [label, mutate] of [
      ["a missing effortSessions", (s: RemoteSnapshot) => { delete (s.project.milestones[0] as Record<string, unknown>).effortSessions; return s; }],
      ["a non-integer effortSessions", (s: RemoteSnapshot) => withMilestone(s, { ...s.project.milestones[0]!, effortSessions: 1.5 })],
      ["a below-1 effortSessions", (s: RemoteSnapshot) => withMilestone(s, { ...s.project.milestones[0]!, effortSessions: 0 })],
    ] as const) {
      const error = await refusal(label, mutate);
      expect(error.code).toBe("remote.input-invalid");
      expect(error.message).toContain("submission.snapshot.project.milestones[0].effortSessions:");
    }

    const admitted = structuredClone(completeSnapshot(check));
    expect(await ingestRemoteObservation(context, submission(commit, check, admitted, 1))).toBeDefined();
    const cleared = structuredClone(completeSnapshot(check));
    expect(
      await ingestRemoteObservation(
        context,
        submission(commit, check, withMilestone(cleared, { ...cleared.project.milestones[0]!, effortSessions: null }), 2),
      ),
    ).toBeDefined();
  });

  async function twoProjectBind(name: string) {
    const fixture = createRemoteScope(ROOT, name);
    const commit = fixture.publish({
      projects: [
        {
          localProjectId: REMOTE_IDS.projectId,
          provider: "linear",
          workspaceId: REMOTE_IDS.workspaceId,
          teamId: REMOTE_IDS.teamId,
          projectId: REMOTE_IDS.providerProjectId,
          journalIssueId: REMOTE_IDS.journalIssueId,
          writerId: REMOTE_IDS.writerId,
        },
        {
          localProjectId: SECOND_IDS.projectId,
          provider: "linear",
          workspaceId: REMOTE_IDS.workspaceId,
          teamId: REMOTE_IDS.teamId,
          projectId: SECOND_IDS.providerProjectId,
          journalIssueId: SECOND_IDS.journalIssueId,
          writerId: REMOTE_IDS.writerId,
        },
      ],
    });
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit, 3, [secondCheck()]));
    const checkA = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, checkA, completeSnapshot(checkA), 0));
    return { fixture, context, commit, checkA };
  }

  async function twoProjectScope(name: string) {
    const bound = await twoProjectBind(name);
    const checkB = secondCheck();
    await ingestRemoteObservation(bound.context, submission(bound.commit, checkB, secondSnapshot(checkB), 0));
    return { ...bound, checkB };
  }

  function expireBinding(context: StoreContext, projectId: string): void {
    const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      db.prepare("update remote_bindings set verified_at = ? where project_key = ?").run(
        new Date(Date.now() - 61_000).toISOString(),
        projectId,
      );
    } finally {
      db.close();
    }
  }

  function cacheState(dbPath: string) {
    const db = new DatabaseSync(dbPath);
    try {
      const count = (table: string): number => (db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
      return {
        issues: count("issues"),
        bindings: count("remote_bindings"),
        observations: count("remote_observations"),
        identities: count("remote_issue_identities"),
      };
    } finally {
      db.close();
    }
  }

  test("complete evidence serves findings and keeps an unmarked native issue visible, never counted", async () => {
    const { context, commit } = await boundScope("remote-read-complete");
    const page = await withStoreRead(context, queryDashboard("issues"));
    expect(page.data.total).toBe(1);
    expect(page.data.items).toEqual([
      expect.objectContaining({
        id: REMOTE_IDS.issueRef,
        issueRef: REMOTE_IDS.issueRef,
        severity: "high",
        disposition: "open",
        nativeStatus: "Todo",
      }),
    ]);
    expect(page.data.providerIssues).toEqual([
      expect.objectContaining({
        kind: "provider-only",
        issueRef: null,
        title: "Unmarked native issue",
        nativeStatus: "Done",
        projectId: REMOTE_IDS.projectId,
      }),
    ]);
    expect(page.collaboration).toMatchObject({
      source: "remote",
      completeness: "complete",
      selectorCommit: commit,
      generation: 3,
      providerScopes: [
        expect.objectContaining({ projectId: REMOTE_IDS.projectId, completeness: "complete", asOf: expect.any(String) }),
      ],
    });

    const detail = await withStoreRead(context, queryDashboard("issue-detail", { id: REMOTE_IDS.issueRef }));
    expect(detail.data).toMatchObject({
      id: REMOTE_IDS.issueRef,
      issueRef: REMOTE_IDS.issueRef,
      nativeStatus: "Todo",
      providerIdentity: expect.objectContaining({ issueId: REMOTE_IDS.markedIssueId }),
    });
    const native = await withStoreRead(
      context,
      queryDashboard("issue-detail", { id: REMOTE_IDS.providerOnlyIssueId, projectId: REMOTE_IDS.projectId }),
    );
    expect(native.data).toMatchObject({ kind: "provider-only", issueRef: null, nativeStatus: "Done", projectId: REMOTE_IDS.projectId });
    await expect(
      withStoreRead(context, queryDashboard("issue-detail", { id: REMOTE_IDS.providerOnlyIssueId })),
    ).rejects.toMatchObject({ code: "issue.scope-refused" });

    const listed = await listIssues(context, {});
    expect(listed.total).toBe(1);
    expect(listed.providerIssues).toHaveLength(1);
    expect(await showIssue(context, REMOTE_IDS.issueRef)).toMatchObject({ id: REMOTE_IDS.issueRef });
    expect(await showIssue(context, REMOTE_IDS.providerOnlyIssueId, REMOTE_IDS.projectId)).toMatchObject({
      kind: "provider-only",
      nativeStatus: "Done",
    });
    await expect(
      closeIssue(
        context,
        REMOTE_IDS.issueRef,
        "resolved",
        { reason: "native done", references: ["native-status"], alignmentRef: "fixture" },
        { operationId: randomUUID(), actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "issue.revision-conflict" });
    await expect(
      closeIssue(
        context,
        REMOTE_IDS.issueRef,
        "resolved",
        { reason: "native done", references: ["native-status"], alignmentRef: "fixture" },
        { operationId: randomUUID(), actor: "project-manager", expectedRevision: 1 },
      ),
    ).rejects.toMatchObject({ code: "remote.effect-pending" });
  });

  test("a partial, negative or stale scope refuses required views instead of answering zero", async () => {
    const { context, commit, check } = await boundScope("remote-read-partial");
    await ingestRemoteObservation(context, submission(commit, check, partialSnapshot(check), 1));
    await expect(withStoreRead(context, queryDashboard("issues"))).rejects.toMatchObject({
      code: "collaboration.observation-incomplete",
    });
    await expect(withStoreRead(context, queryOpenIssueRollup())).rejects.toMatchObject({
      code: "collaboration.observation-incomplete",
    });
    await expect(withStoreRead(context, queryMilestones(REMOTE_IDS.projectId))).rejects.toMatchObject({
      code: "collaboration.observation-incomplete",
    });

    const denied = negativeCheck({ checkedAt: new Date().toISOString() });
    await expect(ingestRemoteObservation(context, submission(commit, denied, null, 2))).rejects.toMatchObject({
      code: "remote.denied",
    });
    await expect(withStoreRead(context, queryDashboard("issue-flow"))).rejects.toMatchObject({ code: "remote.unavailable" });
  });

  test("findings count MStar subjects only, and plan completion re-samples the same remote scope", async () => {
    const { context, commit, check } = await boundScope("remote-read-findings");
    const observation = await observePlanFindings(context, "20261122-remote-authority");
    expect(observation.source).toBe("remote");
    expect(observation.open).toEqual([{ id: REMOTE_IDS.issueRef, severity: "high" }]);
    const gate = await findingsCleanupGate(context, "20261122-remote-authority", { mode: "zero-residual" });
    expect(gate.ok).toBe(false);
    expect(gate.violations.map((violation) => violation.message).join(" ")).toContain(REMOTE_IDS.issueRef);
    expect(gate.violations.map((violation) => violation.message).join(" ")).not.toContain(REMOTE_IDS.providerOnlyIssueId);

    await expect(assertPlanFindingsCurrent(context, observation)).resolves.toBeUndefined();

    await ingestRemoteObservation(context, submission(commit, check, partialSnapshot(check), 1));
    await expect(observePlanFindings(context, "20261122-remote-authority")).rejects.toMatchObject({
      code: "collaboration.observation-incomplete",
    });

    const refreshed = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, refreshed, completeSnapshot(refreshed), 2));
    await expect(assertPlanFindingsCurrent(context, observation)).rejects.toMatchObject({
      code: "collaboration.observation-stale",
    });
  });

  test("project, milestone and flow reads use admitted snapshot evidence", async () => {
    const { context } = await boundScope("remote-read-views");
    const projects = await withStoreRead(context, queryDashboard("projects"));
    expect(projects.data).toEqual({
      items: [
        {
          projectId: REMOTE_IDS.projectId,
          project: { id: REMOTE_IDS.projectId, title: "Fixture project", description: null, lifecycle: "active" },
          openIssues: 1,
        },
      ],
      total: 1,
    });

    const milestones = await withStoreRead(context, queryMilestones(REMOTE_IDS.projectId));
    expect(milestones.data.milestones).toEqual([
      expect.objectContaining({ milestoneId: "milestone-1", totalIssues: 1, openIssues: 1, resolvedIssues: 0 }),
    ]);
    expect(milestones.data.issues).toEqual([expect.objectContaining({ id: REMOTE_IDS.issueRef, milestoneId: "milestone-1" })]);

    const binding = await readProjectBinding(context, REMOTE_IDS.projectId);
    expect(binding).toMatchObject({
      kind: "bound",
      binding: {
        provider: "linear",
        workspace: REMOTE_IDS.workspaceId,
        team: REMOTE_IDS.teamId,
        remoteProject: REMOTE_IDS.providerProjectId,
      },
    });

    const flow = await withStoreRead(context, queryDashboard("issue-flow"));
    expect(flow.data.currentOpen).toBe(1);
    expect(flow.collaboration).toMatchObject({ source: "remote", completeness: "complete" });
  });

  test("adoption validates the exact unmarked issue into the outbox without a cache write", async () => {
    const { context } = await boundScope("remote-read-adopt");
    const dbPath = resolveCollaborationLocation(context).dbPath;
    const before = cacheState(dbPath);
    const capture = {
      kind: "bug",
      severity: "high",
      impact: "i",
      acceptance: "a",
      sourceIdentity: "review:adoption",
      rootCauseKey: "remote.adoption",
      acceptanceKey: "remote.adoption.stored",
      occurrenceKey: "adoption-occurrence",
      sourceKind: "review",
      location: "packages/engine/src/collaboration-remote.ts",
      observedBehavior: "The cache refused an adoption intent.",
      evidence: ["fixture"],
      discoveredAt: FIXTURE_AT,
    };
    const adoption = { version: 1, kind: "new", capture };

    expect(
      await prepareRemoteAdoption(context, {
        projectId: REMOTE_IDS.projectId,
        issueId: REMOTE_IDS.providerOnlyIssueId,
        operationId: randomUUID(),
        adoption,
      }),
    ).toMatchObject({ state: "enqueued", target: REMOTE_IDS.providerOnlyIssueId });

    await expect(
      prepareRemoteAdoption(context, {
        projectId: REMOTE_IDS.projectId,
        issueId: REMOTE_IDS.markedIssueId,
        operationId: randomUUID(),
        adoption,
      }),
    ).rejects.toMatchObject({ code: "remote.scope-mismatch" });
    await expect(
      prepareRemoteAdoption(context, {
        projectId: REMOTE_IDS.projectId,
        issueId: REMOTE_IDS.providerOnlyIssueId,
        operationId: randomUUID(),
        adoption: { ...adoption, capture: { ...capture, title: "forged title" } },
      }),
    ).rejects.toMatchObject({ code: "remote.input-invalid" });

    expect(cacheState(dbPath)).toEqual(before);
  });

  test("a native issue detail never resolves another project's relation title", async () => {
    const { context } = await twoProjectScope("remote-read-relation-title");
    const scoped = await showIssue(context, REMOTE_IDS.markedIssueId, REMOTE_IDS.projectId);
    expect(scoped).toMatchObject({
      relations: [{ toIssue: SECOND_IDS.issueRef, title: null }],
      collaboration: {
        completeness: "complete",
        providerScopes: [expect.objectContaining({ projectId: REMOTE_IDS.projectId })],
      },
    });

    const acrossProjects = await getIssue(context, REMOTE_IDS.issueRef);
    expect(acrossProjects).toMatchObject({
      relations: [{ toIssue: SECOND_IDS.issueRef, title: "Second project subject" }],
      collaboration: { completeness: "complete" },
    });
    expect(acrossProjects.collaboration.providerScopes?.map((scope) => scope.projectId)).toEqual([
      REMOTE_IDS.projectId,
      SECOND_IDS.projectId,
    ]);

    expireBinding(context, SECOND_IDS.projectId);
    await expect(getIssue(context, REMOTE_IDS.issueRef)).rejects.toMatchObject({
      code: "collaboration.observation-stale",
    });
  });

  test("an iteration list reads discovered compasses and never a remote project scope", async () => {
    const { context, commit } = await twoProjectBind("remote-read-iteration-scope");
    await initializeStore(context);
    writeDocument(context.harnessDir, "iterations/iteration-a/delivery-compass.md", compassDocument("iteration-a", []));
    const filtered = () => withStoreRead(context, queryDashboard("iterations", { projectId: REMOTE_IDS.projectId }));
    const expectation = (envelope: ReadEnvelope<IterationListDTO>): void => {
      expect(envelope.data).toMatchObject({ total: 1, items: [{ iterationId: "iteration-a" }] });
      expect(envelope.collaboration).toBeNull();
    };

    expectation(await filtered());
    const partialB = secondCheck();
    await ingestRemoteObservation(context, submission(commit, partialB, secondSnapshot(partialB, "partial"), 0));
    expectation(await filtered());
    const completeB = secondCheck();
    await ingestRemoteObservation(context, submission(commit, completeB, secondSnapshot(completeB), 1));
    expectation(await filtered());

    expireBinding(context, SECOND_IDS.projectId);
    expectation(await withStoreRead(context, queryDashboard("iterations")));
  });

  test("a workflow list joins the Git plan document and ignores a project selector", async () => {
    const { context } = await twoProjectBind("remote-read-workflow-scope");
    await initializeStore(context);
    writeDocument(context.harnessDir, "plans/plan-1.md", planDocument("plan-1", "Plan one"));
    await withExecutionWrite(context, (db) => {
      db.prepare("update projection_meta set generation = 1, checked_at = ?, freshness = 'current' where id = 1").run(FIXTURE_AT);
      db.prepare(
        "insert into projection_workflows(generation, id, type, status, phase, started_at, ended_at, updated_at, " +
          "branch_base, branch_source, branch_target, active_registration) " +
          "values (1, 'plan-1', 'plan', 'running', null, ?, null, null, null, null, null, 1)",
      ).run(FIXTURE_AT);
    });
    const filtered = () =>
      withStoreRead(context, { ...queryDashboard("workflows", { projectId: REMOTE_IDS.projectId }), needsProjection: false });
    const unfiltered = await withStoreRead(context, { ...queryDashboard("workflows"), needsProjection: false });
    for (const envelope of [await filtered(), unfiltered]) {
      expect(envelope.data).toMatchObject({
        total: 1,
        items: [{ id: "plan-1", document: { path: ".mstar/plans/plan-1.md", title: "Plan one" } }],
      });
      expect(envelope.collaboration).toBeNull();
    }
  });

  test("observation stamps cover exactly the projects a narrowed read contributes", async () => {
    const { context, commit } = await twoProjectScope("remote-read-exact-scope");
    const partialB = secondCheck();
    await ingestRemoteObservation(context, submission(commit, partialB, secondSnapshot(partialB, "partial"), 1));

    const binding = await readProjectBinding(context, REMOTE_IDS.projectId);
    expect(binding.collaboration).toMatchObject({
      completeness: "complete",
      revision: 1,
      providerScopes: [expect.objectContaining({ projectId: REMOTE_IDS.projectId })],
    });

    const milestones = await withStoreRead(context, queryMilestones(REMOTE_IDS.projectId));
    expect(milestones.collaboration).toMatchObject({
      completeness: "complete",
      providerScopes: [expect.objectContaining({ projectId: REMOTE_IDS.projectId })],
    });

    const page = await withStoreRead(context, queryDashboard("issues", { issue: { projectId: REMOTE_IDS.projectId } }));
    expect(page.data.total).toBe(1);
    expect(page.collaboration).toMatchObject({
      completeness: "complete",
      revision: 1,
      providerScopes: [expect.objectContaining({ projectId: REMOTE_IDS.projectId })],
    });

    await expect(withStoreRead(context, queryDashboard("issues"))).rejects.toMatchObject({
      code: "collaboration.observation-incomplete",
    });
  });

  test("a project-filtered workflow list never opens the collaboration lane", async () => {
    const fixture = createRemoteScope(ROOT, "remote-read-workflow-required");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    await initializeStore(context);
    const filtered = () => withStoreRead(context, queryDashboard("workflows", { projectId: REMOTE_IDS.projectId }));

    for (const envelope of [await filtered(), await withStoreRead(context, queryDashboard("workflows"))]) {
      expect(envelope.data).toMatchObject({ total: 0 });
      expect(envelope.collaboration).toBeNull();
    }

    expireBinding(context, REMOTE_IDS.projectId);
    const expired = await filtered();
    expect(expired.data).toMatchObject({ total: 0 });
    expect(expired.collaboration).toBeNull();
  });

  test("an expired provider access never changes an execution-only workflow view", async () => {
    const { context } = await boundScope("remote-read-workflow-optional");
    await initializeStore(context);
    expireBinding(context, REMOTE_IDS.projectId);

    const list = await withStoreRead(context, queryDashboard("workflows"));
    expect(list.data).toMatchObject({ total: 0 });
    expect(list.collaboration).toBeNull();

    const detail = await withStoreRead(context, queryDashboard("workflow-detail", { id: "missing-workflow" }));
    expect(detail.data).toBeNull();
    expect(detail.collaboration).toBeNull();
  });

  test("a current access check over an old traversal never serves a count, rollup or findings gate", async () => {
    const { context, commit, check } = await boundScope("remote-read-traversal-age");
    const oldTraversal = { ...completeSnapshot(check), asOf: new Date(Date.now() - 120_000).toISOString() };
    await ingestRemoteObservation(context, submission(commit, check, oldTraversal, 1));

    await expect(withStoreRead(context, queryDashboard("issues"))).rejects.toMatchObject({
      code: "collaboration.observation-stale",
    });
    await expect(withStoreRead(context, queryOpenIssueRollup())).rejects.toMatchObject({
      code: "collaboration.observation-stale",
    });
    await expect(observePlanFindings(context, "20261122-remote-authority")).rejects.toMatchObject({
      code: "collaboration.observation-stale",
    });
    await expect(
      findingsCleanupGate(context, "20261122-remote-authority", { mode: "allow-residual" }),
    ).rejects.toMatchObject({ code: "collaboration.observation-stale" });

    await initializeStore(context);
    const optional = await withStoreRead(context, queryDashboard("workflows"));
    expect(optional.collaboration).toBeNull();
    expect(optional.data).toMatchObject({ total: 0 });
  });

  test("a completion witness from a previous selector generation is never reused after a rebind", async () => {
    const fixture = createRemoteScope(ROOT, "remote-read-rebind-witness");
    const commit3 = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit3));
    const first = positiveCheck();
    await ingestRemoteObservation(context, submission(commit3, first, completeSnapshot(first), 0));
    const observed = await observePlanFindings(context, "20261122-remote-authority");
    expect(observed).toMatchObject({ source: "remote", selectorCommit: commit3, generation: 3 });
    expect(observed.open).toEqual([{ id: REMOTE_IDS.issueRef, severity: "high" }]);

    const commit4 = fixture.publish({
      generation: 4,
      previous: { selectorCommit: commit3, generation: 3, mode: "remote" },
      cutover: {
        operator: "fixture-operator",
        reviewedAt: FIXTURE_AT,
        sourceFenced: true,
        pendingOperationIds: [],
        verifiedTargetDigest: "d".repeat(64),
      },
    });
    await bindRemoteAuthority(context, fixture.batch(commit4, 4));
    const second = positiveCheck();
    const base = completeSnapshot(second);
    const template = base.issues[0]!.mstar;
    if (template === null) throw new Error("fixture: the base snapshot carries no marked issue");
    const changed: RemoteSnapshot = {
      ...base,
      issues: [
        ...base.issues,
        {
          identity: { ...second.scope, issueId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" },
          nativeTitle: "Second finding",
          nativeStatus: "Todo",
          providerUpdatedAt: FIXTURE_AT,
          mstar: {
            ...template,
            issueRef: "mstar:issue:cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            head: ["4".repeat(64)],
            fields: { ...template.fields, title: "Second finding", severity: "critical" },
          },
        },
      ],
    };
    await ingestRemoteObservation(context, { ...submission(commit4, second, changed, 0), generation: 4 });

    const resampled = await observePlanFindings(context, "20261122-remote-authority");
    expect(resampled).toMatchObject({ selectorCommit: commit4, generation: 4 });
    expect(resampled.revision).toBe(observed.revision);
    expect(resampled.open).toHaveLength(2);
    await expect(assertPlanFindingsCurrent(context, observed)).rejects.toMatchObject({
      code: "collaboration.observation-stale",
    });
  });

  test("a missing cache never substitutes for the recorded selector lineage", async () => {
    const fixture = createRemoteScope(ROOT, "remote-read-missing-cache");
    const commit3 = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit3));
    const dbPath = resolveCollaborationLocation(context).dbPath;
    rmSync(dbPath);

    const commit4 = fixture.publish({
      generation: 4,
      previous: { selectorCommit: "0".repeat(40), generation: 2, mode: "remote" },
      cutover: {
        operator: "fixture-operator",
        reviewedAt: FIXTURE_AT,
        sourceFenced: true,
        pendingOperationIds: [],
        verifiedTargetDigest: "d".repeat(64),
      },
    });
    await expect(bindRemoteAuthority(context, fixture.batch(commit4, 4))).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
    expect(existsSync(dbPath)).toBe(false);
    expect(resolveCollaborationLocation(context).selection).toMatchObject({ commit: commit4, generation: 4 });
  });

  test("a read sample from a previous generation never opens the successor's cache", async () => {
    const fixture = createRemoteScope(ROOT, "remote-read-single-sample");
    const commit3 = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit3));
    const stale = resolveCollaborationLocation(context);
    expect(stale.selection).toMatchObject({ commit: commit3, generation: 3 });

    const commit4 = fixture.publish({
      generation: 4,
      previous: { selectorCommit: commit3, generation: 3, mode: "remote" },
      cutover: {
        operator: "fixture-operator",
        reviewedAt: FIXTURE_AT,
        sourceFenced: true,
        pendingOperationIds: [],
        verifiedTargetDigest: "d".repeat(64),
      },
    });
    await bindRemoteAuthority(context, fixture.batch(commit4, 4));

    await expect(openRemoteReadView(context, undefined, stale)).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
    const current = await openRemoteReadView(context);
    expect(current).toMatchObject({ selectorCommit: commit4, generation: 4 });
  });

  test("a cache generation committed after the read's sample never satisfies the gate", async () => {
    const fixture = createRemoteScope(ROOT, "remote-read-sample-generation");
    const commit3 = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit3));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit3, check, completeSnapshot(check), 0));
    const observed = await observePlanFindings(context, "20261122-remote-authority");
    expect(observed).toMatchObject({ source: "remote", selectorCommit: commit3, generation: 3 });

    let sampled = false;
    setRemoteReadSampleGapForTest(async () => {
      if (sampled) return;
      sampled = true;
      const commit4 = fixture.publish({
        generation: 4,
        previous: { selectorCommit: commit3, generation: 3, mode: "remote" },
        cutover: {
          operator: "fixture-operator",
          reviewedAt: FIXTURE_AT,
          sourceFenced: true,
          pendingOperationIds: [],
          verifiedTargetDigest: "d".repeat(64),
        },
      });
      await bindRemoteAuthority(context, fixture.batch(commit4, 4));
    });
    try {
      await expect(assertPlanFindingsCurrent(context, observed)).rejects.toMatchObject({
        code: "collaboration.stale-binding",
        message: expect.stringContaining("has since committed generation 4"),
      });
    } finally {
      setRemoteReadSampleGapForTest(undefined);
    }
    expect(sampled).toBe(true);
  });

  test("a project-scoped overview narrows every member to that project", async () => {
    const { context, commit } = await twoProjectBind("remote-read-overview-scope");

    const overviewFor = (projectId?: string) =>
      withStoreRead(context, queryDashboard("overview", projectId === undefined ? {} : { projectId }));
    const scoped = await overviewFor(REMOTE_IDS.projectId);
    // see docs/specs/architecture/store-authority.md - No execution store was ever created for this workspace: the overview is a
    // collaboration aggregate, so it answers anyway and observes no execution.
    expect(scoped.execution).toBeNull();
    expect(scoped.projection.observed).toBe(false);

    const projects = scoped.data.projects;
    if (projects.state !== "read") throw new Error(`fixture: overview projects is ${projects.state}`);
    expect(projects.data.items.map((item) => item.projectId)).toEqual([REMOTE_IDS.projectId]);
    const residuals = scoped.data.residuals;
    if (residuals.state !== "read") throw new Error(`fixture: overview residuals is ${residuals.state}`);
    expect(residuals.data.open).toBe(projects.data.items[0]?.openIssues);
    const milestones = scoped.data.milestones;
    if (milestones.state !== "read") throw new Error(`fixture: overview milestones is ${milestones.state}`);
    expect(milestones.data.projectId).toBe(REMOTE_IDS.projectId);
    expect(scoped.collaboration).toMatchObject({
      completeness: "complete",
      providerScopes: [expect.objectContaining({ projectId: REMOTE_IDS.projectId })],
    });

    const checkB = secondCheck();
    await ingestRemoteObservation(context, submission(commit, checkB, secondSnapshot(checkB), 0));
    const corrupt = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      corrupt.prepare("update remote_observations set snapshot_json = 'not json' where project_key = ?").run(SECOND_IDS.projectId);
    } finally {
      corrupt.close();
    }
    // see docs/specs/architecture/collaboration-authority.md - The corrupt SIBLING project's snapshot cannot break the scoped
    // answer; an unscoped read, which needs that project too, refuses instead.
    await expect(overviewFor(REMOTE_IDS.projectId)).resolves.toMatchObject({ collaboration: { completeness: "complete" } });
    await expect(overviewFor()).rejects.toMatchObject({ code: "collaboration.unreadable" });
  });

  test("an execution-only workflow view ignores selector and cache availability", async () => {
    const originOutage = createRemoteScope(ROOT, "remote-read-origin-outage");
    const commit = originOutage.publish();
    const context = originOutage.context();
    await bindRemoteAuthority(context, originOutage.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));
    await initializeStore(context);
    rmSync(originOutage.bare, { recursive: true, force: true });

    const degraded = await withStoreRead(context, queryDashboard("workflows"));
    expect(degraded.data).toMatchObject({ total: 0 });
    expect(degraded.collaboration).toBeNull();

    const unbound = createRemoteScope(ROOT, "remote-read-unbound-cache");
    const cachedCommit = unbound.publish();
    const unboundContext = unbound.context();
    await bindRemoteAuthority(unboundContext, unbound.batch(cachedCommit));
    await initializeStore(unboundContext);
    rmSync(join(unbound.harness, "collaboration-binding.json"), { force: true });

    const unboundList = await withStoreRead(unboundContext, queryDashboard("workflows"));
    expect(unboundList.data).toMatchObject({ total: 0 });
    expect(unboundList.collaboration).toBeNull();
  });
});
