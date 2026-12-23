import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, fstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCommandDefinitions, spawnProcess } from "../src/index.js";
import { renderRecovery } from "../src/refusal-recovery.js";
import { failure, rollbackIdentityBlocker } from "../src/families/process.js";
import { getSddCommandDefinitions } from "../src/families/sdd.js";
import { mutateExecutionWorkflow } from "@mstar-harness/engine/application";
import { initializeStore, openStore } from "@mstar-harness/engine/kernel";
import type { ExecutionSessionRef, ExecutionToken, StoreContext, WorkflowExecutionOperation } from "@mstar-harness/engine/kernel";
import { bindExecutionSession, createExecutionWorkflow, executionContextFor, readExecutionState, shellQuote } from "@mstar-harness/engine/workflow";
import type { CommandEffects, InvocationContext } from "../src/types.js";
const roots: string[] = [];
/** see packages/commands/src/families/process.ts (changedCheckoutSequence) — every dynamic recovery value is one shell argument. */
const q = shellQuote;
/** see packages/commands/src/families/process.ts (cleanupRetryCommand) — `worktree cleanup` refuses without `--workflow`, so a retry is runnable only when it names the selected workflow and that harness. */
const retryOf = (workflow: string, harness: string) => `then rerun mstar worktree cleanup --workflow ${q(workflow)} --harness ${q(harness)}`;
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function context(overrides: Partial<InvocationContext> = {}): InvocationContext {
  const cwd = overrides.cwd ?? mkdtempSync(path.join(os.tmpdir(), "process-family-"));
  roots.push(cwd);
  const effects: CommandEffects = {
    async readInput() { return ""; },
    spawn: spawnProcess,
    async startDashboard() { throw new Error("not used"); },
    async startView() { throw new Error("not used"); },
    async openBrowser() { throw new Error("not used"); },
  };
  return { cwd, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null }, signal: new AbortController().signal, effects, ...overrides };
}

function definition(id: string) {
  const item = getCommandDefinitions().find((candidate) => candidate.id === id);
  if (item === undefined) throw new Error(`missing command definition ${id}`);
  return item;
}
function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
type CleanupRow = { kind: string; verdict: string; ref: string; reason: string };
function cleanupRows(data: unknown): CleanupRow[] {
  if (data === null || typeof data !== "object" || !("decisions" in data) || !Array.isArray(data.decisions)) throw new Error("cleanup returned no decisions");
  return data.decisions as CleanupRow[];
}
function cleanupNotes(data: unknown): string[] {
  if (data === null || typeof data !== "object" || !("probeNotes" in data) || !Array.isArray(data.probeNotes)) return [];
  return data.probeNotes.filter((note): note is string => typeof note === "string");
}

async function cleanupFixture(merge = true, opts: { origin?: boolean; layer?: boolean; delivery?: boolean; squash?: boolean } = {}) {
  const ctx = context();
  git(["init", "-q", "-b", "main"], ctx.cwd);
  git(["config", "user.name", "Process Test"], ctx.cwd);
  git(["config", "user.email", "process@example.invalid"], ctx.cwd);
  writeFileSync(path.join(ctx.cwd, "base.txt"), "base\n");
  git(["add", "-A"], ctx.cwd);
  git(["commit", "-q", "-m", "base"], ctx.cwd);
  const worktree = path.join(ctx.cwd, "worktrees", "done");
  mkdirSync(path.dirname(worktree), { recursive: true });
  const branch = "feature/done";
  git(["worktree", "add", "-q", "-b", branch, worktree], ctx.cwd);
  writeFileSync(path.join(worktree, "done.txt"), "done\n");
  git(["add", "-A"], worktree);
  git(["commit", "-q", "-m", "done"], worktree);
  if (opts.squash) {
    git(["merge", "-q", "--squash", branch], ctx.cwd);
    git(["commit", "-q", "-m", "squashed done"], ctx.cwd);
  } else if (merge) git(["merge", "-q", "--ff-only", branch], ctx.cwd);
  // The open-PR probe needs a GitHub origin to resolve a --repo slug, and a
  // layer-ref candidate is what spawns the probe at all (see
  // skills/mstar-branch-worktree/references/worktree-cleanup.md).
  if (opts.origin) git(["remote", "add", "origin", "https://github.com/acme/tools.git"], ctx.cwd);
  if (opts.layer) git(["branch", "iteration-stack/wf-smoke/s01"], ctx.cwd);
  const delivery = opts.delivery && opts.layer ? path.join(ctx.cwd, "worktrees", "delivery") : undefined;
  if (delivery !== undefined) git(["worktree", "add", "-q", "--detach", delivery, "iteration-stack/wf-smoke/s01"], ctx.cwd);
  const harness = path.join(ctx.cwd, ".mstar");
  mkdirSync(harness, { recursive: true });
  // Issue #428: worktree cleanup reads the ACTIVE execution store; create the
  // store through its single producer and register the terminal workflow
  // through the engine's public producers — the retired snapshot.json is no
  // longer consulted.
  const storeContext: StoreContext = { harnessDir: harness };
  (await initializeStore(storeContext)).close();
  const workflowId = "wf-smoke";
  const caller = { sessionId: "coordinator-smoke", role: "coordinator" as const, workflowId, planId: null };
  const execution = executionContextFor(storeContext, { source: "local", sessionId: caller.sessionId, role: caller.role, workflowId });
  const created = await createExecutionWorkflow(execution, {
    entry: { id: workflowId, type: "plan", started_at: "2026-09-27T00:00:00.000Z", dir: `workflows/${workflowId}` } as never,
    snapshot: {
      schema_version: 1, id: workflowId, type: "plan", status: "running",
      started_at: "2026-09-27T00:00:00.000Z", updated_at: "2026-09-27T00:00:00.000Z",
      branch: { base: "main", target: "main" },
      ...(delivery === undefined ? {} : { delivery_worktree_path: delivery }),
      plans: [{ id: "plan-smoke", title: "Smoke plan", file: "plans/plan-smoke.md", status: "Done", metadata: { working_branch: branch, worktree_path: worktree } }],
    } as never,
    expected: (await readExecutionState(storeContext)).token,
    operationId: "create-wf-smoke",
  });
  const data: unknown = created.data;
  if (data === null || typeof data !== "object" || !("workflows" in data) || !Array.isArray(data.workflows)) {
    throw new Error("createExecutionWorkflow returned no workflows array");
  }
  const workflowToken = (data.workflows[0] as { workflowToken: ExecutionToken }).workflowToken;
  const bound = await bindExecutionSession(execution, { workflowId, planId: null, role: "coordinator", expected: workflowToken, operationId: "bind-wf-smoke" });
  await mutateExecutionWorkflow(execution, {
    operationId: "stop-wf-smoke",
    session: bound.data,
    expected: workflowToken,
    workflowId,
    operation: { kind: "lifecycle", status: "stopped", reason: "fixture terminal close" },
  });
  return { ctx, worktree, branch };
}

async function iterationCleanupFixture(opts: { unreferenced?: boolean; onlyDelivery?: boolean; root?: string } = {}) {
  const ctx = context(opts.root === undefined ? {} : { cwd: opts.root });
  git(["init", "-q", "-b", "main"], ctx.cwd);
  git(["config", "user.name", "Process Test"], ctx.cwd);
  git(["config", "user.email", "process@example.invalid"], ctx.cwd);
  writeFileSync(path.join(ctx.cwd, "base.txt"), "base\n");
  git(["add", "-A"], ctx.cwd);
  git(["commit", "-q", "-m", "base"], ctx.cwd);
  const worktree = path.join(ctx.cwd, "worktrees", "done");
  const branch = "feature/done";
  const layer = "iteration-stack/wf-smoke/s01";
  if (opts.onlyDelivery) {
    git(["checkout", "-q", "-b", layer], ctx.cwd);
    writeFileSync(path.join(ctx.cwd, "layer.txt"), "layer\n");
    git(["add", "-A"], ctx.cwd);
    git(["commit", "-q", "-m", "layer"], ctx.cwd);
    git(["checkout", "-q", "main"], ctx.cwd);
  } else {
    git(["branch", layer, "main"], ctx.cwd);
    if (!opts.unreferenced) {
      mkdirSync(path.dirname(worktree), { recursive: true });
      git(["worktree", "add", "-q", "-b", branch, worktree], ctx.cwd);
      writeFileSync(path.join(worktree, "done.txt"), "done\n");
      git(["add", "-A"], worktree);
      git(["commit", "-q", "-m", "done"], worktree);
      const layerCheckout = path.join(ctx.cwd, "worktrees", "layer");
      git(["worktree", "add", "-q", layerCheckout, layer], ctx.cwd);
      git(["-c", "user.email=process@example.invalid", "-c", "user.name=Process Test", "merge", "-q", "--no-ff", branch, "-m", "merge feature"], layerCheckout);
      git(["worktree", "remove", layerCheckout], ctx.cwd);
    }
  }
  const delivery = path.join(ctx.cwd, "worktrees", "delivery");
  git(["worktree", "add", "-q", "--detach", delivery, layer], ctx.cwd);
  if (opts.unreferenced) git(["-c", "user.email=process@example.invalid", "-c", "user.name=Process Test", "commit", "-q", "--allow-empty", "-m", "unpublished"], delivery);
  const harness = path.join(ctx.cwd, ".mstar");
  mkdirSync(harness, { recursive: true });
  const storeContext: StoreContext = { harnessDir: harness };
  (await initializeStore(storeContext)).close();
  const workflowId = "wf-smoke";
  const execution = executionContextFor(storeContext, { source: "local", sessionId: "coordinator-smoke", role: "coordinator", workflowId });
  const created = await createExecutionWorkflow(execution, {
    entry: { id: workflowId, type: "iteration", started_at: "2026-09-27T00:00:00.000Z", dir: `workflows/${workflowId}` } as never,
    snapshot: {
      schema_version: 1, id: workflowId, type: "iteration", status: "running",
      started_at: "2026-09-27T00:00:00.000Z", updated_at: "2026-09-27T00:00:00.000Z",
      delivery_kind: "development",
      branch: { base: "main", target: "main" },
      delivery_worktree_path: delivery,
      plans: opts.unreferenced || opts.onlyDelivery ? [] : [{ id: "plan-smoke", title: "Smoke plan", file: "plans/plan-smoke.md", status: "Done", metadata: { working_branch: branch, worktree_path: worktree } }],
    } as never,
    expected: (await readExecutionState(storeContext)).token,
    operationId: "create-wf-smoke",
  });
  const createdData: unknown = created.data;
  if (createdData === null || typeof createdData !== "object" || !("workflows" in createdData) || !Array.isArray(createdData.workflows)) {
    throw new Error("createExecutionWorkflow returned no workflows array");
  }
  const workflowToken = (createdData.workflows[0] as { workflowToken: ExecutionToken }).workflowToken;
  const handle = await openStore(storeContext, "write");
  try {
    const row = handle.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflowId);
    if (row === null || typeof row !== "object" || !("state_json" in row)) throw new Error("workflow row missing state_json");
    const state = JSON.parse(String(row.state_json)) as Record<string, unknown>;
    handle.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
      .run(JSON.stringify({ ...state, delivery: { head_ref: layer } }), workflowId);
  } finally {
    handle.close();
  }
  const bound = await bindExecutionSession(execution, { workflowId, planId: null, role: "coordinator", expected: workflowToken, operationId: "bind-wf-smoke" });
  await mutateExecutionWorkflow(execution, {
    operationId: "stop-wf-smoke",
    session: bound.data,
    expected: workflowToken,
    workflowId,
    operation: { kind: "lifecycle", status: "stopped", reason: "fixture terminal close" },
  });
  return { ctx, worktree, delivery, layer, branch };
}

async function seedSiblingWorkflow(storeContext: StoreContext, workflowId: string, type: "plan" | "iteration", snapshotExtra: Record<string, unknown>, status: "running" | "stopped" | "failed" | "completed" = "stopped") {
  const execution = executionContextFor(storeContext, { source: "local", sessionId: `coordinator-${workflowId}`, role: "coordinator", workflowId });
  const created = await createExecutionWorkflow(execution, {
    entry: { id: workflowId, type, started_at: "2026-09-27T00:00:00.000Z", dir: `workflows/${workflowId}` } as never,
    snapshot: {
      schema_version: 1, id: workflowId, type, status: "running",
      started_at: "2026-09-27T00:00:00.000Z", updated_at: "2026-09-27T00:00:00.000Z",
      ...snapshotExtra,
    } as never,
    expected: (await readExecutionState(storeContext)).token,
    operationId: `create-${workflowId}`,
  });
  const data: unknown = created.data;
  if (data === null || typeof data !== "object" || !("workflows" in data) || !Array.isArray(data.workflows)) {
    throw new Error("createExecutionWorkflow returned no workflows array");
  }
  const entry = (data.workflows as Array<{ state?: { id?: string }; workflowToken?: ExecutionToken }>).find((candidate) => candidate.state?.id === workflowId);
  if (entry?.workflowToken === undefined) throw new Error(`createExecutionWorkflow returned no token for ${workflowId}`);
  const bound = await bindExecutionSession(execution, { workflowId, planId: null, role: "coordinator", expected: entry.workflowToken, operationId: `bind-${workflowId}` });
  if (status === "running") return;
  await mutateExecutionWorkflow(execution, {
    operationId: `${status === "completed" ? "complete" : status === "failed" ? "fail" : "stop"}-${workflowId}`,
    session: bound.data,
    expected: entry.workflowToken,
    workflowId,
    operation: { kind: "lifecycle", status, reason: "fixture terminal close" },
  });
}

type PriorOwnerStatus = "running" | "stopped" | "completed";
/**
 * see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — an earlier checkout owner reaches its
 * status through the same public writers the runtime uses: a report-only plan close for `completed`, and the existing
 * terminal seed only for `stopped`. A hand-written terminal snapshot would prove nothing about the lifecycle a record
 * outlives.
 */
async function seedPriorOwner(storeContext: StoreContext, opts: {
  workflowId: string;
  status: PriorOwnerStatus;
  path: string;
  head: string;
  state: "active" | "released";
  recordedAt: string;
}): Promise<void> {
  const record = {
    path: opts.path,
    purpose: "validation",
    state: opts.state,
    head: opts.head,
    branch: null,
    reason: "fixture earlier owner checkout",
    recorded_at: opts.recordedAt,
    ...(opts.state === "released" ? { released_at: "2026-09-27T00:35:00.000Z" } : {}),
  };
  if (opts.status === "stopped") {
    await seedSiblingWorkflow(storeContext, opts.workflowId, "plan", {
      branch: { base: "main", target: "main" },
      operation_checkouts: [record],
      plans: [],
    });
    return;
  }
  const execution = executionContextFor(storeContext, { source: "local", sessionId: `coordinator-${opts.workflowId}`, role: "coordinator", workflowId: opts.workflowId });
  const created = await createExecutionWorkflow(execution, {
    entry: { id: opts.workflowId, type: "plan", started_at: "2026-09-27T00:00:00.000Z", dir: `workflows/${opts.workflowId}` } as never,
    snapshot: {
      schema_version: 1, id: opts.workflowId, type: "plan", status: "running",
      started_at: "2026-09-27T00:00:00.000Z", updated_at: "2026-09-27T00:00:00.000Z",
      // see packages/engine/src/domains/workflow/coordination.ts (verifyDeliveryEvidence) — a report-only plan closes on its
      // declared completion policy alone, so `completed` is reachable without inventing delivery evidence.
      ...(opts.status === "completed"
        ? { delivery_kind: "verification/report-only", completion_policy: "acceptance report" }
        : { delivery_kind: "development", branch: { base: "main", target: "main" } }),
      operation_checkouts: [record],
      plans: [],
    } as never,
    expected: (await readExecutionState(storeContext)).token,
    operationId: `create-${opts.workflowId}`,
  });
  const data: unknown = created.data;
  if (data === null || typeof data !== "object" || !("workflows" in data) || !Array.isArray(data.workflows)) {
    throw new Error("createExecutionWorkflow returned no workflows array");
  }
  const entry = (data.workflows as Array<{ state?: { id?: string }; workflowToken?: ExecutionToken }>).find((candidate) => candidate.state?.id === opts.workflowId);
  if (entry?.workflowToken === undefined) throw new Error(`createExecutionWorkflow returned no token for ${opts.workflowId}`);
  const token = entry.workflowToken;
  const bound = await bindExecutionSession(execution, { workflowId: opts.workflowId, planId: null, role: "coordinator", expected: token, operationId: `bind-${opts.workflowId}` });
  if (opts.status === "completed") {
    await mutateExecutionWorkflow(execution, {
      operationId: `complete-${opts.workflowId}`,
      session: bound.data,
      expected: token,
      workflowId: opts.workflowId,
      operation: { kind: "lifecycle", status: "completed", reason: "fixture report-only close" },
    });
  }
}

/**
 * see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — a handoff scenario needs both holders
 * live at once, so each is created and bound through the public producers the runtime uses, with no plan rows to claim
 * the checkout's branch.
 */
async function runningWorkflow(storeContext: StoreContext, workflowId: string): Promise<ExecutionSessionRef> {
  const execution = executionContextFor(storeContext, { source: "local", sessionId: `coordinator-${workflowId}`, role: "coordinator", workflowId });
  const created = await createExecutionWorkflow(execution, {
    entry: { id: workflowId, type: "plan", started_at: "2027-03-01T00:00:00.000Z", dir: `workflows/${workflowId}` } as never,
    snapshot: {
      schema_version: 1, id: workflowId, type: "plan", status: "running",
      started_at: "2027-03-01T00:00:00.000Z", updated_at: "2027-03-01T00:00:00.000Z",
      delivery_kind: "development", branch: { base: "main", target: "main" }, plans: [],
    } as never,
    expected: (await readExecutionState(storeContext)).token,
    operationId: `create-${workflowId}`,
  });
  const data: unknown = created.data;
  if (data === null || typeof data !== "object" || !("workflows" in data) || !Array.isArray(data.workflows)) throw new Error("createExecutionWorkflow returned no workflows array");
  const token = (data.workflows as Array<{ state?: { id?: string }; workflowToken?: ExecutionToken }>).find((entry) => entry.state?.id === workflowId)?.workflowToken;
  if (token === undefined) throw new Error(`createExecutionWorkflow returned no token for ${workflowId}`);
  return (await bindExecutionSession(execution, { workflowId, planId: null, role: "coordinator", expected: token, operationId: `bind-${workflowId}` })).data;
}

/** see packages/engine/src/application/execution-workflow.ts (mutateExecutionWorkflow) — the token is read per write, as a live caller does. */
async function checkoutWrite(storeContext: StoreContext, workflowId: string, session: ExecutionSessionRef, operationId: string, operation: WorkflowExecutionOperation): Promise<void> {
  const state = await readExecutionState(storeContext);
  const token = state.data.workflows.find((candidate) => candidate.state.id === workflowId)?.workflowToken;
  if (token === undefined) throw new Error(`no workflow ${workflowId} to write`);
  await mutateExecutionWorkflow(executionContextFor(storeContext, { source: "local", sessionId: `coordinator-${workflowId}`, role: "coordinator", workflowId }), {
    operationId, session, expected: token, workflowId, operation,
  });
}

/**
 * see packages/commands/src/families/process.ts (probeWorktreeBranches) — each inventory probe serves one named removal
 * phase and records it as `-c mstar-cleanup.phase=<phase>`, so a fault is addressed to the phase that owns it rather
 * than to an ordinal read index. A pass that is inserted or reordered cannot retarget the injection: the phase name is
 * the pass's own identity, and a probe of that phase is the only read the predicate matches.
 */
function probePhase(request: { argv: readonly string[] }): string | undefined {
  const marker = request.argv.find((arg) => arg.startsWith("mstar-cleanup.phase="));
  return marker?.slice("mstar-cleanup.phase=".length);
}

