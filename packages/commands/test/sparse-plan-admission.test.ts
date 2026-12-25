import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mutateExecutionPlan } from "@mstar-harness/engine/application";
import {
  initializeCollaborationStore,
  initializeStore,
  readCollaborationAuthority,
  resolveCollaborationLocation,
  storeDbPath,
  writeCollaborationBinding,
  type ExecutionIdentity,
  type ExecutionSessionRef,
  type ExecutionToken,
  type StoreContext,
  type WorkflowEntry,
  type WorkflowSnapshot,
} from "@mstar-harness/engine/kernel";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  encodeExecutionSessionRef,
  executionContextFor,
  readExecutionPlan,
  readExecutionState,
} from "@mstar-harness/engine/workflow";
import { DatabaseSync } from "node:sqlite";
import { executeCommand } from "../src/definitions.js";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";
import { receiptStable } from "./receipt.js";

const TS = "2026-01-02T03:04:05.000Z";
const WORKFLOW_ID = "wf-1";
const PLAN_ID = "p-1";
const PLAN2_ID = "p-2";
const COORDINATOR_ID = "host-coord";
const GHOST_ID = "host-coord-ghost";
const OTHER_ID = "host-coord-other";
const SOURCE_BRANCH = `feature/${PLAN_ID}`;
const INTEGRATION_BRANCH = `integration/${WORKFLOW_ID}`;
const COMPASS_REF = "iterations/iter-20260101-plan/delivery-compass.md";
const PROGRESS = { status: "InProgress", summary: "sparse intent", evidence_paths: [] };

function coordinatorTupleOf(sessionId: string): ExecutionIdentity {
  return { source: "local", sessionId, workflowId: WORKFLOW_ID, role: "coordinator" };
}

const ROOT = mkdtempSync(join(tmpdir(), "mstar-sparse-plan-admission-"));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

let scratch: string | null = null;
function scratchRoot(): string {
  if (scratch === null) scratch = mkdtempSync(join(ROOT, "fixture-"));
  return scratch;
}

