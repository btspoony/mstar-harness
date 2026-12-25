/**
 * execution-coordination — DB plan-operation authorization boundary and
 * ordinary coordinator plan operations.
 * see packages/engine/src/application/execution-coordination.ts
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initializeCollaborationStore, readCollaborationAuthority, writeCollaborationBinding } from "../src/kernel/collaboration-store.js";
import { resolveCollaborationLocation } from "../src/kernel/collaboration-identity.js";
import {
  mutateExecutionPlan,
  prepareExecutionPlan,
  residualAddExecutionPlan,
  residualCloseExecutionPlan,
  setCompleteWitnessGapForTest,
  withExecutionPlanAuthority,
  deliveryRouteOf,
  type CoordinationOperation,
  type ExecutionPlanCall,
} from "../src/application/execution-coordination.js";
import { verifyGitInputPin } from "../src/domains/workflow/git-input-pin.js";
import { captureIssue, getIssue, type CaptureInput } from "../src/application/issue-use-cases.js";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  executionToken,
  readExecutionPlan,
  readExecutionState,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionPlanView,
  type ExecutionPlanWitness,
  type ExecutionReceipt,
  type ExecutionSessionRef,
  type ExecutionState,
  type ExecutionToken,
} from "../src/domains/workflow/execution-store.js";
import { initializeStore, openStore, storeDbPath, type StoreContext, type StoreDb } from "../src/kernel/store-db.js";
import type { WorkflowEntry } from "../src/domains/workflow/status.js";
import type { WorkflowSnapshot } from "../src/domains/workflow/workflow.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-execution-coordination-"));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const TS = "2026-01-02T03:04:05.000Z";
const WORKFLOW_ID = "wf-1";
const OWN_PLAN = "p-1";
const PEER_PLAN = "p-2";
const SPARE_PLAN = "p-3";
const COORDINATOR_ID = "host-coord";

type Fixture = {
  context: StoreContext;
  epoch: number;
  planTokens: Record<string, ExecutionToken>;
  coordinator: ExecutionSessionRef;
  coordinatorCaller: ExecutionCaller;
};

type IterationFixture = Fixture & { integrationPath: string; sourceSha: string; baseSha: string; deliveryRef: string };
type StandaloneFixture = Fixture & { sourceSha: string; worktree: string };
type Refusal = { code?: string; message?: string; details?: Record<string, unknown> };
type Evidence = {
  source_sha: string;
  review_base: string;
  review_head: string;
  qc: { decision: "Approve"; reports: string[]; consolidated: string };
  acceptance: { gate: "pm-acceptance"; decision: "pass"; report: string };
};

function gitQuiet(cwd: string, args: string[]): void {
  execFileSync("git", ["-C", cwd, ...args], { stdio: ["ignore", "ignore", "ignore"] });
}

function gitOut(cwd: string, args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

function gitCommit(cwd: string, args: string[]): string {
  gitQuiet(cwd, ["-c", "user.email=t@t", "-c", "user.name=t", ...args]);
  return gitOut(cwd, ["rev-parse", "HEAD"]);
}

function trustedCaller(sessionId: string): ExecutionCaller {
  return { sessionId, role: "coordinator", workflowId: WORKFLOW_ID };
}

function domainContext(context: StoreContext, who: ExecutionCaller): ExecutionContext {
  return { harnessDir: context.harnessDir, caller: who };
}

function withRaw<T>(context: StoreContext, body: (db: StoreDb) => T): T {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    return body(db as unknown as StoreDb);
  } finally {
    db.close();
  }
}

function rows(context: StoreContext, sql: string): Array<Record<string, unknown>> {
  return withRaw(context, (db) => db.prepare(sql).all() as Array<Record<string, unknown>>);
}

function withRawCollaboration<T>(context: StoreContext, body: (db: StoreDb) => T): T {
  const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    return body(db as unknown as StoreDb);
  } finally {
    db.close();
  }
}

function footprint(context: StoreContext): Record<string, unknown> {
  return rows(
    context,
    "select (select revision from execution_meta where id = 1) as root_revision, " +
      "(select revision from store_meta where id = 1) as store_revision, " +
      `(select revision from execution_plans where plan_id = '${OWN_PLAN}') as own_plan_revision, ` +
      `(select revision from execution_plans where plan_id = '${PEER_PLAN}') as peer_plan_revision, ` +
      "(select count(*) as n from execution_operations) as operations, " +
      "(select count(*) as n from execution_sessions) as sessions",
  )[0]!;
}

function workspaceOf(fixture: Fixture): string {
  return dirname(fixture.context.harnessDir);
}

async function seededWorkflow(
  label: string,
  options: { plans?: readonly string[]; deliveryKind?: "development" | "verification/report-only" } = {},
): Promise<Fixture> {
  const planIds = options.plans ?? [OWN_PLAN, PEER_PLAN, SPARE_PLAN];
  const workspace = realpathSync(mkdtempSync(join(ROOT, `${label}-`)));
  gitQuiet(workspace, ["init", "-q", "-b", "main"]);
  gitCommit(workspace, ["commit", "-q", "--allow-empty", "-m", "init"]);
  const harnessDir = join(workspace, ".mstar");
  writeFileSync(join(workspace, ".gitignore"), ".mstar/\nworktrees/\n");
  gitQuiet(workspace, ["add", ".gitignore"]);
  gitCommit(workspace, ["commit", "-q", "-m", "ignore harness"]);
  mkdirSync(harnessDir, { recursive: true });
  writeFileSync(
    join(workspace, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${workspace.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  const context: StoreContext = { harnessDir };
  (await initializeStore(context)).close();
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const lane = new DatabaseSync(location.dbPath);
  try {
    lane.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(TS);
  } finally {
    lane.close();
  }
  writeCollaborationBinding(context, await readCollaborationAuthority(context));
  const initialized = await readExecutionState(context);
  const coordinatorCaller = trustedCaller(COORDINATOR_ID);
  const created = await createExecutionWorkflow(domainContext(context, coordinatorCaller), {
    entry: { id: WORKFLOW_ID, type: "plan", started_at: TS, dir: `workflows/${WORKFLOW_ID}` } as WorkflowEntry,
    snapshot: {
      schema_version: 1,
      id: WORKFLOW_ID,
      type: "plan",
      status: "running",
      started_at: TS,
      updated_at: TS,
      plans: planIds.map((planId) => ({ id: planId, title: `${planId} title`, file: `plans/${planId}.md`, status: "Todo" })),
      delivery_kind: options.deliveryKind ?? "development",
      branch: { work: `feature/${WORKFLOW_ID}`, target: "main" },
    } as unknown as WorkflowSnapshot,
    expected: initialized.token,
    operationId: `create-${label}`,
  });
  const coordinator = await bindExecutionSession(domainContext(context, coordinatorCaller), {
    workflowId: WORKFLOW_ID,
    expected: created.data.workflows[0]!.workflowToken,
    operationId: `bind-coordinator-${label}`,
  } as Parameters<typeof bindExecutionSession>[1]);
  const state = await readExecutionState(context);
  return {
    context,
    epoch: created.epoch,
    planTokens: state.data.workflows[0]!.planTokens,
    coordinator: coordinator.data,
    coordinatorCaller,
  };
}

async function planTokenOf(fixture: Fixture, planId: string): Promise<ExecutionToken> {
  return (await readExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), fixture.coordinator, planId)).token;
}

function planRow(context: StoreContext, planId: string): Record<string, unknown> {
  const [row] = rows(context, `select state_json from execution_plans where workflow_id = '${WORKFLOW_ID}' and plan_id = '${planId}'`);
  return JSON.parse(String(row!.state_json)) as Record<string, unknown>;
}

function updateWorkflowState(context: StoreContext, patch: (state: Record<string, unknown>) => void): void {
  withRaw(context, (db) => {
    const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
    const state = JSON.parse(row.state_json) as Record<string, unknown>;
    patch(state);
    db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
  });
}

function updateCoordination(context: StoreContext, planId: string, patch: (coordination: Record<string, unknown>) => void): void {
  withRaw(context, (db) => {
    const row = db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?").get(WORKFLOW_ID, planId) as { coordination_json: string };
    const coordination = JSON.parse(row.coordination_json) as Record<string, unknown>;
    patch(coordination);
    db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(coordination), WORKFLOW_ID, planId);
  });
}

function setStoredPin(context: StoreContext, stored: unknown): void {
  withRaw(context, (db) => {
    db.prepare("update execution_inputs set input_pin_json = ? where workflow_id = ? and plan_id = ?")
      .run(JSON.stringify(stored), WORKFLOW_ID, OWN_PLAN);
  });
}

function setPlanMetadata(fixture: Fixture, planId: string, metadata: Record<string, unknown>): void {
  const stored = planRow(fixture.context, planId);
  withRaw(fixture.context, (db) => {
    db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?")
      .run(JSON.stringify({ ...stored, metadata }), WORKFLOW_ID, planId);
  });
}

function writeEvidenceFiles(context: StoreContext, reportCount = 2): { reports: string[]; consolidated: string; acceptanceReport: string } {
  const sdd = join(context.harnessDir, "sdd", OWN_PLAN);
  const reports = Array.from({ length: reportCount }, (_, i) => join(sdd, "review", `qc${i + 1}.md`));
  const consolidated = join(sdd, "review", "qc.md");
  const acceptanceReport = join(sdd, "qa.md");
  for (const path of [...reports, consolidated, acceptanceReport]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "# evidence\n");
  }
  return { reports, consolidated, acceptanceReport };
}

function completionEvidence(context: StoreContext, sourceSha: string): Evidence {
  const { reports, consolidated, acceptanceReport } = writeEvidenceFiles(context, 2);
  return {
    source_sha: sourceSha,
    review_base: sourceSha,
    review_head: sourceSha,
    qc: { decision: "Approve", reports, consolidated },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptanceReport },
  };
}

function reportOnlyEvidence(context: StoreContext) {
  const { reports, consolidated, acceptanceReport } = writeEvidenceFiles(context, 1);
  return { qc: { decision: "Approve" as const, reports, consolidated }, acceptance: { gate: "pm-acceptance" as const, decision: "pass" as const, report: acceptanceReport } };
}

function storedReplaySurface(context: StoreContext, planId: string): Record<string, string> {
  const one = (sql: string, col: string) => {
    const [row] = rows(context, sql);
    return row === undefined ? "(none)" : String(row[col] ?? "");
  };
  return {
    planState: one(`select state_json from execution_plans where workflow_id = '${WORKFLOW_ID}' and plan_id = '${planId}'`, "state_json"),
    coordination: one(`select coordination_json from execution_plans where workflow_id = '${WORKFLOW_ID}' and plan_id = '${planId}'`, "coordination_json"),
    workflowState: one(`select state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}'`, "state_json"),
    lease: one(`select lease_json from execution_integration_leases where workflow_id = '${WORKFLOW_ID}'`, "lease_json"),
    receipts: one(`select group_concat(operation_id || '=' || result_json, '|') as joined from execution_operations where workflow_id = '${WORKFLOW_ID}'`, "joined"),
  };
}

function planCall(
  fixture: Fixture,
  planId: string,
  operationId: string,
  expected: ExecutionToken,
  operation: CoordinationOperation,
): Promise<ExecutionReceipt<ExecutionPlanView>> {
  return mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
    operationId, session: fixture.coordinator, expected, planId, operation,
  });
}

async function preparePlan(fixture: Fixture, planId: string, operationId: string, config: Record<string, unknown> | undefined) {
  return planCall(fixture, planId, operationId, await planTokenOf(fixture, planId), {
    kind: "prepare", ...(config === undefined ? {} : { config }),
  } as CoordinationOperation);
}

async function progressPlan(fixture: Fixture, planId: string, operationId: string, status: string, summary = status) {
  return planCall(fixture, planId, operationId, await planTokenOf(fixture, planId), {
    kind: "progress", progress: { status, summary, evidence_paths: [] },
  } as unknown as CoordinationOperation);
}

async function completePlan(fixture: Fixture, operationId: string, payload: Record<string, unknown>) {
  return planCall(fixture, OWN_PLAN, operationId, await planTokenOf(fixture, OWN_PLAN), {
    kind: "complete", ...payload,
  } as unknown as CoordinationOperation);
}

async function addResidual(fixture: Fixture, operationId: string, entries: CaptureInput[]) {
  return residualAddExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
    operationId, session: fixture.coordinator, expected: await planTokenOf(fixture, OWN_PLAN), planId: OWN_PLAN,
    operation: { kind: "residual-add", entries },
  });
}

async function closeResidual(fixture: Fixture, operationId: string, issueId: string, expectedIssueRevision: number, disposition: "resolved" | "waived" = "resolved", alignmentRef = "qa/acceptance.md") {
  return residualCloseExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
    operationId, session: fixture.coordinator, expected: await planTokenOf(fixture, OWN_PLAN), planId: OWN_PLAN,
    operation: {
      kind: "residual-close",
      issueId,
      disposition,
      evidence: {
        reason: disposition === "resolved" ? "fixed" : "risk accepted",
        references: disposition === "resolved" ? ["review/qc1.md"] : [],
        ...(disposition === "waived" ? { scope: OWN_PLAN } : {}),
        alignmentRef,
      },
      expectedIssueRevision,
    },
  });
}

function prepareCheckout(fixture: Fixture, planId: string) {
  const workspace = workspaceOf(fixture);
  const worktreePath = join(workspace, "worktrees", planId);
  const workingBranch = `feature/${planId}`;
  gitQuiet(workspace, ["worktree", "add", "-q", "-b", workingBranch, worktreePath]);
  return { worktreePath: realpathSync(worktreePath), workingBranch };
}

async function refusalOf(run: () => Promise<unknown>): Promise<Refusal> {
  try {
    await run();
    throw new Error("expected a refusal");
  } catch (error) {
    return error as Refusal;
  }
}

async function linkedPlanIssues(context: StoreContext, planId: string): Promise<Array<{ id: string; revision: number }>> {
  return withRawCollaboration(context, (db) =>
    db.prepare(
      "select issues.id as id, issues.revision as revision from issues " +
        "join provenance on provenance.issue_id = issues.id and provenance.kind = 'plan' and provenance.target = ? " +
        "where issues.disposition = 'open' order by issues.id asc",
    ).all(planId) as Array<{ id: string; revision: number }>,
  );
}

function linkIssueToPlan(context: StoreContext, issueId: string, planId: string): void {
  withRawCollaboration(context, (db) => {
    db.prepare("insert into provenance(issue_id, kind, target, source_hash) values (?, 'plan', ?, ?)").run(issueId, planId, "fixture-source-hash");
  });
}

function commitSpec(fixture: Fixture, name: string, body: string): string {
  const workspace = workspaceOf(fixture);
  const absolute = join(workspace, "docs", "specs", name);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, body);
  gitQuiet(workspace, ["add", `docs/specs/${name}`]);
  return gitCommit(workspace, ["commit", "-q", "-m", `spec ${name}`]);
}

function commitFile(cwd: string, file: string, body: string, message: string): string {
  writeFileSync(join(cwd, file), body);
  gitQuiet(cwd, ["add", "-A"]);
  return gitCommit(cwd, ["commit", "-q", "-m", message]);
}

function mergeInto(integration: string, sourceSha: string, message: string): string {
  return gitCommit(integration, ["merge", "-q", "--no-ff", sourceSha, "-m", message]);
}

function publishLayerRef(repo: string, ref: string, sha: string): void {
  gitQuiet(repo, ["update-ref", `refs/heads/${ref}`, sha]);
}

function finding(overrides: Partial<CaptureInput> = {}): CaptureInput {
  return {
    title: "Finding",
    kind: "review-obligation",
    severity: "medium",
    impact: "blocks approval",
    acceptance: "fixed or dispositioned",
    owner: "@fullstack-dev",
    sourceIdentity: "qc:report:1",
    rootCauseKey: "rc-1",
    acceptanceKey: "fix",
    occurrenceKey: "occ-1",
    sourceKind: "qc-report",
    location: "packages/engine",
    observedBehavior: "observed",
    evidence: ["review/qc1.md"],
    discoveredAt: TS,
    ...overrides,
  };
}

async function realIterationFixture(label: string, prepared = false): Promise<IterationFixture> {
  const fixture = await seededWorkflow(label, { plans: [OWN_PLAN, PEER_PLAN] });
  const repo = workspaceOf(fixture);
  const integrationPath = join(repo, "wt-integration");
  const worktree = join(fixture.context.harnessDir, "worktrees", OWN_PLAN);
  mkdirSync(worktree, { recursive: true });
  gitQuiet(repo, ["worktree", "add", "-q", "-b", `feature/${OWN_PLAN}`, worktree]);
  mkdirSync(integrationPath, { recursive: true });
  gitQuiet(repo, ["worktree", "add", "-q", "--detach", integrationPath]);
  const deliveryRef = `iteration-stack/${WORKFLOW_ID}/s1`;
  gitQuiet(repo, ["branch", deliveryRef, "main"]);
  const baseSha = gitOut(integrationPath, ["rev-parse", "HEAD"]);
  const sourceSha = commitFile(worktree, "slice.txt", "slice\n", "feat: slice");
  updateWorkflowState(fixture.context, (state) => {
    state.delivery_worktree_path = integrationPath;
    state.branch = { base: "main", target: "main" };
    state.delivery = { base_sha: baseSha };
  });
  if (prepared) {
    await preparePlan(fixture, OWN_PLAN, `prepare-${label}`, { worktreePath: worktree, workingBranch: `feature/${OWN_PLAN}` });
    await progressPlan(fixture, OWN_PLAN, `progress-${label}`, "InProgress");
  }
  return { ...fixture, integrationPath, sourceSha, baseSha, deliveryRef };
}

async function realStandaloneFixture(
  label: string,
  deliveryKind: "development" | "verification/report-only" = "development",
  registeredSource = `feature/${OWN_PLAN}`,
): Promise<StandaloneFixture> {
  const fixture = await seededWorkflow(label, { plans: [OWN_PLAN], deliveryKind });
  const repo = workspaceOf(fixture);
  const worktree = join(fixture.context.harnessDir, "worktrees", OWN_PLAN);
  mkdirSync(worktree, { recursive: true });
  gitQuiet(repo, ["worktree", "add", "-q", "-b", `feature/${OWN_PLAN}`, worktree]);
  const sourceSha = commitFile(worktree, "standalone.txt", "standalone slice\n", "feat: standalone");
  updateWorkflowState(fixture.context, (state) => {
    state.type = "plan";
    state.delivery_kind = deliveryKind;
    state.branch = { work: registeredSource, target: "main" };
    if (deliveryKind === "verification/report-only") state.completion_policy = "acceptance report";
    delete state.integration_worktree_path;
  });
  return { ...fixture, sourceSha, worktree };
}

async function preparedStandalone(
  label: string,
  statuses: readonly string[] = ["InProgress"],
  opts: { deliveryKind?: "development" | "verification/report-only"; registeredSource?: string; prepareConfig?: Record<string, unknown> } = {},
): Promise<StandaloneFixture> {
  const fixture = await realStandaloneFixture(label, opts.deliveryKind, opts.registeredSource);
  const config = opts.deliveryKind === "verification/report-only"
    ? undefined
    : { worktreePath: fixture.worktree, workingBranch: `feature/${OWN_PLAN}`, ...opts.prepareConfig };
  await preparePlan(fixture, OWN_PLAN, `prepare-${label}`, config);
  for (const status of statuses) await progressPlan(fixture, OWN_PLAN, `progress-${label}-${status}`, status);
  return fixture;
}

function insertFakeOp(tx: { db: StoreDb; epoch: number; storeId: string }, id: string, witness: ExecutionPlanWitness): void {
  tx.db
    .prepare(
      "insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) " +
        "values (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(tx.epoch, id, "request-hash", tx.storeId, witness.workflowId, witness.planId, "{}", TS);
}

describe("execution-authority-boundary: §2.3/§3 DB plan-operation authorization", () => {
  test("refuses a forged caller and a sibling plan without running the operation", async () => {
    const fixture = await seededWorkflow("boundary-scope");
    const { context, planTokens, coordinator, coordinatorCaller } = fixture;
    const accepted = await readExecutionState(context);
    const before = footprint(context);
    let ran = 0;
    const attempt = (who: ExecutionCaller, call: ExecutionPlanCall): Promise<unknown> =>
      withExecutionPlanAuthority(domainContext(context, who), call, (witness, tx) => {
        ran += 1;
        insertFakeOp(tx, `leaked-${ran}`, witness);
        tx.db.prepare("update execution_plans set revision = revision + 1 where workflow_id = ? and plan_id = ?").run(witness.workflowId, witness.planId);
        return witness.planId;
      });

    for (const [who, expected, operation, code] of [
      [{ ...coordinatorCaller, workflowId: "wf-other" }, planTokens[OWN_PLAN], { kind: "residual-add", entries: [] }, "coordination.identity-mismatch"],
      [coordinatorCaller, planTokens[PEER_PLAN], { kind: "residual-add", entries: [] }, "execution.scope-mismatch"],
      [coordinatorCaller, planTokens[OWN_PLAN], { kind: "publish" } as CoordinationOperation, "coordination.unknown-operation"],
    ] as const) {
      await expect(attempt(who, { session: coordinator, expected, planId: OWN_PLAN, operation })).rejects.toMatchObject({ code });
    }
    expect(ran).toBe(0);
    expect(footprint(context)).toEqual(before);
    expect(await readExecutionState(context)).toEqual(accepted);
  });

  test("refuses a revoked, foreign-epoch or foreign-store reference, and reads no session file", async () => {
    const fixture = await seededWorkflow("boundary-reference");
    const { context, planTokens, coordinator, coordinatorCaller } = fixture;
    const before = footprint(context);
    let ran = 0;
    const attempt = (session: ExecutionSessionRef): Promise<unknown> =>
      withExecutionPlanAuthority(
        domainContext(context, coordinatorCaller),
        { session, expected: planTokens[OWN_PLAN], planId: OWN_PLAN, operation: { kind: "residual-add", entries: [] } },
        () => { ran += 1; return "leaked"; },
      );

    await expect(attempt({ ...coordinator, storeId: "00000000-0000-4000-8000-000000000000" })).rejects.toMatchObject({ code: "execution.scope-mismatch" });
    await expect(attempt({ ...coordinator, sessionId: "host-elsewhere" })).rejects.toMatchObject({ code: "coordination.identity-mismatch" });
    withRaw(context, (db) => { db.prepare("update execution_sessions set state = 'revoked' where workflow_id = ?").run(WORKFLOW_ID); });
    await expect(attempt(coordinator)).rejects.toMatchObject({ code: "execution.session-unavailable" });
    withRaw(context, (db) => { db.prepare("update store_meta set authority_epoch = authority_epoch + 1 where id = 1").run(); });
    await expect(attempt(coordinator)).rejects.toMatchObject({ code: "store.stale-epoch" });

    expect(ran).toBe(0);
    expect(footprint(context)).toEqual(before);
  });

  test("refuses a nested plan operation on the same store and commits only the outer one", async () => {
    const fixture = await seededWorkflow("boundary-reentrant");
    const { context, planTokens, coordinator, coordinatorCaller } = fixture;
    const before = footprint(context);
    let ran = 0;
    let nested: Promise<{ code?: string }> | undefined;
    const outcome = await withExecutionPlanAuthority(
      domainContext(context, coordinatorCaller),
      { session: coordinator, expected: planTokens[OWN_PLAN], planId: OWN_PLAN, operation: { kind: "residual-add", entries: [] } },
      (witness, tx) => {
        nested = withExecutionPlanAuthority(
          domainContext(context, coordinatorCaller),
          { session: coordinator, expected: planTokens[PEER_PLAN], planId: PEER_PLAN, operation: { kind: "residual-add", entries: [] } },
          () => { ran += 1; return "nested"; },
        ).then(() => ({ code: "leaked" }), (error: { code?: string }) => error);
        insertFakeOp(tx, "outer-receipt", witness);
        return "outer";
      },
    );
    expect(outcome).toBe("outer");
    expect(await nested).toMatchObject({ code: "execution.reentrant" });
    expect(ran).toBe(0);
    expect(footprint(context)).toEqual({ ...before, operations: (before.operations as number) + 1 });
  });

  test("authorizes the caller's own plan against its exact token and commits the transition with it", async () => {
    const fixture = await seededWorkflow("boundary-authorized");
    const { context, planTokens, coordinator, coordinatorCaller } = fixture;
    const read = await readExecutionPlan(domainContext(context, coordinatorCaller), coordinator, OWN_PLAN);
    expect(read.token).toBe(planTokens[OWN_PLAN]);
    const before = footprint(context);
    let seen: ExecutionPlanWitness | undefined;
    const outcome = await withExecutionPlanAuthority(
      domainContext(context, coordinatorCaller),
      { session: coordinator, expected: read.token, planId: OWN_PLAN, operation: { kind: "residual-add", entries: [] } },
      (witness, tx) => {
        seen = witness;
        insertFakeOp(tx, "authorized-receipt", witness);
        tx.db.prepare("update execution_plans set revision = revision + 1 where workflow_id = ? and plan_id = ?").run(witness.workflowId, witness.planId);
        return "committed";
      },
    );
    expect(outcome).toBe("committed");
    expect(seen).toMatchObject({ workflowId: WORKFLOW_ID, planId: OWN_PLAN, token: read.token, revision: 1 });
    expect(seen?.session).toEqual(coordinator);
    expect(footprint(context)).toEqual({ ...before, own_plan_revision: (before.own_plan_revision as number) + 1, operations: (before.operations as number) + 1 });
    expect((await readExecutionPlan(domainContext(context, coordinatorCaller), coordinator, OWN_PLAN)).token).toBe(
      executionToken("plan", read.storeId, read.epoch, [WORKFLOW_ID, OWN_PLAN], 2),
    );
  });
});

describe("execution-prepare-progress: §3/§4.1 DB prepare and progress", () => {
  test("prepare records the config and plan anchors, then replays exactly", async () => {
    const fixture = await seededWorkflow("prepare-input-record");
    const { context, coordinator } = fixture;
    const before = footprint(context);
    const config = prepareCheckout(fixture, OWN_PLAN);
    const receipt = await preparePlan(fixture, OWN_PLAN, "prepare-1", config);
    expect(receipt.replayed).toBe(false);
    expect(receipt.data.coordination?.prepared).toMatchObject({ qa_gate: "pm-acceptance", findings_cleanup: "allow-residual", prepared_by: COORDINATOR_ID });
    expect(receipt.data.plan.metadata).toEqual({ worktree_path: config.worktreePath, working_branch: config.workingBranch });
    expect(receipt.token).toBe(executionToken("plan", receipt.storeId, receipt.epoch, [WORKFLOW_ID, OWN_PLAN], (before.own_plan_revision as number) + 1));

    const committed = footprint(context);
    const replay = await preparePlan(fixture, OWN_PLAN, "prepare-1", config);
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(receipt.data);
    expect(footprint(context)).toEqual(committed);

    expect(await refusalOf(() => planCall(fixture, OWN_PLAN, "prepare-2", fixture.planTokens[OWN_PLAN]!, { kind: "prepare", config })))
      .toMatchObject({ code: "execution.stale-token" });
    expect(footprint(context)).toEqual(committed);
    expect(coordinator.sessionId).toBe(COORDINATOR_ID);
  });

  test("an unchanged ordinary reissue is already-satisfied with no second write, and its receipt replays", async () => {
    const fixture = await seededWorkflow("prepare-satisfied");
    const { context } = fixture;
    const config = prepareCheckout(fixture, OWN_PLAN);
    const first = await preparePlan(fixture, OWN_PLAN, "prepare-first", config);
    expect(first.replayed).toBe(false);
    const committed = footprint(context);
    const again = await preparePlan(fixture, OWN_PLAN, "prepare-again", config);
    expect(again.replayed).toBe(false);
    expect(again.data.coordination?.prepared).toEqual(first.data.coordination?.prepared);
    const settled = footprint(context);
    expect(settled).toEqual({ ...committed, operations: (committed.operations as number) + 1 });
    expect((await preparePlan(fixture, OWN_PLAN, "prepare-again", config)).replayed).toBe(true);
    expect(footprint(context)).toEqual(settled);
  });

  test("progress reports the ordinary states and replays without advancing", async () => {
    const fixture = await seededWorkflow("progress-transitions");
    const { context, planTokens } = fixture;
    const first = await progressPlan(fixture, OWN_PLAN, "progress-start", "InProgress", "start");
    expect(first.replayed).toBe(false);
    expect(first.data.plan.status).toBe("InProgress");
    expect((await progressPlan(fixture, OWN_PLAN, "progress-blocked", "Blocked", "waiting on QC")).data.plan.status).toBe("Blocked");
    const committed = footprint(context);
    const replayToken = await planTokenOf(fixture, OWN_PLAN);
    const replay = await progressPlan(fixture, OWN_PLAN, "progress-blocked", "Blocked", "waiting on QC");
    expect(replay.replayed).toBe(true);
    expect(footprint(context)).toEqual(committed);
    expect(replayToken).toBe(replay.token);

    const blockedBefore = storedReplaySurface(context, OWN_PLAN);
    expect((await refusalOf(() => progressPlan(fixture, OWN_PLAN, "progress-blocked-review", "InReview", "review"))).code).toBe("coordination.progress-transition");
    expect(storedReplaySurface(context, OWN_PLAN)).toEqual(blockedBefore);
    expect(footprint(context)).toEqual(committed);
    await progressPlan(fixture, OWN_PLAN, "progress-resume", "InProgress", "QC prerequisite restored");
    await progressPlan(fixture, OWN_PLAN, "progress-review", "InReview", "review");
    withRaw(context, (db) => {
      db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?")
        .run(JSON.stringify({ id: OWN_PLAN, title: "p-1 title", file: `plans/${OWN_PLAN}.md`, status: "Done" }), WORKFLOW_ID, OWN_PLAN);
    });
    expect((await refusalOf(() => progressPlan(fixture, OWN_PLAN, "progress-after-done", "InProgress", "resume"))).code).toBe("coordination.progress-transition");
    expect(planTokens[OWN_PLAN]).toBeDefined();
  });

  test("progress accepts omitted evidence_paths and records an empty list", async () => {
    const fixture = await seededWorkflow("progress-omitted-evidence-paths");
    const result = await planCall(fixture, OWN_PLAN, "progress-no-paths", await planTokenOf(fixture, OWN_PLAN), {
      kind: "progress", progress: { status: "InProgress", summary: "no evidence paths supplied" },
    } as unknown as CoordinationOperation);
    expect(result.data.plan.status).toBe("InProgress");
    expect(result.data.coordination?.progress?.evidence_paths).toEqual([]);
  }, { timeout: 30_000 });

  test("prepare refuses a caller of another workflow without recording an action", async () => {
    const fixture = await seededWorkflow("prepare-outsiders");
    const before = footprint(fixture.context);
    await expect(
      prepareExecutionPlan(domainContext(fixture.context, { ...fixture.coordinatorCaller, workflowId: "wf-other" }), {
        operationId: "outsider", session: fixture.coordinator, expected: fixture.planTokens[OWN_PLAN], planId: OWN_PLAN, operation: { kind: "prepare" },
      }),
    ).rejects.toMatchObject({ code: "coordination.identity-mismatch" });
    expect(footprint(fixture.context)).toEqual(before);
  });
});

describe("execution-input-pin: prepare freezes Git facts", () => {
  test("freezes a committed spec, and the pin survives a working-tree edit", async () => {
    const fixture = await seededWorkflow("pin-freeze");
    const commit = commitSpec(fixture, "frozen-spec.md", "# Frozen spec\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/frozen-spec.md" });
    const first = await preparePlan(fixture, OWN_PLAN, "pin-freeze-1", undefined);
    const pin = first.data.frozenInput!;
    expect(pin.commit).toBe(commit);
    expect(pin.inputs.map((input) => input.path)).toEqual(["docs/specs/frozen-spec.md"]);
    expect(verifyGitInputPin(workspaceOf(fixture), pin)).toEqual({ state: "ok" });
    const replay = await preparePlan(fixture, OWN_PLAN, "pin-freeze-1", undefined);
    expect(replay.replayed).toBe(true);
    expect(replay.data.frozenInput).toEqual(pin);
    writeFileSync(join(workspaceOf(fixture), "docs", "specs", "frozen-spec.md"), "# Edited\n");
    expect(verifyGitInputPin(workspaceOf(fixture), pin)).toEqual({ state: "ok" });
  });

  test("freezes the supplied feature checkout, not the control checkout", async () => {
    const fixture = await seededWorkflow("pin-two-worktrees");
    const featureCommit = commitSpec(fixture, "dual-spec.md", "# feature bytes\n");
    const config = prepareCheckout(fixture, OWN_PLAN);
    const controlCommit = commitSpec(fixture, "dual-spec.md", "# control bytes\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/dual-spec.md" });
    const pin = (await preparePlan(fixture, OWN_PLAN, "pin-two-worktrees-1", config)).data.frozenInput!;
    expect(pin.commit).toBe(featureCommit);
    expect(pin.commit).not.toBe(controlCommit);
    expect(verifyGitInputPin(config.worktreePath, pin)).toEqual({ state: "ok" });
    expect(pin.inputs.map((input) => input.path)).toEqual(["docs/specs/dual-spec.md"]);
  });

  test.each([
    [
      "leaves a process-local plan file unpinned even when the checkout tracks it",
      "pin-plan-file",
      async (fixture: Fixture) => {
        const workspace = workspaceOf(fixture);
        const planFile = join(fixture.context.harnessDir, "plans", `${OWN_PLAN}.md`);
        mkdirSync(dirname(planFile), { recursive: true });
        writeFileSync(planFile, "# plan\n");
        gitQuiet(workspace, ["add", "-f", `.mstar/plans/${OWN_PLAN}.md`]);
        gitCommit(workspace, ["commit", "-q", "-m", "plan"]);
        return prepareCheckout(fixture, OWN_PLAN);
      },
    ],
    [
      "prepares with no pin when only process-local plan and compass inputs are declared",
      "pin-process-local",
      async (fixture: Fixture) => {
        setPlanMetadata(fixture, OWN_PLAN, { iteration_compass: "iterations/it-1/delivery-compass.md" });
        return undefined;
      },
    ],
    [
      "resolves a harness-relative compass under the control root",
      "pin-harness-compass",
      async (fixture: Fixture) => {
        const compass = join(fixture.context.harnessDir, "iterations", "it-1", "delivery-compass.md");
        mkdirSync(dirname(compass), { recursive: true });
        writeFileSync(compass, "# delivery compass\n");
        setPlanMetadata(fixture, OWN_PLAN, {
          iteration_compass: "iterations/it-1/delivery-compass.md",
          iteration_refs: ["iterations/it-1/delivery-compass.md"],
        });
        return undefined;
      },
    ],
  ] as const)("%s", async (_title, label, setup) => {
    const fixture = await seededWorkflow(label);
    const config = await setup(fixture);
    const receipt = await preparePlan(fixture, OWN_PLAN, `${label}-1`, config);
    expect(receipt.data.coordination?.prepared).toBeDefined();
    expect(receipt.data.frozenInput).toBeNull();
  });

  test.each([
    [
      "a declared spec that is not committed",
      "pin-uncommitted",
      (f: Fixture) => {
        mkdirSync(join(workspaceOf(f), "docs", "specs"), { recursive: true });
        writeFileSync(join(workspaceOf(f), "docs", "specs", "untracked.md"), "# Untracked\n");
        setPlanMetadata(f, OWN_PLAN, { spec_refs: ["docs/specs/untracked.md"] });
        return undefined;
      },
      "coordination.invalid-input",
      { path: "docs/specs/untracked.md", root_kind: "specs" },
    ],
    [
      "a declared spec under an external non-Git root",
      "pin-external-root",
      (f: Fixture) => {
        const external = join(ROOT, "external-specs");
        mkdirSync(external, { recursive: true });
        writeFileSync(join(external, "spec.md"), "# External\n");
        const mstarc = join(workspaceOf(f), ".mstarc");
        writeFileSync(mstarc, `${readFileSync(mstarc, "utf8")}\n[config]\nspecs_dir=${external}\n`);
        setPlanMetadata(f, OWN_PLAN, { primary_spec: "spec.md" });
        return undefined;
      },
      "coordination.invalid-input",
      { path: "spec.md", root_kind: "specs" },
    ],
    [
      "a declared spec owned by another Git checkout at the same relative path",
      "pin-external-checkout",
      (f: Fixture) => {
        const workspace = workspaceOf(f);
        commitSpec(f, "shared.md", "# execution bytes\n");
        const external = realpathSync(mkdtempSync(join(ROOT, "pin-external-repo-")));
        gitQuiet(external, ["init", "-q", "-b", "main"]);
        mkdirSync(join(external, "docs", "specs"), { recursive: true });
        writeFileSync(join(external, "docs", "specs", "shared.md"), "# external bytes\n");
        gitQuiet(external, ["add", "-A"]);
        gitCommit(external, ["commit", "-q", "-m", "external"]);
        const mstarc = join(workspace, ".mstarc");
        writeFileSync(mstarc, `${readFileSync(mstarc, "utf8")}\n[config]\nspecs_dir=${external}\n`);
        setPlanMetadata(f, OWN_PLAN, { primary_spec: "docs/specs/shared.md" });
        return undefined;
      },
      "coordination.invalid-input",
      { path: "docs/specs/shared.md", root_kind: "specs" },
    ],
    [
      "a declared reference that escapes its corpus root",
      "pin-escape",
      (f: Fixture) => {
        mkdirSync(join(workspaceOf(f), "docs", "specs"), { recursive: true });
        writeFileSync(join(workspaceOf(f), "docs", "specs", "real.md"), "# Real\n");
        writeFileSync(join(workspaceOf(f), "docs", "outside.md"), "# Outside\n");
        setPlanMetadata(f, OWN_PLAN, { primary_spec: "../outside.md" });
        return undefined;
      },
      "document.path-refused",
      undefined,
    ],
    [
      "an escaping reference even when its corpus root is absent",
      "pin-escape-missing-root",
      (f: Fixture) => { setPlanMetadata(f, OWN_PLAN, { primary_spec: "../outside.md" }); return undefined; },
      "document.path-refused",
      undefined,
    ],
    [
      "a missing declared spec",
      "pin-missing-root",
      (f: Fixture) => { setPlanMetadata(f, OWN_PLAN, { primary_spec: ".agents/specs/absent.md" }); return undefined; },
      "document.missing",
      undefined,
    ],
    [
      "repository-relative traversal out of an absent corpus root",
      "pin-missing-root-traversal",
      (f: Fixture) => { setPlanMetadata(f, OWN_PLAN, { primary_spec: ".agents/specs/../../outside.md" }); return undefined; },
      "document.path-refused",
      undefined,
    ],
    [
      "a declared input reached through a symlink",
      "pin-symlink",
      (f: Fixture) => {
        const specs = join(workspaceOf(f), "docs", "specs");
        mkdirSync(specs, { recursive: true });
        writeFileSync(join(specs, "real.md"), "# Real\n");
        writeFileSync(join(workspaceOf(f), "docs", "secret.md"), "# Secret\n");
        symlinkSync("../secret.md", join(specs, "linked.md"));
        setPlanMetadata(f, OWN_PLAN, { primary_spec: "docs/specs/linked.md" });
        return undefined;
      },
      "document.symlink-refused",
      undefined,
    ],
    [
      "a dirty supplied worktree",
      "pin-dirty",
      (f: Fixture) => {
        const config = prepareCheckout(f, OWN_PLAN);
        writeFileSync(join(config.worktreePath, "scratch.txt"), "uncommitted\n");
        return config;
      },
      "coordination.git-proof",
      undefined,
    ],
  ] as const)("refuses %s", async (_label, name, setup, code, details) => {
    const fixture = await seededWorkflow(name);
    const config = setup(fixture);
    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, `${name}-1`, config));
    expect(refusal.code).toBe(code);
    if (details !== undefined) expect(refusal.details).toMatchObject(details);
  });

  test("a fresh consuming operation refuses an unproven pin, while a replay serves its receipt", async () => {
    const fixture = await seededWorkflow("pin-consumer");
    commitSpec(fixture, "consumer-spec.md", "# Consumer\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/consumer-spec.md" });
    const config = prepareCheckout(fixture, OWN_PLAN);
    await preparePlan(fixture, OWN_PLAN, "pin-consumer-prepare", config);
    const progressOperation = { kind: "progress", progress: { status: "InProgress", summary: "pinned", evidence_paths: [] } } as unknown as CoordinationOperation;
    const firstToken = await planTokenOf(fixture, OWN_PLAN);
    const progressed = await planCall(fixture, OWN_PLAN, "pin-consumer-progress", firstToken, progressOperation);
    expect(progressed.replayed).toBe(false);
    const pin = progressed.data.frozenInput!;
    expect(pin).not.toBeNull();

    setStoredPin(fixture.context, { commit: pin.commit, inputs: [{ path: pin.inputs[0]!.path, sha256: "0".repeat(64) }] });
    expect((await refusalOf(() => progressPlan(fixture, OWN_PLAN, "pin-consumer-progress-changed", "InReview"))).code).toBe("execution.input-pin-conflict");
    setStoredPin(fixture.context, { commit: "f".repeat(40), inputs: pin.inputs });
    expect((await refusalOf(() => progressPlan(fixture, OWN_PLAN, "pin-consumer-progress-unavailable", "InReview"))).code).toBe("execution.input-pin-conflict");

    const replay = await planCall(fixture, OWN_PLAN, "pin-consumer-progress", firstToken, progressOperation);
    expect(replay.replayed).toBe(true);
    expect(replay.data.coordination?.progress).toEqual(progressed.data.coordination?.progress);
  });

  test("prepare equality still refuses a frozen pin the recorded checkout no longer proves", async () => {
    const fixture = await seededWorkflow("pin-tampered");
    commitSpec(fixture, "tampered-spec.md", "# Tampered\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/tampered-spec.md" });
    const config = prepareCheckout(fixture, OWN_PLAN);
    expect((await preparePlan(fixture, OWN_PLAN, "pin-tampered-1", config)).data.frozenInput).not.toBeNull();
    setStoredPin(fixture.context, { commit: "f".repeat(40), inputs: [] });
    expect((await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-tampered-2", config))).code).toBe("execution.input-pin-conflict");
  });
});

describe("execution-residual: §3/§4.1 DB residual-add and residual-close", () => {
  test("residual-add captures and links every entry on the addressed plan, and residual-close disposes one", async () => {
    const fixture = await seededWorkflow("residual-round-trip");
    await preparePlan(fixture, OWN_PLAN, "prepare-residual", undefined);
    expect((await addResidual(fixture, "residual-add-1", [finding(), finding({ occurrenceKey: "occ-2", rootCauseKey: "rc-2" })])).replayed).toBe(false);
    const issues = await linkedPlanIssues(fixture.context, OWN_PLAN);
    expect(issues).toHaveLength(2);
    expect((await closeResidual(fixture, "residual-close-1", issues[0]!.id, issues[0]!.revision)).replayed).toBe(false);
    expect((await getIssue(fixture.context, issues[0]!.id)).disposition).toBe("resolved");
  });

  test("a residual-add replays exactly, and an operation id reused with another payload refuses", async () => {
    const fixture = await seededWorkflow("residual-replay");
    await preparePlan(fixture, OWN_PLAN, "prepare-residual-replay", undefined);
    const expected = await planTokenOf(fixture, OWN_PLAN);
    const request = {
      operationId: "residual-op", session: fixture.coordinator, expected, planId: OWN_PLAN,
      operation: { kind: "residual-add" as const, entries: [finding()] },
    };
    expect((await residualAddExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), request)).replayed).toBe(false);
    expect((await residualAddExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), request)).replayed).toBe(true);
    expect((await refusalOf(() => residualAddExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      ...request, operation: { kind: "residual-add", entries: [finding({ occurrenceKey: "occ-other" })] },
    }))).code).toBe("execution.operation-conflict");
  });

  test("a stale issue revision refuses and leaves the finding untouched", async () => {
    const fixture = await seededWorkflow("residual-stale-issue");
    await preparePlan(fixture, OWN_PLAN, "prepare-stale", undefined);
    await addResidual(fixture, "residual-add-stale", [finding()]);
    const [target] = await linkedPlanIssues(fixture.context, OWN_PLAN);
    const before = footprint(fixture.context);
    const issueBefore = await getIssue(fixture.context, target!.id);
    expect((await refusalOf(() => closeResidual(fixture, "residual-close-stale", target!.id, target!.revision + 5, "waived", "architect/risk-acceptance.md"))).code)
      .toBe("issue.revision-conflict");
    const after = await getIssue(fixture.context, target!.id);
    expect({ ...after, collaboration: { ...after.collaboration, asOf: "same" } }).toEqual({
      ...issueBefore, collaboration: { ...issueBefore.collaboration, asOf: "same" },
    });
    expect(footprint(fixture.context)).toEqual(before);
  });

  test("a fresh residual operation refuses an unproven pin, while its committed receipt replays", async () => {
    const fixture = await seededWorkflow("residual-pin");
    commitSpec(fixture, "residual-spec.md", "# Residual spec\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/residual-spec.md" });
    await preparePlan(fixture, OWN_PLAN, "prepare-residual-pin", undefined);
    const first = await addResidual(fixture, "residual-pin-add", [finding()]);
    expect(first.replayed).toBe(false);
    const issuesBefore = await linkedPlanIssues(fixture.context, OWN_PLAN);
    expect(issuesBefore).toHaveLength(1);
    const pin = first.data.frozenInput!;

    setStoredPin(fixture.context, { commit: pin.commit, inputs: [{ path: pin.inputs[0]!.path, sha256: "0".repeat(64) }] });
    expect((await refusalOf(() => addResidual(fixture, "residual-pin-changed", [finding({ occurrenceKey: "occ-changed", rootCauseKey: "rc-changed" })]))).code).toBe("execution.input-pin-conflict");
    expect(await linkedPlanIssues(fixture.context, OWN_PLAN)).toEqual(issuesBefore);
    setStoredPin(fixture.context, { commit: "f".repeat(40), inputs: pin.inputs });
    expect((await refusalOf(() => addResidual(fixture, "residual-pin-unavailable", [finding({ occurrenceKey: "occ-unavailable", rootCauseKey: "rc-unavailable" })]))).code).toBe("execution.input-pin-conflict");
    expect(await linkedPlanIssues(fixture.context, OWN_PLAN)).toEqual(issuesBefore);
    expect((await addResidual(fixture, "residual-pin-add", [finding()])).replayed).toBe(true);
    expect(await linkedPlanIssues(fixture.context, OWN_PLAN)).toHaveLength(issuesBefore.length);
  });

  test("a resumed reservation proves the pin before applying its uncommitted effect", async () => {
    const fixture = await seededWorkflow("residual-pin-resume");
    commitSpec(fixture, "resume-spec.md", "# Resume spec\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/resume-spec.md" });
    const pin = (await preparePlan(fixture, OWN_PLAN, "prepare-residual-resume", undefined)).data.frozenInput!;
    const lane = new DatabaseSync(resolveCollaborationLocation(fixture.context).dbPath);
    lane.exec("begin immediate");
    let interrupted: Refusal;
    try {
      interrupted = await refusalOf(() => addResidual(fixture, "residual-pin-resume", [finding()]));
    } finally {
      lane.exec("rollback");
      lane.close();
    }
    expect(interrupted.code).toBe("collaboration.operation-partial");
    expect(await linkedPlanIssues(fixture.context, OWN_PLAN)).toHaveLength(0);
    setStoredPin(fixture.context, { commit: pin.commit, inputs: [{ path: pin.inputs[0]!.path, sha256: "0".repeat(64) }] });
    expect((await refusalOf(() => addResidual(fixture, "residual-pin-resume", [finding()]))).code).toBe("execution.input-pin-conflict");
    expect(await linkedPlanIssues(fixture.context, OWN_PLAN)).toHaveLength(0);
    setStoredPin(fixture.context, pin);
    expect((await addResidual(fixture, "residual-pin-resume", [finding()])).replayed).toBe(false);
    expect(await linkedPlanIssues(fixture.context, OWN_PLAN)).toHaveLength(1);
  }, { timeout: 30_000 });
});

describe("execution-completion: §3/§4.1 DB completion and its route selection", () => {
  test("classifies the delivery route from the workflow's own declared kind and cardinality", () => {
    const single = (overrides: Record<string, unknown>): WorkflowSnapshot =>
      ({ id: "wf-1", type: "plan", plans: [{ id: "p-1", status: "Todo", title: "t", file: "f" }], ...overrides }) as unknown as WorkflowSnapshot;
    expect(deliveryRouteOf(single({ delivery_kind: "development" }))).toBe("development");
    expect(deliveryRouteOf(single({ delivery_kind: "verification/report-only" }))).toBe("report-only");
    expect(deliveryRouteOf(single({ type: "iteration", delivery_kind: "development" }))).toBe("integration");
    expect(deliveryRouteOf(single({ delivery_kind: "development", plans: [{ id: "p-1", status: "Todo", title: "t", file: "f" }, { id: "p-2", status: "Todo", title: "t", file: "f" }] }))).toBe("integration");
  });

  test("retired gate refuses and a corrected prepare and PM evidence complete", async () => {
    const fixture = await realStandaloneFixture("acceptance-retry");
    const config = { worktreePath: fixture.worktree, workingBranch: `feature/${OWN_PLAN}` };
    const refused = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "retired-prepare", { ...config, acceptanceGate: "mandatory" }));
    expect(refused.code).toBe("coordination.invalid-input");
    expect(refused.message).toContain("mstar plan prepare --workflow <workflow-id> --plan <plan-id>");
    await preparePlan(fixture, OWN_PLAN, "corrected-prepare", config);
    await progressPlan(fixture, OWN_PLAN, "acceptance-progress", "InProgress");
    const result = await completePlan(fixture, "valid-acceptance", { evidence: completionEvidence(fixture.context, fixture.sourceSha) });
    expect(result.data.plan.status).toBe("Done");
    expect(result.data.coordination?.completion?.acceptance.gate).toBe("pm-acceptance");
  }, { timeout: 30_000 });

  test("absent QC and acceptance evidence soft-lands with advisory warnings and records no fabricated values", async () => {
    const fixture = await preparedStandalone("evidence-absent-advisory");
    const completed = await completePlan(fixture, "complete-absent-evidence", { evidence: {} });
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.recovery?.warnings.some((warning) => warning.code === "completion.qc-advisory")).toBe(true);
    expect(completed.recovery?.warnings.some((warning) => warning.code === "completion.acceptance-advisory")).toBe(true);
    expect(completed.data.coordination?.completion?.qc).toEqual({ reports: [] });
    expect(completed.data.coordination?.completion?.acceptance).toEqual({});
  }, { timeout: 30_000 });

  test("imperfect QC and acceptance evidence soft-lands with warnings and records supplied metadata truthfully", async () => {
    const cases: Array<{
      label: string;
      expectQc: boolean;
      expectAcceptance: boolean;
      adjust: (good: Evidence) => unknown;
      check: (completed: ExecutionReceipt<ExecutionPlanView>, good: Evidence) => void;
    }> = [
      {
        label: "qc-empty-reports", expectQc: true, expectAcceptance: false,
        adjust: (good) => ({ ...good, qc: { ...good.qc, reports: [] } }),
        check: (c) => {
          expect(c.data.coordination?.completion?.qc.decision).toBe("Approve");
          expect(c.data.coordination?.completion?.qc.reports).toEqual([]);
          expect(c.data.coordination?.completion?.qc.consolidated?.path).toBeTypeOf("string");
          expect(c.data.coordination?.completion?.acceptance.gate).toBe("pm-acceptance");
        },
      },
      {
        label: "qc-empty-report-entry", expectQc: true, expectAcceptance: false,
        adjust: (good) => ({ ...good, qc: { ...good.qc, reports: [good.qc.reports[0], ""] } }),
        check: (c, good) => {
          expect(c.data.coordination?.completion?.qc.decision).toBe("Approve");
          expect(c.data.coordination?.completion?.qc.reports.map((r) => r.path)).toEqual([good.qc.reports[0]]);
          expect(c.data.coordination?.completion?.acceptance.report?.path).toBe(good.acceptance.report);
        },
      },
      {
        label: "qc-missing-consolidated", expectQc: true, expectAcceptance: false,
        adjust: (good) => ({ ...good, qc: { ...good.qc, consolidated: "" } }),
        check: (c, good) => {
          expect(c.data.coordination?.completion?.qc.decision).toBe("Approve");
          expect(c.data.coordination?.completion?.qc.reports.map((r) => r.path)).toEqual(good.qc.reports);
          expect(c.data.coordination?.completion?.qc.consolidated).toBeUndefined();
          expect(c.data.coordination?.completion?.acceptance.report?.path).toBe(good.acceptance.report);
        },
      },
      {
        label: "qc-reject-acceptance-fail", expectQc: true, expectAcceptance: true,
        adjust: (good) => ({ ...good, qc: { ...good.qc, decision: "Reject" }, acceptance: { gate: "mandatory", decision: "fail", report: "" } }),
        check: (c, good) => {
          expect(c.data.coordination?.completion?.qc.decision).toBeUndefined();
          expect(c.data.coordination?.completion?.qc.reports.map((r) => r.path)).toEqual(good.qc.reports);
          expect(c.data.coordination?.completion?.qc.consolidated?.path).toBe(good.qc.consolidated);
          expect(c.data.coordination?.completion?.acceptance).toEqual({});
        },
      },
    ];
    for (const entry of cases) {
      const fixture = await preparedStandalone(`imperfect-evidence-${entry.label}`);
      const good = completionEvidence(fixture.context, fixture.sourceSha);
      const completed = await completePlan(fixture, `complete-${entry.label}`, { evidence: entry.adjust(good) });
      expect(completed.data.plan.status).toBe("Done");
      expect(completed.recovery?.warnings.some((w) => w.code === "completion.qc-advisory")).toBe(entry.expectQc);
      expect(completed.recovery?.warnings.some((w) => w.code === "completion.acceptance-advisory")).toBe(entry.expectAcceptance);
      entry.check(completed, good);
    }
  }, { timeout: 60_000 });

  test("an active historical mandatory row recovers through ordinary prepare", async () => {
    const fixture = await preparedStandalone("legacy-acceptance", ["InProgress"], { prepareConfig: { findingsCleanup: "zero-residual" } });
    updateCoordination(fixture.context, OWN_PLAN, (coordination) => {
      (coordination.prepared as Record<string, unknown>).qa_gate = "mandatory";
    });
    const before = (await readExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), fixture.coordinator, OWN_PLAN)).data;
    const evidence = completionEvidence(fixture.context, fixture.sourceSha);
    for (const [id, payload] of [
      ["legacy-complete", evidence],
      ["legacy-complete-omitted", {}],
      ["legacy-complete-imperfect", { ...evidence, acceptance: { gate: "mandatory", decision: "fail", report: "" } }],
    ] as const) {
      const refused = await refusalOf(() => completePlan(fixture, id, { evidence: payload }));
      expect(refused.code).toBe("coordination.invalid-transition");
      if (id === "legacy-complete") expect(refused.message).toContain("mstar plan prepare --workflow <workflow-id> --plan <plan-id>");
    }
    const prepared = await preparePlan(fixture, OWN_PLAN, "legacy-recover", { acceptanceGate: "pm-acceptance" });
    expect(prepared.data.coordination?.prepared?.findings_cleanup).toBe("zero-residual");
    expect(prepared.data.plan.metadata).toEqual(before.plan.metadata);
    expect(prepared.data.coordination?.progress).toEqual(before.coordination?.progress);
    const completed = await completePlan(fixture, "legacy-complete-retry", { evidence });
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.data.coordination?.completion?.acceptance.gate).toBe("pm-acceptance");
  }, { timeout: 30_000 });

  test("a stored completion carrying the legacy qa member still validates and reads", async () => {
    const fixture = await preparedStandalone("legacy-carrier-row");
    await completePlan(fixture, "legacy-carrier-complete", { evidence: completionEvidence(fixture.context, fixture.sourceSha) });
    updateCoordination(fixture.context, OWN_PLAN, (coordination) => {
      const completion = coordination.completion as Record<string, unknown>;
      completion.qa = completion.acceptance;
      delete completion.acceptance;
    });
    const read = await readExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), fixture.coordinator, OWN_PLAN);
    expect(read.data.plan.status).toBe("Done");
    expect(read.data.coordination?.completion).toMatchObject({ qa: { gate: "pm-acceptance", decision: "pass" } });
    const state = await readExecutionState(fixture.context);
    expect(state.data.workflows.find((w) => w.state.id === WORKFLOW_ID)?.plans.find((p) => p.plan.id === OWN_PLAN)?.plan.status).toBe("Done");
  }, { timeout: 30_000 });

  test("a stored completion carrying both acceptance and qa is refused as malformed", async () => {
    const fixture = await preparedStandalone("dual-carrier-row");
    await completePlan(fixture, "dual-carrier-complete", { evidence: completionEvidence(fixture.context, fixture.sourceSha) });
    updateCoordination(fixture.context, OWN_PLAN, (coordination) => {
      const completion = coordination.completion as Record<string, unknown>;
      completion.qa = completion.acceptance;
    });
    const refused = await refusalOf(() => readExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), fixture.coordinator, OWN_PLAN));
    expect(refused.code).toBe("store.corrupt");
    expect(refused.message).toContain("coordination.row.completion-field");
    expect(refused.message).toContain(".completion.acceptance must record passing acceptance evidence");
  }, { timeout: 30_000 });

  test("a completion submitted with only the retired qa member is refused, naming acceptance", async () => {
    const fixture = await preparedStandalone("qa-only-refused");
    const { acceptance, ...withoutAcceptance } = completionEvidence(fixture.context, fixture.sourceSha);
    const refused = await refusalOf(() => completePlan(fixture, "qa-only-complete", { evidence: { ...withoutAcceptance, qa: acceptance } }));
    expect(refused.code).toBe("coordination.invalid-input");
    expect(refused.message).toContain("acceptance");
    expect(refused.message).toContain("plan done");
  }, { timeout: 30_000 });

  test("Todo, InProgress and InReview rows complete directly while Blocked stays refused", async () => {
    for (const [label, statuses, shouldComplete] of [
      ["todo", [], true],
      ["blocked", ["Blocked"], false],
      ["inprogress", ["InProgress"], true],
      ["inreview", ["InProgress", "InReview"], true],
    ] as const) {
      const fixture = await preparedStandalone(`complete-status-${label}`, statuses);
      const evidence = completionEvidence(fixture.context, fixture.sourceSha);
      const before = footprint(fixture.context);
      if (shouldComplete) {
        const completed = await completePlan(fixture, `complete-${label}`, { evidence });
        expect(completed.replayed).toBe(false);
        expect(completed.data.plan.status).toBe("Done");
        if (label === "todo") expect(completed.recovery?.warnings).toEqual([]);
        if (label === "inprogress") expect(completed.data.coordination?.completion?.completed_at).toBeTypeOf("string");
      } else {
        expect((await refusalOf(() => completePlan(fixture, `complete-${label}`, { evidence }))).code).toBe("coordination.plan-status");
        expect(footprint(fixture.context)).toEqual(before);
      }
    }
  }, { timeout: 120_000 });

  test("a missing completion report file warns and completes without hashing it", async () => {
    const fixture = await preparedStandalone("complete-missing-file");
    const good = completionEvidence(fixture.context, fixture.sourceSha);
    rmSync(good.qc.reports[0]!);
    const completed = await completePlan(fixture, "complete-missing-file", { evidence: good });
    expect(completed.data.plan.status).toBe("Done");
    const advisory = completed.recovery?.warnings.find((w) => w.code === "completion.evidence-advisory");
    expect(advisory?.path).toBe(good.qc.reports[0]);
    expect(advisory?.message).toContain("qc.reports[0]");
    expect(completed.data.coordination?.completion?.qc.reports.map((r) => r.path)).toEqual([good.qc.reports[1]]);
    expect(completed.data.coordination?.completion?.acceptance.report?.path).toBe(good.acceptance.report);
  }, { timeout: 30_000 });

  test("completion evidence outside the plan area stays a hard refusal", async () => {
    const fixture = await preparedStandalone("complete-path-outside");
    const outside = join(workspaceOf(fixture), "outside-qc.md");
    writeFileSync(outside, "# outside evidence\n");
    const good = completionEvidence(fixture.context, fixture.sourceSha);
    const before = footprint(fixture.context);
    expect((await refusalOf(() => completePlan(fixture, "complete-outside", { evidence: { ...good, qc: { ...good.qc, reports: [outside] } } }))).code)
      .toBe("coordination.path-mismatch");
    expect(footprint(fixture.context)).toEqual(before);
  }, { timeout: 30_000 });

  test("an iteration row requires the delivery result and names the missing fact", async () => {
    const fixture = await realIterationFixture("complete-integration-required", true);
    await progressPlan(fixture, OWN_PLAN, "progress-review", "InReview");
    const before = footprint(fixture.context);
    const missing = await refusalOf(() => completePlan(fixture, "complete-no-integration", { evidence: completionEvidence(fixture.context, fixture.sourceSha) }));
    expect(missing.code).toBe("coordination.invalid-input");
    expect(missing.details?.missing).toBe("delivery");
    expect(footprint(fixture.context)).toEqual(before);
  });

  test("the iteration route completes on the real serial merge, releases an owned claim, and replays byte-stably", async () => {
    const fixture = await realIterationFixture("complete-integration-success", true);
    const { context, sourceSha, baseSha, deliveryRef } = fixture;
    const resultSha = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a");
    publishLayerRef(workspaceOf(fixture), deliveryRef, resultSha);
    withRaw(context, (db) => {
      db.prepare("insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)").run(
        WORKFLOW_ID,
        fixture.epoch,
        JSON.stringify({ holder: COORDINATOR_ID, claimed_at: TS, plan_id: OWN_PLAN, source_branch: `feature/${OWN_PLAN}`, target_branch: "main", status: "held" }),
      );
    });
    const evidence = completionEvidence(context, sourceSha);
    const before = footprint(context);
    const receipt = await completePlan(fixture, "complete-int", { evidence, delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef } });
    expect(receipt.replayed).toBe(false);
    expect(receipt.data.plan.status).toBe("Done");
    expect(receipt.data.coordination?.completion).toMatchObject({ source_branch: `feature/${OWN_PLAN}`, source_sha: sourceSha, completed_by: COORDINATOR_ID });
    expect(receipt.data.coordination?.completion?.delivery).toEqual({ base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    const [leaseRow] = rows(context, `select lease_json from execution_integration_leases where workflow_id = '${WORKFLOW_ID}'`);
    expect(JSON.parse(String(leaseRow!.lease_json))).toMatchObject({ status: "released", released_by: COORDINATOR_ID });
    expect(footprint(context)).toEqual({ ...before, store_revision: (before.store_revision as number) + 1, own_plan_revision: (before.own_plan_revision as number) + 1, operations: (before.operations as number) + 1 });

    expect((await refusalOf(() => completePlan(fixture, "complete-int", { evidence, delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: `iteration-stack/${WORKFLOW_ID}/s2` } }))).code)
      .toBe("execution.operation-conflict");

    rmSync(fixture.integrationPath, { recursive: true, force: true });
    const storedBefore = storedReplaySurface(context, OWN_PLAN);
    const afterFirst = footprint(context);
    const replay = await completePlan(fixture, "complete-int", { evidence, delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef } });
    expect(replay.replayed).toBe(true);
    expect(storedReplaySurface(context, OWN_PLAN)).toEqual(storedBefore);
    expect({ ...replay, replayed: false }).toEqual(receipt);
    expect(footprint(context)).toEqual(afterFirst);
  }, { timeout: 30_000 });

  test("the delivery proof refuses a missing/beside layer ref, reversed parents and a branch-attached worktree, and accepts the exact published merge", async () => {
    const fixture = await realIterationFixture("complete-delivery-refusals", true);
    const { context, sourceSha, baseSha, deliveryRef } = fixture;
    const repo = workspaceOf(fixture);
    const resultSha = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a");
    const evidence = completionEvidence(context, sourceSha);
    const attempt = (id: string, delivery: { base_sha: string; result_sha: string; layer_ref: string }) =>
      refusalOf(() => completePlan(fixture, id, { evidence, delivery }));
    const deliveredState = () => withRaw(context, (db) => ({
      workflow: db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string },
      plans: db.prepare("select plan_id, revision, state_json from execution_plans where workflow_id = ? order by plan_id").all(WORKFLOW_ID),
      leases: db.prepare("select * from execution_integration_leases where workflow_id = ?").all(WORKFLOW_ID),
    }));
    const before = footprint(context);
    const beforeDelivery = deliveredState();

    gitQuiet(repo, ["update-ref", "-d", `refs/heads/${deliveryRef}`]);
    const missing = await attempt("complete-delivery-missing", { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect(missing.code).toBe("coordination.delivery-diverged");
    expect(missing.message).toContain("does not exist as a local ref");

    gitQuiet(repo, ["update-ref", `refs/tags/${deliveryRef}`, resultSha]);
    const tagOnly = await attempt("complete-delivery-tag-only", { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect(tagOnly.code).toBe("coordination.delivery-diverged");
    expect(tagOnly.message).toContain("does not exist as a local ref");
    gitQuiet(repo, ["update-ref", "-d", `refs/tags/${deliveryRef}`]);

    publishLayerRef(repo, deliveryRef, baseSha);
    const beside = await attempt("complete-delivery-beside", { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect(beside.code).toBe("coordination.delivery-diverged");
    expect(beside.message).toContain("resolves to");

    const reversed = execFileSync("git", ["-C", fixture.integrationPath, "-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", `${resultSha}^{tree}`, "-p", sourceSha, "-p", baseSha, "-m", "reversed parents"], { encoding: "utf8" }).trim();
    publishLayerRef(repo, deliveryRef, reversed);
    gitQuiet(fixture.integrationPath, ["checkout", "-q", "--detach", reversed]);
    const reversedRefusal = await attempt("complete-delivery-reversed", { base_sha: baseSha, result_sha: reversed, layer_ref: deliveryRef });
    expect(reversedRefusal.code).toBe("coordination.delivery-diverged");
    expect(reversedRefusal.message).toContain("exact two-parent merge");

    publishLayerRef(repo, deliveryRef, resultSha);
    gitQuiet(fixture.integrationPath, ["checkout", "-q", "--detach", resultSha]);
    gitQuiet(fixture.integrationPath, ["checkout", "-q", "-b", "feature/attached"]);
    const attached = await attempt("complete-delivery-attached", { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect(attached.code).toBe("coordination.delivery-diverged");
    expect(attached.message).toContain("never branch-attached");
    gitQuiet(fixture.integrationPath, ["checkout", "-q", "--detach", resultSha]);

    expect(footprint(context)).toEqual(before);
    expect(deliveredState()).toEqual(beforeDelivery);

    const completed = await completePlan(fixture, "complete-delivery-exact", { evidence, delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: `refs/heads/${deliveryRef}` } });
    expect(completed.data.coordination?.completion?.delivery).toEqual({ base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect((await readExecutionState(context)).data.workflows[0]!.state.delivery).toEqual({ base_sha: baseSha, head_ref: deliveryRef, head_sha: resultSha });
  }, { timeout: 30_000 });

  test("a later layer must build on the accepted delivery result, and a head ref moved in the gap refuses", async () => {
    const fixture = await realIterationFixture("complete-delivery-line", true);
    const { context, sourceSha, deliveryRef } = fixture;
    const repo = workspaceOf(fixture);
    const accepted = gitCommit(repo, ["commit", "-q", "--allow-empty", "-m", "line moved"]);
    const previousRef = `iteration-stack/${WORKFLOW_ID}/previous`;
    publishLayerRef(repo, previousRef, accepted);
    updateWorkflowState(context, (state) => { state.delivery = { head_ref: previousRef, head_sha: accepted }; });
    publishLayerRef(repo, deliveryRef, mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a"));
    const evidence = completionEvidence(context, sourceSha);
    const before = footprint(context);
    const sideTree = gitOut(repo, ["rev-parse", `${accepted}^{tree}`]);
    const sideBase = gitOut(repo, ["-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", sideTree, "-p", accepted, "-m", "side work"]);
    gitQuiet(fixture.integrationPath, ["checkout", "-q", "--detach", sideBase]);
    const sideResult = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a beside the line");
    publishLayerRef(repo, deliveryRef, sideResult);
    const beside = await refusalOf(() => completePlan(fixture, "complete-delivery-beside-line", { evidence, delivery: { base_sha: sideBase, result_sha: sideResult, layer_ref: deliveryRef } }));
    expect(beside.code).toBe("coordination.delivery-diverged");
    expect(beside.message).toContain("is not the current delivery tip");
    expect(footprint(context)).toEqual(before);

    updateWorkflowState(context, (state) => { (state.delivery as Record<string, unknown>).base_sha = accepted; });
    gitQuiet(fixture.integrationPath, ["checkout", "-q", "--detach", accepted]);
    const basedResult = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a onto the line");
    publishLayerRef(repo, deliveryRef, basedResult);
    const orphanTree = gitOut(repo, ["rev-parse", "HEAD^{tree}"]);
    const orphan = gitOut(repo, ["-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", orphanTree, "-m", "unrelated root"]);
    setCompleteWitnessGapForTest(() => { publishLayerRef(repo, previousRef, orphan); });
    try {
      const moved = await refusalOf(() => completePlan(fixture, "complete-delivery-moved", { evidence, delivery: { base_sha: accepted, result_sha: basedResult, layer_ref: deliveryRef } }));
      expect(moved.code).toBe("coordination.delivery-diverged");
      expect(moved.message).toContain("no longer contains the accepted result");
    } finally {
      setCompleteWitnessGapForTest(undefined);
    }
    expect(footprint(context)).toEqual(before);
  }, { timeout: 30_000 });

  test("a later layer starting at the forward compound tip preserves that work", async () => {
    const fixture = await realIterationFixture("complete-delivery-forward", true);
    const { context, sourceSha, baseSha, deliveryRef } = fixture;
    const repo = workspaceOf(fixture);
    const previousRef = `iteration-stack/${WORKFLOW_ID}/previous`;
    publishLayerRef(repo, previousRef, baseSha);
    updateWorkflowState(context, (state) => { state.delivery = { head_ref: previousRef, head_sha: baseSha }; });
    const compound = commitFile(fixture.integrationPath, "compound.txt", "compound work\n", "compound");
    publishLayerRef(repo, previousRef, compound);
    const resultSha = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a at the compound tip");
    publishLayerRef(repo, deliveryRef, resultSha);
    const completed = await completePlan(fixture, "complete-delivery-forward", {
      evidence: completionEvidence(context, sourceSha),
      delivery: { base_sha: compound, result_sha: resultSha, layer_ref: deliveryRef },
    });
    expect(completed.data.coordination?.completion?.delivery).toEqual({ base_sha: compound, result_sha: resultSha, layer_ref: deliveryRef });
    expect((await readExecutionState(context)).data.workflows[0]!.state.delivery).toMatchObject({ head_ref: deliveryRef, head_sha: resultSha });
  }, { timeout: 30_000 });

  test("the standalone development route completes on the real source checkout, refuses an integration input and replays after the checkout is gone", async () => {
    const fixture = await preparedStandalone("complete-standalone-success");
    const evidence = completionEvidence(fixture.context, fixture.sourceSha);
    const before = footprint(fixture.context);
    expect((await refusalOf(() => completePlan(fixture, "complete-sa-contaminated", {
      evidence, delivery: { base_sha: fixture.sourceSha, result_sha: fixture.sourceSha, layer_ref: `iteration-stack/${WORKFLOW_ID}/s1` },
    }))).code).toBe("coordination.invalid-transition");
    expect(footprint(fixture.context)).toEqual(before);

    const receipt = await completePlan(fixture, "complete-sa", { evidence });
    expect(receipt.data.plan.status).toBe("Done");
    expect(receipt.data.coordination?.completion?.integration).toBeUndefined();
    expect(receipt.data.coordination?.completion?.source_sha).toBe(fixture.sourceSha);

    const storedBefore = storedReplaySurface(fixture.context, OWN_PLAN);
    const footprintBefore = footprint(fixture.context);
    rmSync(fixture.worktree, { recursive: true, force: true });
    const replay = await completePlan(fixture, "complete-sa", { evidence });
    expect(replay.replayed).toBe(true);
    expect(storedReplaySurface(fixture.context, OWN_PLAN)).toEqual(storedBefore);
    expect(footprint(fixture.context)).toEqual(footprintBefore);
    expect({ ...replay, replayed: false }).toEqual(receipt);
  }, { timeout: 30_000 });

  test("the report-only route completes on its registered completion policy with no source Git or fulfilment record", async () => {
    const fixture = await preparedStandalone("complete-report-only", ["InProgress"], { deliveryKind: "verification/report-only" });
    rmSync(fixture.worktree, { recursive: true, force: true });
    const evidence = reportOnlyEvidence(fixture.context);
    const before = footprint(fixture.context);
    expect((await refusalOf(() => completePlan(fixture, "complete-ro-contaminated", {
      evidence, delivery: { base_sha: "a".repeat(40), result_sha: "b".repeat(40), layer_ref: `iteration-stack/${WORKFLOW_ID}/s1` },
    }))).code).toBe("coordination.invalid-transition");
    expect(footprint(fixture.context)).toEqual(before);

    const receipt = await completePlan(fixture, "complete-ro", { evidence });
    expect(receipt.data.plan.status).toBe("Done");
    expect(receipt.data.coordination?.completion).toMatchObject({ source_branch: null, source_sha: null, worktree_path: null, review_base: null, review_head: null });
    expect(receipt.data.coordination?.completion?.integration).toBeUndefined();

    const storedAfter = storedReplaySurface(fixture.context, OWN_PLAN);
    const footprintAfter = footprint(fixture.context);
    const replay = await completePlan(fixture, "complete-ro", { evidence });
    expect(replay.replayed).toBe(true);
    expect(storedReplaySurface(fixture.context, OWN_PLAN)).toEqual(storedAfter);
    expect(footprint(fixture.context)).toEqual(footprintAfter);
    expect({ ...replay, replayed: false }).toEqual(receipt);
  }, { timeout: 30_000 });

  test("a source checkout advanced between the proof and the commit refuses with no DB mutation", async () => {
    const fixture = await preparedStandalone("complete-witness-gap");
    const evidence = completionEvidence(fixture.context, fixture.sourceSha);
    const before = footprint(fixture.context);
    let seamRan = false;
    setCompleteWitnessGapForTest(() => { seamRan = true; commitFile(fixture.worktree, "late.txt", "late\n", "chore: late"); });
    try {
      const refusal = await refusalOf(() => completePlan(fixture, "complete-witness", { evidence }));
      expect(seamRan).toBe(true);
      expect(refusal.code).toBe("coordination.git-proof");
      expect(footprint(fixture.context)).toEqual(before);
      expect(planRow(fixture.context, OWN_PLAN).status).toBe("InProgress");
    } finally {
      setCompleteWitnessGapForTest(undefined);
    }
  }, { timeout: 30_000 });

  test("a recorded branch that differs from the registered delivery source names both values in details and both repairs in the message", async () => {
    const fixture = await preparedStandalone("complete-anchor-mismatch", ["InProgress"], { registeredSource: "main" });
    const before = footprint(fixture.context);
    const refusal = await refusalOf(() => completePlan(fixture, "complete-mismatch", { evidence: completionEvidence(fixture.context, fixture.sourceSha) }));
    expect(refusal.code).toBe("coordination.scope-mismatch");
    expect(refusal.details).toMatchObject({ expected: "main", actual: `feature/${OWN_PLAN}` });
    expect(refusal.message).toContain("mstar workflow config --workflow <workflow-id> --branch-work <branch> --reason <text>");
    expect(refusal.message).toContain("mstar plan prepare");
    expect(refusal.message).toContain("mstar plan status");
    expect(footprint(fixture.context)).toEqual(before);
  }, { timeout: 30_000 });
});

describe("execution-concurrency: §3.1 concurrent plan operations", () => {
  test("two plans mutated at once are both retained, and a conflicting write needs an explicit reread", async () => {
    const fixture = await seededWorkflow("concurrency-two-plans");
    const settled = await Promise.allSettled([
      preparePlan(fixture, OWN_PLAN, "concurrent-own", undefined),
      preparePlan(fixture, PEER_PLAN, "concurrent-peer", undefined),
    ]);
    expect(settled.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    const state = await readExecutionState(fixture.context);
    expect(state.data.workflows[0]!.plans.map((plan) => plan.coordination?.prepared).filter(Boolean)).toHaveLength(2);
  });

  test("two writers on the same plan token commit exactly once and refuse the other with the superseded CAS", async () => {
    const fixture = await seededWorkflow("concurrency-same-token");
    const before = footprint(fixture.context);
    const token = await planTokenOf(fixture, OWN_PLAN);
    const writers = [
      { operationId: "same-token-a", workingBranch: "feature/concurrency-a" },
      { operationId: "same-token-b", workingBranch: "feature/concurrency-b" },
    ];
    const settled = await Promise.allSettled(
      writers.map((w) => planCall(fixture, OWN_PLAN, w.operationId, token, { kind: "prepare", config: { workingBranch: w.workingBranch } } as CoordinationOperation)),
    );
    const winner = settled.findIndex((r) => r.status === "fulfilled");
    const refusals = settled.filter((r) => r.status === "rejected");
    expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(refusals).toHaveLength(1);
    expect((refusals[0] as PromiseRejectedResult).reason).toMatchObject({ code: "execution.stale-token" });
    const after = footprint(fixture.context);
    expect(after.own_plan_revision).toBe((before.own_plan_revision as number) + 1);
    expect(after.operations).toBe((before.operations as number) + 1);
    expect((planRow(fixture.context, OWN_PLAN).metadata as Record<string, unknown>).working_branch).toBe(writers[winner]!.workingBranch);
  });
});

describe("execution-evidence-scalars: strict enum/field admission", () => {
  test("a non-scalar qc.decision, an array acceptance.gate and an unknown nested qc key refuse without mutation", async () => {
    const fixture = await preparedStandalone("evidence-strict-scalars");
    const good = completionEvidence(fixture.context, fixture.sourceSha);
    const before = footprint(fixture.context);
    for (const [id, evidence, expected] of [
      ["complete-array-decision", { ...good, qc: { ...good.qc, decision: ["Approve"] } }, { code: "coordination.invalid-input" }],
      ["complete-array-gate", { ...good, acceptance: { ...good.acceptance, gate: ["pm-acceptance"] } }, { code: "coordination.invalid-input" }],
      ["complete-extra-qc-key", { ...good, qc: { ...good.qc, unexpected: "x" } }, { code: "coordination.forbidden-field", details: { unexpected: ["unexpected"] } }],
      ["complete-malformed-reports", { ...good, qc: { ...good.qc, reports: "not-an-array" } }, { code: "coordination.invalid-input" }],
    ] as const) {
      expect(await refusalOf(() => completePlan(fixture, id, { evidence }))).toMatchObject(expected);
      expect(footprint(fixture.context)).toEqual(before);
    }
    expect((await completePlan(fixture, "complete-strict-ok", { evidence: good })).data.plan.status).toBe("Done");
  }, { timeout: 30_000 });
});

describe("execution-issue-authority: the store is the capture authority", () => {
  test("a core capture and its plan provenance both land in the store", async () => {
    const fixture = await seededWorkflow("issue-authority-cross");
    await preparePlan(fixture, OWN_PLAN, "prepare-issue", undefined);
    const captured = await captureIssue(fixture.context, finding({ occurrenceKey: "occ-direct" }), { operationId: "direct-capture", actor: "pm" });
    linkIssueToPlan(fixture.context, captured.issueId, OWN_PLAN);
    expect((await getIssue(fixture.context, captured.issueId)).provenance.some((e) => e.kind === "plan" && e.target === OWN_PLAN)).toBe(true);
  });

  test("a residual capture links to the ADDRESSED ROW only, never a sibling row", async () => {
    const fixture = await seededWorkflow("issue-authority-row-bucket", { plans: [OWN_PLAN, PEER_PLAN] });
    await preparePlan(fixture, OWN_PLAN, "prepare-bucket-own", undefined);
    await preparePlan(fixture, PEER_PLAN, "prepare-bucket-peer", undefined);
    await addResidual(fixture, "residual-bucket-own", [finding({ occurrenceKey: "occ-bucket" })]);
    const [issue] = await linkedPlanIssues(fixture.context, OWN_PLAN);
    expect(issue).toBeDefined();
    const detail = await getIssue(fixture.context, issue!.id);
    expect(detail).not.toHaveProperty("projectId");
    expect(detail.provenance.some((e) => e.kind === "plan" && e.target === OWN_PLAN)).toBe(true);
    expect(detail.provenance.some((e) => e.target === PEER_PLAN)).toBe(false);
    expect((await closeResidual(fixture, "residual-bucket-close", issue!.id, detail.revision)).replayed).toBe(false);
    const after = await getIssue(fixture.context, issue!.id);
    expect(after.disposition).toBe("resolved");
    expect(after).not.toHaveProperty("projectId");
    expect(after.provenance.some((e) => e.kind === "plan" && e.target === OWN_PLAN)).toBe(true);
  }, { timeout: 30_000 });
});

describe("execution-plan-address: explicit addressing", () => {
  test("an operation with no planId refuses and names the plan it must address", async () => {
    const fixture = await seededWorkflow("address-required");
    const planless = { operationId: "no-plan", session: fixture.coordinator, operation: { kind: "prepare" } } as unknown as Parameters<typeof mutateExecutionPlan>[1];
    const refusal = await refusalOf(() => mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), planless));
    expect(refusal.code).toBe("coordination.invalid-input");
    expect(String(refusal.message)).toContain("plan");
  });

  test("a plan id that is not a row of the workflow is refused", async () => {
    const fixture = await seededWorkflow("address-missing-plan");
    const state: ExecutionState = (await readExecutionState(fixture.context)).data;
    expect(state.workflows[0]!.planTokens["plan-absent"]).toBeUndefined();
    expect((await refusalOf(() => readExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), fixture.coordinator, "plan-absent"))).code)
      .toBe("coordination.plan-not-found");
  });
});

describe("execution-session-rows: one coordinator per workflow", () => {
  test("the bound coordinator's row is the only session the fixture creates", async () => {
    const fixture = await seededWorkflow("session-row-single");
    expect(rows(fixture.context, `select role, session_id, state from execution_sessions where workflow_id = '${WORKFLOW_ID}'`))
      .toEqual([{ role: "coordinator", session_id: COORDINATOR_ID, state: "active" }]);
    expect(fixture.epoch).toBeGreaterThan(0);
  });
});