async function orderingFixture(opts: { lateRemote?: boolean; dependentBranch?: boolean } = {}) {
  const ctx = context();
  const origin = path.join(ctx.cwd, "origin-repo");
  git(["init", "-q", "-b", "main", origin], ctx.cwd);
  git(["config", "user.name", "Process Test"], origin);
  git(["config", "user.email", "process@example.invalid"], origin);
  writeFileSync(path.join(origin, "base.txt"), "base\n");
  git(["add", "-A"], origin);
  git(["commit", "-q", "-m", "base"], origin);
  const repo = path.join(ctx.cwd, "repo");
  git(["clone", "-q", origin, repo], ctx.cwd);
  git(["config", "user.name", "Process Test"], repo);
  git(["config", "user.email", "process@example.invalid"], repo);
  git(["checkout", "-q", "-b", "feature/a"], repo);
  writeFileSync(path.join(repo, "a.txt"), "a\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "feature a"], repo);
  git(["push", "-q", "-u", "origin", "feature/a"], repo);
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a dependent branch with no upstream of its own is
  // merged only into the evidence base, so `git branch -d` accepts it from the checkout on that base and refuses it from
  // the main checkout.
  if (opts.dependentBranch) git(["branch", "feature/dependent", "feature/a"], repo);
  git(["checkout", "-q", "main"], repo);
  const attached = path.join(ctx.cwd, "worktrees", "attached");
  mkdirSync(path.dirname(attached), { recursive: true });
  git(["worktree", "add", "-q", attached, "feature/a"], repo);
  const delivery = path.join(ctx.cwd, "worktrees", "delivery");
  git(["worktree", "add", "-q", "--detach", delivery, "feature/a"], repo);
  const harness = path.join(repo, ".mstar");
  mkdirSync(harness, { recursive: true });
  const storeContext: StoreContext = { harnessDir: harness };
  (await initializeStore(storeContext)).close();
  await seedSiblingWorkflow(storeContext, "wf-a", "plan", {
    branch: { base: "main", target: "refs/remotes/origin/feature/a" },
    plans: [
      { id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "Done", metadata: { working_branch: "feature/a", worktree_path: attached } },
      ...(opts.dependentBranch
        ? [{ id: "plan-dependent", title: "Plan dependent", file: "plans/plan-dependent.md", status: "Done", metadata: { working_branch: "feature/dependent" } }]
        : []),
      ...(opts.lateRemote
        ? [{ id: "plan-late", title: "Plan late", file: "plans/plan-late.md", status: "Done", metadata: { working_branch: "feature/late" } }]
        : []),
    ],
  });
  await seedSiblingWorkflow(storeContext, "wf-b", "iteration", {
    delivery_kind: "development",
    branch: { base: "main", target: "main" },
    delivery_worktree_path: delivery,
    plans: [],
  });
  return { ctx, repo, origin, attached, delivery, harness };
}

async function attachedDeliveryFixture() {
  const ctx = context();
  git(["init", "-q", "-b", "main"], ctx.cwd);
  git(["config", "user.name", "Process Test"], ctx.cwd);
  git(["config", "user.email", "process@example.invalid"], ctx.cwd);
  writeFileSync(path.join(ctx.cwd, "base.txt"), "base\n");
  git(["add", "-A"], ctx.cwd);
  git(["commit", "-q", "-m", "base"], ctx.cwd);
  const layer = "iteration-stack/wf-smoke/s01";
  git(["checkout", "-q", "-b", layer], ctx.cwd);
  writeFileSync(path.join(ctx.cwd, "layer.txt"), "layer\n");
  git(["add", "-A"], ctx.cwd);
  git(["commit", "-q", "-m", "layer"], ctx.cwd);
  git(["checkout", "-q", "main"], ctx.cwd);
  git(["merge", "-q", "--ff-only", layer], ctx.cwd);
  const delivery = path.join(ctx.cwd, "worktrees", "delivery");
  mkdirSync(path.dirname(delivery), { recursive: true });
  git(["worktree", "add", "-q", delivery, layer], ctx.cwd);
  git(["remote", "add", "origin", "https://github.com/acme/tools.git"], ctx.cwd);
  const harness = path.join(ctx.cwd, ".mstar");
  mkdirSync(harness, { recursive: true });
  const storeContext: StoreContext = { harnessDir: harness };
  (await initializeStore(storeContext)).close();
  await seedSiblingWorkflow(storeContext, "wf-smoke", "iteration", {
    delivery_kind: "development",
    branch: { base: "main", target: "main" },
    delivery_worktree_path: delivery,
    plans: [],
  });
  return { ctx, delivery, layer, harness };
}

async function operationCheckoutFixture(opts: { state?: "active" | "released"; moved?: boolean; stopped?: boolean; failed?: boolean; paused?: boolean; completed?: boolean; protective?: boolean; unreferenced?: boolean; closedProtective?: boolean; namedBranch?: string; spaced?: boolean; blocked?: string; prior?: { status: PriorOwnerStatus; state?: "active" | "released" }; tie?: { head: "live" | "stale"; status: "running" | "stopped" } } = {}) {
  const ctx = context();
  git(["init", "-q", "-b", "main"], ctx.cwd);
  git(["config", "user.name", "Process Test"], ctx.cwd);
  git(["config", "user.email", "process@example.invalid"], ctx.cwd);
  writeFileSync(path.join(ctx.cwd, "base.txt"), "base\n");
  git(["add", "-A"], ctx.cwd);
  git(["commit", "-q", "-m", "base"], ctx.cwd);
  const layer = "iteration-stack/wf-op/s01";
  git(["checkout", "-q", "-b", layer], ctx.cwd);
  writeFileSync(path.join(ctx.cwd, "layer.txt"), "layer\n");
  git(["add", "-A"], ctx.cwd);
  git(["commit", "-q", "-m", "layer"], ctx.cwd);
  const layerHead = git(["rev-parse", "HEAD"], ctx.cwd);
  git(["checkout", "-q", "main"], ctx.cwd);
  const baseHead = git(["rev-parse", "HEAD"], ctx.cwd);
  const checkout = path.join(ctx.cwd, "worktrees", opts.spaced === true ? "review worktrees" : "validation");
  mkdirSync(path.dirname(checkout), { recursive: true });
  // see packages/commands/src/families/process.ts (operationClaimsAt) — a named-branch record is the supported released
  // state a completed holder outlives, so the checkout starts on that branch (at a merged commit, which cleanup may
  // remove) and then moves off it, leaving the live branch unequal to the record.
  if (opts.namedBranch === undefined) git(["worktree", "add", "-q", "--detach", checkout, layer], ctx.cwd);
  else {
    git(["worktree", "add", "-q", "-b", opts.namedBranch, checkout, "main"], ctx.cwd);
    git(["checkout", "-q", "--detach", layer], checkout);
  }
  // see packages/engine/src/application/execution-workflow.ts (assertCheckoutClaimAvailable) — an unfinished plan's branch
  // claim outlives the checkout it ran in, so this moves the released checkout onto a branch a sibling plan reserves.
  if (opts.blocked !== undefined) {
    git(["branch", opts.blocked, "main"], ctx.cwd);
    git(["checkout", "-q", opts.blocked], checkout);
  }
  // see packages/commands/src/families/process.ts (cleanupWorktrees detached-tip proof) — an unreferenced checkout holds a
  // commit no surviving ref contains, so its removal would discard the only record of it.
  if (opts.unreferenced) git(["branch", "-D", layer], ctx.cwd);
  const state = opts.state ?? "released";
  // see packages/engine/src/domains/workflow/coordination.ts (verifyDeliveryEvidence) — a plan closes on its registered
  // report-only policy, so the completed holder that outlives a released record is produced through that supported route.
  const reportOnlyHolder = opts.completed === true && state === "released";
  const head = opts.moved === true || opts.namedBranch !== undefined ? baseHead : layerHead;
  const harness = path.join(ctx.cwd, ".mstar");
  mkdirSync(harness, { recursive: true });
  const storeContext: StoreContext = { harnessDir: harness };
  (await initializeStore(storeContext)).close();
  const workflowId = "wf-op";
  const execution = executionContextFor(storeContext, { source: "local", sessionId: "coordinator-op", role: "coordinator", workflowId });
  const created = await createExecutionWorkflow(execution, {
    entry: { id: workflowId, type: reportOnlyHolder ? "plan" : "iteration", started_at: "2026-09-27T00:00:00.000Z", dir: `workflows/${workflowId}` } as never,
    snapshot: {
      schema_version: 1, id: workflowId, type: reportOnlyHolder ? "plan" : "iteration", status: "running",
      started_at: "2026-09-27T00:00:00.000Z", updated_at: "2026-09-27T00:00:00.000Z",
      ...(reportOnlyHolder
        ? { delivery_kind: "verification/report-only", completion_policy: "acceptance report" }
        : { delivery_kind: "development" }),
      branch: { base: "main", target: "main" },
      operation_checkouts: [{
        path: checkout,
        purpose: "validation",
        state,
        head,
        branch: opts.namedBranch ?? null,
        reason: "fixture validation checkout",
        recorded_at: "2026-09-27T01:00:00.000Z",
        ...(state === "released" ? { released_at: "2026-09-27T02:00:00.000Z" } : {}),
      }],
      plans: opts.protective
        ? [{ id: "plan-op", title: "Op plan", file: "plans/plan-op.md", status: "Done", metadata: { working_branch: layer, cleanup_protective_worktree_paths: [checkout] } }]
        : [],
    } as never,
    expected: (await readExecutionState(storeContext)).token,
    operationId: "create-wf-op",
  });
  const createdData: unknown = created.data;
  if (createdData === null || typeof createdData !== "object" || !("workflows" in createdData) || !Array.isArray(createdData.workflows)) {
    throw new Error("createExecutionWorkflow returned no workflows array");
  }
  const workflowToken = (createdData.workflows[0] as { workflowToken: ExecutionToken }).workflowToken;
  // see packages/engine/src/application/execution-workflow.ts (createExecutionWorkflow) — creation owns no
  // accepted evidence, so the delivery head ref is recorded afterwards, as the delivery producers do.
  const handle = await openStore(storeContext, "write");
  try {
    const row = handle.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflowId);
    if (row === null || typeof row !== "object" || !("state_json" in row)) throw new Error("workflow row missing state_json");
    const state = JSON.parse(String(row.state_json)) as Record<string, unknown>;
    handle.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
      .run(JSON.stringify({ ...state, delivery: { head_ref: layer } }), workflowId);
  } finally {
    handle.close();
  }
  const bound = await bindExecutionSession(execution, { workflowId, planId: null, role: "coordinator", expected: workflowToken, operationId: "bind-wf-op" });
  if (opts.stopped) {
    await mutateExecutionWorkflow(execution, {
      operationId: "stop-wf-op",
      session: bound.data,
      expected: workflowToken,
      workflowId,
      operation: { kind: "lifecycle", status: "stopped", reason: "fixture terminal close" },
    });
  }
  // see packages/engine/src/application/execution-workflow.ts (applyLifecycleTransition) — `failed` is the other terminal
  // close that strands a held record, and it demands no delivery evidence, so it is the same fixture with a different status.
  if (opts.failed) {
    await mutateExecutionWorkflow(execution, {
      operationId: "fail-wf-op",
      session: bound.data,
      expected: workflowToken,
      workflowId,
      operation: { kind: "lifecycle", status: "failed", reason: "fixture terminal failure" },
    });
  }
  // see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — a completed lifecycle is never
  // amended, so the engine refuses to complete a workflow that still records an active operation checkout; a released
  // record holds nothing, so the same writer completes that holder. The fixture asks the public writer for the transition
  // and captures its refusal rather than fabricating a snapshot the engine would never write.
  let completionRefusal: { message: string } | undefined;
  if (opts.completed) {
    try {
      await mutateExecutionWorkflow(execution, {
        operationId: "complete-wf-op",
        session: bound.data,
        expected: workflowToken,
        workflowId,
        operation: { kind: "lifecycle", status: "completed", reason: "fixture completion attempt" },
      });
    } catch (error) {
      completionRefusal = { message: error instanceof Error ? error.message : String(error) };
    }
  }
  // see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — a closed sibling's keep-claim never
  // decides, so this seeds exactly the claim the attribution note describes while wf-op owns and releases the checkout.
  if (opts.closedProtective) {
    const closedId = "wf-closed";
    const closed = executionContextFor(storeContext, { source: "local", sessionId: "coordinator-closed", role: "coordinator", workflowId: closedId });
    const closedCreated = await createExecutionWorkflow(closed, {
      entry: { id: closedId, type: "plan", started_at: "2026-09-27T00:00:00.000Z", dir: `workflows/${closedId}` } as never,
      snapshot: {
        schema_version: 1, id: closedId, type: "plan", status: "running",
        started_at: "2026-09-27T00:00:00.000Z", updated_at: "2026-09-27T00:00:00.000Z",
        branch: { base: "main", target: "main" },
        plans: [{ id: "plan-closed", title: "Closed plan", file: "plans/plan-closed.md", status: "Done", metadata: { cleanup_protective_worktree_paths: [checkout] } }],
      } as never,
      expected: (await readExecutionState(storeContext)).token,
      operationId: "create-wf-closed",
    });
    const closedGraph: unknown = closedCreated.data;
    const closedToken = (closedGraph as { workflows: Array<{ state: { id: string }; workflowToken: ExecutionToken }> })
      .workflows.find((entry) => entry.state.id === closedId)!.workflowToken;
    const closedBound = await bindExecutionSession(closed, { workflowId: closedId, planId: null, role: "coordinator", expected: closedToken, operationId: "bind-wf-closed" });
    await mutateExecutionWorkflow(closed, {
      operationId: "stop-wf-closed",
      session: closedBound.data,
      expected: closedToken,
      workflowId: closedId,
      operation: { kind: "lifecycle", status: "stopped", reason: "fixture closed holder" },
    });
  }
  // see packages/engine/src/application/execution-workflow.ts (assertCheckoutClaimAvailable) — the branch claim belongs to
  // an unfinished plan row, which the sibling lifecycle records without naming any checkout path.
  if (opts.blocked !== undefined) {
    const siblingId = "wf-plan";
    const sibling = executionContextFor(storeContext, { source: "local", sessionId: "coordinator-plan", role: "coordinator", workflowId: siblingId });
    await createExecutionWorkflow(sibling, {
      entry: { id: siblingId, type: "plan", started_at: "2026-09-27T00:00:00.000Z", dir: `workflows/${siblingId}` } as never,
      snapshot: {
        schema_version: 1, id: siblingId, type: "plan", status: "running",
        started_at: "2026-09-27T00:00:00.000Z", updated_at: "2026-09-27T00:00:00.000Z",
        branch: { base: "main", target: "main" },
        plans: [{ id: "plan-reserved", title: "Reserved plan", file: "plans/plan-reserved.md", status: "Todo", metadata: { working_branch: opts.blocked } }],
      } as never,
      expected: (await readExecutionState(storeContext)).token,
      operationId: `create-${siblingId}`,
    });
  }
  // see packages/engine/src/application/execution-workflow.ts (applyLifecycleTransition) — running and paused are both
  // non-terminal, so a pause keeps every plan row and its protection exactly as recorded.
  if (opts.paused) {
    await mutateExecutionWorkflow(execution, {
      operationId: "pause-wf-op",
      session: bound.data,
      expected: workflowToken,
      workflowId,
      operation: { kind: "lifecycle", status: "paused", reason: "fixture pause" },
    });
  }
  // see packages/commands/src/families/process.ts (cleanupWorktrees) — an earlier released owner on the same path is the
  // handoff history #1054 reports, and a same-timestamp second release is the tie that must stay fail-closed.
  if (opts.prior !== undefined) {
    await seedPriorOwner(storeContext, {
      workflowId: "wf-prior",
      status: opts.prior.status,
      path: checkout,
      head: baseHead,
      state: opts.prior.state ?? "released",
      recordedAt: "2026-09-27T00:30:00.000Z",
    });
  }
  if (opts.tie !== undefined) {
    await seedPriorOwner(storeContext, {
      workflowId: "wf-tie",
      status: opts.tie.status,
      path: checkout,
      head: opts.tie.head === "live" ? layerHead : baseHead,
      state: "released",
      recordedAt: "2026-09-27T01:00:00.000Z",
    });
  }
  return { ctx, checkout, layer, harness, head, completionRefusal, storeContext };
}