function runGit(args: string[], cwd: string): void {
  execFileSync("git", args, { cwd, stdio: ["ignore", "ignore", "ignore"] });
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

async function buildFixture(label: string): Promise<{
  context: StoreContext;
  repoRoot: string;
  coordinatorRef: ExecutionSessionRef;
}> {
  const repoRoot = realpathSync(mkdtempSync(join(scratchRoot(), `${label}-`)));
  runGit(["init", "-q", "-b", "main"], repoRoot);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], repoRoot);
  mkdirSync(join(repoRoot, ".mstar"), { recursive: true });
  const context: StoreContext = { harnessDir: join(repoRoot, ".mstar") };
  writeFileSync(
    join(repoRoot, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${repoRoot.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  (await initializeStore(context)).close();
  const initialized = { token: (await readExecutionState(context)).token };
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const lane = new DatabaseSync(location.dbPath);
  try {
    lane.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
  } finally {
    lane.close();
  }
  writeCollaborationBinding(context, await readCollaborationAuthority(context));
  const integrationPath = join(repoRoot, "wt-integration");
  runGit(["worktree", "add", "-q", "-b", INTEGRATION_BRANCH, integrationPath], repoRoot);
  writeText(join(repoRoot, ".mstar", COMPASS_REF), "---\nstatus: active\nplans:\n  - p-1\ntargetBranch: main\n---\n");
  for (const id of [PLAN_ID, PLAN2_ID]) {
    writeText(join(context.harnessDir, "plans", `${id}.md`), planFrontMatter(id, `# ${id} title\n`));
  }

  const coordinatorIdentity = coordinatorTupleOf(COORDINATOR_ID);
  const entry: WorkflowEntry = { id: WORKFLOW_ID, type: "plan", started_at: TS, dir: `workflows/${WORKFLOW_ID}` };
  const snapshot = {
    schema_version: 1,
    id: WORKFLOW_ID,
    type: "plan",
    status: "running",
    started_at: TS,
    updated_at: TS,
    phase: "phase-1-prepare",
    project: "harness",
    compass_ref: COMPASS_REF,
    delivery_kind: "development",
    branch: { base: "main", work: SOURCE_BRANCH, target: "main" },
    delivery_worktree_path: integrationPath,
    execution_policy: { plan_parallelism: "serial", worktree_mode: "required" },
    plans: [
      { id: PLAN_ID, title: `${PLAN_ID} title`, file: `plans/${PLAN_ID}.md`, status: "Todo" },
      { id: PLAN2_ID, title: `${PLAN2_ID} title`, file: `plans/${PLAN2_ID}.md`, status: "Todo" },
    ],
  } as unknown as WorkflowSnapshot;
  const created = await createExecutionWorkflow(executionContextFor(context, coordinatorIdentity), {
    entry,
    snapshot,
    expected: initialized.token,
    operationId: `create-${label}`,
  });
  const coordinatorBind = await bindExecutionSession(executionContextFor(context, coordinatorIdentity), {
    workflowId: WORKFLOW_ID,
    expected: created.data.workflows[0]!.workflowToken,
    operationId: `bind-coordinator-${label}`,
  });

  const coordinatorContext = executionContextFor(context, coordinatorIdentity);
  for (const planId of [PLAN_ID, PLAN2_ID] as const) {
    const worktree = join(repoRoot, `wt-${planId}`);
    runGit(["worktree", "add", "-q", "-b", `feature/${planId}`, worktree], repoRoot);
    const planToken: ExecutionToken = (await readExecutionPlan(coordinatorContext, planId)).token;
    await mutateExecutionPlan(coordinatorContext, {
      operationId: `prepare-${planId}-${label}`,
      session: coordinatorBind.data,
      expected: planToken,
      planId,
      operation: {
        kind: "prepare",
        config: { worktreePath: worktree, workingBranch: `feature/${planId}`, acceptanceGate: "pm-acceptance", findingsCleanup: "allow-residual" },
      },
    });
  }
  return { context, repoRoot, coordinatorRef: coordinatorBind.data };
}

function invocationContext(
  repoRoot: string,
  sessionId?: string,
  executionIdentity?: ExecutionIdentity,
): InvocationContext {
  return {
    cwd: repoRoot,
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    ...(executionIdentity === undefined ? {} : { executionIdentity }),
    ...(sessionId === undefined ? {} : { sessionId }),
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused in sparse plan admission tests"); },
      startView: async () => { throw new Error("unused in sparse plan admission tests"); },
      openBrowser: async () => { throw new Error("unused in sparse plan admission tests"); },
    },
  };
}

function runPlanCommand(
  repoRoot: string,
  input: Record<string, unknown>,
  sessionId?: string,
  executionIdentity?: ExecutionIdentity,
): Promise<CommandEnvelope> {
  return executeCommand("plan.progress", input, invocationContext(repoRoot, sessionId, executionIdentity));
}

type PlanReceiptData = {
  data?: {
    plan?: { status?: string };
    coordination?: { progress?: { summary?: string } };
  };
  replayed?: boolean;
};

type GroupedFacts = {
  current_facts?: unknown[];
  sources_tried?: unknown[];
  available_work?: unknown[];
  recoveryFacts?: { outcome?: unknown; commitState?: unknown; unresolved?: Array<{ code?: unknown }> };
};

function executionFootprint(context: StoreContext): { operations: number; sessions: number; plans: number } {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    const count = (sql: string): number => Number((db.prepare(sql).get() as { n: number }).n);
    return {
      operations: count("select count(*) as n from execution_operations"),
      sessions: count("select count(*) as n from execution_sessions"),
      plans: count("select count(*) as n from execution_plans"),
    };
  } finally {
    db.close();
  }
}

function planRowJson(context: StoreContext, planId: string): { state: string; coordination: string } {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    const row = db
      .prepare("select state_json, coordination_json from execution_plans where plan_id = ?")
      .get(planId) as { state_json: string; coordination_json: string };
    return { state: String(row.state_json), coordination: String(row.coordination_json) };
  } finally {
    db.close();
  }
}

function operationReceiptJson(context: StoreContext, operationId: string): string | null {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    const row = db
      .prepare("select request_hash, result_json, committed_at from execution_operations where operation_id = ?")
      .get(operationId) as { request_hash: string; result_json: string; committed_at: string } | undefined;
    return row === undefined ? null : JSON.stringify(row);
  } finally {
    db.close();
  }
}

