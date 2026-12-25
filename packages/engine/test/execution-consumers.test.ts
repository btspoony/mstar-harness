/**
 * execution-consumers.test.ts — authoritative READ adapter, cross-domain
 * unavailability refusal, retained SDD evidence checks, and derived completion SHAs.
 * see docs/specs/architecture/store-authority.md
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { assertEvidenceInsidePlanArea, planAreaRoots } from "../src/domains/workflow/coordination.js";
import type { CompletionEvidence } from "../src/kernel/coordination-primitives.js";
import { readCompletionEvidence } from "../src/domains/workflow/coordination-transitions.js";
import {
  completeExecutionPlan,
  prepareExecutionPlan,
  progressExecutionPlan,
  setCompleteWitnessGapForTest,
} from "../src/application/execution-coordination.js";
import { readExecutionAuthority } from "../src/domains/workflow/execution-read.js";
import { commitExecutionRegistration } from "../src/domains/workflow/execution-registration.js";
import {
  createExecutionWorkflow,
  bindExecutionSession,
  parseExecutionToken,
  readExecutionPlan,
  readExecutionState,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionPlanView,
  type ExecutionSessionRef,
  type ExecutionState,
} from "../src/domains/workflow/execution-store.js";
import { resolveSddDir } from "../src/kernel/path.js";
import { initializeCollaborationStore, readCollaborationAuthority, writeCollaborationBinding } from "../src/kernel/collaboration-store.js";
import { resolveCollaborationLocation } from "../src/kernel/collaboration-identity.js";
import { backupStore } from "../src/application/store-activation.js";
import { initializeStore, openStore, type StoreContext } from "../src/kernel/store-db.js";
import { readExecutionSource, resolveExecutionReadRoute } from "../src/application/store-read.js";
import { WORKFLOW_SNAPSHOT_FILE, type WorkflowSnapshot } from "../src/domains/workflow/workflow.js";
import type { WorkflowEntry } from "../src/domains/workflow/status.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-execution-consumers-"));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const TS = "2026-09-21T00:00:00.000Z";
const WORKFLOW_A = "wf-consumers-a";
const WORKFLOW_B = "wf-consumers-b";
const PLAN_A1 = "20260920-consumers-a1";
const PLAN_A2 = "20260920-consumers-a2";
const PLAN_B1 = "20260920-consumers-b1";
const CROSS_WORKFLOW = "wf-consumers-cross-domain";
const CROSS_PLAN = "20260920-consumers-cross-domain";
const RETAINED_PLAN = "20260920-consumers-retained";
const RETAINED_WORKFLOW = "wf-consumers-retained";
const QC_BODY = "reviewed QC body\n";
const CONSOLIDATED_BODY = "consolidated QC body\n";
const ACCEPTANCE_BODY = "acceptance verdict body\n";

type EvidenceBodies = { qc: string; consolidated: string; acceptance: string };
type RetainedCoordinator = { caller: ExecutionCaller; session: ExecutionSessionRef };
type RetainedCompletionFixture = {
  context: StoreContext;
  harnessRoot: string;
  worktreePath: string;
  sourceSha: string;
  baseSha: string;
  coordinator: RetainedCoordinator;
};

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function repoId(dir: string): string {
  return `fixture-${dir.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}`;
}

function controlRoot(label: string): StoreContext {
  const harnessDir = mkdtempSync(join(ROOT, `${label}-`));
  git(harnessDir, ["init", "-q"]);
  writeFileSync(join(harnessDir, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoId(harnessDir)}\n`);
  return { harnessDir };
}

async function seedCollaboration(context: StoreContext): Promise<void> {
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const lane = new DatabaseSync(location.dbPath);
  try {
    lane.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(TS);
  } finally {
    lane.close();
  }
  writeCollaborationBinding(context, await readCollaborationAuthority(context));
}

function domainContext(context: StoreContext, caller: ExecutionCaller): ExecutionContext {
  return { harnessDir: context.harnessDir, caller };
}

function callerOf(workflowId: string): ExecutionCaller {
  return { sessionId: `host-${workflowId}`, role: "coordinator", workflowId };
}

function creationInput(workflowId: string, planIds: string[]): { entry: WorkflowEntry; snapshot: WorkflowSnapshot } {
  return {
    entry: { id: workflowId, type: "plan", started_at: TS, dir: `workflows/${workflowId}` },
    snapshot: {
      schema_version: 1,
      id: workflowId,
      type: "plan",
      status: "running",
      started_at: TS,
      updated_at: TS,
      plans: planIds.map((planId) => ({ id: planId, title: `${planId} title`, file: `plans/${planId}.md`, status: "Todo" })),
      delivery_kind: "development",
      branch: { work: `feature/${workflowId}`, target: "main" },
    },
  };
}

async function activeGraph(label: string): Promise<StoreContext> {
  const context = controlRoot(label);
  (await initializeStore(context)).close();
  await seedCollaboration(context);
  const initialized = await readExecutionState(context);
  await createExecutionWorkflow(domainContext(context, callerOf(WORKFLOW_A)), {
    ...creationInput(WORKFLOW_A, [PLAN_A1, PLAN_A2]),
    expected: initialized.token,
    operationId: `create-${WORKFLOW_A}`,
  });
  const afterA = await readExecutionState(context);
  await createExecutionWorkflow(domainContext(context, callerOf(WORKFLOW_B)), {
    ...creationInput(WORKFLOW_B, [PLAN_B1]),
    expected: afterA.token,
    operationId: `create-${WORKFLOW_B}`,
  });
  return context;
}

async function unsupportedGenerationStore(label: string): Promise<StoreContext> {
  const context = controlRoot(label);
  const handle = await initializeStore(context);
  handle.db
    .prepare("insert into schema_version(version, name, checksum, applied_at) values (2, 'retired-generation', 'x', '2026-12-04T00:00:00Z')")
    .run();
  handle.close();
  return context;
}

async function legacyStore(label: string): Promise<StoreContext> {
  const context = controlRoot(label);
  const handle = await initializeStore(context);
  handle.db.prepare("update execution_meta set authority_state = 'staged' where id = 1").run();
  handle.db.prepare("update store_meta set authority_state = 'staged' where id = 1").run();
  handle.close();
  return context;
}

function corruptStore(context: StoreContext): void {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(join(context.harnessDir, `store.db${suffix}`), { force: true });
  writeFileSync(join(context.harnessDir, "store.db"), "this is not a sqlite database\n");
}

async function refusalOf(action: () => Promise<unknown>): Promise<{ code: string }> {
  try {
    await action();
  } catch (error) {
    return { code: String((error as { code?: unknown })?.code ?? "") };
  }
  throw new Error("expected a refusal");
}

function refusalCodeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) return String(error.code);
    return "";
  }
  throw new Error("expected a refusal");
}

async function assertStoredReceipt(context: StoreContext, operationId: string, expectedData: unknown): Promise<void> {
  const store = await openStore(context, "read");
  try {
    const selected = store.db.prepare("select result_json from execution_operations where operation_id = ?").get(operationId);
    if (
      typeof selected !== "object" || selected === null || !("result_json" in selected) ||
      typeof selected.result_json !== "string"
    ) throw new Error(`receipt row missing result_json: ${operationId}`);
    const parsed: unknown = JSON.parse(selected.result_json);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error(`receipt is not an object: ${operationId}`);
    }
    const receipt = parsed as Record<string, unknown>;
    expect(receipt.slim).toBeUndefined();
    expect(receipt.data).toEqual(expectedData);
  } finally {
    store.close();
  }
}

function plantRetiredFileRoute(context: StoreContext, workflowId: string): void {
  const workflowDir = join(context.harnessDir, "workflows", workflowId);
  mkdirSync(workflowDir, { recursive: true });
  writeFileSync(join(context.harnessDir, "status.json"), `${JSON.stringify({ version: 2, updated_at: "2000-01-01", workflows: [] })}\n`);
  writeFileSync(
    join(workflowDir, WORKFLOW_SNAPSHOT_FILE),
    `${JSON.stringify({
      schema_version: 1,
      id: workflowId,
      type: "plan",
      status: "completed",
      started_at: TS,
      updated_at: TS,
      plans: [{ id: "plan-from-the-file", title: "file", file: "plans/file.md", status: "Done" }],
    })}\n`,
  );
}

describe("execution-authority-read — one exact read of the committed authority", () => {
  test("no selection returns the registry/root token and the whole state", async () => {
    const context = await activeGraph("authority-read-root");
    const committed = await readExecutionState(context);
    const read = await readExecutionAuthority(context);
    expect(read.storeId).toBe(committed.storeId);
    expect(read.epoch).toBe(committed.epoch);
    expect(read.token).toBe(committed.token);
    expect(String(read.token).startsWith("exec-v1:root:")).toBe(true);
    const state = read.data as ExecutionState;
    expect(state.workflows.map((w) => w.state.id)).toEqual([WORKFLOW_A, WORKFLOW_B]);
    expect(state.root.workflows.map((entry) => entry.id)).toEqual([WORKFLOW_A, WORKFLOW_B]);
  });

  test("a workflow selection returns that workflow's token and scope, never a sibling's", async () => {
    const context = await activeGraph("authority-read-workflow");
    const committed = await readExecutionState(context);
    const workflowB = committed.data.workflows.find((w) => w.state.id === WORKFLOW_B)!;
    const read = await readExecutionAuthority(context, { workflowId: WORKFLOW_B });
    const state = read.data as ExecutionState;
    expect(read.token).toBe(workflowB.workflowToken);
    expect(parseExecutionToken(read.token)).toMatchObject({ kind: "workflow", key: [WORKFLOW_B] });
    expect(read.storeId).toBe(committed.storeId);
    expect(read.epoch).toBe(committed.epoch);
    expect(state.workflows.map((w) => w.state.id)).toEqual([WORKFLOW_B]);
    expect(state.workflows[0]!.workflowToken).toBe(read.token);
    expect(state.workflows[0]!.state.branch).toEqual({ work: `feature/${WORKFLOW_B}`, target: "main" });
    expect(Object.keys(state.workflows[0]!.planTokens)).toEqual([PLAN_B1]);
    expect(state.root.workflows.map((entry) => entry.id)).toEqual([WORKFLOW_A, WORKFLOW_B]);
  });

  test("a plan selection requires its workflow and returns the plan token", async () => {
    const context = await activeGraph("authority-read-plan");
    const committed = await readExecutionState(context);
    const workflowA = committed.data.workflows.find((w) => w.state.id === WORKFLOW_A)!;

    expect(await refusalOf(() => readExecutionAuthority(context, { planId: PLAN_A1 }))).toEqual({ code: "coordination.invalid-input" });

    const read = await readExecutionAuthority(context, { workflowId: WORKFLOW_A, planId: PLAN_A2 });
    const view = read.data as ExecutionPlanView;
    expect(read.token).toBe(workflowA.planTokens[PLAN_A2]!);
    expect(read.storeId).toBe(committed.storeId);
    expect(read.epoch).toBe(committed.epoch);
    expect(view.plan.id).toBe(PLAN_A2);
    expect(view.workflow.id).toBe(WORKFLOW_A);
    expect(view.coordination).toBeNull();
    expect(view.integrationLease).toBeNull();
    expect(view.frozenInput).toBeNull();
    expect(read.token).not.toBe(workflowA.planTokens[PLAN_A1]!);

    for (const [selector, code] of [
      [{ workflowId: WORKFLOW_B, planId: PLAN_A1 }, "coordination.plan-not-found"],
      [{ workflowId: WORKFLOW_A, planId: "plan-consumers-absent" }, "coordination.plan-not-found"],
      [{ workflowId: "wf-consumers-absent" }, "coordination.workflow-not-found"],
    ] as const) {
      expect(await refusalOf(() => readExecutionAuthority(context, selector))).toEqual({ code });
    }
  });

  test("serves the committed DB state despite stale root/snapshot JSON on disk", async () => {
    const context = await activeGraph("authority-read-stale-json");
    const before = await readExecutionAuthority(context, { workflowId: WORKFLOW_A });
    const beforeAll = await readExecutionAuthority(context);
    plantRetiredFileRoute(context, WORKFLOW_A);
    const after = await readExecutionAuthority(context, { workflowId: WORKFLOW_A });
    const afterAll = await readExecutionAuthority(context);
    expect(after).toEqual(before);
    expect(afterAll).toEqual(beforeAll);
    expect((after.data as ExecutionState).workflows[0]!.state.status).toBe("running");
    expect((after.data as ExecutionState).workflows[0]!.plans.map((p) => p.plan.id)).toEqual([PLAN_A1, PLAN_A2]);
    expect((afterAll.data as ExecutionState).root.workflows).toHaveLength(2);
  });

  test("the ACTIVE store answers; every non-ACTIVE store is a typed refusal with recovery", async () => {
    const active = await activeGraph("authority-read-route-active");
    const legacy = await legacyStore("authority-read-route-legacy");
    const unsupported = await unsupportedGenerationStore("authority-read-route-unsupported");
    const absent = controlRoot("authority-read-route-absent");
    const corrupt = await activeGraph("authority-read-route-corrupt");
    corruptStore(corrupt);

    expect(await resolveExecutionReadRoute(active)).toBe("execution");
    const served = await readExecutionSource(active, { workflowId: WORKFLOW_A, planId: PLAN_A1 });
    expect(served.route).toBe("execution");
    expect(served.read).toEqual(await readExecutionAuthority(active, { workflowId: WORKFLOW_A, planId: PLAN_A1 }));

    for (const [store, code] of [
      [legacy, "execution.not-active"],
      [unsupported, "store.schema-unsupported"],
      [corrupt, "store.corrupt"],
    ] as const) {
      expect(await refusalOf(() => resolveExecutionReadRoute(store))).toEqual({ code });
      expect(await refusalOf(() => readExecutionSource(store, { workflowId: WORKFLOW_A }))).toEqual({ code });
      expect(await refusalOf(() => readExecutionAuthority(store))).toEqual({ code });
    }

    expect(await refusalOf(() => resolveExecutionReadRoute(absent))).toEqual({ code: "store.not-initialized" });
    await expect(readExecutionSource(absent, { workflowId: WORKFLOW_A })).rejects.toThrow(/docs\/migration-6\.0\.md/);
    expect(await refusalOf(() => readExecutionSource(active, { planId: PLAN_A1 }))).toEqual({ code: "coordination.invalid-input" });
  });

  test("refuses an unusable store instead of an empty success", async () => {
    const absent = controlRoot("authority-read-absent");
    expect(await refusalOf(() => readExecutionAuthority(absent))).toEqual({ code: "store.not-initialized" });
    expect(await refusalOf(() => readExecutionAuthority(absent, { workflowId: WORKFLOW_A }))).toEqual({ code: "store.not-initialized" });
    const unsupported = await unsupportedGenerationStore("authority-read-unsupported");
    expect(await refusalOf(() => readExecutionAuthority(unsupported))).toEqual({ code: "store.schema-unsupported" });
    const corrupt = await activeGraph("authority-read-corrupt");
    corruptStore(corrupt);
    expect(await refusalOf(() => readExecutionAuthority(corrupt))).toEqual({ code: "store.corrupt" });

    const holderRoot = controlRoot("authority-read-busy-holder");
    await backupStore(await activeGraph("authority-read-busy"), { out: join(holderRoot.harnessDir, "store.db") });
    const holder = new DatabaseSync(join(holderRoot.harnessDir, "store.db"));
    try {
      holder.exec("pragma busy_timeout=0");
      holder.exec("pragma journal_mode=delete");
      holder.exec("begin exclusive");
      holder.prepare("select count(*) as n from store_meta").get();
      expect(await refusalOf(() => readExecutionAuthority(holderRoot))).toEqual({ code: "store.busy" });
      expect(await refusalOf(() => resolveExecutionReadRoute(holderRoot))).toEqual({ code: "store.busy" });
    } finally {
      try { holder.exec("rollback"); } catch {}
      holder.close();
    }
  }, { timeout: 30_000 });
});

async function registeredStore(label: string): Promise<StoreContext> {
  const context = controlRoot(label);
  (await initializeStore(context)).close();
  await seedCollaboration(context);
  const initialized = await readExecutionState(context);
  const planTitle = "Cross-domain accepted plan";
  const planDir = "plan-docs";
  const planFile = `${planDir}/${CROSS_PLAN}.md`;
  writeFileSync(join(context.harnessDir, ".mstarc"), `[config]\nplan_dir=${planDir}\n[collaboration]\nmode=local\nrepo_id=${repoId(context.harnessDir)}\n`);
  mkdirSync(join(context.harnessDir, planDir), { recursive: true });
  writeFileSync(join(context.harnessDir, planDir, `${CROSS_PLAN}.md`), planFrontMatter(CROSS_PLAN, `# ${planTitle}\n`));
  const execution = { harnessDir: context.harnessDir, caller: callerOf(CROSS_WORKFLOW) };
  const request = {
    operationId: `register-${CROSS_WORKFLOW}`,
    actor: "execution-consumers.test",
    expectedCatalogRevision: 0,
    workflow: {
      kind: "plan" as const,
      workflowId: CROSS_WORKFLOW,
      options: {
        harnessDir: context.harnessDir,
        plan: { id: CROSS_PLAN, title: planTitle, file: planFile },
        deliveryKind: "development" as const,
        branchWork: `feature/${CROSS_WORKFLOW}`,
        branchTarget: "main",
        project: "_default",
        startedAt: TS,
      },
    },
    delta: {
      entities: [{ kind: "plan" as const, id: CROSS_PLAN, title: planTitle, rootKind: "plans" as const, relativePath: `${CROSS_PLAN}.md` }],
      binding: { catalogKind: "plan" as const, catalogId: CROSS_PLAN },
    },
    expected: initialized.token,
  };
  const committed = await commitExecutionRegistration(execution, request);
  await assertStoredReceipt(context, request.operationId, committed);
  expect(await commitExecutionRegistration(execution, request)).toEqual(committed);
  return context;
}

describe("execution-cross-domain — an unavailable authority refuses every read", () => {
  test("execution-cross-domain-reads-never-answer-from-old-json-or-projections", async () => {
    const context = await registeredStore("cross-domain-unavailable");
    plantRetiredFileRoute(context, CROSS_WORKFLOW);
    const baseline = await readExecutionAuthority(context, { workflowId: CROSS_WORKFLOW, planId: CROSS_PLAN });
    expect((baseline.data as ExecutionPlanView).plan.status).toBe("Todo");
    expect(await resolveExecutionReadRoute(context)).toBe("execution");

    corruptStore(context);
    for (const action of [
      () => readExecutionAuthority(context),
      () => readExecutionAuthority(context, { workflowId: CROSS_WORKFLOW }),
      () => readExecutionAuthority(context, { workflowId: CROSS_WORKFLOW, planId: CROSS_PLAN }),
      () => resolveExecutionReadRoute(context),
      () => readExecutionSource(context, { workflowId: CROSS_WORKFLOW }),
    ]) {
      expect(await refusalOf(action)).toEqual({ code: "store.corrupt" });
    }
  });
});

function writeBody(path: string, text: string): void {
  writeFileSync(path, text, "utf8");
}

function seedBodies(harnessDir: string, nested = false, consolidatedText = CONSOLIDATED_BODY): EvidenceBodies {
  const sddDir = resolveSddDir(harnessDir, RETAINED_PLAN);
  const qcDir = nested ? join(sddDir, "review") : sddDir;
  mkdirSync(qcDir, { recursive: true });
  const bodies: EvidenceBodies = {
    qc: join(qcDir, "qc1.md"),
    consolidated: join(qcDir, "qc.md"),
    acceptance: join(sddDir, "acceptance.md"),
  };
  writeBody(bodies.qc, QC_BODY);
  writeBody(bodies.consolidated, consolidatedText);
  writeBody(bodies.acceptance, ACCEPTANCE_BODY);
  return bodies;
}

function completionRequest(
  bodies: EvidenceBodies,
  revisions: { sourceSha: string; baseSha: string } = { sourceSha: "a".repeat(40), baseSha: "b".repeat(40) },
): CompletionEvidence {
  return {
    source_sha: revisions.sourceSha,
    review_base: revisions.baseSha,
    review_head: revisions.sourceSha,
    qc: { decision: "Approve", reports: [bodies.qc], consolidated: bodies.consolidated },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: bodies.acceptance },
  };
}

function completionBodies(bodies: EvidenceBodies) {
  const { qc, acceptance } = completionRequest(bodies);
  return { qc, acceptance };
}

describe("retained evidence path checks on the ACTIVE authority", () => {
  test("completion evidence stays in files and path containment remains enforced", async () => {
    // see docs/specs/architecture/store-authority.md
    const context = await activeGraph("retained-evidence-switch");
    const bodies = seedBodies(context.harnessDir);
    expect(await resolveExecutionReadRoute(context)).toBe("execution");
    const input = readCompletionEvidence(completionRequest(bodies));
    expect(() => assertEvidenceInsidePlanArea(planAreaRoots(context.harnessDir, RETAINED_PLAN), input.evidence_refs)).not.toThrow();

    const storedBytes = [join(context.harnessDir, "store.db"), join(context.harnessDir, "store.db-wal")]
      .filter((path) => existsSync(path))
      .map((path) => readFileSync(path));
    for (const text of [QC_BODY, CONSOLIDATED_BODY, ACCEPTANCE_BODY]) {
      expect(storedBytes.some((bytes) => bytes.includes(Buffer.from(text)))).toBe(false);
    }
  });

  test("retained evidence: a missing body is unavailable and cannot be accepted", async () => {
    const context = await activeGraph("retained-evidence-missing");
    const bodies = seedBodies(context.harnessDir);
    const roots = planAreaRoots(context.harnessDir, RETAINED_PLAN);
    rmSync(bodies.qc);
    expect(refusalCodeOf(() => assertEvidenceInsidePlanArea(roots, [{ field: "qc.reports[0]", path: bodies.qc }]))).toBe("coordination.invalid-input");
    expect(refusalCodeOf(() => assertEvidenceInsidePlanArea(roots, readCompletionEvidence(completionRequest(bodies)).evidence_refs))).toBe("coordination.invalid-input");
  });

  test("retained evidence path containment names the offending field, its value and the allowed roots", async () => {
    const context = await activeGraph("retained-evidence-path-field");
    const bodies = seedBodies(context.harnessDir);
    const roots = planAreaRoots(context.harnessDir, RETAINED_PLAN);
    const input = readCompletionEvidence({
      ...completionRequest(bodies),
      qc: { decision: "Approve", reports: [bodies.qc], consolidated: "the reviewer approved everything" },
    });
    const refusal = (() => {
      try {
        assertEvidenceInsidePlanArea(roots, input.evidence_refs);
      } catch (error) {
        return error as { code?: unknown; message?: unknown; details?: Record<string, unknown> };
      }
      throw new Error("expected a refusal");
    })();
    const message = String(refusal.message);
    expect(refusal.code).toBe("coordination.invalid-input");
    expect(message).toContain("qc.consolidated");
    expect(message).toContain("the reviewer approved everything");
    for (const root of roots) expect(message).toContain(root);
    expect(refusal.details).toMatchObject({ field: "qc.consolidated", value: "the reviewer approved everything", allowed: roots });
  });

  test("retained evidence path containment refuses a symlink escape", async () => {
    const context = await activeGraph("retained-evidence-path-escape");
    seedBodies(context.harnessDir);
    const roots = planAreaRoots(context.harnessDir, RETAINED_PLAN);
    const outside = join(context.harnessDir, "outside-body.md");
    writeBody(outside, "a body outside every plan area\n");
    const escaped = join(resolveSddDir(context.harnessDir, RETAINED_PLAN), "escaped.md");
    symlinkSync(outside, escaped);
    expect(refusalCodeOf(() => assertEvidenceInsidePlanArea(roots, [{ field: "qc.reports[0]", path: escaped }]))).toBe("coordination.path-mismatch");
  });
});

async function retainedPlanRead(fixture: RetainedCompletionFixture) {
  return readExecutionPlan(domainContext(fixture.context, fixture.coordinator.caller), fixture.coordinator.session, RETAINED_PLAN);
}

async function withRetainedFixture(
  label: string,
  fn: (fixture: RetainedCompletionFixture, bodies: EvidenceBodies) => Promise<void>,
  consolidatedText = CONSOLIDATED_BODY,
): Promise<void> {
  const repoRoot = realpathSync(mkdtempSync(join(ROOT, `${label}-`)));
  try {
    git(repoRoot, ["init", "-q", "-b", "main"]);
    git(repoRoot, ["-c", "user.email=fixture@example.test", "-c", "user.name=harness-fixture", "commit", "-q", "--allow-empty", "-m", "init"]);
    const harnessRoot = join(repoRoot, ".mstar");
    writeFileSync(join(repoRoot, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoId(repoRoot)}\n`);
    const planPath = join(harnessRoot, "plans", `${RETAINED_PLAN}.md`);
    mkdirSync(dirname(planPath), { recursive: true });
    writeFileSync(planPath, `# ${RETAINED_PLAN}\n`);
    const context: StoreContext = { harnessDir: harnessRoot };
    (await initializeStore(context)).close();
    await seedCollaboration(context);
    const initialized = await readExecutionState(context);

    const worktreePath = join(repoRoot, "wt-retained");
    git(repoRoot, ["worktree", "add", "-q", "-b", `feature/${RETAINED_PLAN}`, worktreePath]);
    writeFileSync(join(worktreePath, "slice.txt"), "reviewed slice\n", "utf8");
    git(worktreePath, ["add", "-A"]);
    git(worktreePath, ["-c", "user.email=fixture@example.test", "-c", "user.name=harness-fixture", "commit", "-q", "-m", "feat: slice"]);
    const sourceSha = git(worktreePath, ["rev-parse", "HEAD"]);
    const baseSha = git(repoRoot, ["rev-parse", "HEAD"]);

    const coordinatorCaller: ExecutionCaller = { sessionId: "host-retained-coordinator", role: "coordinator", workflowId: RETAINED_WORKFLOW };
    const created = await createExecutionWorkflow(domainContext(context, coordinatorCaller), {
      entry: { id: RETAINED_WORKFLOW, type: "plan", started_at: TS, dir: `workflows/${RETAINED_WORKFLOW}` },
      snapshot: {
        schema_version: 1,
        id: RETAINED_WORKFLOW,
        type: "plan",
        status: "running",
        started_at: TS,
        updated_at: TS,
        plans: [{ id: RETAINED_PLAN, title: `${RETAINED_PLAN} title`, file: `plans/${RETAINED_PLAN}.md`, status: "Todo" }],
        delivery_kind: "development",
        branch: { base: "main", work: `feature/${RETAINED_PLAN}`, target: "main" },
      },
      expected: initialized.token,
      operationId: `create-${label}`,
    });
    const bound = await bindExecutionSession(domainContext(context, coordinatorCaller), {
      workflowId: RETAINED_WORKFLOW,
      expected: created.data.workflows[0]!.workflowToken,
      operationId: `bind-coordinator-${label}`,
    });
    const fixture: RetainedCompletionFixture = {
      context, harnessRoot, worktreePath, sourceSha, baseSha,
      coordinator: { caller: coordinatorCaller, session: bound.data },
    };
    await prepareExecutionPlan(domainContext(context, coordinatorCaller), {
      operationId: `prepare-${label}`,
      session: bound.data,
      expected: (await retainedPlanRead(fixture)).token,
      planId: RETAINED_PLAN,
      operation: { kind: "prepare", config: { worktreePath, workingBranch: `feature/${RETAINED_PLAN}`, acceptanceGate: "pm-acceptance" } },
    });
    for (const status of ["InProgress", "InReview"] as const) {
      await progressExecutionPlan(domainContext(context, coordinatorCaller), {
        operationId: `progress-${status}-${label}`,
        session: bound.data,
        expected: (await retainedPlanRead(fixture)).token,
        planId: RETAINED_PLAN,
        operation: { kind: "progress", progress: { status, summary: "reviewed", evidence_paths: [] } },
      });
    }
    const bodies = seedBodies(harnessRoot, true, consolidatedText);
    await fn(fixture, bodies);
  } finally {
    setCompleteWitnessGapForTest(undefined);
    rmSync(repoRoot, { recursive: true, force: true });
  }
}

async function retainedCompleteEvidence(fixture: RetainedCompletionFixture, evidence: CompletionEvidence, operationId: string) {
  return completeExecutionPlan(domainContext(fixture.context, fixture.coordinator.caller), {
    operationId,
    session: fixture.coordinator.session,
    expected: (await retainedPlanRead(fixture)).token,
    planId: RETAINED_PLAN,
    operation: { kind: "complete", evidence },
  });
}

async function retainedComplete(fixture: RetainedCompletionFixture, bodies: EvidenceBodies, operationId: string) {
  return retainedCompleteEvidence(fixture, completionRequest(bodies, { sourceSha: fixture.sourceSha, baseSha: fixture.baseSha }), operationId);
}

describe("retained evidence at the completion consumer", () => {
  test("retained evidence: complete records current configured SDD bodies and replay keeps frozen provenance after edits", async () => {
    await withRetainedFixture("retained-evidence-consumer-ok", async (fixture, bodies) => {
      const completed = await retainedComplete(fixture, bodies, "complete-retained-ok");
      const completion = completed.data.coordination?.completion;
      if (completion === undefined) throw new Error("direct completion did not record its evidence");
      expect(completed.data.plan.status).toBe("Done");
      expect(completion).toMatchObject({
        source_branch: `feature/${RETAINED_PLAN}`,
        source_sha: fixture.sourceSha,
        worktree_path: fixture.worktreePath,
        review_base: fixture.baseSha,
        review_head: fixture.sourceSha,
        completed_by: fixture.coordinator.caller.sessionId,
        qc: { decision: "Approve", consolidated: { path: bodies.consolidated } },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: { path: bodies.acceptance } },
      });
      const recordedDigest = completion.qc.consolidated?.sha256;
      expect(typeof recordedDigest).toBe("string");
      expect(recordedDigest?.length ?? 0).toBeGreaterThan(0);
      expect(completion.qc.reports.map((ref) => ref.path)).toEqual([bodies.qc]);
      expect(completion.delivery).toBeUndefined();
      await assertStoredReceipt(fixture.context, "complete-retained-ok", completed.data);
      expect(completed.data.plan.metadata).toMatchObject({ working_branch: `feature/${RETAINED_PLAN}`, worktree_path: fixture.worktreePath });

      const committed = await retainedPlanRead(fixture);
      writeBody(bodies.consolidated, `${CONSOLIDATED_BODY}edited after completion\n`);
      const replay = await retainedComplete(fixture, bodies, "complete-retained-ok");
      expect(replay.data).toEqual(completed.data);
      expect(replay.data.coordination?.completion?.completed_at).toBe(completion.completed_at);
      expect(replay.data.coordination?.completion?.qc.consolidated?.sha256).toBe(recordedDigest);
      expect(await retainedPlanRead(fixture)).toEqual(committed);
    }, `${CONSOLIDATED_BODY}edited before completion\n`);
  }, { timeout: 30_000 });

  test("retained evidence: escaped bodies refuse without row changes and a missing body completes with an evidence advisory", async () => {
    await withRetainedFixture("retained-evidence-consumer-refusals", async (fixture, bodies) => {
      const before = await retainedPlanRead(fixture);
      const outside = join(fixture.context.harnessDir, "outside-body.md");
      writeBody(outside, "a body outside every plan area\n");
      const escaped = join(resolveSddDir(fixture.harnessRoot, RETAINED_PLAN), "escaped.md");
      symlinkSync(outside, escaped);
      expect(await refusalOf(() => retainedComplete(fixture, { ...bodies, acceptance: escaped }, "complete-retained-escaped")))
        .toEqual({ code: "coordination.path-mismatch" });
      expect(await retainedPlanRead(fixture)).toEqual(before);

      rmSync(escaped);
      rmSync(bodies.acceptance);
      const completed = await retainedComplete(fixture, bodies, "complete-retained-missing");
      expect(completed.data.plan.status).toBe("Done");
      expect(completed.recovery?.warnings.some((warning) => warning.code === "completion.evidence-advisory")).toBe(true);
      expect(completed.data.coordination?.completion?.acceptance).toMatchObject({ gate: "pm-acceptance", decision: "pass" });
      expect(completed.data.coordination?.completion?.acceptance.report).toBeUndefined();
    });
  }, { timeout: 30_000 });

  test("retained evidence: an alias moved outside the plan area during the proof gap refuses and can be corrected", async () => {
    await withRetainedFixture("retained-evidence-gap-alias", async (fixture, bodies) => {
      const outside = join(fixture.context.harnessDir, "outside-gap-body.md");
      writeBody(outside, "outside the declared evidence areas\n");
      const alias = join(resolveSddDir(fixture.harnessRoot, RETAINED_PLAN), "acceptance-alias.md");
      symlinkSync(bodies.acceptance, alias);
      const before = await retainedPlanRead(fixture);
      setCompleteWitnessGapForTest(() => {
        rmSync(alias);
        symlinkSync(outside, alias);
      });
      expect(await refusalOf(() => retainedComplete(fixture, { ...bodies, acceptance: alias }, "complete-retained-gap")))
        .toEqual({ code: "coordination.path-mismatch" });
      expect(await retainedPlanRead(fixture)).toEqual(before);

      setCompleteWitnessGapForTest(undefined);
      rmSync(alias);
      symlinkSync(bodies.acceptance, alias);
      const completed = await retainedComplete(fixture, { ...bodies, acceptance: alias }, "complete-retained-gap");
      expect(completed.data.plan.status).toBe("Done");
      expect(completed.data.coordination?.completion?.acceptance.report?.path).toBe(bodies.acceptance);
    });
  }, { timeout: 30_000 });
});

describe("completion SHAs derive from the recorded worktree", () => {
  test("omitted completion SHAs record the worktree HEAD as source and review head", async () => {
    await withRetainedFixture("complete-derived-shas", async (fixture, bodies) => {
      const completed = await retainedCompleteEvidence(fixture, completionBodies(bodies), "complete-derived-shas");
      expect(completed.data.plan.status).toBe("Done");
      expect(completed.data.coordination?.completion).toMatchObject({
        source_sha: fixture.sourceSha,
        review_head: fixture.sourceSha,
        review_base: null,
      });
    });
  });

  test.each([
    [
      "a supplied source SHA that is not the worktree HEAD refuses",
      "complete-source-mismatch",
      (fixture: RetainedCompletionFixture) => ({ source_sha: fixture.baseSha }),
      false,
    ],
    [
      "a supplied review base outside the source ancestry refuses, and an omitted base records null",
      "complete-review-base",
      (fixture: RetainedCompletionFixture) => {
        const repoRoot = dirname(fixture.worktreePath);
        git(repoRoot, ["-c", "user.email=fixture@example.test", "-c", "user.name=harness-fixture", "commit", "-q", "--allow-empty", "-m", "advance main"]);
        return { review_base: git(repoRoot, ["rev-parse", "HEAD"]) };
      },
      true,
    ],
    [
      "a supplied review head that is not the derived source refuses",
      "complete-review-head",
      (fixture: RetainedCompletionFixture) => ({ review_head: fixture.baseSha }),
      false,
    ],
  ] as const)("%s", async (_title, label, buildOverride, completeAfter) => {
    await withRetainedFixture(label, async (fixture, bodies) => {
      const extra = buildOverride(fixture);
      expect(await refusalOf(() => retainedCompleteEvidence(fixture, { ...extra, ...completionBodies(bodies) }, label)))
        .toEqual({ code: "coordination.git-proof" });
      expect((await retainedPlanRead(fixture)).data.plan.status).toBe("InReview");
      if (completeAfter) {
        const completed = await retainedCompleteEvidence(fixture, completionBodies(bodies), label);
        expect(completed.data.coordination?.completion?.review_base).toBeNull();
      }
    });
  }, { timeout: 30_000 });
});