function setupRepo(root?: string) {
  const ctx = root === undefined ? context() : context({ cwd: root });
  const remote = path.join(ctx.cwd, "remote.git");
  const repo = path.join(ctx.cwd, "repo");
  git(["init", "--bare", "-q", remote], ctx.cwd);
  mkdirSync(repo, { recursive: true });
  git(["init", "-q", "-b", "main"], repo);
  git(["config", "user.name", "Process Test"], repo);
  git(["config", "user.email", "process@example.invalid"], repo);
  writeFileSync(path.join(repo, "base.txt"), "base\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "base"], repo);
  git(["remote", "add", "origin", remote], repo);
  git(["push", "-q", "-u", "origin", "main"], repo);
  git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"], repo);
  git(["checkout", "-q", "-b", "feature/topic"], repo);
  writeFileSync(path.join(repo, "topic.txt"), "topic\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "topic"], repo);
  const commit = git(["rev-parse", "HEAD"], repo);
  git(["push", "-q", "origin", "HEAD:refs/heads/feature/topic"], repo);
  git(["push", "-q", "origin", "HEAD:refs/pull/42/head"], repo);
  git(["checkout", "-q", "main"], repo);
  git(["fetch", "-q", "origin"], repo);
  return { ctx: { ...ctx, cwd: repo }, repo, commit };
}

/** One admitted SDD execution fixture: a RUNNING plan workflow, its feature worktree, and the context file `sdd exec` reads.
 * see packages/commands/src/families/process.ts (sdd.exec) */
async function sddExecFixture() {
  const control = context();
  git(["init", "-q", "-b", "main"], control.cwd);
  git(["config", "user.name", "Process Test"], control.cwd);
  git(["config", "user.email", "process@example.invalid"], control.cwd);
  mkdirSync(path.join(control.cwd, ".mstar", "plans"), { recursive: true });
  // see packages/commands/src/families/process.ts (sdd.exec) — it reads the ACTIVE execution store at the
  // control root and requires a registered RUNNING plan workflow row for the addressed plan.
  const controlHarness = path.join(control.cwd, ".mstar");
  const controlStore: StoreContext = { harnessDir: controlHarness };
  (await initializeStore(controlStore)).close();
  const smokeExecution = executionContextFor(controlStore, { source: "local", sessionId: "coordinator-smoke", role: "coordinator", workflowId: "wf-smoke" });
  await createExecutionWorkflow(smokeExecution, {
    entry: { id: "wf-smoke", type: "plan", started_at: "2026-09-27T00:00:00.000Z", dir: "workflows/wf-smoke" } as never,
    snapshot: {
      schema_version: 1, id: "wf-smoke", type: "plan", status: "running",
      started_at: "2026-09-27T00:00:00.000Z", updated_at: "2026-09-27T00:00:00.000Z",
      branch: { base: "main", work: "feature/smoke", target: "main" },
      plans: [{ id: "smoke", title: "Smoke", file: "plans/smoke.md", status: "InProgress", metadata: { worktree_path: path.join(control.cwd, "feature"), working_branch: "feature/smoke" } }],
    } as never,
    expected: (await readExecutionState(controlStore)).token,
    operationId: "create-wf-smoke-sdd",
  });
  const planFile = path.join(control.cwd, ".mstar", "plans", "smoke.md");
  writeFileSync(planFile, "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n");
  writeFileSync(path.join(control.cwd, "tracked.txt"), "base\n");
  git(["add", "-A"], control.cwd);
  git(["commit", "-q", "-m", "base"], control.cwd);
  const featureCwd = path.join(control.cwd, "feature");
  git(["worktree", "add", "-q", "-b", "feature/smoke", featureCwd], control.cwd);
  const contextPath = path.join(control.cwd, "sdd-context.json");
  writeFileSync(contextPath, JSON.stringify({ planId: "smoke", controlHarnessRoot: controlHarness, featureCwd, workingBranch: "feature/smoke", planFile, sddDir: path.join(control.cwd, ".mstar", "sdd", "smoke") }));
  return { control, featureCwd, contextPath };
}

/** The origin a lead publishes before launching children; a child derives from
 * it and never mints its own.
 * see packages/commands/src/families/process.ts (inheritedRunOrigin) */
const LEAD_RUN_ORIGIN = { runId: "run-process-lead", startedAt: "2026-12-10T00:00:00.000Z" };
function inheritLeadOrigin(value: string | undefined = JSON.stringify(LEAD_RUN_ORIGIN)): () => void {
  const prior = process.env.MSTAR_RUN_ORIGIN;
  if (value === undefined) delete process.env.MSTAR_RUN_ORIGIN;
  else process.env.MSTAR_RUN_ORIGIN = value;
  return () => {
    if (prior === undefined) delete process.env.MSTAR_RUN_ORIGIN;
    else process.env.MSTAR_RUN_ORIGIN = prior;
  };
}

const PUBLISHED_CAPACITY = { limitId: "host-context-window", remaining: 80000, unit: "tokens", measurementSource: "omp ExtensionContext.getContextUsage()" };
function inheritLeadCapacity(value: string | undefined = JSON.stringify(PUBLISHED_CAPACITY)): () => void {
  const prior = process.env.MSTAR_RUN_CAPACITY;
  if (value === undefined) delete process.env.MSTAR_RUN_CAPACITY;
  else process.env.MSTAR_RUN_CAPACITY = value;
  return () => {
    if (prior === undefined) delete process.env.MSTAR_RUN_CAPACITY;
    else process.env.MSTAR_RUN_CAPACITY = prior;
  };
}

describe("process command family", () => {
  test("engine refusal mapper preserves the engine message and adds help routing", () => {
    const error = Object.assign(new Error("engine refused process operation"), { code: "execution.consumer-not-ready" });
    const result = failure("worktree.cleanup", error);
    expect(result.status).toBe("refused");
    expect(result.message.split("\n", 1)[0]).toBe("engine refused process operation");
    expect(result.details).toHaveProperty("helpRoute");
  });
  test("registers the three process identities once", () => {
    const ids = getCommandDefinitions().map(({ id }) => id);
    expect(ids.filter((id) => ["sdd.exec", "worktree.cleanup"].includes(id))).toEqual([
      "sdd.exec", "worktree.cleanup",
    ]);
    expect(definition("worktree.cleanup").cli.path).toEqual(["worktree", "cleanup"]);
  });
  test("process descriptors expose argv and scoped cleanup inputs", () => {
    expect(definition("sdd.exec").payloads?.argv?.schema.safeParse(["node", "-e", "0"]).success).toBe(true);
    expect(definition("sdd.exec").payloads?.argv?.schema.safeParse("node -e 0").success).toBe(false);
    expect(definition("worktree.cleanup").payloads?.worktree?.schema.safeParse(["/tmp/owned"]).success).toBe(true);
    expect(definition("worktree.cleanup").payloads?.worktree?.schema.safeParse("/tmp/owned").success).toBe(false);
  });


  test("spawn returns actual child output and exact exit status without a shell", async () => {
    const result = await spawnProcess({ argv: [process.execPath, "-e", "process.stdout.write(process.argv[1]); process.stderr.write('err'); process.exit(124)", "literal;value"], cwd: process.cwd(), env: {}, signal: new AbortController().signal });
    expect(result).toMatchObject({ stdout: "literal;value", stderr: "err", exitCode: 124, signal: null });
  });
  test("survives a child that exits before draining the piped stdin payload", async () => {
    // Issue #441: a child that exits first closes the pipe read end, so the
    // buffered stdin write raises EPIPE; unhandled it killed the caller.
    const result = await spawnProcess({
      argv: [process.execPath, "-e", "process.exit(0)"],
      cwd: process.cwd(),
      env: {},
      stdin: "x".repeat(1024 * 1024),
      signal: new AbortController().signal,
    });
    expect(result).toMatchObject({ exitCode: 0, signal: null });
  });

  test("operator child inherits the caller stdin descriptor when no payload is supplied", async () => {
    const parent = fstatSync(0);
    const result = await spawnProcess({
      argv: [process.execPath, "-e", "const s=require('node:fs').fstatSync(0);process.stdout.write(JSON.stringify({dev:s.dev,ino:s.ino,mode:s.mode}))"],
      cwd: process.cwd(),
      env: {},
      signal: new AbortController().signal,
    });
    expect(JSON.parse(result.stdout)).toEqual({ dev: parent.dev, ino: parent.ino, mode: parent.mode });
  });

  test("abort terminates and drains an admitted child", async () => {
    const controller = new AbortController();
    const pending = spawnProcess({ argv: [process.execPath, "-e", "setInterval(() => {}, 1000)"], cwd: process.cwd(), env: {}, signal: controller.signal });
    // Exercise cancellation against a real OS child; fake timers cannot prove the process was reaped.
    setTimeout(() => controller.abort(), 30);
    const result = await pending;
    expect(result.exitCode).not.toBe(0);
  });

  test("sdd exec refuses an invalid execution context before spawning", async () => {
    const ctx = context();
    const controlRoot = path.join(ctx.cwd, ".mstar");
    mkdirSync(path.join(controlRoot, "plans"), { recursive: true });
    const planFile = path.join(controlRoot, "plans", "wrong-context.md");
    writeFileSync(planFile, "# Plan\n");
    const contextPath = path.join(ctx.cwd, "context.json");
    writeFileSync(contextPath, JSON.stringify({ planId: "wrong-context", controlHarnessRoot: controlRoot, featureCwd: ctx.cwd, workingBranch: "feature/wrong-context", planFile, sddDir: path.join(controlRoot, "sdd", "wrong-context") }));
    const result = await definition("sdd.exec").execute({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, ctx);
    expect(result.status).toBe("error");
  });

  test("sdd exec preserves an unknown effect outcome as an error", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const restore = inheritLeadOrigin();
    try {
      control.effects.spawn = async () => ({ exitCode: null, signal: null, stdout: "partial", stderr: "status unavailable" });
      const result = await definition("sdd.exec").execute(
        { context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      expect(result).toMatchObject({
        status: "error",
        code: "sdd.exec.child-exit",
        exitCode: 1,
        details: { stdout: "partial", stderr: "status unavailable", signal: null },
      });
    } finally {
      restore();
    }
  });

  test("sdd exec launches under the inherited lead origin, shares it, and refuses when none is inherited", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const environments: Record<string, string>[] = [];
    control.effects.spawn = async (request) => {
      environments.push({ ...request.env });
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const launch = () => definition("sdd.exec").execute({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
    const restore = inheritLeadOrigin();
    try {
      expect(await launch()).toMatchObject({ data: { run: { context: LEAD_RUN_ORIGIN } } });
      expect(await launch()).toMatchObject({ data: { run: { context: LEAD_RUN_ORIGIN } } });
      expect(environments.map((env) => JSON.parse(env.MSTAR_RUN_ORIGIN!))).toEqual([LEAD_RUN_ORIGIN, LEAD_RUN_ORIGIN]);
      expect(existsSync(`${contextPath}.run-origin.json`)).toBe(false);

      delete process.env.MSTAR_RUN_ORIGIN;
      const refused = await launch();
      expect(environments).toHaveLength(2);
      expect(refused).toMatchObject({
        status: "refused",
        code: "sdd.exec.run-origin-missing",
        exitCode: 1,
      });
      expect(refused.message).toContain("MSTAR_RUN_ORIGIN");
      const recovery = refused.details?.recovery;
      expect(recovery).toContain("Publish a run origin in the launcher environment");
      expect(recovery).toContain("mstar session origin --shell");
      expect(recovery).toContain("rerun the SDD launch");

      process.env.MSTAR_RUN_ORIGIN = JSON.stringify(LEAD_RUN_ORIGIN);
      expect(await launch()).toMatchObject({ status: "ok" });
    } finally {
      restore();
    }
  });

  test("a cancelled invocation whose child handles it and exits 0 is interrupted, not ok", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const controller = new AbortController();
    const restore = inheritLeadOrigin();
    try {
      control.effects.spawn = async () => {
        controller.abort();
        return { exitCode: 0, signal: null, stdout: "clean", stderr: "" };
      };
      const result = await definition("sdd.exec").execute(
        { context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd, signal: controller.signal },
      );
      expect(result).toMatchObject({
        status: "error",
        code: "command.cancelled",
        exitCode: 1,
        details: {
          signal: null,
          exitCode: 0,
          run: {
            outcome: {
              status: "interrupted",
              observations: [{ kind: "interrupted", observed: "the caller cancelled the invocation; the child exited with status 0" }],
            },
          },
        },
      });
    } finally {
      restore();
    }
  });

  test("sdd exec refuses a corrupted inherited origin instead of minting a second one", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    let spawned = false;
    control.effects.spawn = async () => {
      spawned = true;
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const restore = inheritLeadOrigin("{ not json");
    try {
      const result = await definition("sdd.exec").execute({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(spawned).toBe(false);
      const recovery = result.details?.recovery;
      expect(result).toMatchObject({
        status: "refused",
        code: "sdd.exec.run-origin-invalid",
        exitCode: 1,
        details: { recovery: expect.stringContaining("unset MSTAR_RUN_ORIGIN") },
      });
      expect(recovery).toContain("mstar session origin --shell");
      expect(recovery).toContain("restart the standalone launcher");
      expect(recovery).toContain("new run");
      expect(recovery).toContain("elapsed time");
    } finally {
      restore();
    }
  });

  test("sdd exec reports the published capacity and keeps an absent measurement unsupported", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    control.effects.spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
    const launch = () => definition("sdd.exec").execute({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
    const restoreOrigin = inheritLeadOrigin();
    const restoreCapacity = inheritLeadCapacity();
    try {
      expect(await launch()).toMatchObject({
        status: "ok",
        data: { run: { context: { capacity: { supported: true, ...PUBLISHED_CAPACITY } } } },
      });
      delete process.env.MSTAR_RUN_CAPACITY;
      expect(await launch()).toMatchObject({
        status: "ok",
        data: { run: { context: { capacity: { supported: false, reason: "this host exposes no remaining-capacity measurement for the run" } } } },
      });
    } finally {
      restoreCapacity();
      restoreOrigin();
    }
  });

  test("sdd exec caps a run when the published capacity is at or below zero", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    control.effects.spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
    const launch = () => definition("sdd.exec").execute({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
    const restoreOrigin = inheritLeadOrigin();
    try {
      for (const remaining of [0, -5]) {
        const restoreCapacity = inheritLeadCapacity(JSON.stringify({ ...PUBLISHED_CAPACITY, remaining }));
        try {
          expect(await launch()).toMatchObject({
            status: "ok",
            data: {
              run: {
                context: { capacity: { supported: true, remaining } },
                outcome: { status: "capped", limits: [{ id: "host-context-window", observed: expect.stringContaining(`${remaining} tokens remaining`) }] },
              },
            },
          });
        } finally {
          restoreCapacity();
        }
      }
    } finally {
      restoreOrigin();
    }
  });

  test("sdd exec refuses an invalid published capacity before any checkpoint or spawn", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const planFile = path.join(control.cwd, ".mstar", "plans", "smoke.md");
    const checkpointFile = path.join(control.cwd, ".mstar", "sdd", "smoke", "resume-checkpoint.json");
    writeFileSync(planFile, "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n");
    let spawned = 0;
    control.effects.spawn = async () => {
      spawned += 1;
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const invalidValues = [
      JSON.stringify({ ...PUBLISHED_CAPACITY, limitId: "made-up" }),
      JSON.stringify({ ...PUBLISHED_CAPACITY, limitId: "pr-review-tier-caps" }),
      JSON.stringify({ ...PUBLISHED_CAPACITY, remaining: "many" }),
      '{"limitId":"host-context-window","remaining":1e400,"unit":"tokens","measurementSource":"test host"}',
      JSON.stringify({ ...PUBLISHED_CAPACITY, measurementSource: " " }),
      JSON.stringify({ ...PUBLISHED_CAPACITY, unit: "minutes" }),
      "{ not json",
    ];
    const recovery = "Replace MSTAR_RUN_CAPACITY in the launcher's environment with the JSON {limitId, remaining, unit, measurementSource} the host published, or unset it to execute without a measured capacity (the command then reports capacity unsupported). Then rerun mstar sdd exec --context <absolute-json> -- <executable> [args].";
    const restoreOrigin = inheritLeadOrigin();
    try {
      for (const [index, value] of invalidValues.entries()) {
        const restoreCapacity = inheritLeadCapacity(value);
        try {
          const result = await definition("sdd.exec").execute(
            { context: contextPath, task: "1", operation: `op-capacity-${index + 1}`, argv: [process.execPath, "-e", "process.exit(0)"] },
            { ...control, cwd: featureCwd },
          );
          expect(spawned).toBe(0);
          expect(existsSync(checkpointFile)).toBe(false);
          expect(result).toMatchObject({
            status: "refused",
            code: "sdd.exec.run-capacity-invalid",
            exitCode: 1,
            details: { recovery },
          });
          expect(result.message).toContain("run outcome: MSTAR_RUN_CAPACITY");
        } finally {
          restoreCapacity();
        }
      }
    } finally {
      restoreOrigin();
    }
  });

  test("sdd exec classifies an explicit supervisor timeout and keeps a signal an interruption", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const launch = () => definition("sdd.exec").execute({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
    const prior = process.env.MSTAR_RUN_ORIGIN;
    process.env.MSTAR_RUN_ORIGIN = JSON.stringify({ runId: "run-stop-facts", startedAt: "2026-12-10T00:00:00.000Z" });
    try {
      const timedOutFact = { observed: "the wall clock ended the child after 600000 ms" };
      control.effects.spawn = async () => ({ exitCode: 137, signal: "SIGKILL", stdout: "", stderr: "", timeout: timedOutFact });
      expect(await launch()).toMatchObject({
        status: "error",
        exitCode: 137,
        details: {
          signal: "SIGKILL",
          run: {
            supervision: { supported: true, timeout: timedOutFact },
            outcome: { status: "timed_out", limits: [{ id: "host-process-timeout", observed: timedOutFact.observed }] },
          },
        },
      });

      control.effects.spawn = async () => ({ exitCode: 139, signal: "SIGSEGV", stdout: "", stderr: "" });
      expect(await launch()).toMatchObject({
        status: "error",
        exitCode: 139,
        details: {
          signal: "SIGSEGV",
          run: {
            outcome: { status: "interrupted", limits: [], observations: [{ kind: "interrupted", observed: "SIGSEGV terminated the child" }] },
            supervision: { supported: false, reason: expect.stringContaining("never as a timeout") },
          },
        },
      });
    } finally {
      if (prior === undefined) delete process.env.MSTAR_RUN_ORIGIN;
      else process.env.MSTAR_RUN_ORIGIN = prior;
    }
  });

  test("sdd exec records the paired attempt before spawning and settles it after", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const planFile = path.join(control.cwd, ".mstar", "plans", "smoke.md");
    const checkpointFile = path.join(control.cwd, ".mstar", "sdd", "smoke", "resume-checkpoint.json");
    writeFileSync(planFile, "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n");
    const restore = inheritLeadOrigin();
    try {
      let observed: unknown;
      control.effects.spawn = async () => {
        observed = JSON.parse(readFileSync(checkpointFile, "utf8")).operation;
        return { exitCode: 0, signal: null, stdout: "", stderr: "" };
      };
      const result = await definition("sdd.exec").execute(
        { context: contextPath, task: "1", operation: "op-exec-1", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      // see skills/mstar-sdd/references/file-handoffs.md (Bound child launch) - the attempt exists before the child can write anything.
      expect(observed).toEqual({ id: "op-exec-1", task: 1, phase: "started" });
      expect(result).toMatchObject({ status: "ok", data: { run: { context: { resume: { supported: true, handle: "op-exec-1" } } } } });
      const stored = JSON.parse(readFileSync(checkpointFile, "utf8")) as { runId: string; operation: unknown };
      expect(stored.operation).toEqual({ id: "op-exec-1", task: 1, phase: "settled", outcome: "completed" });
      expect(stored.runId).toBe(LEAD_RUN_ORIGIN.runId);
    } finally {
      restore();
    }
  });

  test("sdd exec leaves a signal-terminated paired child started for reconciliation", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const planFile = path.join(control.cwd, ".mstar", "plans", "smoke.md");
    const checkpointFile = path.join(control.cwd, ".mstar", "sdd", "smoke", "resume-checkpoint.json");
    writeFileSync(planFile, "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n");
    const restore = inheritLeadOrigin();
    try {
      control.effects.spawn = async () => ({ exitCode: 137, signal: "SIGKILL", stdout: "partial", stderr: "" });
      const result = await definition("sdd.exec").execute(
        { context: contextPath, task: "1", operation: "op-exec-signal", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      // see skills/mstar-sdd/references/file-handoffs.md (Bound child launch) - only a normal exit settles itself; a signalled child's effects are unverified.
      expect(result).toMatchObject({
        status: "error",
        code: "sdd.exec.child-exit",
        exitCode: 137,
        details: { signal: "SIGKILL", run: { outcome: { status: "interrupted" }, context: { resume: { supported: true, handle: "op-exec-signal" } } } },
      });
      const stored = JSON.parse(readFileSync(checkpointFile, "utf8")) as { operation: unknown };
      expect(stored.operation).toEqual({ id: "op-exec-signal", task: 1, phase: "started" });
    } finally {
      restore();
    }
  });

  test("sdd exec rolls back a failed spawn so a new operation can start", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const planFile = path.join(control.cwd, ".mstar", "plans", "smoke.md");
    const checkpointFile = path.join(control.cwd, ".mstar", "sdd", "smoke", "resume-checkpoint.json");
    writeFileSync(planFile, "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n");
    const restore = inheritLeadOrigin();
    try {
      control.effects.spawn = async () => {
        throw Object.assign(new Error("executable not found in $PATH: missing-child"), { code: "process.not-found", exitCode: 127 });
      };
      const failed = await definition("sdd.exec").execute(
        { context: contextPath, task: "1", operation: "op-spawn-failed", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      expect(failed.exitCode).toBe(127);
      // see skills/mstar-sdd/references/file-handoffs.md (Bound child launch) - no child existed, so the attempt is rolled back and its origin preserved.
      const afterFailure = JSON.parse(readFileSync(checkpointFile, "utf8")) as { runId: string; startedAt: string; operation: unknown };
      expect(afterFailure.operation).toBeNull();
      expect([afterFailure.runId, afterFailure.startedAt]).toEqual([LEAD_RUN_ORIGIN.runId, LEAD_RUN_ORIGIN.startedAt]);

      control.effects.spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
      const retried = await definition("sdd.exec").execute(
        { context: contextPath, task: "1", operation: "op-spawn-retry", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      expect(retried).toMatchObject({ status: "ok" });
      expect(JSON.parse(readFileSync(checkpointFile, "utf8")).operation).toEqual({ id: "op-spawn-retry", task: 1, phase: "settled", outcome: "completed" });
    } finally {
      restore();
    }
  });

  test("sdd exec projects no-review units under the declared policy", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const planFile = path.join(control.cwd, ".mstar", "plans", "smoke.md");
    const sddDir = path.join(control.cwd, ".mstar", "sdd", "smoke");
    const checkpointFile = path.join(sddDir, "resume-checkpoint.json");
    writeFileSync(planFile, "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n\n## Task 2: unit\n");
    mkdirSync(sddDir, { recursive: true });
    writeFileSync(path.join(sddDir, "progress.md"), "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none)\n");
    const restore = inheritLeadOrigin();
    try {
      control.effects.spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
      const result = await definition("sdd.exec").execute(
        { context: contextPath, task: "2", operation: "op-exec-none", taskReview: "none", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      expect(result).toMatchObject({ status: "ok" });
      const stored = JSON.parse(readFileSync(checkpointFile, "utf8")) as { units: { task: number }[]; unfinished: number[]; operation: unknown };
      expect(stored.units.map((unit) => unit.task)).toEqual([1]);
      expect(stored.unfinished).toEqual([2]);
      expect(stored.operation).toEqual({ id: "op-exec-none", task: 2, phase: "settled", outcome: "completed" });
    } finally {
      restore();
    }
  });

  test("sdd exec keeps resume.ledger-unreadable and names the ledger to restore", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const planFile = path.join(control.cwd, ".mstar", "plans", "smoke.md");
    const sddDir = path.join(control.cwd, ".mstar", "sdd", "smoke");
    writeFileSync(planFile, "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n");
    mkdirSync(path.join(sddDir, "progress.md"), { recursive: true });
    let spawned = false;
    control.effects.spawn = async () => {
      spawned = true;
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const restore = inheritLeadOrigin();
    try {
      const result = await definition("sdd.exec").execute(
        { context: contextPath, task: "1", operation: "op-exec-ledger", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      // see packages/engine/src/domains/workflow/sdd.ts (ProgressLedgerReadError) - the refusal keeps its own code and the repair the operator can perform.
      expect(spawned).toBe(false);
      expect(result).toMatchObject({ status: "refused", code: "resume.ledger-unreadable", exitCode: 1 });
      expect(result.details?.recovery).toContain("Restore read access to the progress.md");
      expect(result.details?.recovery).toContain("chmod 600 <progress>");
      expect(result.details?.recovery).toContain("saved checkpoint is preserved");
    } finally {
      restore();
    }
  });

  test("sdd exec refuses a second in-flight attempt before spawning", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const planFile = path.join(control.cwd, ".mstar", "plans", "smoke.md");
    const checkpointFile = path.join(control.cwd, ".mstar", "sdd", "smoke", "resume-checkpoint.json");
    writeFileSync(planFile, "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n");
    mkdirSync(path.dirname(checkpointFile), { recursive: true });
    writeFileSync(checkpointFile, JSON.stringify({
      version: 1, planId: "smoke", runId: LEAD_RUN_ORIGIN.runId, startedAt: LEAD_RUN_ORIGIN.startedAt,
      position: 1, units: [], unfinished: [1], evidence: [], operation: { id: "op-live", task: 1, phase: "started" },
    }));
    let spawned = false;
    control.effects.spawn = async () => {
      spawned = true;
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const restore = inheritLeadOrigin();
    try {
      const result = await definition("sdd.exec").execute(
        { context: contextPath, task: "1", operation: "op-exec-2", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      expect(spawned).toBe(false);
      expect(result).toMatchObject({ status: "refused", code: "resume.ambiguous-operation", exitCode: 1 });
      expect(result.message).toContain("one plan records one in-flight unit at a time");
      expect(result.details?.recovery).toContain("Settle the in-flight unit's recorded operation");
      expect(result.details?.recovery).toContain("mstar sdd checkpoint --context <context> --phase settled --task <task> --operation <operation-id> --outcome capped");
    } finally {
      restore();
    }
  });

  test("sdd exec reports resume unsupported when the launch pairs no attempt", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    control.effects.spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
    const restore = inheritLeadOrigin();
    try {
      const result = await definition("sdd.exec").execute({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(result).toMatchObject({
        status: "ok",
        data: { run: { context: { resume: { supported: false, reason: expect.stringContaining("--task") } } } },
      });
    } finally {
      restore();
    }
  });

  test("sdd exec names an unmeasurable run clock and keeps the child's own result", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    control.effects.spawn = async () => ({ exitCode: 3, signal: null, stdout: "child-out", stderr: "child-err" });
    // see packages/engine/src/domains/workflow/run-outcome.ts (createRunResourceContext) - an origin ahead of the host clock cannot measure elapsed time.
    const restore = inheritLeadOrigin(JSON.stringify({ runId: "run-future", startedAt: "2099-01-01T00:00:00.000Z" }));
    try {
      const result = await definition("sdd.exec").execute({ context: contextPath, argv: [process.execPath, "-e", "process.exit(3)"] }, { ...control, cwd: featureCwd });
      expect(result).toMatchObject({
        status: "refused",
        code: "sdd.exec.run-clock-invalid",
        exitCode: 1,
        details: { stdout: "child-out", stderr: "child-err", signal: null, exitCode: 3 },
      });
      expect(result.message).toContain("behind the shared run origin");
    } finally {
      restore();
    }
  });

  test("sdd exec publishes an undeclared task as the usage refusal its sibling verbs publish", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    writeFileSync(path.join(control.cwd, ".mstar", "plans", "smoke.md"), "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n\n## Task 2: unit\n");
    let spawned = false;
    control.effects.spawn = async () => {
      spawned = true;
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const restore = inheritLeadOrigin();
    try {
      const result = await definition("sdd.exec").execute(
        { context: contextPath, task: "5", operation: "op-exec-unknown", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      expect(spawned).toBe(false);
      expect(result).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
      expect(result.message).toContain("declared tasks (1, 2)");
      expect(result.details?.recovery).toContain("mstar sdd exec --context <path> --task <declared-task> --operation <operation-id>");
    } finally {
      restore();
    }
  });

  test("the same resume refusal carries one status, code and exit through sdd exec and sdd checkpoint", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    writeFileSync(path.join(control.cwd, ".mstar", "plans", "smoke.md"), "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n\n## Task 2: unit\n");
    const checkpoint = getSddCommandDefinitions().find((candidate) => candidate.id === "sdd.checkpoint");
    if (checkpoint === undefined) throw new Error("missing sdd.checkpoint");
    const invocation = { ...control, cwd: featureCwd };
    control.effects.spawn = async () => {
      throw new Error("an undeclared task must refuse before any child starts");
    };
    const restore = inheritLeadOrigin();
    try {
      const exec = await definition("sdd.exec").execute({ context: contextPath, task: "5", operation: "op-parity", argv: [process.execPath, "-e", "process.exit(0)"] }, invocation);
      const sibling = await checkpoint.execute({ context: contextPath, phase: "started", task: "5" }, invocation);
      expect([exec.status, exec.code, exec.exitCode]).toEqual([sibling.status, sibling.code, sibling.exitCode]);
      expect([exec.status, exec.code, exec.exitCode]).toEqual(["usage", "usage", 2]);
    } finally {
      restore();
    }
  });

  test("sdd exec names the Task headings a plan must declare for a unit boundary", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const restore = inheritLeadOrigin();
    try {
      const result = await definition("sdd.exec").execute(
        { context: contextPath, task: "1", operation: "op-exec-headings", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      expect(result).toMatchObject({ status: "refused", code: "resume.plan-unsupported", exitCode: 1 });
      expect(result.details?.recovery).toContain("Task headings");
    } finally {
      restore();
    }
  });

  test("sdd exec names the owning plan for a checkpoint that records another one", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const checkpointFile = path.join(control.cwd, ".mstar", "sdd", "smoke", "resume-checkpoint.json");
    writeFileSync(path.join(control.cwd, ".mstar", "plans", "smoke.md"), "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n");
    mkdirSync(path.dirname(checkpointFile), { recursive: true });
    writeFileSync(checkpointFile, JSON.stringify({
      version: 1, planId: "another-plan", runId: LEAD_RUN_ORIGIN.runId, startedAt: LEAD_RUN_ORIGIN.startedAt,
      position: 1, units: [], unfinished: [1], evidence: [], operation: null,
    }));
    const restore = inheritLeadOrigin();
    try {
      const result = await definition("sdd.exec").execute(
        { context: contextPath, task: "1", operation: "op-exec-foreign", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      expect(result).toMatchObject({ status: "refused", code: "resume.plan-mismatch", exitCode: 1 });
      expect(result.details?.recovery).toContain("mstar sdd resume --context <path-of-the-recorded-plan>");
      expect(result.details?.recovery).not.toContain("--reset");
    } finally {
      restore();
    }
  });

  test("sdd exec rebuilds an unreadable checkpoint through the reconciled reset", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const checkpointFile = path.join(control.cwd, ".mstar", "sdd", "smoke", "resume-checkpoint.json");
    writeFileSync(path.join(control.cwd, ".mstar", "plans", "smoke.md"), "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n");
    mkdirSync(path.dirname(checkpointFile), { recursive: true });
    writeFileSync(checkpointFile, "{ not json\n");
    let spawned = false;
    control.effects.spawn = async () => {
      spawned = true;
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const restore = inheritLeadOrigin();
    try {
      const result = await definition("sdd.exec").execute(
        { context: contextPath, task: "1", operation: "op-exec-corrupt", argv: [process.execPath, "-e", "process.exit(0)"] },
        { ...control, cwd: featureCwd },
      );
      expect(spawned).toBe(false);
      expect(result).toMatchObject({ status: "refused", code: "resume.corrupt", exitCode: 1 });
      expect(result.details?.recovery).toContain("mstar sdd resume --context <path> --reset --reconciled");
    } finally {
      restore();
    }
  });

  test("cleanup defaults to a guarded read-only dry-run", async () => {
    const { ctx, worktree } = await cleanupFixture();
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar") }, ctx);
    expect(result).toMatchObject({ status: "ok", data: { workflow: "wf-smoke", dryRun: true } });
    expect(existsSync(worktree)).toBe(true);
  });

  test("owned cleanup removes only its guarded merged worktree and preserves foreign ownership", async () => {
    const { ctx, worktree, branch } = await cleanupFixture();
    const foreignWorktree = path.join(ctx.cwd, "worktrees", "foreign");
    mkdirSync(path.dirname(foreignWorktree), { recursive: true });
    git(["worktree", "add", "-q", "-b", "foreign/unclaimed", foreignWorktree], ctx.cwd);
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status).toBe("ok");
    expect(existsSync(worktree)).toBe(false);
    expect(() => git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toThrow();
    expect(existsSync(foreignWorktree)).toBe(true);
    expect(git(["show-ref", "--verify", "refs/heads/foreign/unclaimed"], ctx.cwd)).toBeTruthy();
    const refusal = cleanupRows(result.data).find((row) => row.verdict === "refuse");
    expect(refusal).toBeDefined();
    // A branch decision's repair names the checkout that holds it, not the branch
    // name, so the note must carry the concrete repository root and no placeholder.
    // see packages/commands/src/refusal-recovery.ts (cleanup.git-checkout-detach)
    const notes = cleanupNotes(result.data);
    expect(notes.join(" || ")).toContain(`git -C ${realpathSync(ctx.cwd)}`);
    expect(notes.join(" || ")).not.toContain("<repo-root>");
  });
  test("cleanup apply preserves branch/worktree without merged evidence", async () => {
    const { ctx, worktree, branch } = await cleanupFixture(false);
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status).toBe("ok");
    expect(existsSync(worktree)).toBe(false);
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();
    expect((result.data as { decisions: { reason: string }[] }).decisions.some(({ reason }) => reason === "cleanup.refuse.unmerged")).toBe(true);
    const unmergedNote = renderRecovery("cleanup.refuse.unmerged", {
      workflow_id: "wf-smoke", selected_workflow: "wf-smoke", status: "running", branch, path: path.join(ctx.cwd, "worktrees", "done"),
      repo_root: realpathSync(ctx.cwd), harness: path.join(ctx.cwd, ".mstar"),
    });
    expect(cleanupNotes(result.data), cleanupNotes(result.data).join(" || ")).toContain(unmergedNote);
    expect(unmergedNote!.split("mstar worktree cleanup").length - 1).toBe(1);
  });

  test("cleanup apply removes a local branch carrying exact squash-merged PR proof", async () => {
    const { ctx, worktree, branch } = await cleanupFixture(true, { squash: true, origin: true });
    const tip = git(["rev-parse", branch], ctx.cwd);
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh" && request.argv[1] === "pr" && request.argv[2] === "list") {
        const state = request.argv[request.argv.indexOf("--state") + 1];
        const rows = state === "merged"
          ? [{ headRefName: branch, headRefOid: tip, baseRefName: "main", mergedAt: "2026-12-01T00:00:00Z" }]
          : [];
        return { exitCode: 0, signal: null, stdout: JSON.stringify(rows), stderr: "" };
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    expect(existsSync(worktree)).toBe(false);
    expect(() => git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toThrow();
  });

  test("cleanup apply retains a local branch when merged PR proof names a moved tip", async () => {
    const { ctx, worktree, branch } = await cleanupFixture(true, { squash: true, origin: true });
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh" && request.argv[1] === "pr" && request.argv[2] === "list") {
        const state = request.argv[request.argv.indexOf("--state") + 1];
        const rows = state === "merged"
          ? [{ headRefName: branch, headRefOid: "f".repeat(40), baseRefName: "main", mergedAt: "2026-12-01T00:00:00Z" }]
          : [];
        return { exitCode: 0, signal: null, stdout: JSON.stringify(rows), stderr: "" };
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    expect(existsSync(worktree)).toBe(false);
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();
    expect(cleanupRows(result.data)).toContainEqual(expect.objectContaining({ kind: "local-branch", ref: branch, verdict: "refuse", reason: "cleanup.refuse.unmerged" }));
  });

  test("cleanup apply refuses a squash branch checked out after the final cleanup plan", async () => {
    const { ctx, branch } = await cleanupFixture(true, { squash: true, origin: true });
    const tip = git(["rev-parse", branch], ctx.cwd);
    const race = path.join(ctx.cwd, "worktrees", "race");
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh" && request.argv[1] === "pr" && request.argv[2] === "list") {
        const state = request.argv[request.argv.indexOf("--state") + 1];
        const rows = state === "merged"
          ? [{ headRefName: branch, headRefOid: tip, baseRefName: "main", mergedAt: "2026-12-01T00:00:00Z" }]
          : [];
        return { exitCode: 0, signal: null, stdout: JSON.stringify(rows), stderr: "" };
      }
      if (request.argv[0] === "git" && request.argv[1] === "branch" && request.argv[2] === "-d" && request.argv[3] === branch) {
        mkdirSync(path.dirname(race), { recursive: true });
        git(["worktree", "add", "-q", race, branch], ctx.cwd);
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "worktree.cleanup.refused" });
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();
    expect(existsSync(race)).toBe(true);
  });

  test("a missing gh fails the probe closed on layer refs only; unrelated candidates still clean up", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a
    // probe that cannot START (gh not in $PATH → spawn ENOENT) is unverified,
    // not fatal: the layer refs refuse and every other candidate proceeds on
    // its own evidence instead of the whole command aborting.
    const { ctx, worktree, branch } = await cleanupFixture(true, { origin: true, layer: true });
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh") throw Object.assign(new Error("executable not found in $PATH: gh"), { code: "process.not-found", exitCode: 127, executable: "gh" });
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    const rows = (result.data as { decisions: { verdict: string; kind: string; ref: string; reason: string }[] }).decisions
      .map((row) => `${row.verdict} | ${row.kind} | ${row.ref} | ${row.reason}`)
      .join("\n");
    expect(rows).toContain("refuse | local-branch | iteration-stack/wf-smoke/s01 | cleanup.refuse.open-pr-base");
    expect(rows).toContain("remove | local-branch | feature/done | cleanup.remove.merged");
    const openPrNote = renderRecovery("cleanup.refuse.open-pr-base", {
      workflow_id: "wf-smoke", selected_workflow: "wf-smoke", status: "running", branch: "iteration-stack/wf-smoke/s01", harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd),
    });
    expect(cleanupNotes(result.data), cleanupNotes(result.data).join(" || ")).toContain(openPrNote);
    expect(openPrNote!.split("mstar worktree cleanup").length - 1).toBe(1);
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
    // launch failure is reported, not hidden behind the refusal code: the
    // note names the missing tool and the recovery.
    const probeNotes = (result.data as { probeNotes?: unknown }).probeNotes;
    expect(Array.isArray(probeNotes) && probeNotes.some((note) => typeof note === "string" && note.includes("`gh` was not found on PATH") && note.includes("rerun"))).toBe(true);
    expect(existsSync(worktree)).toBe(false);
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the unrelated merged candidate is gone; only the refused layer ref survives.
    expect(() => git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toThrow();
    expect(git(["show-ref", "--verify", "refs/heads/iteration-stack/wf-smoke/s01"], ctx.cwd)).toBeTruthy();
  });

  test("a missing gh in a late pass with no layer refs reports an unverified probe, not a refusal", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
    // deferred delivery worktree is removed after the branch waves, so the
    // post-removal re-plan keeps the probe live while its probed-ref set is
    // empty; an unverified probe there holds nothing back, so the note must
    // not claim a layer-ref refusal that never happened.
    const { ctx } = await cleanupFixture(true, { origin: true, layer: true, delivery: true });
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh") {
        let layerGone = false;
        try { git(["show-ref", "--verify", "refs/heads/iteration-stack/wf-smoke/s01"], ctx.cwd); } catch { layerGone = true; }
        if (layerGone) throw Object.assign(new Error("executable not found in $PATH: gh"), { code: "process.not-found", exitCode: 127, executable: "gh" });
        return { exitCode: 0, signal: null, stdout: "[]", stderr: "" };
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status, JSON.stringify(result.data)).toBe("ok");
    const rows = (result.data as { decisions: { reason: string }[] }).decisions;
    expect(rows.some((row) => row.reason === "cleanup.refuse.open-pr-base")).toBe(false);
    const probeNotes = (result.data as { probeNotes?: unknown }).probeNotes;
    expect(Array.isArray(probeNotes)).toBe(true);
    const notes = (probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    expect(notes.some((note) => note.includes("refused"))).toBe(false);
    expect(notes.join(" || ")).toContain("`gh` was not found on PATH");
    expect(existsSync(path.join(ctx.cwd, "worktrees", "delivery"))).toBe(false);
  });

  test("cleanup deletes an iteration plan branch from the recorded delivery checkout", async () => {
    const { ctx, worktree, delivery, layer } = await iterationCleanupFixture();
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    expect(existsSync(worktree)).toBe(false);
    expect(() => git(["cat-file", "-e", "main:done.txt"], ctx.cwd)).toThrow();
    expect(() => git(["show-ref", "--verify", "refs/heads/feature/done"], ctx.cwd)).toThrow();
    expect(git(["show-ref", "--verify", `refs/heads/${layer}`], ctx.cwd)).toBeTruthy();
    expect(existsSync(delivery)).toBe(false);
  });

  test("cleanup retains a detached delivery checkout whose commit no ref contains", async () => {
    const { ctx, delivery } = await iterationCleanupFixture({ unreferenced: true });
    const deliveryRef = realpathSync(delivery);
    const harness = path.join(ctx.cwd, ".mstar");
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: deliveryRef, verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" }));
    const dryNotes = ((dry.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    const unreferencedNote = renderRecovery("cleanup.refuse.unreferenced-commit", {
      workflow_id: "wf-smoke", selected_workflow: "wf-smoke", status: "running", path: deliveryRef,
      harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd), branch: "<branch-name>", commit: git(["rev-parse", "HEAD"], delivery),
    });
    expect(dryNotes, dryNotes.join(" || ")).toContain(unreferencedNote);
    expect(unreferencedNote!.split("mstar worktree cleanup").length - 1).toBe(1);
    expect(existsSync(delivery)).toBe(true);

    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(existsSync(delivery)).toBe(true);
    const appliedRows = (applied.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(appliedRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: deliveryRef, verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" }));
    const appliedNotes = ((applied.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    expect(appliedNotes.some((note) => note.includes("no surviving ref contains"))).toBe(true);
  });

  test("detached recovery commands survive a checkout and repository path containing spaces", async () => {
    // see packages/commands/src/families/process.ts (cleanupWorktrees detached-tip proof) — each recovery is an operator
    // command, so a spaced checkout or repository path must still arrive as one shell argument in the intended repository.
    const base = mkdtempSync(path.join(os.tmpdir(), "process family-"));
    roots.push(base);
    const repo = path.join(base, "repo with space");
    mkdirSync(repo, { recursive: true });
    const { ctx, delivery } = await iterationCleanupFixture({ unreferenced: true, root: repo });
    const repoRoot = realpathSync(repo);
    const deliveryPath = realpathSync(delivery);
    const harness = path.join(repo, ".mstar");
    const tip = git(["rev-parse", "HEAD"], delivery);

    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const publish = /\(git -C [^)]*\)/.exec(cleanupNotes(dry.data).find((note) => note.includes("no surviving ref contains")) ?? "")?.[0];
    expect(publish).toBe(`(git -C ${q(repoRoot)} branch <branch-name> ${tip})`);
    const branch = "keep/spaced-tip";
    execFileSync("sh", ["-c", publish!.slice(1, -1).replace("<branch-name>", branch)], { cwd: base, encoding: "utf8" });
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], repo)).toBe(`${tip} refs/heads/${branch}`);

    const spawn = ctx.effects.spawn;
    ctx.effects.spawn = async (request) => {
      // see packages/commands/src/families/process.ts (gitProbe) — a failed HEAD read leaves the fact empty, which is the
      // unreadable-HEAD recovery; only that probe fails, so the emitted verification still runs against the real checkout.
      if (request.argv[0] === "git" && request.argv[1] === "rev-parse" && request.argv[2] === "--verify" && request.argv[3] === "HEAD^{commit}" && realpathSync(request.cwd) === deliveryPath) {
        return { exitCode: 128, signal: null, stdout: "", stderr: "fatal: not a git repository" };
      }
      return spawn(request);
    };
    const unreadable = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness }, ctx);
    expect(unreadable.status, JSON.stringify(unreadable)).toBe("ok");
    const verify = /git -C '[^']*' rev-parse --verify HEAD/.exec(cleanupNotes(unreadable.data).find((note) => note.includes("HEAD could not be read")) ?? "")?.[0];
    expect(verify).toBe(`git -C ${q(deliveryPath)} rev-parse --verify HEAD`);
    expect(execFileSync("sh", ["-c", verify!], { cwd: base, encoding: "utf8" }).trim()).toBe(tip);
  });

  test("cleanup proves a detached delivery tip only after the branch waves its attached deferred checkout unlocks", async () => {
    const { ctx, repo, origin, attached, delivery, harness } = await orderingFixture();
    const invocation = { ...ctx, cwd: repo };
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-b", harness, allWorkflows: true, remote: true }, invocation);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(delivery), verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(delivery)).toBe(true);
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, invocation);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    expect(existsSync(attached)).toBe(false);
    expect(existsSync(delivery)).toBe(true);
    const rows = (result.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(rows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(delivery), verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" }));
    expect(() => git(["show-ref", "--verify", "refs/heads/feature/a"], repo)).toThrow();
    expect(() => git(["rev-parse", "--verify", "refs/remotes/origin/feature/a"], repo)).toThrow();
    expect(() => git(["-C", origin, "show-ref", "--verify", "refs/heads/feature/a"], repo)).toThrow();
  });

  test("cleanup retains an ordinary detached checkout whose commit no ref contains before the opening plan", async () => {
    const { ctx, worktree } = await cleanupFixture(true);
    let detachedTip = "";
    let detached = false;
    let plainLists = 0;
    ctx.effects.spawn = async (request) => {
      // see packages/commands/src/families/process.ts (cleanupWorktrees detached-tip proof) — the invocation's first read
      // sees the checkout attached on its merged branch; it is detached at a new unreferenced commit before the opening
      // plan reads it and stays that way, so only an ordinary-path reachability proof can retain it.
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "list") {
        plainLists += 1;
        if (plainLists === 2) {
          git(["checkout", "-q", "--detach"], worktree);
          git(["-c", "user.email=process@example.invalid", "-c", "user.name=Process Test", "commit", "-q", "--allow-empty", "-m", "unpublished"], worktree);
          detachedTip = git(["rev-parse", "HEAD"], worktree);
          detached = true;
        }
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(detached, `plain inventory reads: ${plainLists}`).toBe(true);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    expect(cleanupRows(result.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(worktree), verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" }));
    expect(cleanupNotes(result.data).some((note) => note.includes("no surviving ref contains"))).toBe(true);
    expect(existsSync(worktree)).toBe(true);
    expect(git(["rev-parse", "HEAD"], worktree)).toBe(detachedTip);
  });

  test("cleanup deletes a dependent branch from the checkout the branch wave finds on its evidence base", async () => {
    const { ctx, repo, attached, harness } = await orderingFixture({ dependentBranch: true });
    // see packages/commands/src/families/process.ts (deleteBranchRow) — the owned checkout starts on a side branch at the
    // evidence-base tip and switches onto the base before the opening plan reads it, so only that plan's inventory
    // identifies the checkout the dependent deletion needs.
    git(["worktree", "remove", attached], repo);
    git(["branch", "feature/side", "feature/a"], repo);
    git(["worktree", "add", "-q", attached, "feature/side"], repo);
    const attachedRef = realpathSync(attached);
    let switched = false;
    let plainLists = 0;
    let deletionCwd = "";
    let deletionSawCheckout = false;
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "list") {
        plainLists += 1;
        if (plainLists === 2) {
          git(["checkout", "-q", "feature/a"], attached);
          switched = true;
        }
      }
      if (request.argv[0] === "git" && request.argv[1] === "branch" && request.argv[2] === "-d" && request.argv[3] === "feature/dependent") {
        deletionCwd = realpathSync(request.cwd);
        deletionSawCheckout = existsSync(attached);
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(switched, `plain inventory reads: ${plainLists}`).toBe(true);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    expect(deletionCwd).toBe(attachedRef);
    expect(deletionSawCheckout).toBe(true);
    expect(() => git(["show-ref", "--verify", "refs/heads/feature/dependent"], repo)).toThrow();
  });

  test("cleanup refuses branch deletion from a clone replacing the recorded delivery checkout", async () => {
    const { ctx, delivery, layer, branch } = await iterationCleanupFixture();
    const repo = ctx.cwd;
    git(["worktree", "remove", delivery], repo);
    git(["clone", "-q", repo, delivery], ctx.cwd);
    git(["fetch", "-q", "origin", `refs/heads/${layer}`], delivery);
    const layerOid = git(["rev-parse", "FETCH_HEAD"], delivery);
    git(["checkout", "-q", "--detach", layerOid], delivery);
    git(["branch", branch], delivery);
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(repo, ".mstar"), apply: true }, ctx);
    expect(result.status, JSON.stringify(result)).toBe("refused");
    expect(result.message).toContain("linked worktree");
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], repo)).toBeTruthy();
    expect(git(["show-ref", "--verify", `refs/heads/${layer}`], repo)).toBeTruthy();
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], delivery)).toBeTruthy();
  });

  test("cleanup apply refusals bind the selected workflow and explicit harness with a shell-safe inline check", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "process family "));
    const { ctx, delivery } = await iterationCleanupFixture({ root });
    // see packages/commands/src/families/process.ts (deleteBranchRow) — attaching the recorded delivery checkout makes the detached merge-evidence probe refuse during apply.
    git(["checkout", "-q", "-b", "delivery-attached"], delivery);
    const harness = path.join(ctx.cwd, ".mstar");
    const explicit = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness, apply: true }, ctx);
    expect(explicit.status, JSON.stringify(explicit)).toBe("refused");
    expect(explicit.code).toBe("worktree.cleanup.refused");
    // see packages/commands/src/families/process.ts (deleteBranchRow) — the inline check keeps the spaced checkout as one shell word.
    expect(explicit.message).toContain(`inspect it with git -C '${delivery}' symbolic-ref HEAD`);
    expect(explicit.message).not.toContain(`git -C ${delivery} symbolic-ref HEAD`);
    const explicitRecovery = renderRecovery("worktree.cleanup.refused", { workflow_id: "wf-smoke", selected_workflow: "wf-smoke", harness });
    expect(explicit.details?.recovery).toBe(explicitRecovery);
    expect(String(explicit.details?.recovery)).toContain(`mstar worktree cleanup --workflow wf-smoke --harness '${harness}'`);
    expect(explicit.next).toEqual([["mstar", "worktree", "cleanup", "--workflow", "wf-smoke", "--harness", harness]]);
    expect(explicit.message).toContain("Recovery:");

    const omitted = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", apply: true }, ctx);
    expect(omitted.status, JSON.stringify(omitted)).toBe("refused");
    expect(omitted.code).toBe("worktree.cleanup.refused");
    expect(omitted.details?.recovery).toBe(renderRecovery("worktree.cleanup.refused", { workflow_id: "wf-smoke", selected_workflow: "wf-smoke" }));
    expect(String(omitted.details?.recovery)).not.toContain("--harness");
    expect(omitted.next).toEqual([["mstar", "worktree", "cleanup", "--workflow", "wf-smoke"]]);
    expect(omitted.message).not.toContain("--harness");
  });

  test("cleanup refuses when the live worktree inventory fails at partition time", async () => {
    const { ctx, repo, attached, delivery, harness } = await orderingFixture();
    const probed: string[] = [];
    let failed = false;
    ctx.effects.spawn = async (request) => {
      const phase = probePhase(request);
      if (phase !== undefined) {
        probed.push(phase);
        // see packages/commands/src/families/process.ts (probeWorktreeBranches) — a probe of the phase inventory that
        // cannot read the live worktree inventory refuses the whole cleanup, and the refusal names the phase it lost.
        if (phase === "phase") {
          failed = true;
          return { exitCode: 128, signal: null, stdout: "", stderr: "worktree list failed" };
        }
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(failed, `probed phases: ${probed.join(", ")}`).toBe(true);
    expect(result.status, JSON.stringify(result)).toBe("refused");
    expect(result.message).toContain("live worktree inventory");
    // see packages/commands/src/families/process.ts (probeWorktreeBranches) - the refusal names the checkpoint
    // whose inventory it lost, so the phase identifier reads unambiguously.
    expect(result.message).toContain('at the "phase" checkpoint');
    expect(existsSync(attached)).toBe(true);
    expect(existsSync(delivery)).toBe(true);
    expect(git(["show-ref", "--verify", "refs/heads/feature/a"], repo)).toBeTruthy();
    expect(git(["rev-parse", "--verify", "refs/remotes/origin/feature/a"], repo)).toBeTruthy();
  });

  test("cleanup refuses a detached delivery checkout that advanced after its proof", async () => {
    const { ctx, delivery, layer } = await iterationCleanupFixture({ onlyDelivery: true });
    const probed: string[] = [];
    let advanced = false;
    ctx.effects.spawn = async (request) => {
      const phase = probePhase(request);
      if (phase !== undefined) {
        probed.push(phase);
        // see packages/commands/src/families/process.ts (cleanupWorktrees) — the detached phase inventories the checkout
        // after the plan proved its tip; the commit surfaces between that inventory and the reachability re-check.
        if (phase === "detached") {
          git(["-c", "user.email=process@example.invalid", "-c", "user.name=Process Test", "commit", "-q", "--allow-empty", "-m", "advance"], delivery);
          advanced = true;
        }
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(advanced, `probed phases: ${probed.join(", ")}`).toBe(true);
    expect(result.status, JSON.stringify(result)).toBe("refused");
    expect(result.message).toContain("no longer reachable");
    expect(existsSync(delivery)).toBe(true);
    expect(git(["log", "-1", "--format=%s"], delivery)).toBe("advance");
    expect(git(["show-ref", "--verify", `refs/heads/${layer}`], ctx.cwd)).toBeTruthy();
  });

  test("cleanup refuses a remote ref discovered after the candidate inventory instead of looping", async () => {
    const { ctx, repo, attached, harness } = await orderingFixture({ lateRemote: true });
    const attachedRef = realpathSync(attached);
    let injected = false;
    ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      if (!injected && request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "remove" && request.argv.includes(attachedRef)) {
        injected = true;
        git(["update-ref", "refs/remotes/origin/feature/late", "refs/remotes/origin/feature/a"], repo);
      }
      return reply;
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(injected).toBe(true);
    expect(result.status, JSON.stringify(result)).toBe("refused");
    expect(result.message).toContain("origin/feature/late");
    expect(result.message).toContain("fresh facts");
    expect(git(["rev-parse", "--verify", "refs/remotes/origin/feature/late"], repo)).toBeTruthy();
  });

  test("cleanup removes an attached recorded delivery checkout, then its unlocked layer ref", async () => {
    const { ctx, delivery, layer, harness } = await attachedDeliveryFixture();
    ctx.effects.spawn = async (request) => request.argv[0] === "gh"
      ? { exitCode: 0, signal: null, stdout: "[]", stderr: "" }
      : spawnProcess(request);
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness, apply: true }, ctx);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    expect(existsSync(delivery)).toBe(false);
    expect(() => git(["show-ref", "--verify", `refs/heads/${layer}`], ctx.cwd)).toThrow();
  });

  test("cleanup removes a checkout whose head moved between the invocation read and the plan", async () => {
    const { ctx, worktree, branch } = await cleanupFixture(true);
    const older = git(["rev-parse", "HEAD~1"], worktree);
    let inventories = 0;
    let misreported = false;
    ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      if (!request.argv.includes("worktree") || !request.argv.includes("list") || !request.argv.includes("--porcelain")) return reply;
      inventories += 1;
      // see packages/commands/src/families/process.ts (assertRemovalIdentity) — only the invocation-start plain inventory is
      // stale; every recursive plan read and phase probe stays honest, so the plan's own facts are what prove the checkout.
      if (probePhase(request) !== undefined || inventories !== 1) return reply;
      const lines = reply.stdout.split("\n");
      const isCheckout = (line: string) => line.startsWith("worktree ") && line.endsWith("/worktrees/done");
      if (!lines.some(isCheckout)) return reply;
      let withinCheckout = false;
      const rewritten = lines.map((line) => {
        if (line.startsWith("worktree ")) withinCheckout = isCheckout(line);
        return withinCheckout && line.startsWith("HEAD ") ? `HEAD ${older}` : line;
      });
      misreported = true;
      return { ...reply, stdout: rewritten.join("\n") };
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(misreported).toBe(true);
    expect(inventories).toBeGreaterThan(1);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    expect(existsSync(worktree)).toBe(false);
    expect(() => git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toThrow();
  });

  test("cleanup refuses a checkout whose head changed after the authorizing plan", async () => {
    const { ctx, worktree, branch } = await cleanupFixture(true);
    const planTip = git(["rev-parse", "HEAD"], worktree);
    const movedTip = git(["rev-parse", "HEAD~1"], worktree);
    const probed: string[] = [];
    let moved = false;
    ctx.effects.spawn = async (request) => {
      const phase = probePhase(request);
      if (phase !== undefined) {
        probed.push(phase);
        // see packages/commands/src/families/process.ts (assertRemovalIdentity) — the plan read is honest; the live checkout
        // moves after it and before the inventory the removal takes, so only the plan's own facts expose the movement.
        if (phase === "opening") {
          git(["reset", "-q", "--hard", movedTip], worktree);
          moved = true;
        }
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(moved, `probed phases: ${probed.join(", ")}`).toBe(true);
    expect(result.status, JSON.stringify(result)).toBe("refused");
    expect(result.message).toContain("no longer matches the facts the plan decided on");
    expect(result.message).toContain(`${planTip}/${branch} -> ${movedTip}/${branch}`);
    expect(existsSync(worktree)).toBe(true);
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();
    expect(git(["rev-parse", "HEAD"], worktree)).toBe(movedTip);
  });

  test("cleanup refuses a checkout that turned dirty between the plan and its removal", async () => {
    const { ctx, worktree, branch } = await cleanupFixture(true);
    const probed: string[] = [];
    let surfaced = false;
    ctx.effects.spawn = async (request) => {
      const phase = probePhase(request);
      if (phase !== undefined) {
        probed.push(phase);
        // see packages/commands/src/families/process.ts (assertRemovalIdentity) — the plan read this
        // checkout clean; the work surfaces when the opening wave takes the inventory it removes from.
        if (phase === "opening") {
          writeFileSync(path.join(worktree, "scratch.txt"), "wip\n");
          surfaced = true;
        }
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(surfaced, `probed phases: ${probed.join(", ")}`).toBe(true);
    expect(result.status, JSON.stringify(result)).toBe("refused");
    expect(result.message).toContain("no longer clean");
    expect(existsSync(worktree)).toBe(true);
    expect(existsSync(path.join(worktree, "scratch.txt"))).toBe(true);
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();
  });

  test("cleanup retains a locked checkout and names the unlock recovery it takes", async () => {
    const { ctx, worktree, branch } = await cleanupFixture(true);
    git(["worktree", "lock", worktree], ctx.cwd);
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    const rows = (result.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(rows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(worktree), verdict: "refuse", reason: "cleanup.refuse.locked-worktree" }));
    // see packages/engine/src/domains/workflow/cleanup.ts (planWorktreeCleanup rule 10) — the lock is decided before any
    // removal, so the retention itself must carry the recovery; the bare machine code alone leaves no way out.
    const lockedRow = rows.find((row) => row.reason === "cleanup.refuse.locked-worktree")!;
    const notes = ((result.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    const expected = renderRecovery("cleanup.refuse.locked-worktree", {
      workflow_id: "wf-smoke", selected_workflow: "wf-smoke", status: "running", path: lockedRow.ref, harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd),
    });
    const note = notes.find((candidate) => candidate === expected);
    expect(note, notes.join(" || ")).toBe(expected);
    expect(note!.split("mstar worktree cleanup").length - 1).toBe(1);
    expect(existsSync(worktree)).toBe(true);
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();

    // see packages/engine/src/domains/workflow/cleanup.ts (planWorktreeCleanup rule 10) — the named recovery is admissible in
    // that state: unlocking the checkout lets the next apply remove it.
    git(["worktree", "unlock", worktree], ctx.cwd);
    const retried = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(retried.status, JSON.stringify(retried)).toBe("ok");
    expect(existsSync(worktree)).toBe(false);
  });

  test("cleanup retains a dirty checkout, names the commit-or-stash recovery, and that recovery clears the retention", async () => {
    const { ctx, worktree, branch } = await cleanupFixture(true);
    writeFileSync(path.join(worktree, "scratch.txt"), "wip\n");
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status, JSON.stringify(result)).toBe("ok");
    const rows = (result.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(rows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(worktree), verdict: "refuse", reason: "cleanup.refuse.dirty-worktree" }));
    // see packages/engine/src/domains/workflow/cleanup.ts (planWorktreeCleanup rule 10) — the dirty refusal is terminal for
    // that path, so the retention itself must carry a recovery admissible in that state; a bare machine code leaves no way out.
    const dirtyRow = rows.find((row) => row.reason === "cleanup.refuse.dirty-worktree")!;
    const notes = ((result.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    const expected = renderRecovery("cleanup.refuse.dirty-worktree", {
      workflow_id: "wf-smoke", selected_workflow: "wf-smoke", status: "running", path: dirtyRow.ref, harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd),
    });
    const note = notes.find((candidate) => candidate === expected);
    expect(note, notes.join(" || ")).toBe(expected);
    expect(note!).toContain("Commit, stash or discard");
    expect(note!.split("mstar worktree cleanup").length - 1).toBe(1);
    expect(existsSync(worktree)).toBe(true);
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();

    // see packages/commands/src/families/process.ts (probeNotes) — the named recovery is admissible in that state: stashing
    // the change leaves the checkout clean, so the next apply removes it without forcing anything away.
    git(["-c", "user.name=Process Test", "-c", "user.email=process@example.invalid", "stash", "push", "-u", "-m", "wip"], worktree);
    const retried = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(retried.status, JSON.stringify(retried)).toBe("ok");
    expect(existsSync(worktree)).toBe(false);
  });

  test("cleanup removes a released operation checkout inside a running iteration and keeps its unmerged layer ref", async () => {
    const { ctx, checkout, layer, harness } = await operationCheckoutFixture();
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the release covers the checkout only; the workflow's
    // own layer ref keeps the non-terminal obstacle, so an unmerged line is never dropped with it.
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "local-branch", ref: layer, verdict: "refuse", reason: "cleanup.refuse.non-terminal" }));
    expect(existsSync(checkout)).toBe(true);

    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(existsSync(checkout)).toBe(false);
    expect(git(["show-ref", "--verify", `refs/heads/${layer}`], ctx.cwd)).toBeTruthy();
    expect(git(["--work-tree", ctx.cwd, "log", "-1", "--format=%s", layer], ctx.cwd)).toBe("layer");

    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a second apply finds nothing left to remove for that checkout.
    const again = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(again.status, JSON.stringify(again)).toBe("ok");
    const againRows = (again.data as { decisions: { kind: string; ref: string }[] }).decisions;
    expect(againRows.some((row) => row.kind === "worktree" && row.ref === checkoutRef)).toBe(false);
    expect(git(["show-ref", "--verify", `refs/heads/${layer}`], ctx.cwd)).toBeTruthy();
  });

  test("cleanup names a stopped lifecycle's reopen-and-release sequence, and that sequence clears the retention", async () => {
    // see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — a closed lifecycle refuses every
    // operation except a status restatement, so the release the retention names is preceded by `workflow reopen`.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ state: "active", stopped: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-active" }));
    const dryNotes = ((dry.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    const expected = renderRecovery("cleanup.refuse.operation-active", {
      workflow_id: "wf-op", selected_workflow: "wf-op", status: "stopped", path: checkoutRef, active_checkout_paths: [checkoutRef], harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd),
    });
    const note = dryNotes.find((candidate) => candidate === expected);
    expect(note, dryNotes.join(" || ")).toBe(expected);
    const reopenAt = note!.indexOf(`mstar workflow resume --workflow wf-op --reason <text>`);
    const releaseAt = note!.indexOf(`mstar worktree register --workflow wf-op --purpose <purpose> --path ${checkoutRef} --status released --reason <text>`);
    expect(reopenAt, `the retention must name "mstar workflow resume"; note: ${note}`).toBeGreaterThanOrEqual(0);
    expect(releaseAt, `the release must follow the reopen step; note: ${note}`).toBeGreaterThan(reopenAt);
    expect(note!.split("mstar worktree cleanup").length - 1).toBe(1);

    // see packages/commands/src/families/process.ts (cleanupWorktrees) — perform the sequence the retention named.
    const recover = { ...ctx, sessionId: "coordinator-op" };
    const reopened = await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen to release a cleanup retention", harness } as never, recover);
    expect(reopened.status, JSON.stringify(reopened)).toBe("ok");
    const released = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release the retained checkout", harness } as never, recover);
    expect(released.status, JSON.stringify(released)).toBe("ok");

    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    const appliedRows = (applied.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(appliedRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup names a failed lifecycle's reopen-and-release sequence, and that sequence clears the retention", async () => {
    // see packages/engine/src/application/execution-workflow.ts (reopenExecutionWorkflow) — eligibility is the header's own
    // failed/stopped status, so the failed close takes the same documented sequence as the stopped one.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ state: "active", failed: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-active" }));
    const dryNotes = ((dry.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    const expected = renderRecovery("cleanup.refuse.operation-active", {
      workflow_id: "wf-op", selected_workflow: "wf-op", status: "failed", path: checkoutRef, active_checkout_paths: [checkoutRef], harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd),
    });
    const note = dryNotes.find((candidate) => candidate === expected);
    expect(note, dryNotes.join(" || ")).toBe(expected);
    const reopenAt = note!.indexOf(`mstar workflow resume --workflow wf-op --reason <text>`);
    const releaseAt = note!.indexOf(`mstar worktree register --workflow wf-op --purpose <purpose> --path ${checkoutRef} --status released --reason <text>`);
    expect(reopenAt, `the retention must name "mstar workflow resume"; note: ${note}`).toBeGreaterThanOrEqual(0);
    expect(releaseAt, `the release must follow the reopen step; note: ${note}`).toBeGreaterThan(reopenAt);
    expect(note!.split("mstar worktree cleanup").length - 1).toBe(1);

    const recover = { ...ctx, sessionId: "coordinator-op" };
    const reopened = await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen to release a cleanup retention", harness } as never, recover);
    expect(reopened.status, JSON.stringify(reopened)).toBe("ok");
    const released = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release the retained checkout", harness } as never, recover);
    expect(released.status, JSON.stringify(released)).toBe("ok");

    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    const appliedRows = (applied.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(appliedRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("a running lifecycle's release keeps its single step and needs no reopen", async () => {
    // see packages/commands/src/families/process.ts (operationReleaseSequence) — the reopen step exists only for a closed
    // holder, so a running claim names the release alone.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ state: "active" });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryNotes = ((dry.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    const expected = renderRecovery("cleanup.refuse.operation-active", {
      workflow_id: "wf-op", selected_workflow: "wf-op", status: "running", path: checkoutRef, active_checkout_paths: [checkoutRef], harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd),
    });
    const note = dryNotes.find((candidate) => candidate === expected);
    expect(note, dryNotes.join(" || ")).toBe(expected);
    expect(note).toContain(`mstar worktree register --workflow wf-op --purpose <purpose> --path ${checkoutRef} --status released --reason <text>`);
    expect(note).not.toContain("mstar workflow resume");
    expect(note!.split("mstar worktree cleanup").length - 1).toBe(1);
  });

  test("a lifecycle holding an active operation checkout cannot be completed through the public writer", async () => {
    // see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — a completed lifecycle is never
    // amended, so an active record there could never be released; the writer refuses the close and names the release
    // recovery. The completed-holder state that the release sequence's `completed` branch guards against is therefore not
    // producible through a supported writer, so this pins the guard that keeps it out instead of a hand-written snapshot.
    const { ctx, checkout, harness, completionRefusal } = await operationCheckoutFixture({ state: "active", completed: true });
    expect(completionRefusal?.message, JSON.stringify(completionRefusal)).toContain("active operation checkout");
    expect(completionRefusal?.message).toContain("a completed lifecycle is never amended");
    expect(completionRefusal?.message).toContain("release each one with the recovery: mstar worktree register");
    // see packages/commands/src/families/process.ts (probeNotes) — the workflow stays running, so cleanup retains the
    // active-record checkout and names the ordinary release, the only recovery the guard's refusal left admissible there.
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-active" }));
    const dryNotes = ((dry.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    const expected = renderRecovery("cleanup.refuse.operation-active", {
      workflow_id: "wf-op", selected_workflow: "wf-op", status: "running", path: checkoutRef, active_checkout_paths: [checkoutRef], harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd),
    });
    const note = dryNotes.find((candidate) => candidate === expected);
    expect(note, dryNotes.join(" || ")).toBe(expected);
    expect(note!).toContain(`mstar worktree register --workflow wf-op --purpose <purpose> --path ${checkoutRef} --status released`);
    expect(existsSync(checkout)).toBe(true);
  });

  test("the named release is refused while the claiming lifecycle is still closed", async () => {
    // see packages/engine/src/domains/workflow/execution-read.ts (addresses an ACTIVE lifecycle) — the verb reads one workflow
    // by id and a closed holder is not on the ACTIVE registry, so the release refuses before it is written; the reopen step
    // the retention names is what makes it runnable.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ state: "active", stopped: true });
    const checkoutRef = realpathSync(checkout);
    const recover = { ...ctx, sessionId: "coordinator-op" };
    const premature = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release before reopening", harness } as never, recover);
    expect(premature.status, JSON.stringify(premature)).toBe("refused");
    expect(premature.message, JSON.stringify(premature)).toContain('holds no ACTIVE lifecycle "wf-op"');
    const reopened = await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen the stranded holder", harness } as never, recover);
    expect(reopened.status, JSON.stringify(reopened)).toBe("ok");
    const released = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release the retained checkout", harness } as never, recover);
    expect(released.status, JSON.stringify(released)).toBe("ok");
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup names a stopped changed holder's reopen-first recovery", async () => {
    // see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — a stopped lifecycle is reopened
    // before any checkout operation is admitted, so the retention names reopen, reactivate and release in that order.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ moved: true, stopped: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    const reopenAt = note!.indexOf(`mstar workflow resume --workflow ${q("wf-op")} --reason <text> --harness ${q(harness)}`);
    const activeAt = note!.indexOf(`mstar worktree register --workflow ${q("wf-op")} --path ${q(checkoutRef)} --purpose <purpose> --status active --reason <text> --harness ${q(harness)}`);
    const releaseAt = note!.indexOf(`mstar worktree register --workflow ${q("wf-op")} --path ${q(checkoutRef)} --purpose <purpose> --status released --reason <text> --harness ${q(harness)}`);
    expect(reopenAt, note!).toBeGreaterThanOrEqual(0);
    expect(activeAt, note!).toBeGreaterThan(reopenAt);
    expect(releaseAt, note!).toBeGreaterThan(activeAt);
    expect(note!).not.toContain("mstar workflow cleanup");
    expect(note!).not.toContain("never reopened");
    expect(note!).toContain(retryOf("wf-op", harness));

    // see packages/commands/src/families/process.ts (cleanupWorktrees) — perform the sequence the retention named.
    const recover = { ...ctx, sessionId: "coordinator-op" };
    const reopened = await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen to release a cleanup retention", harness } as never, recover);
    expect(reopened.status, JSON.stringify(reopened)).toBe("ok");
    const reactivated = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "active", reason: "reactivate the moved checkout", harness } as never, recover);
    expect(reactivated.status, JSON.stringify(reactivated)).toBe("ok");
    const released = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release the reactivated checkout", harness } as never, recover);
    expect(released.status, JSON.stringify(released)).toBe("ok");
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup names a failed changed holder's reopen-first recovery", async () => {
    // see packages/engine/src/application/execution-workflow.ts (reopenExecutionWorkflow) — eligibility is the header's own
    // failed/stopped status, so a failed holder takes the same reopen-first sequence as a stopped one.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ moved: true, failed: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    const reopenAt = note!.indexOf(`mstar workflow resume --workflow ${q("wf-op")} --reason <text> --harness ${q(harness)}`);
    const activeAt = note!.indexOf(`mstar worktree register --workflow ${q("wf-op")} --path ${q(checkoutRef)} --purpose <purpose> --status active --reason <text> --harness ${q(harness)}`);
    expect(reopenAt, note!).toBeGreaterThanOrEqual(0);
    expect(activeAt, note!).toBeGreaterThan(reopenAt);

    const recover = { ...ctx, sessionId: "coordinator-op" };
    const reopened = await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen to release a cleanup retention", harness } as never, recover);
    expect(reopened.status, JSON.stringify(reopened)).toBe("ok");
    const reactivated = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "active", reason: "reactivate the moved checkout", harness } as never, recover);
    expect(reactivated.status, JSON.stringify(reactivated)).toBe("ok");
    const released = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release the reactivated checkout", harness } as never, recover);
    expect(released.status, JSON.stringify(released)).toBe("ok");
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup names a running changed holder's direct recovery", async () => {
    // see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — a running lifecycle admits the
    // reactivate and release operations directly, so no reopen step belongs in its retention.
    const { ctx, checkout, harness, head } = await operationCheckoutFixture({ moved: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate === renderRecovery("cleanup.refuse.operation-changed", {
      workflow_id: "wf-op", selected_workflow: "wf-op", status: "running", path: checkoutRef,
      harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd), recorded_head: head, harness,
    }));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!.split("mstar worktree cleanup").length - 1).toBe(1);
    expect(note!).toContain(`mstar worktree register --workflow ${q("wf-op")} --path ${q(checkoutRef)} --purpose <purpose> --status active --reason <text> --harness ${q(harness)}`);
    expect(note!).toContain(`mstar worktree register --workflow ${q("wf-op")} --path ${q(checkoutRef)} --purpose <purpose> --status released --reason <text> --harness ${q(harness)}`);
    expect(note!).not.toContain("mstar workflow resume");
    expect(note!).toContain(retryOf("wf-op", harness));

    const recover = { ...ctx, sessionId: "coordinator-op" };
    const reactivated = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "active", reason: "reactivate the moved checkout", harness } as never, recover);
    expect(reactivated.status, JSON.stringify(reactivated)).toBe("ok");
    const released = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release the reactivated checkout", harness } as never, recover);
    expect(released.status, JSON.stringify(released)).toBe("ok");
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup names a paused changed holder's direct recovery", async () => {
    // see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — only a terminal lifecycle refuses
    // checkout operations, so a paused holder is reactivated and released directly without a resume or reopen step.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ moved: true, paused: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain(`mstar worktree register --workflow ${q("wf-op")} --path ${q(checkoutRef)} --purpose <purpose> --status active --reason <text> --harness ${q(harness)}`);
    expect(note!).not.toContain("mstar workflow resume");

    const recover = { ...ctx, sessionId: "coordinator-op" };
    const reactivated = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "active", reason: "reactivate the moved checkout", harness } as never, recover);
    expect(reactivated.status, JSON.stringify(reactivated)).toBe("ok");
    const released = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release the reactivated checkout", harness } as never, recover);
    expect(released.status, JSON.stringify(released)).toBe("ok");
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup names a completed changed holder's non-reactivation recovery", async () => {
    // see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — a completed lifecycle is never
    // amended and reopen refuses it, so reactivation and reopen are not executable recoveries; the record clears by
    // restoring its released tuple, while discard is only conditional terminal-row housekeeping.
    const { ctx, checkout, harness, head, completionRefusal } = await operationCheckoutFixture({ moved: true, completed: true });
    expect(completionRefusal).toBeUndefined();
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("never reopened");
    expect(note!).not.toContain("--status active");
    expect(note!).not.toContain("mstar workflow resume");
    // see packages/commands/src/families/process.ts (changedCheckoutSequence) — the exact current-cohort tuple is printed, and the restore leads the recovery
    expect(note!).toContain(`detached head ${head}`);
    const restoreAt = note!.indexOf(`git -C ${q(checkoutRef)} checkout --detach ${q(head)}`);
    // see packages/commands/src/families/process.ts (changedCheckoutSequence) — the retry runs while the holder still
    // exists, so it precedes the optional discard rather than following it with the id that discard deletes.
    const retryAt = note!.indexOf(retryOf("wf-op", harness));
    const discardAt = note!.indexOf(`mstar workflow cleanup --workflow ${q("wf-op")} --reason <text> --harness ${q(harness)}`);
    expect(restoreAt, note!).toBeGreaterThanOrEqual(0);
    expect(retryAt, note!).toBeGreaterThan(restoreAt);
    expect(discardAt, note!).toBeGreaterThan(retryAt);
    expect(note!).toContain("its terminal execution rows are housekeeping, not a way to reclaim this checkout");
    expect(note!).toContain("discard them only while another current owner already holds it");
    expect(note!).toContain("select the workflow whose current claims cover its path for any cleanup after that, never the discarded one");

    // see packages/commands/src/families/workflow.impl.ts (workflow.reopen) — the note's claim that reopen is unavailable
    // is proven against the engine's refusal, not asserted from the prose alone.
    const recover = { ...ctx, sessionId: "coordinator-op" };
    const reopen = await definition("workflow.resume").execute({ workflow: "wf-op", reason: "attempt to reopen a completed holder", harness } as never, recover);
    expect(reopen.status, JSON.stringify(reopen)).toBe("refused");
    expect(reopen.code, JSON.stringify(reopen)).toBe("workflow.resume-completed");

    // see packages/commands/src/families/process.ts (operationClaimsAt) — the restored tuple clears the changed claim, so
    // the same cleanup removes the checkout while the execution rows are left in place.
    git(["checkout", "-q", "--detach", head], checkout);
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup's completed-holder note keeps discard housekeeping when a live workflow claims the path", async () => {
    // see packages/commands/src/families/process.ts (cleanupOwner) — one claimant is the owner whatever its lifecycle,
    // so a stopped sibling's delivery claim still attributes the path.
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    const checkoutRef = realpathSync(checkout);
    await seedSiblingWorkflow(storeContext, "wf-other", "iteration", {
      delivery_kind: "development",
      branch: { base: "main", target: "main" },
      delivery_worktree_path: checkout,
      plans: [],
    });
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("its terminal execution rows are housekeeping");
    expect(note!).toContain("discard them only while another current owner already holds it");
    // see packages/commands/src/families/process.ts (cleanupClaims) — the note names no owner, so its generic guidance is
    // proven by the workflow whose delivery claim covers the path removing the checkout once the holder is discarded.
    const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(discarded.status, JSON.stringify(discarded)).toBe("ok");
    const after = await definition("worktree.cleanup").execute({ workflow: "wf-other", harness, apply: true }, ctx);
    expect(after.status, JSON.stringify(after)).toBe("ok");
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup's completed-holder note leaves a workflow's multiple claims to the cleanup refusal", async () => {
    // see packages/commands/src/families/process.ts (cleanupOwner) — two finished rows of one running workflow claim the
    // same checkout, so ownership cannot resolve and the note points at the workflow's own claims instead of naming an owner.
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    const checkoutRef = realpathSync(checkout);
    await seedSiblingWorkflow(storeContext, "wf-other", "iteration", {
      delivery_kind: "development",
      branch: { base: "main", target: "main" },
      plans: [
        { id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "Done", metadata: { worktree_path: checkout } },
        { id: "plan-b", title: "Plan B", file: "plans/plan-b.md", status: "Done", metadata: { worktree_path: checkout } },
      ],
    }, "running");
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("its terminal execution rows are housekeeping, not a way to reclaim this checkout");
    expect(note!).toContain("discard them only while another current owner already holds it");
    // see packages/commands/src/families/process.ts (changedCheckoutSequence) — the supported restore and the retry that
    // runs while the holder still exists lead; discard is optional housekeeping named after both.
    const restoreAt = note!.indexOf(`git -C ${q(checkoutRef)} checkout --detach`);
    const retryAt = note!.indexOf(retryOf("wf-op", harness));
    const discardAt = note!.indexOf(`mstar workflow cleanup --workflow ${q("wf-op")}`);
    expect(restoreAt, note!).toBeGreaterThanOrEqual(0);
    expect(retryAt, note!).toBeGreaterThan(restoreAt);
    expect(discardAt, note!).toBeGreaterThan(retryAt);
    // see packages/commands/src/families/process.ts (cleanupOwner) — the advisory names the refusal the operator meets,
    // so the same command for that workflow refuses the checkout as foreign while both claimant pairs exist.
    const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(discarded.status, JSON.stringify(discarded)).toBe("ok");
    const after = await definition("worktree.cleanup").execute({ workflow: "wf-other", harness, apply: true }, ctx);
    expect(after.status, JSON.stringify(after)).toBe("ok");
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
    expect(existsSync(checkout)).toBe(true);
  });

  test("cleanup removes the completed holder's checkout once another workflow's claims cover it", async () => {
    // see packages/commands/src/families/process.ts (cleanupClaims) — the note names no post-discard owner, so the
    // guidance is proven by the workflow whose claim covers the path removing the checkout after the holder is discarded.
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    const checkoutRef = realpathSync(checkout);
    await seedSiblingWorkflow(storeContext, "wf-other", "iteration", {
      delivery_kind: "development",
      branch: { base: "main", target: "main" },
      plans: [{ id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "Done", metadata: { worktree_path: checkout } }],
    }, "running");
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("select the workflow whose current claims cover its path for any cleanup after that, never the discarded one");
    const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(discarded.status, JSON.stringify(discarded)).toBe("ok");
    const after = await definition("worktree.cleanup").execute({ workflow: "wf-other", harness, apply: true }, ctx);
    expect(after.status, JSON.stringify(after)).toBe("ok");
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup's completed-holder note leaves contested ownership to cleanup's own refusal", async () => {
    // see packages/commands/src/families/process.ts (cleanupOwner) — two running workflows on the same checkout resolve
    // to nobody, and the note neither names a claimant nor promises the shape of the refusal.
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    // see packages/commands/src/families/process.ts (operationClaimsAt) — both live owners released the checkout's CURRENT
    // tuple, so after the holder is discarded cleanup reaches ownership instead of the moved-checkout rule.
    const live = git(["rev-parse", "HEAD"], checkout);
    for (const workflowId of ["wf-live-a", "wf-live-b"]) {
      await seedPriorOwner(storeContext, { workflowId, status: "running", path: checkout, head: live, state: "released", recordedAt: "2026-09-27T01:00:00.000Z" });
    }
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("its terminal execution rows are housekeeping");
    expect(note!).toContain("discard them only while another current owner already holds it");
    // see packages/commands/src/families/process.ts (cleanupClaims) — the contested path is decided by cleanup's own
    // ownership rule, so the same refusal is asserted against the store rather than predicted by the note.
    const checkoutRef = realpathSync(checkout);
    const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(discarded.status, JSON.stringify(discarded)).toBe("ok");
    const after = await definition("worktree.cleanup").execute({ workflow: "wf-live-a", harness, apply: true }, ctx);
    expect(after.status, JSON.stringify(after)).toBe("ok");
    // see packages/commands/src/families/process.ts (cleanupOwner) — two live owners who released the current tuple keep
    // the checkout ambiguous, so the refusal is the ownership rule rather than the moved-checkout rule.
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
    expect(existsSync(checkout)).toBe(true);
  });

  test("cleanup names a completed sibling owner and removes the checkout after discard", async () => {
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    const checkoutRef = realpathSync(checkout);
    await seedSiblingWorkflow(storeContext, "wf-closed", "plan", {
      delivery_kind: "verification/report-only",
      completion_policy: "acceptance report",
      branch: { base: "main", target: "main" },
      delivery_worktree_path: checkout,
      plans: [],
    }, "completed");
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("its terminal execution rows are housekeeping");
    expect(note!).toContain("select the workflow whose current claims cover its path for any cleanup after that, never the discarded one");
    const recover = { ...ctx, sessionId: "coordinator-op" };
    const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, recover);
    expect(discarded.status, JSON.stringify(discarded)).toBe("ok");
    const after = await definition("worktree.cleanup").execute({ workflow: "wf-closed", harness }, ctx);
    expect(after.status, JSON.stringify(after)).toBe("ok");
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
  });

  test("cleanup reconsiders a superseded sibling record after the holder is discarded", async () => {
    const { ctx, checkout, harness } = await operationCheckoutFixture({ moved: true, completed: true, prior: { status: "stopped" } });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("never the discarded one");
    const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(discarded.status, JSON.stringify(discarded)).toBe("ok");
    const after = await definition("worktree.cleanup").execute({ workflow: "wf-prior", harness }, ctx);
    expect(after.status, JSON.stringify(after)).toBe("ok");
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
  });

  test("cleanup does not treat a closed lifecycle's protective-only row as authority to remove the checkout", async () => {
    // see packages/commands/src/families/process.ts (cleanupClaims) — a terminal lifecycle cannot release its protective
    // row through any supported verb, so the row protects the checkout without authorizing its deletion.
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    const checkoutRef = realpathSync(checkout);
    await seedSiblingWorkflow(storeContext, "wf-frozen", "plan", {
      branch: { base: "main", target: "main" },
      plans: [{ id: "plan-frozen", title: "Frozen plan", file: "plans/plan-frozen.md", status: "Done", metadata: { cleanup_protective_worktree_paths: [checkout] } }],
    });
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("its terminal execution rows are housekeeping");
    expect(note!).toContain("never the discarded one");
    // see packages/commands/src/families/process.ts (operationReleaseSequence) — the note names no post-discard owner, so
    // the frozen row is not offered as a reclamation route.
    expect(note!).not.toContain(q("wf-frozen"));
    const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(discarded.status, JSON.stringify(discarded)).toBe("ok");
    // see packages/commands/src/families/process.ts (cleanupWorktrees) — a terminal protective row earns no ownership and
    // no decision, so selecting that workflow retains the checkout instead of removing it.
    const after = await definition("worktree.cleanup").execute({ workflow: "wf-frozen", harness, apply: true }, ctx);
    expect(after.status, JSON.stringify(after)).toBe("ok");
    expect(cleanupRows(after.data)).not.toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove" }));
    expect(existsSync(checkout)).toBe(true);
    // see packages/commands/src/families/process.ts (cleanupOwner) — the frozen row keeps its claimant pair but is not an
    // owner, so the retention names the reopen a stopped lifecycle admits before the row can be released.
    const frozenNotes = cleanupNotes(after.data);
    const frozenNote = frozenNotes.find((candidate) => candidate.includes("cleanup_protective_worktree_paths") && candidate.includes("plan plan-frozen of workflow wf-frozen"));
    expect(frozenNote, frozenNotes.join(" || ")).toBeDefined();
    expect(frozenNote!).toContain(`mstar workflow resume --workflow ${q("wf-frozen")}`);
    expect(frozenNote!).toContain(`mstar plan prepare --workflow ${q("wf-frozen")} --plan ${q("plan-frozen")} --unprotect-worktree-path ${q(checkoutRef)}`);
  });

  test("cleanup does not let a completed workflow's operation and protective claims resolve to one deletion owner", async () => {
    // see packages/commands/src/families/process.ts (cleanupOwner) — the protective row keeps its own claimant pair even
    // on a completed lifecycle, so the released operation record never becomes the checkout's single owner.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ completed: true, protective: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
    expect(existsSync(checkout)).toBe(true);
    // see packages/commands/src/families/process.ts (cleanupWorktrees) — the note states only what the completed row is;
    // it promises no outcome and names no clearance command or alternative route.
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("cleanup_protective_worktree_paths") && candidate.includes("plan plan-op of workflow wf-op"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("this completed lifecycle's protection cannot currently be revised or reopened");
    expect(note!).toContain("does not by itself authorize deletion");
    for (const removed of ["cleanup remains refused", "ownership refusal", "reclamation route", "another owner", "mstar workflow resume", "mstar plan prepare"]) {
      expect(note!).not.toContain(removed);
    }
  });

  test("cleanup reports a completed protective-only row as not deletion authority", async () => {
    // see packages/commands/src/families/process.ts (cleanupOwner) — the closed workflow holds only a protective claim, so
    // the note names its exclusion rather than a mixed claimant, and cleanup still refuses while the row exists.
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    const checkoutRef = realpathSync(checkout);
    await seedSiblingWorkflow(storeContext, "wf-frozen", "plan", {
      delivery_kind: "verification/report-only",
      completion_policy: "acceptance report",
      branch: { base: "main", target: "main" },
      plans: [{ id: "plan-frozen", title: "Frozen plan", file: "plans/plan-frozen.md", status: "Done", metadata: { cleanup_protective_worktree_paths: [checkout] } }],
    }, "completed");
    const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(discarded.status, JSON.stringify(discarded)).toBe("ok");
    const after = await definition("worktree.cleanup").execute({ workflow: "wf-frozen", harness, apply: true }, ctx);
    expect(after.status, JSON.stringify(after)).toBe("ok");
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
    const notes = cleanupNotes(after.data);
    const note = notes.find((candidate) => candidate.includes("cleanup_protective_worktree_paths") && candidate.includes("plan plan-frozen of workflow wf-frozen"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("this terminal lifecycle's protection is not currently revisable and is not deletion authority");
    for (const removed of ["cannot currently be revised or reopened", "cleanup remains refused", "ownership refusal", "reclamation route", "mstar workflow resume", "mstar plan prepare"]) {
      expect(note!).not.toContain(removed);
    }
    expect(existsSync(checkout)).toBe(true);
  });

  test("cleanup leaves a closed workflow's same-row worktree and protective claims ambiguous", async () => {
    // see packages/commands/src/families/process.ts (cleanupOwner) — the protective claim of one row stays its own
    // claimant, so a closed workflow's own worktree row cannot become the checkout's single deletion owner.
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    const checkoutRef = realpathSync(checkout);
    await seedSiblingWorkflow(storeContext, "wf-frozen", "plan", {
      branch: { base: "main", target: "main" },
      plans: [{ id: "plan-frozen", title: "Frozen plan", file: "plans/plan-frozen.md", status: "Done", metadata: { worktree_path: checkout, cleanup_protective_worktree_paths: [checkout] } }],
    });
    const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(discarded.status, JSON.stringify(discarded)).toBe("ok");
    const after = await definition("worktree.cleanup").execute({ workflow: "wf-frozen", harness, apply: true }, ctx);
    expect(after.status, JSON.stringify(after)).toBe("ok");
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
    expect(existsSync(checkout)).toBe(true);
  });

  test("cleanup names a completed changed holder's named-branch recovery", async () => {
    // see packages/commands/src/families/process.ts (operationClaimsAt) — a released record on a named branch clears only
    // when the checkout returns to that branch AND its head; checking out the recorded commit alone detaches, so the
    // changed claim survives and cleanup keeps refusing the checkout.
    const branch = "validation/named";
    const { ctx, checkout, harness, head } = await operationCheckoutFixture({ completed: true, namedBranch: branch });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).not.toContain("--detach");
    // see packages/commands/src/families/process.ts (changedCheckoutSequence) — the recorded branch and its expected head are printed, so the operator can tell whether the tuple was restored
    expect(note!).toContain(`branch ${branch} at head ${head}`);
    expect(note!).toContain("the claim clears only when that branch still sits at");

    // see packages/commands/src/families/process.ts (changedCheckoutSequence) — the pre-fix recovery named only the
    // recorded head: checking that commit out detaches and leaves the changed claim in place.
    git(["checkout", "-q", "--detach", head], checkout);
    const detachedRun = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(cleanupRows(detachedRun.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));

    // see packages/commands/src/families/process.ts (changedCheckoutSequence) — the emitted recovery restores the
    // recorded branch, which clears the claim so the same cleanup removes the checkout.
    const emitted = /\((git -C [^()]+)\)/.exec(note!)?.[1];
    expect(emitted, note!).toBeDefined();
    execFileSync("sh", ["-c", emitted!], { cwd: ctx.cwd, encoding: "utf8" });
    expect(git(["rev-parse", "--abbrev-ref", "HEAD"], checkout)).toBe(branch);
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup's completed-holder restore executes through a shell for a checkout path containing spaces", async () => {
    // see packages/commands/src/families/process.ts (changedCheckoutSequence) — an ordinary checkout under a directory with
    // a space must stay one shell argument, so the emitted restore is executed exactly as printed.
    const { ctx, checkout, harness, head } = await operationCheckoutFixture({ moved: true, completed: true, spaced: true });
    expect(checkout).toContain(" ");
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes(`moved since workflow wf-op released it`));
    expect(note, notes.join(" || ")).toBeDefined();
    const emitted = /\((git -C [^();]+ checkout --detach [^();]+)\)/.exec(note!)?.[1];
    expect(emitted, note!).toBeDefined();
    execFileSync("sh", ["-c", emitted!], { cwd: ctx.cwd, encoding: "utf8" });
    expect(git(["rev-parse", "HEAD"], checkout)).toBe(head);
    expect(git(["rev-parse", "--abbrev-ref", "HEAD"], checkout)).toBe("HEAD");

    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup's emitted workflow recovery keeps a spaced checkout path and the explicit harness as single arguments", async () => {
    // see packages/commands/src/families/process.ts (changedCheckoutSequence) — the reactivation the note names must address
    // the same store and the same path the refusal read, so a shell boundary never splits either one.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ moved: true, spaced: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    const emitted = /mstar worktree register [^]*?--purpose <purpose> --status active [^]*?--harness '[^']*'/.exec(note!)?.[0];
    expect(emitted, note!).toBeDefined();

    // see packages/commands/src/families/process.ts (operationReleaseSequence) — the executor observes the argv the shell
    // builds from the printed text, so a quoting regression surfaces as a split argument rather than as prose.
    const bin = path.join(ctx.cwd, "bin");
    mkdirSync(bin, { recursive: true });
    const argvFile = path.join(ctx.cwd, "argv.txt");
    const stub = path.join(bin, "mstar");
    writeFileSync(stub, `#!/bin/sh\nprintf '%s\\n' "$@" > ${q(argvFile)}\n`);
    chmodSync(stub, 0o755);
    execFileSync("sh", ["-c", emitted!.replace("<text>", "fixture-reason").replace("<purpose>", "validation")], { cwd: ctx.cwd, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
    const argv = readFileSync(argvFile, "utf8").trim().split("\n");
    expect(argv[argv.indexOf("--path") + 1]).toBe(checkoutRef);
    expect(argv[argv.indexOf("--purpose") + 1]).toBe("validation");
    expect(argv[argv.indexOf("--status") + 1]).toBe("active");
    expect(argv[argv.indexOf("--reason") + 1]).toBe("fixture-reason");
    expect(argv[argv.indexOf("--harness") + 1]).toBe(harness);

    // see packages/commands/src/families/process.ts (cleanupRetryCommand) — the retry printed after that sequence must reach
    // the same store: the selected workflow and the explicit harness stay single arguments through a shell.
    const retry = /then rerun (mstar worktree cleanup[^;]*)/.exec(note!)?.[1];
    expect(retry, note!).toBeDefined();
    const retryArgvFile = path.join(ctx.cwd, "retry-argv.txt");
    writeFileSync(stub, `#!/bin/sh\nprintf '%s\\n' "$@" > ${q(retryArgvFile)}\n`);
    execFileSync("sh", ["-c", retry!], { cwd: ctx.cwd, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
    const retryArgv = readFileSync(retryArgvFile, "utf8").trim().split("\n");
    expect(retryArgv.slice(0, 3)).toEqual(["worktree", "cleanup", "--workflow"]);
    expect(retryArgv[retryArgv.indexOf("--workflow") + 1]).toBe("wf-op");
    expect(retryArgv[retryArgv.indexOf("--harness") + 1]).toBe(harness);
  });

  test("cleanup's restore alternative clears a checkout whose reactivation an unfinished plan's branch claim refuses", async () => {
    // see packages/engine/src/application/execution-workflow.ts (assertCheckoutClaimAvailable) — an unfinished plan's branch
    // claim refuses reactivation, so the retention must keep the recorded-tuple restore available in every state.
    const reserved = "feature/reserved";
    const { ctx, checkout, harness, head } = await operationCheckoutFixture({ blocked: reserved });
    const checkoutRef = realpathSync(checkout);
    expect(git(["rev-parse", "--abbrev-ref", "HEAD"], checkout)).toBe(reserved);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain(`git -C ${q(checkoutRef)} checkout --detach ${q(head)}`);

    // see packages/engine/src/application/execution-workflow.ts (assertCheckoutClaimAvailable) — the reactivation the note leads with is refused while the plan branch claim stands
    const recover = { ...ctx, sessionId: "coordinator-op" };
    const refused = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "active", reason: "reactivate a branch-blocked checkout", harness } as never, recover);
    expect(refused.status, JSON.stringify(refused)).toBe("refused");
    expect(refused.message, JSON.stringify(refused)).toContain("unfinished and records that branch as its own");

    // see packages/commands/src/families/process.ts (operationClaimsAt) — the restore clears the released claim without a lifecycle write, so the next apply removes the checkout
    const emitted = /\((git -C [^();]+ checkout --detach [^();]+)\)/.exec(note!)?.[1];
    expect(emitted, note!).toBeDefined();
    execFileSync("sh", ["-c", emitted!], { cwd: ctx.cwd, encoding: "utf8" });
    expect(git(["rev-parse", "HEAD"], checkout)).toBe(head);
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  }, 20_000);

  test("cleanup ignores a superseded released owner after a later handoff", async () => {
    // see packages/commands/src/families/process.ts (cleanupWorktrees current-record cohort) — #1054: an earlier owner
    // released this path, a later owner released it again at the head the checkout now carries, so the earlier record is
    // plain history whether its lifecycle is running, stopped or completed.
    for (const status of ["running", "stopped", "completed"] as const) {
      const { ctx, checkout, harness } = await operationCheckoutFixture({ prior: { status } });
      const checkoutRef = realpathSync(checkout);
      const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
      expect(dry.status, JSON.stringify(dry)).toBe("ok");
      const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
      expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
      expect(dryRows.some((row) => row.kind === "worktree" && row.ref === checkoutRef && (row.reason === "cleanup.refuse.operation-changed" || row.reason === "cleanup.refuse.foreign-worktree"))).toBe(false);
      const dryNotes = ((dry.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
      const note = dryNotes.find((candidate) => candidate.includes("superseded") && candidate.includes("wf-prior"));
      expect(note, dryNotes.join(" || ")).toBeDefined();
      expect(note, note!).toContain("2026-09-27T01:00:00.000Z");

      // see packages/commands/src/families/process.ts (cleanupWorktrees --all-workflows) — inventory scope lists every
      // checkout, and the superseded owner must not create an ambiguity there either.
      const all = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, allWorkflows: true }, ctx);
      expect(all.status, JSON.stringify(all)).toBe("ok");
      const allRows = (all.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
      expect(allRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));

      // see packages/commands/src/families/process.ts (cleanupClaims) — the older record alone does not make wf-prior an
      // owner of the path, so an explicit cleanup for wf-prior never puts the checkout in scope.
      const priorScoped = await definition("worktree.cleanup").execute({ workflow: "wf-prior", harness }, ctx);
      expect(priorScoped.status, JSON.stringify(priorScoped)).toBe("ok");
      const priorRows = (priorScoped.data as { decisions: { kind: string; ref: string }[] }).decisions;
      expect(priorRows.some((row) => row.kind === "worktree" && row.ref === checkoutRef)).toBe(false);

      const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
      expect(applied.status, JSON.stringify(applied)).toBe("ok");
      expect(existsSync(checkout)).toBe(false);
    }
  }, 20_000);

  test("cleanup scoped to a superseded holder never selects the checkout its successor owns", async () => {
    // see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation checkout branch) — an unchanged
    // release retry keeps its original cohort stamp, so the consumer's current-record cohort must still attribute the
    // path to the later holder; the whole handoff runs through the public writers, and the assertion is cleanup's own.
    const ctx = context();
    git(["init", "-q", "-b", "main"], ctx.cwd);
    git(["config", "user.name", "Process Test"], ctx.cwd);
    git(["config", "user.email", "process@example.invalid"], ctx.cwd);
    writeFileSync(path.join(ctx.cwd, "base.txt"), "base\n");
    git(["add", "-A"], ctx.cwd);
    git(["commit", "-q", "-m", "base"], ctx.cwd);
    const checkout = path.join(ctx.cwd, "worktrees", "handoff");
    mkdirSync(path.dirname(checkout), { recursive: true });
    git(["worktree", "add", "-q", "-b", "review/handoff", checkout], ctx.cwd);
    writeFileSync(path.join(checkout, "review.txt"), "review\n");
    git(["add", "-A"], checkout);
    git(["commit", "-q", "-m", "review"], checkout);
    git(["merge", "-q", "--ff-only", "review/handoff"], ctx.cwd);
    const checkoutRef = realpathSync(checkout);
    const harness = path.join(ctx.cwd, ".mstar");
    mkdirSync(harness, { recursive: true });
    const storeContext: StoreContext = { harnessDir: harness };
    (await initializeStore(storeContext)).close();

    const base = Date.parse("2027-03-01T00:00:00.000Z");
    setSystemTime(new Date(base));
    try {
      const holderA = await runningWorkflow(storeContext, "wf-a");
      await checkoutWrite(storeContext, "wf-a", holderA, "op-a-record", { kind: "checkout", path: checkoutRef, purpose: "review", reason: "A's review" });
      await checkoutWrite(storeContext, "wf-a", holderA, "op-a-release", { kind: "checkout", path: checkoutRef, state: "released", reason: "A released the checkout" });

      setSystemTime(new Date(base + 3_600_000));
      const holderB = await runningWorkflow(storeContext, "wf-b");
      await checkoutWrite(storeContext, "wf-b", holderB, "op-b-record", { kind: "checkout", path: checkoutRef, purpose: "review", reason: "B took the checkout over" });
      await checkoutWrite(storeContext, "wf-b", holderB, "op-b-release", { kind: "checkout", path: checkoutRef, state: "released", reason: "B released it" });

      setSystemTime(new Date(base + 7_200_000));
      await checkoutWrite(storeContext, "wf-a", holderA, "op-a-retry", { kind: "checkout", path: checkoutRef, state: "released", reason: "A released the checkout" });

      // see packages/commands/src/families/process.ts (currentCheckoutRecords) — the replay leaves A's record superseded history, so
      // cleanup scoped to A decides nothing and its apply leaves the checkout standing.
      const superseded = await definition("worktree.cleanup").execute({ workflow: "wf-a", harness, apply: true }, ctx);
      expect(superseded.status, JSON.stringify(superseded)).toBe("ok");
      expect(cleanupRows(superseded.data)).toEqual([]);
      expect(existsSync(checkout)).toBe(true);

      // see packages/commands/src/families/process.ts (cleanupClaims) — the later holder is the current cohort, so the same merged
      // checkout is a removal candidate under B and the assertion above is not vacuous.
      const current = await definition("worktree.cleanup").execute({ workflow: "wf-b", harness, apply: true }, ctx);
      expect(current.status, JSON.stringify(current)).toBe("ok");
      expect(cleanupRows(current.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
      expect(existsSync(checkout)).toBe(false);
    } finally {
      setSystemTime();
    }
  });

  test("cleanup keeps an active earlier claim ahead of a later released handoff", async () => {
    // see packages/commands/src/families/process.ts (cleanupWorktrees current-record cohort) — an active record is current
    // whatever its age, so an earlier active claim outranks the later release; the history need not be producible by the
    // sibling-claim writer for that precedence to hold.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ prior: { status: "running", state: "active" } });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-prior", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-active" }));
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-prior", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(existsSync(checkout)).toBe(true);
  });

  test("cleanup's superseded note names the active holder rather than a later release", async () => {
    // see packages/commands/src/families/process.ts (currentCheckoutRecords) — an active record is current whatever its
    // age, so neither release supersedes the other as the owner: the note names the active holder and discloses both
    // releases as history instead of calling the later release the current superseding owner.
    const { ctx, checkout, harness, head, storeContext } = await operationCheckoutFixture({ prior: { status: "running" } });
    const checkoutRef = realpathSync(checkout);
    await seedPriorOwner(storeContext, { workflowId: "wf-live", status: "running", path: checkout, head, state: "active", recordedAt: "2026-09-27T00:20:00.000Z" });
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-live", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const notes = cleanupNotes(dry.data);
    const note = notes.find((candidate) => candidate.includes("superseded") && candidate.includes("wf-prior"));
    expect(note, notes.join(" || ")).toBeDefined();
    expect(note!).toContain("the current active ownership of workflow wf-live");
    expect(note!).not.toContain("later released record");
    expect(note!).not.toContain("the current released record");
    // see packages/commands/src/families/process.ts (currentCheckoutRecords) — wf-op released later (01:00) than wf-prior
    // (00:30), yet both are history under the active holder.
    expect(note!).toContain("wf-op");
    expect(checkoutRef).toBe(realpathSync(checkout));
  });

  test("cleanup keeps tied latest released records fail-closed", async () => {
    // see packages/commands/src/families/process.ts (cleanupWorktrees current-record cohort) — an equal latest timestamp is
    // one cohort, never an ordering: a member whose recorded tuple no longer matches keeps the checkout residue.
    const changed = await operationCheckoutFixture({ tie: { head: "stale", status: "running" } });
    const changedRef = realpathSync(changed.checkout);
    const changedDry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness: changed.harness }, changed.ctx);
    expect(changedDry.status, JSON.stringify(changedDry)).toBe("ok");
    const changedRows = (changedDry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(changedRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: changedRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const changedApplied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness: changed.harness, apply: true }, changed.ctx);
    expect(changedApplied.status, JSON.stringify(changedApplied)).toBe("ok");
    expect(existsSync(changed.checkout)).toBe(true);

    // see packages/commands/src/families/process.ts (cleanupOwner) — with two matching tuples both holders stay eligible,
    // so the ownership is ambiguous rather than resolved by the record cohort.
    const ambiguous = await operationCheckoutFixture({ tie: { head: "live", status: "running" } });
    const ambiguousRef = realpathSync(ambiguous.checkout);
    const ambiguousDry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness: ambiguous.harness }, ambiguous.ctx);
    expect(ambiguousDry.status, JSON.stringify(ambiguousDry)).toBe("ok");
    const ambiguousRows = (ambiguousDry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(ambiguousRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: ambiguousRef, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));

    // see packages/commands/src/families/process.ts (cleanupOwner) — lifecycle status breaks the ownership ambiguity only:
    // the stopped holder is ineligible, so the running owner is selected while the record cohort is unchanged.
    const eligible = await operationCheckoutFixture({ tie: { head: "live", status: "stopped" } });
    const eligibleRef = realpathSync(eligible.checkout);
    const eligibleDry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness: eligible.harness }, eligible.ctx);
    expect(eligibleDry.status, JSON.stringify(eligibleDry)).toBe("ok");
    const eligibleRows = (eligibleDry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(eligibleRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: eligibleRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(eligibleRows.some((row) => row.ref === eligibleRef && (row.reason === "cleanup.refuse.operation-changed" || row.reason === "cleanup.refuse.foreign-worktree"))).toBe(false);
  });

  test("cleanup retains a protective path on a Done row in dry-run and apply", async () => {
    // see packages/engine/src/domains/workflow/cleanup.ts (CleanupOperationClaims) — the claim refuses while its
    // workflow can still revise the row, so the fixture stays running and the row's Done status is the point.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ protective: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.protective-path" }));
    const dryNotes = ((dry.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    const expected = renderRecovery("cleanup.refuse.protective-path", {
      workflow_id: "wf-op", plan_id: "plan-op", selected_workflow: "wf-op", status: "running", path: checkoutRef,
      harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd), harness,
    });
    const note = dryNotes.find((candidate) => candidate === expected);
    expect(note, dryNotes.join(" || ")).toBe(expected);
    expect(note!.split("mstar worktree cleanup").length - 1).toBe(1);
    // see packages/engine/src/application/execution-coordination.ts (protectionEdit) — the retention names the exact
    // prepare call that clears the claim, so the retained checkout is never a dead end.
    expect(note!).toContain(`mstar plan prepare --workflow wf-op --plan plan-op --unprotect-worktree-path ${checkoutRef}`);
    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    expect(existsSync(checkout)).toBe(true);
    const appliedRows = (applied.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(appliedRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.protective-path" }));
  });

  test("cleanup names a paused lifecycle's resume-and-release sequence, and that sequence clears the retention", async () => {
    // see packages/engine/src/application/execution-coordination.ts (assertRunningWorkflow) — a plan operation is admitted
    // only on a running lifecycle, so the paused claim this retention names is resumed BEFORE its row is released.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ protective: true, paused: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.protective-path" }));
    const dryNotes = ((dry.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    const expected = renderRecovery("cleanup.refuse.protective-path", {
      workflow_id: "wf-op", plan_id: "plan-op", selected_workflow: "wf-op", status: "paused", path: checkoutRef,
      harness: path.join(ctx.cwd, ".mstar"), repo_root: realpathSync(ctx.cwd), harness,
    });
    const note = dryNotes.find((candidate) => candidate === expected);
    expect(note, dryNotes.join(" || ")).toBe(expected);
    const resumeAt = note!.indexOf(`mstar workflow resume --workflow wf-op --reason <text>`);
    const releaseAt = note!.indexOf(`mstar plan prepare --workflow wf-op --plan plan-op --unprotect-worktree-path ${checkoutRef}`);
    expect(resumeAt, `the retention must name the resume step; note: ${note}`).toBeGreaterThanOrEqual(0);
    expect(releaseAt, `the release must follow the resume step; note: ${note}`).toBeGreaterThan(resumeAt);
    expect(note!.split("mstar worktree cleanup").length - 1).toBe(1);

    // see packages/commands/src/families/process.ts (cleanupWorktrees) — perform the sequence the retention named.
    const recover = { ...ctx, sessionId: "coordinator-op" };
    const resumed = await definition("workflow.resume").execute({ workflow: "wf-op", harness, reason: "resume to clear a cleanup retention" } as never, recover);
    expect(resumed.status, JSON.stringify(resumed)).toBe("ok");
    const released = await definition("plan.prepare").execute({ workflow: "wf-op", plan: "plan-op", harness, unprotectWorktreePath: checkoutRef } as never, recover);
    expect(released.status, JSON.stringify(released)).toBe("ok");

    const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    const appliedRows = (applied.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(appliedRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("cleanup's mixed stopped or failed protective row recovers through reopen, unprotect and rerun", async () => {
    // see packages/commands/src/families/process.ts (cleanupOwner) — one terminal workflow's operation and protective rows
    // stay two claimant pairs, so neither resolves to the checkout's single owner, and only a lifecycle that can reopen
    // may be told to release its protective row. The released operation record left behind needs no second close.
    for (const terminal of [{ stopped: true }, { failed: true }] as const) {
      const { ctx, checkout, harness } = await operationCheckoutFixture({ protective: true, ...terminal });
      const checkoutRef = realpathSync(checkout);
      const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
      expect(dry.status, JSON.stringify(dry)).toBe("ok");
      expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
      const notes = cleanupNotes(dry.data);
      const note = notes.find((candidate) => candidate.includes("cleanup_protective_worktree_paths") && candidate.includes("plan plan-op of workflow wf-op"));
      expect(note, notes.join(" || ")).toBeDefined();
      const reopenAt = note!.indexOf(`mstar workflow resume --workflow ${q("wf-op")} --reason <text> --harness ${q(harness)}`);
      const releaseAt = note!.indexOf(`mstar plan prepare --workflow ${q("wf-op")} --plan ${q("plan-op")} --unprotect-worktree-path ${q(checkoutRef)} --harness ${q(harness)}`);
      expect(reopenAt, note!).toBeGreaterThanOrEqual(0);
      expect(releaseAt, `the release must follow the reopen step; note: ${note}`).toBeGreaterThan(reopenAt);
      expect(note!).toContain(retryOf("wf-op", harness));
      expect(note!).not.toContain("mstar workflow lifecycle");
      expect(existsSync(checkout)).toBe(true);

      // see packages/commands/src/families/process.ts (protectiveRetentionNote) — perform the sequence the retention named.
      const recover = { ...ctx, sessionId: "coordinator-op" };
      const reopened = await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen to release a cleanup retention", harness } as never, recover);
      expect(reopened.status, JSON.stringify(reopened)).toBe("ok");
      const released = await definition("plan.prepare").execute({ workflow: "wf-op", plan: "plan-op", harness, unprotectWorktreePath: checkoutRef } as never, recover);
      expect(released.status, JSON.stringify(released)).toBe("ok");
      const applied = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness, apply: true }, ctx);
      expect(applied.status, JSON.stringify(applied)).toBe("ok");
      expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
      expect(existsSync(checkout)).toBe(false);
    }
  });

  test("cleanup's same-row mixed protective claim on a stopped or failed lifecycle recovers through a second close", async () => {
    // see packages/commands/src/families/process.ts (protectiveRetentionNote) — releasing the row's protection leaves the
    // same Done row's worktree claim attributed to a lifecycle that is no longer terminal, so cleanup still refuses
    // `non-terminal` until the lifecycle is closed again exactly where it was.
    for (const status of ["stopped", "failed"] as const) {
      const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
      const checkoutRef = realpathSync(checkout);
      await seedSiblingWorkflow(storeContext, "wf-frozen", "plan", {
        branch: { base: "main", target: "main" },
        plans: [{ id: "plan-frozen", title: "Frozen plan", file: "plans/plan-frozen.md", status: "Done", metadata: { worktree_path: checkout, cleanup_protective_worktree_paths: [checkout] } }],
      }, status);
      const discarded = await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard the completed holder", harness } as never, { ...ctx, sessionId: "coordinator-op" });
      expect(discarded.status, JSON.stringify(discarded)).toBe("ok");

      const dry = await definition("worktree.cleanup").execute({ workflow: "wf-frozen", harness }, ctx);
      expect(dry.status, JSON.stringify(dry)).toBe("ok");
      expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
      const notes = cleanupNotes(dry.data);
      const note = notes.find((candidate) => candidate.includes("cleanup_protective_worktree_paths") && candidate.includes("plan plan-frozen of workflow wf-frozen"));
      expect(note, notes.join(" || ")).toBeDefined();
      const reopenAt = note!.indexOf(`mstar workflow resume --workflow ${q("wf-frozen")} --reason <text> --harness ${q(harness)}`);
      const releaseAt = note!.indexOf(`mstar plan prepare --workflow ${q("wf-frozen")} --plan ${q("plan-frozen")} --unprotect-worktree-path ${q(checkoutRef)} --harness ${q(harness)}`);
      const closeAt = note!.indexOf(`mstar workflow close --workflow ${q("wf-frozen")} --outcome ${status} --reason <text> --harness ${q(harness)}`);
      expect(reopenAt, note!).toBeGreaterThanOrEqual(0);
      expect(releaseAt, `the release must follow the reopen step; note: ${note}`).toBeGreaterThan(reopenAt);
      expect(closeAt, `the second close must follow the release; note: ${note}`).toBeGreaterThan(releaseAt);
      expect(note!).toContain(retryOf("wf-frozen", harness));
      expect(note!).toContain("non-terminal-protected");

      // see packages/commands/src/families/process.ts (protectiveRetentionNote) — perform the emitted sequence and prove the
      // second close is what clears the retention, not a state the reopen already produced.
      const recover = { ...ctx, sessionId: "coordinator-wf-frozen" };
      const reopened = await definition("workflow.resume").execute({ workflow: "wf-frozen", reason: "reopen to release a cleanup retention", harness } as never, recover);
      expect(reopened.status, JSON.stringify(reopened)).toBe("ok");
      const released = await definition("plan.prepare").execute({ workflow: "wf-frozen", plan: "plan-frozen", harness, unprotectWorktreePath: checkoutRef } as never, recover);
      expect(released.status, JSON.stringify(released)).toBe("ok");
      const between = await definition("worktree.cleanup").execute({ workflow: "wf-frozen", harness, apply: true }, ctx);
      expect(between.status, JSON.stringify(between)).toBe("ok");
      expect(cleanupRows(between.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.non-terminal" }));
      expect(existsSync(checkout)).toBe(true);
      const closed = await definition("workflow.close").execute({ workflow: "wf-frozen", outcome: status, reason: "close the released row again", harness } as never, recover);
      expect(closed.status, JSON.stringify(closed)).toBe("ok");
      const applied = await definition("worktree.cleanup").execute({ workflow: "wf-frozen", harness, apply: true }, ctx);
      expect(applied.status, JSON.stringify(applied)).toBe("ok");
      expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
      expect(existsSync(checkout)).toBe(false);
    }
  });

  test("cleanup withholds a closed lifecycle's attribution for a checkout it removes", async () => {
    // see packages/commands/src/families/process.ts (cleanupWorktrees) — a closed lifecycle's claim decides nothing, so its
    // attribution is published only where it explains a retention; a plan that removes the checkout prints no such note.
    const { ctx, checkout, harness } = await operationCheckoutFixture({ closedProtective: true });
    const checkoutRef = realpathSync(checkout);
    const dry = await definition("worktree.cleanup").execute({ workflow: "wf-op", harness }, ctx);
    expect(dry.status, JSON.stringify(dry)).toBe("ok");
    const dryRows = (dry.data as { decisions: { kind: string; verdict: string; ref: string; reason: string }[] }).decisions;
    expect(dryRows).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    const notes = ((dry.data as { probeNotes?: unknown }).probeNotes as unknown[]).filter((note): note is string => typeof note === "string");
    expect(notes.some((note) => note.includes("plan plan-closed of workflow wf-closed"))).toBe(false);
  });

  test("cleanup retains a checkout whose head becomes unreadable after the plan", async () => {
    const { ctx, repo, attached, harness } = await orderingFixture();
    const featureTip = git(["rev-parse", "feature/a"], repo);
    const probed: string[] = [];
    ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      if (!request.argv.includes("worktree") || !request.argv.includes("list") || !request.argv.includes("--porcelain")) return reply;
      const phase = probePhase(request);
      if (phase !== undefined) probed.push(phase);
      // see packages/commands/src/families/process.ts (assertRemovalIdentity) — the invocation read and the plan read that
      // authorizes this removal stay intact; only the destructive phase inventory loses the head, so the plan-observed
      // tuple is compared against an unreadable live one.
      if (phase !== "phase") return reply;
      const lines = reply.stdout.split("\n");
      const isCheckout = (line: string) => line.startsWith("worktree ") && line.endsWith("/worktrees/attached");
      if (!lines.some(isCheckout)) return reply;
      const kept: string[] = [];
      let withinCheckout = false;
      for (const line of lines) {
        if (line.startsWith("worktree ")) withinCheckout = isCheckout(line);
        if (withinCheckout && line.startsWith("HEAD ")) continue;
        kept.push(line);
      }
      return { ...reply, stdout: kept.join("\n") };
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(result.status, JSON.stringify(result)).toBe("refused");
    expect(result.message, `probed phases: ${probed.join(", ")}`).toContain("no longer matches the facts the plan decided on");
    expect(result.message).toContain(`${featureTip}/feature/a -> unreadable/feature/a`);
    expect(existsSync(attached)).toBe(true);
    expect(git(["show-ref", "--verify", "refs/heads/feature/a"], repo)).toBeTruthy();
  });

  test("a cancelled probe aborts the cleanup instead of deciding", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
    // probe's failure path never swallows a user cancellation: command.cancelled
    // propagates and the run decides nothing further.
    const { ctx } = await cleanupFixture(true, { origin: true, layer: true });
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh") throw Object.assign(new Error("process admission cancelled"), { code: "command.cancelled" });
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(result.status).toBe("refused");
    expect(result.code).toBe("command.cancelled");
    expect(existsSync(path.join(ctx.cwd, "worktrees", "done"))).toBe(true);
  });

  test("review setup rejects ambiguous, missing, and unresolved modes", async () => {
    const { ctx } = setupRepo();
    const execute = definition("review.prepare").execute;
    expect(await execute({}, ctx)).toMatchObject({
      status: "usage", code: "command.invalid-input", exitCode: 2,
      message: "usage: review prepare requires exactly one of --pr, --branch, --diff, --working-tree, or --commit",
    });
    expect(await execute({ pr: "42", branch: "feature/topic" }, ctx)).toMatchObject({ status: "usage", exitCode: 2 });
    const missing = await execute({ branch: "missing/topic" }, ctx);
    expect(missing).toMatchObject({
      status: "refused", code: "prreview.setup.fetch-failed", exitCode: 1, retryable: true,
    });
    const fetchError = (missing.details as { fetchError?: string } | undefined)?.fetchError;
    expect(fetchError).toBeTruthy();
    expect(missing.message).toContain(String(fetchError));
    expect(missing.message).toContain("Recovery:");
    expect(missing.code).not.toBe("command.internal");
  });

  test("review setup classifies a non-repo cwd as a typed refusal", async () => {
    const ctx = context();
    const result = await definition("review.prepare").execute({ branch: "feature/topic" }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "prreview.setup.not-a-repository", exitCode: 1, retryable: true });
    expect(result.message).toContain("Recovery:");
    expect(result.code).not.toBe("command.internal");
  });

  test("review setup classifies fetch/auth failure as a refs-unresolved refusal", async () => {
    const { ctx, repo } = setupRepo();
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "git" && request.argv[1] === "fetch") {
        return { exitCode: 128, signal: null, stdout: "", stderr: "fatal: Authentication failed for 'origin'" };
      }
      return spawnProcess(request);
    };
    const result = await definition("review.prepare").execute({ branch: "feature/topic", targetPath: path.join(repo, ".worktrees", "fetch-fail") }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "prreview.setup.fetch-failed", exitCode: 1, retryable: true });
    expect(result.message).toContain("Authentication failed");
    expect(result.message).toContain("Recovery:");
    expect(result.message).toContain("credentials");
    expect(result.message).toContain("mstar review prepare --path <worktree-path> --branch <branch>");
    expect(result.message).not.toContain("explicit local commit");
    expect(result.details).toMatchObject({ fetchError: expect.stringContaining("Authentication failed") });
    expect(result.code).not.toBe("command.internal");
  });

  test("review setup classifies worktree add failure as a typed refusal", async () => {
    const { ctx, repo } = setupRepo();
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "add") {
        return { exitCode: 128, signal: null, stdout: "", stderr: "fatal: '/tmp/review' already exists" };
      }
      return spawnProcess(request);
    };
    const target = path.join(repo, ".worktrees", "add-fail");
    const result = await definition("review.prepare").execute({ branch: "feature/topic", targetPath: target }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "prreview.setup.worktree-add-failed", exitCode: 1, retryable: true });
    expect(result.details).toMatchObject({ worktreePath: target });
    expect(result.code).not.toBe("command.internal");
  });

  test("concurrent review prepare on one target path creates one worktree and refuses the collided add", async () => {
    const { ctx, repo } = setupRepo();
    const target = path.join(repo, ".worktrees", "collision");
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const calls: string[][] = [];
    let adds = 0;
    ctx.effects.spawn = async (request) => {
      calls.push([...request.argv]);
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "add") {
        adds += 1;
        if (adds === 1) {
          reached.resolve();
          await release.promise;
        }
      }
      return spawnProcess(request);
    };
    const execute = definition("review.prepare").execute;
    const input = { branch: "feature/topic", targetPath: target };
    const first = execute(input, ctx);
    await reached.promise;
    const second = await execute(input, ctx);
    release.resolve();
    const firstResult = await first;

    expect([firstResult, second].filter((result) => result.status === "ok")).toHaveLength(1);
    expect(second).toMatchObject({ status: "ok", data: { worktreePath: target } });
    expect(firstResult).toMatchObject({ status: "refused", code: "prreview.setup.worktree-add-failed", exitCode: 1 });
    expect(firstResult.details).toMatchObject({ worktreePath: target });

    const registered = git(["worktree", "list", "--porcelain"], repo)
      .split(/\r?\n/)
      .filter((line) => line === `worktree ${realpathSync(target)}`);
    expect(registered).toHaveLength(1);
    expect(readdirSync(path.dirname(target)).sort()).toEqual([
      ".collision.prreview.diff", ".collision.prreview.json", "collision",
    ]);
    expect(calls.some((argv) => argv.includes("prune"))).toBe(false);
    expect(calls.some((argv) => argv.includes("-D"))).toBe(false);
    expect(calls.some((argv) => argv.includes("remove"))).toBe(false);
  });

  test("review setup keeps an unexpected spawn fault internal", async () => {
    const { ctx } = setupRepo();
    ctx.effects.spawn = async () => { throw new TypeError("spawn exploded"); };
    const result = await definition("review.prepare").execute({ branch: "feature/topic" }, ctx);
    expect(result).toMatchObject({
      status: "error", code: "command.internal", category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
  });

  test("a signaled optional review-setup probe stays a preflight refusal", async () => {
    const { ctx, repo } = setupRepo();
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "git" && (
        request.argv[1] === "symbolic-ref" && request.argv[2] === "refs/remotes/origin/HEAD" ||
        request.argv[1] === "ls-remote" ||
        request.argv[1] === "rev-parse" && request.argv.includes("origin/main")
      )) {
        return { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "" };
      }
      return spawnProcess(request);
    };
    const result = await definition("review.prepare").execute({ branch: "feature/topic", targetPath: path.join(repo, ".worktrees", "signaled") }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "prreview.setup.probe-signaled", exitCode: 1 });
    expect(result.message).toContain("terminated by SIGTERM");
    expect(result.message).toContain("Recovery:");
    expect(result.code).not.toBe("command.internal");
  });

  test("a signaled default-branch probe refuses instead of falling back to commit^", async () => {
    const { ctx, repo, commit } = setupRepo();
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "git" && request.argv[1] === "symbolic-ref" && request.argv[2] === "refs/remotes/origin/HEAD") {
        return { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "" };
      }
      return spawnProcess(request);
    };
    const result = await definition("review.prepare").execute({ commit, targetPath: path.join(repo, ".worktrees", "signal-commit") }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "prreview.setup.probe-signaled", exitCode: 1 });
    expect(result.message).toContain("terminated by SIGTERM");
    expect(existsSync(path.join(repo, ".worktrees", "signal-commit"))).toBe(false);
  });

  test("an aborted review-setup invocation still cancels", async () => {
    const { ctx } = setupRepo();
    const result = await definition("review.prepare").execute({ branch: "feature/topic" }, { ...ctx, signal: AbortSignal.abort() });
    expect(result).toMatchObject({ status: "refused", code: "command.cancelled" });
  });

  test("review setup accepts PR, branch, commit, diff, and working-tree modes", async () => {
    const { ctx, repo, commit } = setupRepo();
    const previousPath = process.env.PATH;
    const bin = path.join(ctx.cwd, "bin");
    mkdirSync(bin);
    const gh = path.join(bin, "gh");
    writeFileSync(gh, "#!/bin/sh\nprintf 'main\\n'\n");
    execFileSync("chmod", ["+x", gh]);
    process.env.PATH = `${bin}:${previousPath ?? ""}`;
    try {
      const execute = definition("review.prepare").execute;
      const pr = await execute({ pr: "42", targetPath: path.join(repo, ".worktrees", "pr") }, ctx);
      expect(pr).toMatchObject({ status: "ok", data: { worktreePath: path.join(repo, ".worktrees", "pr") } });
      const branch = await execute({ branch: "feature/topic", targetPath: path.join(repo, ".worktrees", "branch") }, ctx);
      expect(branch).toMatchObject({ status: "ok", data: { worktreePath: path.join(repo, ".worktrees", "branch") } });
      const singleCommit = await execute({ commit, targetPath: path.join(repo, ".worktrees", "commit") }, ctx);
      expect(singleCommit).toMatchObject({ status: "ok", data: { worktreePath: path.join(repo, ".worktrees", "commit") } });
      const diff = await execute({ diff: true }, ctx);
      expect(diff).toMatchObject({ status: "ok", data: { worktreePath: git(["rev-parse", "--show-toplevel"], repo) } });
      writeFileSync(path.join(repo, "uncommitted.txt"), "worktree\n");
      const workingTree = await execute({ workingTree: true }, ctx);
      expect(workingTree).toMatchObject({ status: "ok", data: { worktreePath: git(["rev-parse", "--show-toplevel"], repo) } });
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
    }
  });

  test("review setup rollback removes its own clean checkout without a global prune", async () => {
    const { ctx, repo, commit } = setupRepo();
    const target = path.join(repo, ".worktrees", "clean-rollback");
    mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
    // see packages/commands/src/families/process.ts (setupReviewWorktree) - a pre-existing file at the snapshot
    // path makes the snapshot write fail after the checkout exists, which is the rollback this test observes.
    writeFileSync(path.join(repo, ".worktrees", ".clean-rollback.prreview.diff"), "unowned\n");
    const calls: string[][] = [];
    ctx.effects.spawn = async (request) => {
      calls.push([...request.argv]);
      return spawnProcess(request);
    };
    const result = await definition("review.prepare").execute({ commit, targetPath: target }, ctx);
    expect(result.status).toBe("refused");
    expect(result.code).not.toBe("prreview.setup.rollback-incomplete");
    expect(existsSync(target)).toBe(false);
    expect(git(["worktree", "list", "--porcelain"], repo)).not.toContain(target);
    expect(calls.some((argv) => argv.includes("prune"))).toBe(false);
    expect(calls.some((argv) => argv.includes("-D"))).toBe(false);
  });

  test("review setup rollback shell-quotes spaced repository and checkout paths in its primary clauses", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "process family "));
    const { ctx, repo, commit } = setupRepo(root);
    const target = path.join(repo, ".worktrees", "dirty rollback");
    mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
    writeFileSync(path.join(repo, ".worktrees", ".dirty rollback.prreview.diff"), "unowned\n");
    ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "add" && reply.exitCode === 0) {
        writeFileSync(path.join(target, "scratch.txt"), "scratch\n");
      }
      return reply;
    };
    const result = await definition("review.prepare").execute({ commit, targetPath: target }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "prreview.setup.rollback-incomplete", exitCode: 1 });
    expect(result.message).toContain("was retained because it has uncommitted changes");
    expect(result.message).toContain("scratch.txt");
    const repoRoot = typeof result.details?.repo_root === "string" ? result.details.repo_root : "";
    expect(repoRoot).toContain(" ");
    expect(result.message).toContain(`then remove it with git -C '${repoRoot}' worktree remove '${target}'`);
    expect(result.message).not.toContain(`git -C ${repoRoot} worktree remove`);
    expect(result.message).not.toContain(`worktree remove ${target}`);
    if (result.status === "refused") {
      expect(result.next?.[0]).toEqual(["git", "-C", target, "stash", "push", "--include-untracked", "-m", "review-setup-rollback"]);
      expect(result.next?.[1]).toEqual(["git", "-C", repoRoot, "worktree", "remove", target]);
      expect(result.next?.[2]).toEqual(["mstar", "review", "prepare", "--path", target, "--commit", commit]);
    }
    expect(existsSync(target)).toBe(true);
  });

  test("review setup rollback retains a dirty checkout with an exact recovery", async () => {
    const { ctx, repo, commit } = setupRepo();
    const target = path.join(repo, ".worktrees", "dirty-rollback");
    mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
    writeFileSync(path.join(repo, ".worktrees", ".dirty-rollback.prreview.diff"), "unowned\n");
    const calls: string[][] = [];
    ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      calls.push([...request.argv]);
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "add" && reply.exitCode === 0) {
        writeFileSync(path.join(target, "scratch.txt"), "scratch\n");
      }
      return reply;
    };
    const result = await definition("review.prepare").execute({ commit, targetPath: target }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "prreview.setup.rollback-incomplete", exitCode: 1 });
    expect(result.message).toContain("was retained because it has uncommitted changes");
    expect(result.message).toContain("scratch.txt");
    expect(result.message).toContain("mstar review prepare --path");
    // see packages/commands/src/families/process.ts (failure) - the live registry arm
    // publishes the same executable sequence as next[], not prose alone.
    if (result.status === "refused") {
      expect(String(result.details?.recovery)).toContain("Preserve the retained review work first");
      const [stash, remove, retry] = result.next ?? [];
      expect(stash).toEqual(["git", "-C", target, "stash", "push", "--include-untracked", "-m", "review-setup-rollback"]);
      // see packages/commands/src/refusal-recovery.ts (review.prepare-recover) — the producer canonicalizes the repository path the registry renders.
      expect(remove?.[0]).toBe("git");
      expect(remove?.[1]).toBe("-C");
      expect(remove?.[2]).toEndWith("/repo");
      expect(remove?.slice(3, 5)).toEqual(["worktree", "remove"]);
      expect(remove?.[5]).toBe(target);
      expect(retry).toEqual(["mstar", "review", "prepare", "--path", target, "--commit", commit]);
    }
    expect(existsSync(target)).toBe(true);
    expect(git(["status", "--porcelain"], target)).toContain("scratch.txt");
    expect(calls.some((argv) => argv.includes("prune"))).toBe(false);
    expect(calls.some((argv) => argv.includes("-D"))).toBe(false);
  });

  test("review setup rollback retains a checkout whose head moved", async () => {
    const { ctx, repo, commit } = setupRepo();
    const target = path.join(repo, ".worktrees", "moved-rollback");
    mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
    writeFileSync(path.join(repo, ".worktrees", ".moved-rollback.prreview.diff"), "unowned\n");
    ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      // see packages/commands/src/families/process.ts (rollbackReviewCheckout) - the move lands after setup
      // recorded the created head, so the rollback must see a checkout that no longer sits at its identity.
      if (request.argv[0] === "git" && request.argv[1] === "log") {
        execFileSync("git", ["-c", "user.name=Moved Fixture", "-c", "user.email=moved@example.invalid", "commit", "-q", "--allow-empty", "-m", "moved"], { cwd: target });
      }
      return reply;
    };
    const result = await definition("review.prepare").execute({ commit, targetPath: target }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "prreview.setup.rollback-incomplete" });
    expect(result.message).toContain("no longer sits at the head and branch this setup created");
    const movedHead = git(["rev-parse", "HEAD"], target);
    expect(result.message).toContain(movedHead);
    expect(existsSync(target)).toBe(true);
  });

  test("review setup retains a detached checkout that became attached, in both detached modes", async () => {
    for (const mode of ["branch", "commit"] as const) {
      const { ctx, repo, commit } = setupRepo();
      const name = `${mode}-attached`;
      const target = path.join(repo, ".worktrees", name);
      mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
      writeFileSync(path.join(repo, ".worktrees", `.${name}.prreview.diff`), "unowned\n");
      ctx.effects.spawn = async (request) => {
        const reply = await spawnProcess(request);
        // see packages/commands/src/families/process.ts (rollbackReviewCheckout) - a detached setup records the
        // empty branch a detached registration reports, so attaching this checkout afterwards leaves its head
        // unchanged and only the branch term can notice that the identity changed.
        if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "add" && reply.exitCode === 0) {
          execFileSync("git", ["-C", target, "switch", "-q", "-c", name], { stdio: "ignore" });
        }
        return reply;
      };
      const result = mode === "branch"
        ? await definition("review.prepare").execute({ branch: "feature/topic", targetPath: target }, ctx)
        : await definition("review.prepare").execute({ commit, targetPath: target }, ctx);
      expect(result).toMatchObject({ status: "refused", code: "prreview.setup.rollback-incomplete" });
      expect(result.message).toContain("no longer sits at the head and branch this setup created");
      expect(result.message).toContain(`on refs/heads/${name}`);
      expect(existsSync(target)).toBe(true);
    }
  });

  // see packages/engine/src/domains/workflow/guard-facts.ts (COVERED_GUARD_FACTS) - the fact this guard proves, with the
  // fact false: only the identity the setup created is accepted, and a detached setup claims the empty branch alone.
  test("the rollback identity predicate retains exactly the registration that left the created head or branch", () => {
    const created = { head: "a".repeat(40), branch: "feature/topic" };
    expect(rollbackIdentityBlocker(created, { head: created.head, branch: `refs/heads/${created.branch}` })).toBeUndefined();
    expect(rollbackIdentityBlocker({ head: created.head, branch: "" }, { head: created.head, branch: "" })).toBeUndefined();
    expect(rollbackIdentityBlocker({ head: created.head, branch: "" }, { head: created.head, branch: "refs/heads/attached" })).toBeDefined();
    const moved = rollbackIdentityBlocker(created, { head: "b".repeat(40), branch: `refs/heads/${created.branch}` });
    expect(moved).toEqual({ created: expect.stringContaining(created.head), observed: expect.stringContaining("b".repeat(40)) });
    expect(moved?.observed).toContain("on refs/heads/feature/topic");
    expect(rollbackIdentityBlocker({ head: "", branch: created.branch }, { head: created.head, branch: `refs/heads/${created.branch}` })).toBeDefined();
  });

  test("a cancelled rollback stays a cancellation instead of a retention refusal", async () => {
    const { ctx, repo, commit } = setupRepo();
    const controller = new AbortController();
    const target = path.join(repo, ".worktrees", "cancel-rollback");
    mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
    writeFileSync(path.join(repo, ".worktrees", ".cancel-rollback.prreview.diff"), "unowned\n");
    ctx.effects.spawn = async (request) => {
      // see packages/commands/src/families/process.ts (rollbackReviewCheckout) - the cancellation lands on the
      // rollback's first read, after the checkout exists and the snapshot write already failed.
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "list") controller.abort();
      return spawnProcess(request);
    };
    const result = await definition("review.prepare").execute({ commit, targetPath: target }, { ...ctx, signal: controller.signal });
    expect(result).toMatchObject({ status: "refused", code: "command.cancelled" });
    expect(result.message).toContain("nothing was removed because the invocation was cancelled");
    expect(existsSync(target)).toBe(true);
  });

  test("a checkout directory that lost its registration is named instead of silently kept", async () => {
    const { ctx, repo, commit } = setupRepo();
    const target = path.join(repo, ".worktrees", "unregistered");
    mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
    writeFileSync(path.join(repo, ".worktrees", ".unregistered.prreview.diff"), "unowned\n");
    const adminRoot = path.join(repo, ".git", "worktrees");
    ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      // see packages/commands/src/families/process.ts (rollbackReviewCheckout) - dropping the registration's admin
      // directory leaves a checkout directory Git no longer knows about, so the rollback holds no ownership of it.
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "add" && reply.exitCode === 0) {
        for (const entry of readdirSync(adminRoot)) rmSync(path.join(adminRoot, entry), { recursive: true, force: true });
      }
      return reply;
    };
    const result = await definition("review.prepare").execute({ commit, targetPath: target }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "prreview.setup.rollback-incomplete" });
    expect(result.message).toContain(`the review worktree ${target} was retained because it is not a registered worktree`);
    expect(result.message).toContain(`rm -rf ${target}`);
    expect(existsSync(target)).toBe(true);
    expect(existsSync(path.join(repo, ".worktrees"))).toBe(true);
  });

  test("review setup rollback keeps the review branch it created in PR mode", async () => {
    const { ctx, repo } = setupRepo();
    const previousPath = process.env.PATH;
    const bin = path.join(ctx.cwd, "bin");
    mkdirSync(bin, { recursive: true });
    const gh = path.join(bin, "gh");
    writeFileSync(gh, "#!/bin/sh\nprintf 'main\\n'\n");
    execFileSync("chmod", ["+x", gh]);
    process.env.PATH = `${bin}:${previousPath ?? ""}`;
    const target = path.join(repo, ".worktrees", "pr-rollback");
    mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
    writeFileSync(path.join(repo, ".worktrees", ".pr-rollback.prreview.diff"), "unowned\n");
    try {
      const before = git(["for-each-ref", "--format=%(refname:short)", "refs/heads"], repo).split(/\r?\n/).filter(Boolean);
      const result = await definition("review.prepare").execute({ pr: "42", targetPath: target }, ctx);
      expect(result).toMatchObject({ status: "refused", code: "prreview.setup.rollback-incomplete" });
      const after = git(["for-each-ref", "--format=%(refname:short)", "refs/heads"], repo).split(/\r?\n/).filter(Boolean);
      const created = after.filter((branch) => !before.includes(branch));
      expect(created).toHaveLength(1);
      expect(result.message).toContain(`the review branch ${created[0]} this setup created was kept`);
      expect(result.message).toContain(`git -C ${realpathSync(repo)} branch -D ${created[0]}`);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
    }
  });

  test("an uncoded sdd.exec throw publishes the classifier failure facts", async () => {
    const ctx = context();
    const contextFile = path.join(ctx.cwd, "context.json");
    writeFileSync(contextFile, "{ not json");
    const envelope = await definition("sdd.exec").execute({ context: contextFile, argv: ["/bin/true"] }, ctx);
    // see packages/commands/src/families/process.ts (failure)
    expect(envelope).toMatchObject({
      status: "error", code: "command.internal",
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect((envelope as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

  test("an aborted uncoded sdd.exec throw is command.cancelled with the carried commit state", async () => {
    const ctx = context({ signal: AbortSignal.abort() });
    const contextFile = path.join(ctx.cwd, "context.json");
    writeFileSync(contextFile, "{ not json");
    const envelope = await definition("sdd.exec").execute({ context: contextFile, argv: ["/bin/true"] }, ctx);
    // see packages/commands/src/families/process.ts (failure)
    expect(envelope).toMatchObject({
      status: "error", code: "command.cancelled",
      category: "state", cause: "command.cancelled", commitState: "unknown", retryable: false, message: "cancelled",
    });
    expect((envelope as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

  test("cannot resolve the main worktree — refused, not internal", async () => {
    const ctx = context();
    // see packages/commands/src/families/process.ts (cleanupWorktrees: an expected operator blocker)
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke" }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "worktree.cleanup.refused", exitCode: 1 });
    expect(result.message).toContain("main worktree");
  });

  test("a missing harness directory is an expected refusal, not an internal fault", async () => {
    const { ctx } = await cleanupFixture();
    // A named root that holds no store is the operator's to scaffold, so the engine's
    // typed refusal answers instead of the internal classifier.
    // see packages/commands/src/families/process.ts (cleanupWorktrees: an expected operator blocker)
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, "absent") }, ctx);
    expect(result.status).toBe("refused");
    expect(result.code).not.toBe("command.internal");
    expect(result.message).toContain("No execution store exists");
  });

  test("an unexpected cleanup fault (a TypeError) is command.internal with the five failure facts", async () => {
    const { ctx } = await cleanupFixture();
    // A real programming fault is not an ownership or worktree blocker: the classifier owns it.
    // see packages/commands/src/families/process.ts (failure)
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "list") throw new TypeError("undefined is not a function");
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar") }, ctx);
    expect(result).toMatchObject({
      status: "error", code: "command.internal", exitCode: 1, message: "undefined is not a function",
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect((result as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

  test("an aborted cleanup whose throw carries no code is command.cancelled", () => {
    const ctx = context({ signal: AbortSignal.abort() });
    // see packages/commands/src/families/process.ts (failure)
    expect(failure("worktree.cleanup", new Error("boom"), ctx)).toMatchObject({
      status: "error", code: "command.cancelled",
      category: "state", cause: "command.cancelled", commitState: "unknown", retryable: false, message: "cancelled",
    });
  });

  test("a moved remote tip stays a worktree.cleanup.refused blocker, not an internal fault", async () => {
    const { ctx, repo, harness } = await orderingFixture();
    let moved = false;
    ctx.effects.spawn = async (request) => {
      if (!moved && request.argv[0] === "git" && request.argv[1] === "push" && request.argv.some((arg) => arg.startsWith("--force-with-lease="))) {
        moved = true;
        // A second clone advances the remote after this plan observed its tip.
        // see packages/commands/src/families/process.ts (deleteRemoteRow)
        const second = path.join(ctx.cwd, "second-clone");
        git(["clone", "-q", path.join(ctx.cwd, "origin-repo"), second], ctx.cwd);
        git(["config", "user.email", "process@example.invalid"], second);
        git(["config", "user.name", "Process Test"], second);
        git(["checkout", "-q", "feature/a"], second);
        git(["commit", "-q", "--allow-empty", "-m", "late work"], second);
        git(["push", "-q", "origin", "feature/a"], second);
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-a", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(moved).toBe(true);
    expect(result).toMatchObject({ status: "refused", code: "worktree.cleanup.refused", exitCode: 1 });
    expect(git(["rev-parse", "refs/remotes/origin/feature/a"], repo)).toBeTruthy();
  });

  test("a non-stale remote push failure is an unexpected fault, not a cleanup refusal", async () => {
    const { ctx, repo, harness } = await orderingFixture();
    let failed = false;
    ctx.effects.spawn = async (request) => {
      if (!failed && request.argv[0] === "git" && request.argv[1] === "push" && request.argv.some((arg) => arg.startsWith("--force-with-lease="))) {
        failed = true;
        // see packages/commands/src/families/process.ts (deleteRemoteRow: only a stale lease refuses)
        return { exitCode: 128, signal: null, stdout: "", stderr: "fatal: unable to access 'https://github.com/acme/tools.git/': Could not resolve host: github.com\n" };
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-a", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(failed).toBe(true);
    expect(result).toMatchObject({
      status: "error", code: "command.internal", exitCode: 1,
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect(result.message).toContain("Could not resolve host");
  });

  test("a SIGSEGV child on a live invocation is command.internal, not a cancellation", async () => {
    const { ctx } = await cleanupFixture();
    // Only an aborted invocation makes a killed child a cancellation.
    // see packages/commands/src/families/process.ts (processReply)
    ctx.effects.spawn = async () => ({ exitCode: null, signal: "SIGSEGV", stdout: "", stderr: "" });
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar") }, ctx);
    expect(result).toMatchObject({
      status: "error", code: "command.internal", exitCode: 1, message: "process terminated by SIGSEGV",
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect(result.code).not.toBe("command.cancelled");
  });

  test("an aborted invocation whose child was SIGTERM'd is command.cancelled", async () => {
    const { ctx } = await cleanupFixture();
    ctx.effects.spawn = async () => ({ exitCode: 143, signal: "SIGTERM", stdout: "", stderr: "terminated" });
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar") }, { ...ctx, signal: AbortSignal.abort() });
    expect(result).toMatchObject({ code: "command.cancelled", exitCode: 1 });
    expect(result.code).not.toBe("worktree.cleanup.refused");
  });

  test("a TypeError from the inventory effect is command.internal, not a wrapped refusal", async () => {
    const { ctx, repo, attached, delivery, harness } = await orderingFixture();
    const probed: string[] = [];
    let fired = false;
    ctx.effects.spawn = async (request) => {
      const phase = probePhase(request);
      if (phase !== undefined) {
        probed.push(phase);
        // see packages/commands/src/families/process.ts (probeWorktreeBranches) — the phase inventory is taken inside the
        // probe whose catch converts only its own git failure, so an uncoded throw from there must stay command.internal.
        if (phase === "phase") {
          fired = true;
          throw new TypeError("cannot read properties of undefined");
        }
      }
      return spawnProcess(request);
    };
    const result = await definition("worktree.cleanup").execute({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(fired, `probed phases: ${probed.join(", ")}`).toBe(true);
    expect(result).toMatchObject({
      status: "error", code: "command.internal", exitCode: 1, message: "cannot read properties of undefined",
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect(existsSync(attached)).toBe(true);
    expect(existsSync(delivery)).toBe(true);
  });

  test("the worktree and setup adapters classify uncoded throws with the abort fact", () => {
    const ctx = context();
    for (const id of ["worktree.cleanup", "review.cleanup"] as const) {
      // see packages/commands/src/families/process.ts (failure)
      expect(failure(id, new Error("boom"), ctx)).toMatchObject({
        status: "error", code: "command.internal",
        category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
      });
      expect(failure(id, new Error("boom"), { ...ctx, signal: AbortSignal.abort() })).toMatchObject({
        status: "error", code: "command.cancelled",
        category: "state", cause: "command.cancelled", commitState: "unknown", message: "cancelled",
      });
    }
  });

});