describe("sparse plan intent admission", () => {
  test("admits sparse operation with sessionRef, replays identically, and persists without operation id", async () => {
    const { context, repoRoot, coordinatorRef } = await buildFixture("sparse-accepted");
    const sessionRef = encodeExecutionSessionRef(coordinatorRef);
    const input = { sessionRef, plan: PLAN_ID, operation: "op-sparse-admitted", progress: PROGRESS };
    const first = await runPlanCommand(repoRoot, input, COORDINATOR_ID);
    expect(first.status).toBe("ok");
    if (first.status !== "ok") throw new Error(first.message);
    expect((first.data as PlanReceiptData).replayed).toBe(false);
    expect((first.data as PlanReceiptData).data?.coordination?.progress?.summary).toBe("sparse intent");

    const stored = await readExecutionPlan(executionContextFor(context, coordinatorTupleOf(COORDINATOR_ID)), coordinatorRef, PLAN_ID);
    expect(stored.data.plan.status).toBe("InProgress");

    const replay = await runPlanCommand(repoRoot, input, COORDINATOR_ID);
    expect(replay.status).toBe("ok");
    if (replay.status !== "ok") throw new Error(replay.message);
    expect((replay.data as PlanReceiptData).replayed).toBe(true);
    expect(receiptStable(replay.data)).toEqual(receiptStable(first.data));

    const derivedProgress = { ...PROGRESS, summary: "persisted without explicit operation id" };
    const derived = await runPlanCommand(repoRoot, { sessionRef, plan: PLAN_ID, progress: derivedProgress }, COORDINATOR_ID);
    expect(derived.status).toBe("ok");
    const updated = await readExecutionPlan(executionContextFor(context, coordinatorTupleOf(COORDINATOR_ID)), coordinatorRef, PLAN_ID);
    expect(updated.data.coordination?.progress?.summary).toBe(derivedProgress.summary);
  });

  test("coordinator reads a row with no session reference and changes nothing", async () => {
    const { context, repoRoot } = await buildFixture("sparse-direct-show");
    const before = executionFootprint(context);
    const planBefore = planRowJson(context, PLAN_ID);
    const envelope = await executeCommand(
      "plan.status",
      { workflow: WORKFLOW_ID, plan: PLAN_ID, harness: join(repoRoot, ".mstar") },
      invocationContext(repoRoot, COORDINATOR_ID),
    );
    expect(envelope.status).toBe("ok");
    if (envelope.status !== "ok") throw new Error(envelope.message);
    expect((envelope.data as { plan: { id: string } }).plan.id).toBe(PLAN_ID);
    expect(executionFootprint(context)).toEqual(before);
    expect(planRowJson(context, PLAN_ID)).toEqual(planBefore);
  });

  test.each([
    {
      name: "minted coordinator identity with no reference or workflow selector",
      input: { plan: PLAN_ID, operation: "op-sparse-minted", progress: PROGRESS },
      sessionId: COORDINATOR_ID,
      identity: coordinatorTupleOf(COORDINATOR_ID),
    },
    {
      name: "explicit session ID with no reference or minted transport",
      input: { plan: PLAN_ID, operation: "op-sparse-explicit-id", progress: PROGRESS, workflow: WORKFLOW_ID },
      sessionId: COORDINATOR_ID,
      identity: undefined,
    },
  ])("mutates row with $name", async ({ input, sessionId, identity }) => {
    const { repoRoot } = await buildFixture(input.operation);
    const envelope = await runPlanCommand(repoRoot, input, sessionId, identity);
    expect(envelope.status).toBe("ok");
    if (envelope.status !== "ok") throw new Error(envelope.message);
    const receipt = envelope.data as PlanReceiptData;
    expect(receipt.replayed).toBe(false);
    expect(receipt.data?.coordination?.progress?.summary).toBe("sparse intent");
  });

  test.each([
    {
      label: "sparse-no-plan",
      name: "missing plan selector",
      build: (ref: string) => ({ sessionRef: ref, operation: "op-sparse-no-plan", progress: PROGRESS }),
      sessionId: COORDINATOR_ID,
      contains: "--plan",
      unrecognized: false,
    },
    {
      label: "sparse-no-identity",
      name: "caller without runtime identity cannot adopt ref identity",
      build: (ref: string) => ({ sessionRef: ref, plan: PLAN_ID, operation: "op-sparse-no-identity", progress: PROGRESS }),
      sessionId: undefined,
      contains: "runtime session identity",
      unrecognized: false,
    },
    {
      label: "sparse-file-route",
      name: "legacy file route without session",
      build: () => ({ plan: PLAN_ID, operation: "op-file-route", progress: PROGRESS }),
      sessionId: undefined,
      contains: undefined,
      unrecognized: false,
    },
    {
      label: "sparse-file-route-revision",
      name: "retired file session selector",
      build: () => ({
        session: "workflows/wf-1/sessions/coordinator-host-coord.json",
        plan: PLAN_ID,
        operation: "op-file-route-revision",
        progress: PROGRESS,
      }),
      sessionId: COORDINATOR_ID,
      contains: "session",
      unrecognized: true,
    },
  ])("usage refusal: $name", async ({ label, build, sessionId, contains, unrecognized }) => {
    const { repoRoot, coordinatorRef } = await buildFixture(label);
    const envelope = await runPlanCommand(repoRoot, build(encodeExecutionSessionRef(coordinatorRef)), sessionId);
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (envelope.status !== "usage") throw new Error(`expected usage, got ${envelope.status}`);
    if (contains !== undefined) expect(envelope.message).toContain(contains);
    if (unrecognized) {
      expect(envelope.details?.diagnostics).toContainEqual(expect.objectContaining({ code: "unrecognized_keys" }));
    }
  });

  test("an explicit stale execution token is refused at the engine authority boundary", async () => {
    const { context, repoRoot, coordinatorRef } = await buildFixture("sparse-stale");
    const sessionRef = encodeExecutionSessionRef(coordinatorRef);
    const staleToken: ExecutionToken = (await readExecutionPlan(
      executionContextFor(context, coordinatorTupleOf(COORDINATOR_ID)),
      coordinatorRef,
      PLAN_ID,
    )).token;
    const accepted = await runPlanCommand(
      repoRoot,
      { sessionRef, plan: PLAN_ID, operation: "op-stale-mover", progress: PROGRESS },
      COORDINATOR_ID,
    );
    expect(accepted.status).toBe("ok");
    const afterMover = executionFootprint(context);
    const planAfterMover = planRowJson(context, PLAN_ID);
    const moverReceipt = operationReceiptJson(context, "op-stale-mover");
    expect(moverReceipt).not.toBeNull();
    const envelope = await runPlanCommand(
      repoRoot,
      { sessionRef, plan: PLAN_ID, operation: "op-sparse-stale", expect: staleToken, progress: PROGRESS },
      COORDINATOR_ID,
    );
    expect(envelope).toMatchObject({ status: "refused", exitCode: 1, code: "execution.stale-token" });
    expect(executionFootprint(context)).toEqual(afterMover);
    expect(planRowJson(context, PLAN_ID)).toEqual(planAfterMover);
    expect(operationReceiptJson(context, "op-stale-mover")).toEqual(moverReceipt);
    expect(operationReceiptJson(context, "op-sparse-stale")).toBeNull();
  });

  test("a reference under another acquired identity cannot write for the bound coordinator", async () => {
    const { context, repoRoot, coordinatorRef } = await buildFixture("sparse-copied");
    const before = executionFootprint(context);
    const planBefore = planRowJson(context, PLAN_ID);
    const envelope = await runPlanCommand(
      repoRoot,
      { sessionRef: encodeExecutionSessionRef(coordinatorRef), plan: PLAN_ID, operation: "op-sparse-copied", progress: PROGRESS },
      OTHER_ID,
    );
    expect(envelope).toMatchObject({ status: "refused", code: "coordination.identity-mismatch", exitCode: 1 });
    expect(executionFootprint(context)).toEqual(before);
    expect(planRowJson(context, PLAN_ID)).toEqual(planBefore);
    expect(operationReceiptJson(context, "op-sparse-copied")).toBeNull();
  });

  test("a self-consistent but unbound session reference is refused with grouped recovery facts", async () => {
    const { context, repoRoot, coordinatorRef } = await buildFixture("sparse-ghost");
    const before = executionFootprint(context);
    const planBefore = planRowJson(context, PLAN_ID);
    const ghost = encodeExecutionSessionRef({ ...coordinatorRef, sessionId: GHOST_ID });
    const envelope = await runPlanCommand(
      repoRoot,
      { sessionRef: ghost, plan: PLAN_ID, operation: "op-sparse-ghost", progress: PROGRESS },
      GHOST_ID,
    );
    expect(envelope).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
    expect(executionFootprint(context)).toEqual(before);
    expect(planRowJson(context, PLAN_ID)).toEqual(planBefore);
    expect(operationReceiptJson(context, "op-sparse-ghost")).toBeNull();
    const details = envelope.details as GroupedFacts;
    expect(details.current_facts?.length).toBeGreaterThan(0);
    expect(JSON.stringify(details.current_facts)).toContain(GHOST_ID);
    expect(details.sources_tried?.length).toBeGreaterThan(0);
    expect(details.available_work?.length).toBeGreaterThan(0);
    expect(details.recoveryFacts).toMatchObject({ outcome: "unresolved", commitState: "none" });
    expect(details.recoveryFacts?.unresolved?.[0]).toMatchObject({ code: "execution.session-unavailable" });
  });
});
