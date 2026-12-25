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
import type { CommandEffects, CommandResult, InvocationContext } from "../src/types.js";

const roots: string[] = [];
const q = shellQuote;
const retryOf = (workflow: string, harness: string) => `then rerun mstar worktree cleanup --workflow ${q(workflow)} --harness ${q(harness)}`;
const LEAD_RUN_ORIGIN = { runId: "run-process-lead", startedAt: "2026-12-10T00:00:00.000Z" };
const PUBLISHED_CAPACITY = { limitId: "host-context-window", remaining: 80000, unit: "tokens", measurementSource: "omp ExtensionContext.getContextUsage()" };
const TASK_PLAN_1 = "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n\n## Task 1: unit\n";
const TASK_PLAN_2 = `${TASK_PLAN_1}\n## Task 2: unit\n`;

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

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

function initGitRepo(cwd: string, baseFile = "base.txt"): void {
  git(["init", "-q", "-b", "main"], cwd);
  git(["config", "user.name", "Process Test"], cwd);
  git(["config", "user.email", "process@example.invalid"], cwd);
  writeFileSync(path.join(cwd, baseFile), "base\n");
  git(["add", "-A"], cwd);
  git(["commit", "-q", "-m", "base"], cwd);
}

async function initHarnessStore(cwd: string): Promise<{ harness: string; storeContext: StoreContext }> {
  const harness = path.join(cwd, ".mstar");
  mkdirSync(harness, { recursive: true });
  const storeContext: StoreContext = { harnessDir: harness };
  (await initializeStore(storeContext)).close();
  return { harness, storeContext };
}

type CleanupRow = { kind: string; verdict: string; ref: string; reason: string };
function cleanupRows(data: unknown): CleanupRow[] {
  if (data === null || typeof data !== "object" || !("decisions" in data) || !Array.isArray(data.decisions)) {
    throw new Error("cleanup returned no decisions");
  }
  return data.decisions as CleanupRow[];
}

function cleanupNotes(data: unknown): string[] {
  if (data === null || typeof data !== "object" || !("probeNotes" in data) || !Array.isArray(data.probeNotes)) return [];
  return data.probeNotes.filter((note): note is string => typeof note === "string");
}

function probePhase(request: { argv: readonly string[] }): string | undefined {
  const marker = request.argv.find((arg) => arg.startsWith("mstar-cleanup.phase="));
  return marker?.slice("mstar-cleanup.phase=".length);
}

function execCleanup(input: Record<string, unknown>, ctx: InvocationContext): Promise<CommandResult> {
  return definition("worktree.cleanup").execute(input as never, ctx);
}

async function execCleanupOk(input: Record<string, unknown>, ctx: InvocationContext): Promise<CommandResult> {
  const result = await execCleanup(input, ctx);
  expect(result.status, JSON.stringify(result)).toBe("ok");
  return result;
}

function execSdd(input: Record<string, unknown>, ctx: InvocationContext): Promise<CommandResult> {
  return definition("sdd.exec").execute(input as never, ctx);
}

function expectNote(data: unknown, predicate: (note: string) => boolean): string {
  const notes = cleanupNotes(data);
  const note = notes.find(predicate);
  expect(note, notes.join(" || ")).toBeDefined();
  return note!;
}

async function withEnv(key: string, value: string | undefined, fn: () => Promise<void>): Promise<void> {
  const prior = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    await fn();
  } finally {
    if (prior === undefined) delete process.env[key];
    else process.env[key] = prior;
  }
}

const withOrigin = (value: string | undefined, fn: () => Promise<void>) => withEnv("MSTAR_RUN_ORIGIN", value, fn);
const withLeadOrigin = (fn: () => Promise<void>) => withOrigin(JSON.stringify(LEAD_RUN_ORIGIN), fn);

function withGhBin(ctx: InvocationContext, script: string, fn: () => Promise<void>): Promise<void> {
  const previousPath = process.env.PATH;
  const bin = path.join(ctx.cwd, "bin");
  mkdirSync(bin, { recursive: true });
  const gh = path.join(bin, "gh");
  writeFileSync(gh, script);
  chmodSync(gh, 0o755);
  process.env.PATH = `${bin}:${previousPath ?? ""}`;
  return fn().finally(() => {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
  });
}

function prepareReviewTarget(repo: string, name: string): string {
  const target = path.join(repo, ".worktrees", name);
  mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
  writeFileSync(path.join(repo, ".worktrees", `.${name}.prreview.diff`), "unowned\n");
  return target;
}

async function createAndBindWorkflow(
  storeContext: StoreContext,
  opts: {
    workflowId: string;
    type: "plan" | "iteration";
    sessionId?: string;
    startedAt?: string;
    snapshotExtra?: Record<string, unknown>;
    deliveryHeadRef?: string;
    status?: "running" | "stopped" | "failed" | "paused" | "completed";
    reason?: string;
    bind?: boolean;
  },
): Promise<{ token: ExecutionToken; session?: ExecutionSessionRef }> {
  const startedAt = opts.startedAt ?? "2026-09-27T00:00:00.000Z";
  const execution = executionContextFor(storeContext, {
    source: "local",
    sessionId: opts.sessionId ?? `coordinator-${opts.workflowId}`,
    role: "coordinator",
    workflowId: opts.workflowId,
  });
  const created = await createExecutionWorkflow(execution, {
    entry: { id: opts.workflowId, type: opts.type, started_at: startedAt, dir: `workflows/${opts.workflowId}` } as never,
    snapshot: {
      schema_version: 1,
      id: opts.workflowId,
      type: opts.type,
      status: "running",
      started_at: startedAt,
      updated_at: startedAt,
      plans: [],
      ...opts.snapshotExtra,
    } as never,
    expected: (await readExecutionState(storeContext)).token,
    operationId: `create-${opts.workflowId}`,
  });
  const data: unknown = created.data;
  if (data === null || typeof data !== "object" || !("workflows" in data) || !Array.isArray(data.workflows)) {
    throw new Error("createExecutionWorkflow returned no workflows array");
  }
  const entry = (data.workflows as Array<{ state?: { id?: string }; workflowToken?: ExecutionToken }>).find(
    (candidate) => candidate.state?.id === opts.workflowId,
  );
  if (entry?.workflowToken === undefined) throw new Error(`createExecutionWorkflow returned no token for ${opts.workflowId}`);
  if (opts.deliveryHeadRef !== undefined) {
    const handle = await openStore(storeContext, "write");
    try {
      const row = handle.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(opts.workflowId);
      if (row === null || typeof row !== "object" || !("state_json" in row)) throw new Error("workflow row missing state_json");
      const state = JSON.parse(String(row.state_json)) as Record<string, unknown>;
      handle.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
        .run(JSON.stringify({ ...state, delivery: { head_ref: opts.deliveryHeadRef } }), opts.workflowId);
    } finally {
      handle.close();
    }
  }
  if (opts.bind === false) return { token: entry.workflowToken };
  const bound = await bindExecutionSession(execution, {
    workflowId: opts.workflowId,
    planId: null,
    role: "coordinator",
    expected: entry.workflowToken,
    operationId: `bind-${opts.workflowId}`,
  });
  const status = opts.status ?? "stopped";
  if (status !== "running") {
    const prefix = status === "completed" ? "complete" : status === "failed" ? "fail" : status === "paused" ? "pause" : "stop";
    await mutateExecutionWorkflow(execution, {
      operationId: `${prefix}-${opts.workflowId}`,
      session: bound.data,
      expected: entry.workflowToken,
      workflowId: opts.workflowId,
      operation: { kind: "lifecycle", status, reason: opts.reason ?? `fixture ${status}` },
    });
  }
  return { token: entry.workflowToken, session: bound.data };
}

async function seedSiblingWorkflow(
  storeContext: StoreContext,
  workflowId: string,
  type: "plan" | "iteration",
  snapshotExtra: Record<string, unknown>,
  status: "running" | "stopped" | "failed" | "completed" = "stopped",
) {
  await createAndBindWorkflow(storeContext, { workflowId, type, snapshotExtra, status, reason: "fixture terminal close" });
}

type PriorOwnerStatus = "running" | "stopped" | "completed";
async function seedPriorOwner(
  storeContext: StoreContext,
  opts: { workflowId: string; status: PriorOwnerStatus; path: string; head: string; state: "active" | "released"; recordedAt: string },
): Promise<void> {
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
  await createAndBindWorkflow(storeContext, {
    workflowId: opts.workflowId,
    type: "plan",
    status: opts.status,
    snapshotExtra: {
      ...(opts.status === "completed"
        ? { delivery_kind: "verification/report-only", completion_policy: "acceptance report" }
        : opts.status === "running"
          ? { delivery_kind: "development", branch: { base: "main", target: "main" } }
          : { branch: { base: "main", target: "main" } }),
      operation_checkouts: [record],
    },
  });
}

async function runningWorkflow(storeContext: StoreContext, workflowId: string): Promise<ExecutionSessionRef> {
  const { session } = await createAndBindWorkflow(storeContext, {
    workflowId,
    type: "plan",
    startedAt: "2027-03-01T00:00:00.000Z",
    status: "running",
    snapshotExtra: { delivery_kind: "development", branch: { base: "main", target: "main" } },
  });
  return session!;
}

async function checkoutWrite(
  storeContext: StoreContext,
  workflowId: string,
  session: ExecutionSessionRef,
  operationId: string,
  operation: WorkflowExecutionOperation,
): Promise<void> {
  const state = await readExecutionState(storeContext);
  const token = state.data.workflows.find((candidate) => candidate.state.id === workflowId)?.workflowToken;
  if (token === undefined) throw new Error(`no workflow ${workflowId} to write`);
  await mutateExecutionWorkflow(
    executionContextFor(storeContext, { source: "local", sessionId: `coordinator-${workflowId}`, role: "coordinator", workflowId }),
    { operationId, session, expected: token, workflowId, operation },
  );
}

async function cleanupFixture(merge = true, opts: { origin?: boolean; layer?: boolean; delivery?: boolean; squash?: boolean } = {}) {
  const ctx = context();
  initGitRepo(ctx.cwd);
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
  } else if (merge) {
    git(["merge", "-q", "--ff-only", branch], ctx.cwd);
  }
  if (opts.origin) git(["remote", "add", "origin", "https://github.com/acme/tools.git"], ctx.cwd);
  if (opts.layer) git(["branch", "iteration-stack/wf-smoke/s01"], ctx.cwd);
  const delivery = opts.delivery && opts.layer ? path.join(ctx.cwd, "worktrees", "delivery") : undefined;
  if (delivery !== undefined) git(["worktree", "add", "-q", "--detach", delivery, "iteration-stack/wf-smoke/s01"], ctx.cwd);
  const { storeContext } = await initHarnessStore(ctx.cwd);
  await createAndBindWorkflow(storeContext, {
    workflowId: "wf-smoke",
    type: "plan",
    status: "stopped",
    snapshotExtra: {
      branch: { base: "main", target: "main" },
      ...(delivery === undefined ? {} : { delivery_worktree_path: delivery }),
      plans: [{ id: "plan-smoke", title: "Smoke plan", file: "plans/plan-smoke.md", status: "Done", metadata: { working_branch: branch, worktree_path: worktree } }],
    },
  });
  return { ctx, worktree, branch };
}

async function iterationCleanupFixture(opts: { unreferenced?: boolean; onlyDelivery?: boolean; root?: string } = {}) {
  const ctx = context(opts.root === undefined ? {} : { cwd: opts.root });
  initGitRepo(ctx.cwd);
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
  if (opts.unreferenced) {
    git(["-c", "user.email=process@example.invalid", "-c", "user.name=Process Test", "commit", "-q", "--allow-empty", "-m", "unpublished"], delivery);
  }
  const { storeContext } = await initHarnessStore(ctx.cwd);
  await createAndBindWorkflow(storeContext, {
    workflowId: "wf-smoke",
    type: "iteration",
    deliveryHeadRef: layer,
    status: "stopped",
    snapshotExtra: {
      delivery_kind: "development",
      branch: { base: "main", target: "main" },
      delivery_worktree_path: delivery,
      plans: opts.unreferenced || opts.onlyDelivery ? [] : [{ id: "plan-smoke", title: "Smoke plan", file: "plans/plan-smoke.md", status: "Done", metadata: { working_branch: branch, worktree_path: worktree } }],
    },
  });
  return { ctx, worktree, delivery, layer, branch };
}

async function orderingFixture(opts: { lateRemote?: boolean; dependentBranch?: boolean } = {}) {
  const ctx = context();
  const origin = path.join(ctx.cwd, "origin-repo");
  mkdirSync(origin, { recursive: true });
  initGitRepo(origin);
  const repo = path.join(ctx.cwd, "repo");
  git(["clone", "-q", origin, repo], ctx.cwd);
  git(["config", "user.name", "Process Test"], repo);
  git(["config", "user.email", "process@example.invalid"], repo);
  git(["checkout", "-q", "-b", "feature/a"], repo);
  writeFileSync(path.join(repo, "a.txt"), "a\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "feature a"], repo);
  git(["push", "-q", "-u", "origin", "feature/a"], repo);
  if (opts.dependentBranch) git(["branch", "feature/dependent", "feature/a"], repo);
  git(["checkout", "-q", "main"], repo);
  const attached = path.join(ctx.cwd, "worktrees", "attached");
  mkdirSync(path.dirname(attached), { recursive: true });
  git(["worktree", "add", "-q", attached, "feature/a"], repo);
  const delivery = path.join(ctx.cwd, "worktrees", "delivery");
  git(["worktree", "add", "-q", "--detach", delivery, "feature/a"], repo);
  const { harness, storeContext } = await initHarnessStore(repo);
  await seedSiblingWorkflow(storeContext, "wf-a", "plan", {
    branch: { base: "main", target: "refs/remotes/origin/feature/a" },
    plans: [
      { id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "Done", metadata: { working_branch: "feature/a", worktree_path: attached } },
      ...(opts.dependentBranch ? [{ id: "plan-dependent", title: "Plan dependent", file: "plans/plan-dependent.md", status: "Done", metadata: { working_branch: "feature/dependent" } }] : []),
      ...(opts.lateRemote ? [{ id: "plan-late", title: "Plan late", file: "plans/plan-late.md", status: "Done", metadata: { working_branch: "feature/late" } }] : []),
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
  initGitRepo(ctx.cwd);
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
  const { harness, storeContext } = await initHarnessStore(ctx.cwd);
  await seedSiblingWorkflow(storeContext, "wf-smoke", "iteration", {
    delivery_kind: "development",
    branch: { base: "main", target: "main" },
    delivery_worktree_path: delivery,
    plans: [],
  });
  return { ctx, delivery, layer, harness };
}

async function operationCheckoutFixture(
  opts: {
    state?: "active" | "released";
    moved?: boolean;
    stopped?: boolean;
    failed?: boolean;
    paused?: boolean;
    completed?: boolean;
    protective?: boolean;
    unreferenced?: boolean;
    closedProtective?: boolean;
    namedBranch?: string;
    spaced?: boolean;
    blocked?: string;
    prior?: { status: PriorOwnerStatus; state?: "active" | "released" };
    tie?: { head: "live" | "stale"; status: "running" | "stopped" };
  } = {},
) {
  const ctx = context();
  initGitRepo(ctx.cwd);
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
  if (opts.namedBranch === undefined) {
    git(["worktree", "add", "-q", "--detach", checkout, layer], ctx.cwd);
  } else {
    git(["worktree", "add", "-q", "-b", opts.namedBranch, checkout, "main"], ctx.cwd);
    git(["checkout", "-q", "--detach", layer], checkout);
  }
  if (opts.blocked !== undefined) {
    git(["branch", opts.blocked, "main"], ctx.cwd);
    git(["checkout", "-q", opts.blocked], checkout);
  }
  if (opts.unreferenced) git(["branch", "-D", layer], ctx.cwd);
  const state = opts.state ?? "released";
  const reportOnlyHolder = opts.completed === true && state === "released";
  const head = opts.moved === true || opts.namedBranch !== undefined ? baseHead : layerHead;
  const { harness, storeContext } = await initHarnessStore(ctx.cwd);
  const { token, session } = await createAndBindWorkflow(storeContext, {
    workflowId: "wf-op",
    sessionId: "coordinator-op",
    type: reportOnlyHolder ? "plan" : "iteration",
    deliveryHeadRef: layer,
    status: opts.stopped ? "stopped" : opts.failed ? "failed" : opts.paused ? "paused" : "running",
    snapshotExtra: {
      ...(reportOnlyHolder ? { delivery_kind: "verification/report-only", completion_policy: "acceptance report" } : { delivery_kind: "development" }),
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
    },
  });
  let completionRefusal: { message: string } | undefined;
  if (opts.completed) {
    try {
      await mutateExecutionWorkflow(
        executionContextFor(storeContext, { source: "local", sessionId: "coordinator-op", role: "coordinator", workflowId: "wf-op" }),
        {
          operationId: "complete-wf-op",
          session: session!,
          expected: token,
          workflowId: "wf-op",
          operation: { kind: "lifecycle", status: "completed", reason: "fixture completion attempt" },
        },
      );
    } catch (error) {
      completionRefusal = { message: error instanceof Error ? error.message : String(error) };
    }
  }
  if (opts.closedProtective) {
    await seedSiblingWorkflow(storeContext, "wf-closed", "plan", {
      branch: { base: "main", target: "main" },
      plans: [{ id: "plan-closed", title: "Closed plan", file: "plans/plan-closed.md", status: "Done", metadata: { cleanup_protective_worktree_paths: [checkout] } }],
    });
  }
  if (opts.blocked !== undefined) {
    await createAndBindWorkflow(storeContext, {
      workflowId: "wf-plan",
      type: "plan",
      bind: false,
      snapshotExtra: {
        branch: { base: "main", target: "main" },
        plans: [{ id: "plan-reserved", title: "Reserved plan", file: "plans/plan-reserved.md", status: "Todo", metadata: { working_branch: opts.blocked } }],
      },
    });
  }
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
  initGitRepo(repo);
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

async function sddExecFixture(planBody?: string) {
  const control = context();
  const { harness: controlHarness, storeContext: controlStore } = await initHarnessStore(control.cwd);
  mkdirSync(path.join(controlHarness, "plans"), { recursive: true });
  await createAndBindWorkflow(controlStore, {
    workflowId: "wf-smoke",
    type: "plan",
    bind: false,
    snapshotExtra: {
      branch: { base: "main", work: "feature/smoke", target: "main" },
      plans: [{ id: "smoke", title: "Smoke", file: "plans/smoke.md", status: "InProgress", metadata: { worktree_path: path.join(control.cwd, "feature"), working_branch: "feature/smoke" } }],
    },
  });
  const planFile = path.join(controlHarness, "plans", "smoke.md");
  writeFileSync(planFile, planBody ?? "---\nplan_id: smoke\nmain_worktree_branch: main\n---\n# Smoke\n");
  initGitRepo(control.cwd, "tracked.txt");
  const featureCwd = path.join(control.cwd, "feature");
  git(["worktree", "add", "-q", "-b", "feature/smoke", featureCwd], control.cwd);
  const contextPath = path.join(control.cwd, "sdd-context.json");
  const sddDir = path.join(controlHarness, "sdd", "smoke");
  writeFileSync(contextPath, JSON.stringify({ planId: "smoke", controlHarnessRoot: controlHarness, featureCwd, workingBranch: "feature/smoke", planFile, sddDir }));
  return { control, featureCwd, contextPath, sddDir, checkpointFile: path.join(sddDir, "resume-checkpoint.json") };
}

describe("process command family", () => {
  test("engine refusal mapper preserves the engine message and adds help routing", () => {
    const error = Object.assign(new Error("engine refused process operation"), { code: "execution.consumer-not-ready" });
    const result = failure("worktree.cleanup", error);
    expect(result.status).toBe("refused");
    expect(result.message.split("\n", 1)[0]).toBe("engine refused process operation");
    expect(result.details).toHaveProperty("helpRoute");
  });

  test("registers the process identities once and exposes typed payload descriptors", () => {
    const ids = getCommandDefinitions().map(({ id }) => id);
    expect(ids.filter((id) => ["sdd.exec", "worktree.cleanup"].includes(id))).toEqual(["sdd.exec", "worktree.cleanup"]);
    expect(definition("worktree.cleanup").cli.path).toEqual(["worktree", "cleanup"]);
    expect(definition("sdd.exec").payloads?.argv?.schema.safeParse(["node", "-e", "0"]).success).toBe(true);
    expect(definition("sdd.exec").payloads?.argv?.schema.safeParse("node -e 0").success).toBe(false);
    expect(definition("worktree.cleanup").payloads?.worktree?.schema.safeParse(["/tmp/owned"]).success).toBe(true);
    expect(definition("worktree.cleanup").payloads?.worktree?.schema.safeParse("/tmp/owned").success).toBe(false);
  });

  test("spawn returns actual child output, survives early exit on piped stdin, inherits stdin fd, and aborts", async () => {
    const out = await spawnProcess({
      argv: [process.execPath, "-e", "process.stdout.write(process.argv[1]); process.stderr.write('err'); process.exit(124)", "literal;value"],
      cwd: process.cwd(), env: {}, signal: new AbortController().signal,
    });
    expect(out).toMatchObject({ stdout: "literal;value", stderr: "err", exitCode: 124, signal: null });

    const earlyExit = await spawnProcess({
      argv: [process.execPath, "-e", "process.exit(0)"],
      cwd: process.cwd(), env: {}, stdin: "x".repeat(1024 * 1024), signal: new AbortController().signal,
    });
    expect(earlyExit).toMatchObject({ exitCode: 0, signal: null });

    const parent = fstatSync(0);
    const inherited = await spawnProcess({
      argv: [process.execPath, "-e", "const s=require('node:fs').fstatSync(0);process.stdout.write(JSON.stringify({dev:s.dev,ino:s.ino,mode:s.mode}))"],
      cwd: process.cwd(), env: {}, signal: new AbortController().signal,
    });
    expect(JSON.parse(inherited.stdout)).toEqual({ dev: parent.dev, ino: parent.ino, mode: parent.mode });

    const controller = new AbortController();
    const pending = spawnProcess({ argv: [process.execPath, "-e", "setInterval(() => {}, 1000)"], cwd: process.cwd(), env: {}, signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    expect((await pending).exitCode).not.toBe(0);
  });

  test("sdd exec refuses an invalid execution context before spawning", async () => {
    const ctx = context();
    const controlRoot = path.join(ctx.cwd, ".mstar");
    mkdirSync(path.join(controlRoot, "plans"), { recursive: true });
    const planFile = path.join(controlRoot, "plans", "wrong-context.md");
    writeFileSync(planFile, "# Plan\n");
    const contextPath = path.join(ctx.cwd, "context.json");
    writeFileSync(contextPath, JSON.stringify({ planId: "wrong-context", controlHarnessRoot: controlRoot, featureCwd: ctx.cwd, workingBranch: "feature/wrong-context", planFile, sddDir: path.join(controlRoot, "sdd", "wrong-context") }));
    expect((await execSdd({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, ctx)).status).toBe("error");
  });

  test("sdd exec preserves an unknown effect outcome as an error", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    await withLeadOrigin(async () => {
      control.effects.spawn = async () => ({ exitCode: null, signal: null, stdout: "partial", stderr: "status unavailable" });
      const result = await execSdd({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(result).toMatchObject({ status: "error", code: "sdd.exec.child-exit", exitCode: 1, details: { stdout: "partial", stderr: "status unavailable", signal: null } });
    });
  });

  test("sdd exec launches under the inherited lead origin, shares it, and refuses when none is inherited", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const environments: Record<string, string>[] = [];
    control.effects.spawn = async (request) => {
      environments.push({ ...request.env });
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const launch = () => execSdd({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
    await withLeadOrigin(async () => {
      expect(await launch()).toMatchObject({ data: { run: { context: LEAD_RUN_ORIGIN } } });
      expect(await launch()).toMatchObject({ data: { run: { context: LEAD_RUN_ORIGIN } } });
      expect(environments.map((env) => JSON.parse(env.MSTAR_RUN_ORIGIN!))).toEqual([LEAD_RUN_ORIGIN, LEAD_RUN_ORIGIN]);
      expect(existsSync(`${contextPath}.run-origin.json`)).toBe(false);

      delete process.env.MSTAR_RUN_ORIGIN;
      const refused = await launch();
      expect(environments).toHaveLength(2);
      expect(refused).toMatchObject({ status: "refused", code: "sdd.exec.run-origin-missing", exitCode: 1 });
      expect(refused.message).toContain("MSTAR_RUN_ORIGIN");
      expect(refused.details?.recovery).toContain("Publish a run origin in the launcher environment");
      expect(refused.details?.recovery).toContain("mstar session origin --shell");
      expect(refused.details?.recovery).toContain("rerun the SDD launch");

      process.env.MSTAR_RUN_ORIGIN = JSON.stringify(LEAD_RUN_ORIGIN);
      expect(await launch()).toMatchObject({ status: "ok" });
    });
  });

  test("a cancelled invocation whose child handles it and exits 0 is interrupted, not ok", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const controller = new AbortController();
    await withLeadOrigin(async () => {
      control.effects.spawn = async () => {
        controller.abort();
        return { exitCode: 0, signal: null, stdout: "clean", stderr: "" };
      };
      const result = await execSdd({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd, signal: controller.signal });
      expect(result).toMatchObject({
        status: "error", code: "command.cancelled", exitCode: 1,
        details: { signal: null, exitCode: 0, run: { outcome: { status: "interrupted", observations: [{ kind: "interrupted", observed: "the caller cancelled the invocation; the child exited with status 0" }] } } },
      });
    });
  });

  test("sdd exec refuses a corrupted inherited origin instead of minting a second one", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    let spawned = false;
    control.effects.spawn = async () => { spawned = true; return { exitCode: 0, signal: null, stdout: "", stderr: "" }; };
    await withOrigin("{ not json", async () => {
      const result = await execSdd({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(spawned).toBe(false);
      expect(result).toMatchObject({ status: "refused", code: "sdd.exec.run-origin-invalid", exitCode: 1 });
      const recovery = String(result.details?.recovery ?? "");
      for (const token of ["unset MSTAR_RUN_ORIGIN", "mstar session origin --shell", "restart the standalone launcher", "new run", "elapsed time"]) {
        expect(recovery).toContain(token);
      }
    });
  });

  test("sdd exec reports published capacity, caps at <=0, and keeps absent measurement unsupported", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    control.effects.spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
    const launch = () => execSdd({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
    await withLeadOrigin(async () => {
      await withEnv("MSTAR_RUN_CAPACITY", JSON.stringify(PUBLISHED_CAPACITY), async () => {
        expect(await launch()).toMatchObject({ status: "ok", data: { run: { context: { capacity: { supported: true, ...PUBLISHED_CAPACITY } } } } });
        delete process.env.MSTAR_RUN_CAPACITY;
        expect(await launch()).toMatchObject({ status: "ok", data: { run: { context: { capacity: { supported: false, reason: "this host exposes no remaining-capacity measurement for the run" } } } } });
        for (const remaining of [0, -5]) {
          process.env.MSTAR_RUN_CAPACITY = JSON.stringify({ ...PUBLISHED_CAPACITY, remaining });
          expect(await launch()).toMatchObject({
            status: "ok",
            data: { run: { context: { capacity: { supported: true, remaining } }, outcome: { status: "capped", limits: [{ id: "host-context-window", observed: expect.stringContaining(`${remaining} tokens remaining`) }] } } },
          });
        }
      });
    });
  });

  test("sdd exec refuses an invalid published capacity before any checkpoint or spawn", async () => {
    const { control, featureCwd, contextPath, checkpointFile } = await sddExecFixture(TASK_PLAN_1);
    let spawned = 0;
    control.effects.spawn = async () => { spawned += 1; return { exitCode: 0, signal: null, stdout: "", stderr: "" }; };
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
    await withLeadOrigin(async () => {
      for (const [index, value] of invalidValues.entries()) {
        await withEnv("MSTAR_RUN_CAPACITY", value, async () => {
          const result = await execSdd({ context: contextPath, task: "1", operation: `op-capacity-${index + 1}`, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
          expect(spawned).toBe(0);
          expect(existsSync(checkpointFile)).toBe(false);
          expect(result).toMatchObject({ status: "refused", code: "sdd.exec.run-capacity-invalid", exitCode: 1, details: { recovery } });
          expect(result.message).toContain("run outcome: MSTAR_RUN_CAPACITY");
        });
      }
    });
  });

  test("sdd exec classifies an explicit supervisor timeout and keeps a signal an interruption", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    const launch = () => execSdd({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
    await withOrigin(JSON.stringify({ runId: "run-stop-facts", startedAt: "2026-12-10T00:00:00.000Z" }), async () => {
      const timedOutFact = { observed: "the wall clock ended the child after 600000 ms" };
      control.effects.spawn = async () => ({ exitCode: 137, signal: "SIGKILL", stdout: "", stderr: "", timeout: timedOutFact });
      expect(await launch()).toMatchObject({
        status: "error", exitCode: 137,
        details: { signal: "SIGKILL", run: { supervision: { supported: true, timeout: timedOutFact }, outcome: { status: "timed_out", limits: [{ id: "host-process-timeout", observed: timedOutFact.observed }] } } },
      });

      control.effects.spawn = async () => ({ exitCode: 139, signal: "SIGSEGV", stdout: "", stderr: "" });
      expect(await launch()).toMatchObject({
        status: "error", exitCode: 139,
        details: { signal: "SIGSEGV", run: { outcome: { status: "interrupted", limits: [], observations: [{ kind: "interrupted", observed: "SIGSEGV terminated the child" }] }, supervision: { supported: false, reason: expect.stringContaining("never as a timeout") } } },
      });
    });
  });

  test("sdd exec records paired attempt, leaves signaled child started, rolls back failed spawn, and reports unsupported without --task", async () => {
    const { control, featureCwd, contextPath, checkpointFile } = await sddExecFixture(TASK_PLAN_1);
    await withLeadOrigin(async () => {
      let observed: unknown;
      control.effects.spawn = async () => {
        observed = JSON.parse(readFileSync(checkpointFile, "utf8")).operation;
        return { exitCode: 0, signal: null, stdout: "", stderr: "" };
      };
      const ok = await execSdd({ context: contextPath, task: "1", operation: "op-exec-1", argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(observed).toEqual({ id: "op-exec-1", task: 1, phase: "started" });
      expect(ok).toMatchObject({ status: "ok", data: { run: { context: { resume: { supported: true, handle: "op-exec-1" } } } } });
      expect(JSON.parse(readFileSync(checkpointFile, "utf8"))).toMatchObject({ runId: LEAD_RUN_ORIGIN.runId, operation: { id: "op-exec-1", task: 1, phase: "settled", outcome: "completed" } });

      control.effects.spawn = async () => ({ exitCode: 137, signal: "SIGKILL", stdout: "partial", stderr: "" });
      const signaled = await execSdd({ context: contextPath, task: "1", operation: "op-exec-signal", argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(signaled).toMatchObject({ status: "error", code: "sdd.exec.child-exit", exitCode: 137, details: { signal: "SIGKILL", run: { outcome: { status: "interrupted" }, context: { resume: { supported: true, handle: "op-exec-signal" } } } } });
      expect(JSON.parse(readFileSync(checkpointFile, "utf8")).operation).toEqual({ id: "op-exec-signal", task: 1, phase: "started" });

      const conflict = await execSdd({ context: contextPath, task: "1", operation: "op-exec-2", argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(conflict).toMatchObject({ status: "refused", code: "resume.ambiguous-operation", exitCode: 1 });
      expect(conflict.message).toContain("one plan records one in-flight unit at a time");
      expect(conflict.details?.recovery).toContain("mstar sdd checkpoint --context <context> --phase settled --task <task> --operation <operation-id> --outcome capped");

      control.effects.spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
      const unpaired = await execSdd({ context: contextPath, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(unpaired).toMatchObject({ status: "ok", data: { run: { context: { resume: { supported: false, reason: expect.stringContaining("--task") } } } } });
    });
  });

  test("sdd exec rolls back a failed spawn so a new operation can start", async () => {
    const { control, featureCwd, contextPath, checkpointFile } = await sddExecFixture(TASK_PLAN_1);
    await withLeadOrigin(async () => {
      control.effects.spawn = async () => {
        throw Object.assign(new Error("executable not found in $PATH: missing-child"), { code: "process.not-found", exitCode: 127 });
      };
      const failed = await execSdd({ context: contextPath, task: "1", operation: "op-spawn-failed", argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(failed.exitCode).toBe(127);
      const after = JSON.parse(readFileSync(checkpointFile, "utf8")) as { runId: string; startedAt: string; operation: unknown };
      expect(after.operation).toBeNull();
      expect([after.runId, after.startedAt]).toEqual([LEAD_RUN_ORIGIN.runId, LEAD_RUN_ORIGIN.startedAt]);

      control.effects.spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
      expect(await execSdd({ context: contextPath, task: "1", operation: "op-spawn-retry", argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd })).toMatchObject({ status: "ok" });
      expect(JSON.parse(readFileSync(checkpointFile, "utf8")).operation).toEqual({ id: "op-spawn-retry", task: 1, phase: "settled", outcome: "completed" });
    });
  });

  test("sdd exec projects no-review units under the declared policy", async () => {
    const { control, featureCwd, contextPath, sddDir, checkpointFile } = await sddExecFixture(TASK_PLAN_2);
    mkdirSync(sddDir, { recursive: true });
    writeFileSync(path.join(sddDir, "progress.md"), "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none)\n");
    await withLeadOrigin(async () => {
      control.effects.spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
      expect(await execSdd({ context: contextPath, task: "2", operation: "op-exec-none", taskReview: "none", argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd })).toMatchObject({ status: "ok" });
      const stored = JSON.parse(readFileSync(checkpointFile, "utf8")) as { units: { task: number }[]; unfinished: number[]; operation: unknown };
      expect(stored.units.map((unit) => unit.task)).toEqual([1]);
      expect(stored.unfinished).toEqual([2]);
      expect(stored.operation).toEqual({ id: "op-exec-none", task: 2, phase: "settled", outcome: "completed" });
    });
  });

  test.each([
    { name: "resume.ledger-unreadable", setup: (sddDir: string) => mkdirSync(path.join(sddDir, "progress.md"), { recursive: true }), code: "resume.ledger-unreadable", contains: ["Restore read access to the progress.md", "chmod 600 <progress>", "saved checkpoint is preserved"] },
    { name: "resume.plan-mismatch", setup: (_sddDir: string, cp: string) => { mkdirSync(path.dirname(cp), { recursive: true }); writeFileSync(cp, JSON.stringify({ version: 1, planId: "another-plan", runId: LEAD_RUN_ORIGIN.runId, startedAt: LEAD_RUN_ORIGIN.startedAt, position: 1, units: [], unfinished: [1], evidence: [], operation: null })); }, code: "resume.plan-mismatch", contains: ["mstar sdd resume --context <path-of-the-recorded-plan>"] },
    { name: "resume.corrupt", setup: (_sddDir: string, cp: string) => { mkdirSync(path.dirname(cp), { recursive: true }); writeFileSync(cp, "{ not json\n"); }, code: "resume.corrupt", contains: ["mstar sdd resume --context <path> --reset --reconciled"] },
  ])("sdd exec refuses $name before spawning", async ({ setup, code, contains }) => {
    const { control, featureCwd, contextPath, sddDir, checkpointFile } = await sddExecFixture(TASK_PLAN_1);
    setup(sddDir, checkpointFile);
    let spawned = false;
    control.effects.spawn = async () => { spawned = true; return { exitCode: 0, signal: null, stdout: "", stderr: "" }; };
    await withLeadOrigin(async () => {
      const result = await execSdd({ context: contextPath, task: "1", operation: `op-${code}`, argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(spawned).toBe(false);
      expect(result).toMatchObject({ status: "refused", code, exitCode: 1 });
      for (const token of contains) expect(result.details?.recovery).toContain(token);
      if (code === "resume.plan-mismatch") expect(result.details?.recovery).not.toContain("--reset");
    });
  });

  test("sdd exec names an unmeasurable run clock, undeclared task parity with checkpoint, and missing Task headings", async () => {
    const { control, featureCwd, contextPath } = await sddExecFixture();
    await withLeadOrigin(async () => {
      const noHeadings = await execSdd({ context: contextPath, task: "1", operation: "op-exec-headings", argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      expect(noHeadings).toMatchObject({ status: "refused", code: "resume.plan-unsupported", exitCode: 1 });
      expect(noHeadings.details?.recovery).toContain("Task headings");
    });

    writeFileSync(path.join(control.cwd, ".mstar", "plans", "smoke.md"), TASK_PLAN_2);
    await withOrigin(JSON.stringify({ runId: "run-future", startedAt: "2099-01-01T00:00:00.000Z" }), async () => {
      control.effects.spawn = async () => ({ exitCode: 3, signal: null, stdout: "child-out", stderr: "child-err" });
      const future = await execSdd({ context: contextPath, argv: [process.execPath, "-e", "process.exit(3)"] }, { ...control, cwd: featureCwd });
      expect(future).toMatchObject({ status: "refused", code: "sdd.exec.run-clock-invalid", exitCode: 1, details: { stdout: "child-out", stderr: "child-err", signal: null, exitCode: 3 } });
      expect(future.message).toContain("behind the shared run origin");
    });

    const checkpoint = getSddCommandDefinitions().find((candidate) => candidate.id === "sdd.checkpoint");
    if (checkpoint === undefined) throw new Error("missing sdd.checkpoint");
    control.effects.spawn = async () => { throw new Error("an undeclared task must refuse before any child starts"); };
    await withLeadOrigin(async () => {
      const exec = await execSdd({ context: contextPath, task: "5", operation: "op-parity", argv: [process.execPath, "-e", "process.exit(0)"] }, { ...control, cwd: featureCwd });
      const sibling = await checkpoint.execute({ context: contextPath, phase: "started", task: "5" }, { ...control, cwd: featureCwd });
      expect(exec).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
      expect(exec.message).toContain("declared tasks (1, 2)");
      expect([exec.status, exec.code, exec.exitCode]).toEqual([sibling.status, sibling.code, sibling.exitCode]);
    });
  });

  test("cleanup defaults to a guarded read-only dry-run", async () => {
    const { ctx, worktree } = await cleanupFixture();
    const result = await execCleanup({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar") }, ctx);
    expect(result).toMatchObject({ status: "ok", data: { workflow: "wf-smoke", dryRun: true } });
    expect(existsSync(worktree)).toBe(true);
  });

  test("owned cleanup removes only its guarded merged worktree and preserves foreign ownership", async () => {
    const { ctx, worktree, branch } = await cleanupFixture();
    const foreignWorktree = path.join(ctx.cwd, "worktrees", "foreign");
    mkdirSync(path.dirname(foreignWorktree), { recursive: true });
    git(["worktree", "add", "-q", "-b", "foreign/unclaimed", foreignWorktree], ctx.cwd);
    const result = await execCleanupOk({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(existsSync(worktree)).toBe(false);
    expect(() => git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toThrow();
    expect(existsSync(foreignWorktree)).toBe(true);
    expect(git(["show-ref", "--verify", "refs/heads/foreign/unclaimed"], ctx.cwd)).toBeTruthy();
    expect(cleanupRows(result.data).find((row) => row.verdict === "refuse")).toBeDefined();
    expect(cleanupNotes(result.data).join(" || ")).toContain(`git -C ${realpathSync(ctx.cwd)}`);
    expect(cleanupNotes(result.data).join(" || ")).not.toContain("<repo-root>");
  });

  test("cleanup apply preserves branch without merged evidence", async () => {
    const { ctx, worktree, branch } = await cleanupFixture(false);
    const result = await execCleanupOk({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(existsSync(worktree)).toBe(false);
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();
    expect(cleanupRows(result.data).some(({ reason }) => reason === "cleanup.refuse.unmerged")).toBe(true);
    const unmergedNote = renderRecovery("cleanup.refuse.unmerged", {
      workflow_id: "wf-smoke", selected_workflow: "wf-smoke", status: "running", branch, path: path.join(ctx.cwd, "worktrees", "done"),
      repo_root: realpathSync(ctx.cwd), harness: path.join(ctx.cwd, ".mstar"),
    });
    expect(cleanupNotes(result.data), cleanupNotes(result.data).join(" || ")).toContain(unmergedNote);
    expect(unmergedNote.split("mstar worktree cleanup").length - 1).toBe(1);
  });

  test.each([
    { name: "exact squash-merged PR proof removes local branch", moved: false, race: false },
    { name: "moved tip in squash-merged PR proof retains local branch", moved: true, race: false },
    { name: "squash branch checked out after final plan refuses", moved: false, race: true },
  ])("cleanup apply: $name", async ({ moved, race }) => {
    const { ctx, worktree, branch } = await cleanupFixture(true, { squash: true, origin: true });
    const tip = moved ? "f".repeat(40) : git(["rev-parse", branch], ctx.cwd);
    const raceWt = path.join(ctx.cwd, "worktrees", "race");
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh" && request.argv[1] === "pr" && request.argv[2] === "list") {
        const state = request.argv[request.argv.indexOf("--state") + 1];
        const rows = state === "merged" ? [{ headRefName: branch, headRefOid: tip, baseRefName: "main", mergedAt: "2026-12-01T00:00:00Z" }] : [];
        return { exitCode: 0, signal: null, stdout: JSON.stringify(rows), stderr: "" };
      }
      if (race && request.argv[0] === "git" && request.argv[1] === "branch" && request.argv[2] === "-d" && request.argv[3] === branch) {
        mkdirSync(path.dirname(raceWt), { recursive: true });
        git(["worktree", "add", "-q", raceWt, branch], ctx.cwd);
      }
      return spawnProcess(request);
    };
    const result = await execCleanup({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    if (race) {
      expect(result).toMatchObject({ status: "refused", code: "worktree.cleanup.refused" });
      expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();
      expect(existsSync(raceWt)).toBe(true);
    } else if (moved) {
      expect(result.status).toBe("ok");
      expect(existsSync(worktree)).toBe(false);
      expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();
      expect(cleanupRows(result.data)).toContainEqual(expect.objectContaining({ kind: "local-branch", ref: branch, verdict: "refuse", reason: "cleanup.refuse.unmerged" }));
    } else {
      expect(result.status, JSON.stringify(result)).toBe("ok");
      expect(existsSync(worktree)).toBe(false);
      expect(() => git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toThrow();
    }
  });

  test("a missing gh fails closed on layer refs only, and in a late pass with no layer refs reports unverified", async () => {
    const first = await cleanupFixture(true, { origin: true, layer: true });
    first.ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh") throw Object.assign(new Error("executable not found in $PATH: gh"), { code: "process.not-found", exitCode: 127, executable: "gh" });
      return spawnProcess(request);
    };
    const r1 = await execCleanupOk({ workflow: "wf-smoke", harness: path.join(first.ctx.cwd, ".mstar"), apply: true }, first.ctx);
    expect(cleanupRows(r1.data).map((row) => `${row.verdict} | ${row.kind} | ${row.ref} | ${row.reason}`).join("\n")).toContain("refuse | local-branch | iteration-stack/wf-smoke/s01 | cleanup.refuse.open-pr-base");
    expect(cleanupNotes(r1.data).some((note) => note.includes("`gh` was not found on PATH") && note.includes("rerun"))).toBe(true);
    expect(existsSync(first.worktree)).toBe(false);
    expect(() => git(["show-ref", "--verify", `refs/heads/${first.branch}`], first.ctx.cwd)).toThrow();
    expect(git(["show-ref", "--verify", "refs/heads/iteration-stack/wf-smoke/s01"], first.ctx.cwd)).toBeTruthy();

    const late = await cleanupFixture(true, { origin: true, layer: true, delivery: true });
    late.ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh") {
        let layerGone = false;
        try { git(["show-ref", "--verify", "refs/heads/iteration-stack/wf-smoke/s01"], late.ctx.cwd); } catch { layerGone = true; }
        if (layerGone) throw Object.assign(new Error("executable not found in $PATH: gh"), { code: "process.not-found", exitCode: 127, executable: "gh" });
        return { exitCode: 0, signal: null, stdout: "[]", stderr: "" };
      }
      return spawnProcess(request);
    };
    const r2 = await execCleanupOk({ workflow: "wf-smoke", harness: path.join(late.ctx.cwd, ".mstar"), apply: true }, late.ctx);
    expect(cleanupRows(r2.data).some((row) => row.reason === "cleanup.refuse.open-pr-base")).toBe(false);
    expect(cleanupNotes(r2.data).some((note) => note.includes("refused"))).toBe(false);
    expect(cleanupNotes(r2.data).join(" || ")).toContain("`gh` was not found on PATH");
    expect(existsSync(path.join(late.ctx.cwd, "worktrees", "delivery"))).toBe(false);
  });

  test("cleanup deletes an iteration plan branch from the recorded delivery checkout", async () => {
    const { ctx, worktree, delivery, layer } = await iterationCleanupFixture();
    await execCleanupOk({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(existsSync(worktree)).toBe(false);
    expect(() => git(["cat-file", "-e", "main:done.txt"], ctx.cwd)).toThrow();
    expect(() => git(["show-ref", "--verify", "refs/heads/feature/done"], ctx.cwd)).toThrow();
    expect(git(["show-ref", "--verify", `refs/heads/${layer}`], ctx.cwd)).toBeTruthy();
    expect(existsSync(delivery)).toBe(false);
  });

  test("cleanup retains a detached delivery checkout whose commit no ref contains and shell-quotes spaced recovery commands", async () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "process family-"));
    roots.push(base);
    const repo = path.join(base, "repo with space");
    mkdirSync(repo, { recursive: true });
    const { ctx, delivery } = await iterationCleanupFixture({ unreferenced: true, root: repo });
    const repoRoot = realpathSync(repo);
    const deliveryPath = realpathSync(delivery);
    const harness = path.join(repo, ".mstar");
    const tip = git(["rev-parse", "HEAD"], delivery);

    const dry = await execCleanupOk({ workflow: "wf-smoke", harness }, ctx);
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: deliveryPath, verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" }));
    const note = expectNote(dry.data, (n) => n.includes("no surviving ref contains"));
    const publish = /\(git -C [^)]*\)/.exec(note)?.[0];
    expect(publish).toBe(`(git -C ${q(repoRoot)} branch <branch-name> ${tip})`);

    const applied = await execCleanupOk({ workflow: "wf-smoke", harness, apply: true }, ctx);
    expect(existsSync(delivery)).toBe(true);
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: deliveryPath, verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" }));

    const branch = "keep/spaced-tip";
    execFileSync("sh", ["-c", publish!.slice(1, -1).replace("<branch-name>", branch)], { cwd: base, encoding: "utf8" });
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], repo)).toBe(`${tip} refs/heads/${branch}`);

    const spawn = ctx.effects.spawn;
    ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "git" && request.argv[1] === "rev-parse" && request.argv[2] === "--verify" && request.argv[3] === "HEAD^{commit}" && realpathSync(request.cwd) === deliveryPath) {
        return { exitCode: 128, signal: null, stdout: "", stderr: "fatal: not a git repository" };
      }
      return spawn(request);
    };
    const unreadable = await execCleanupOk({ workflow: "wf-smoke", harness }, ctx);
    const verify = /git -C '[^']*' rev-parse --verify HEAD/.exec(expectNote(unreadable.data, (n) => n.includes("HEAD could not be read")))?.[0];
    expect(verify).toBe(`git -C ${q(deliveryPath)} rev-parse --verify HEAD`);
    expect(execFileSync("sh", ["-c", verify!], { cwd: base, encoding: "utf8" }).trim()).toBe(tip);
  }, 30_000);

  test("cleanup proves a detached delivery tip only after the branch waves its attached deferred checkout unlocks", async () => {
    const { ctx, repo, origin, attached, delivery, harness } = await orderingFixture();
    const invocation = { ...ctx, cwd: repo };
    const dry = await execCleanupOk({ workflow: "wf-b", harness, allWorkflows: true, remote: true }, invocation);
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(delivery), verdict: "remove", reason: "cleanup.remove.merged" }));
    const result = await execCleanupOk({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, invocation);
    expect(existsSync(attached)).toBe(false);
    expect(existsSync(delivery)).toBe(true);
    expect(cleanupRows(result.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(delivery), verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" }));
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
    const result = await execCleanupOk({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(detached, `plain inventory reads: ${plainLists}`).toBe(true);
    expect(cleanupRows(result.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(worktree), verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" }));
    expect(existsSync(worktree)).toBe(true);
    expect(git(["rev-parse", "HEAD"], worktree)).toBe(detachedTip);
  });

  test("cleanup deletes a dependent branch from the checkout the branch wave finds on its evidence base", async () => {
    const { ctx, repo, attached, harness } = await orderingFixture({ dependentBranch: true });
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
    await execCleanupOk({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(switched, `plain inventory reads: ${plainLists}`).toBe(true);
    expect(deletionCwd).toBe(attachedRef);
    expect(deletionSawCheckout).toBe(true);
    expect(() => git(["show-ref", "--verify", "refs/heads/feature/dependent"], repo)).toThrow();
  }, 30_000);

  test("cleanup refuses branch deletion from a clone replacing the recorded delivery checkout", async () => {
    const { ctx, delivery, layer, branch } = await iterationCleanupFixture();
    const repo = ctx.cwd;
    git(["worktree", "remove", delivery], repo);
    git(["clone", "-q", repo, delivery], ctx.cwd);
    git(["fetch", "-q", "origin", `refs/heads/${layer}`], delivery);
    git(["checkout", "-q", "--detach", git(["rev-parse", "FETCH_HEAD"], delivery)], delivery);
    git(["branch", branch], delivery);
    const result = await execCleanup({ workflow: "wf-smoke", harness: path.join(repo, ".mstar"), apply: true }, ctx);
    expect(result.status).toBe("refused");
    expect(result.message).toContain("linked worktree");
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], repo)).toBeTruthy();
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], delivery)).toBeTruthy();
  });

  test("cleanup apply refusals bind the selected workflow and explicit harness with a shell-safe inline check", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "process family "));
    const { ctx, delivery } = await iterationCleanupFixture({ root });
    git(["checkout", "-q", "-b", "delivery-attached"], delivery);
    const harness = path.join(ctx.cwd, ".mstar");
    const explicit = await execCleanup({ workflow: "wf-smoke", harness, apply: true }, ctx);
    expect(explicit).toMatchObject({ status: "refused", code: "worktree.cleanup.refused", next: [["mstar", "worktree", "cleanup", "--workflow", "wf-smoke", "--harness", harness]] });
    expect(explicit.message).toContain(`inspect it with git -C '${delivery}' symbolic-ref HEAD`);
    expect(explicit.details?.recovery).toBe(renderRecovery("worktree.cleanup.refused", { workflow_id: "wf-smoke", selected_workflow: "wf-smoke", harness }));

    const omitted = await execCleanup({ workflow: "wf-smoke", apply: true }, ctx);
    expect(omitted).toMatchObject({ status: "refused", code: "worktree.cleanup.refused", next: [["mstar", "worktree", "cleanup", "--workflow", "wf-smoke"]] });
    expect(omitted.message).not.toContain("--harness");
  });

  test("cleanup refuses when the live worktree inventory fails at partition time", async () => {
    const { ctx, repo, attached, delivery, harness } = await orderingFixture();
    let failed = false;
    ctx.effects.spawn = async (request) => {
      if (probePhase(request) === "phase") {
        failed = true;
        return { exitCode: 128, signal: null, stdout: "", stderr: "worktree list failed" };
      }
      return spawnProcess(request);
    };
    const result = await execCleanup({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(failed).toBe(true);
    expect(result.status).toBe("refused");
    expect(result.message).toContain('at the "phase" checkpoint');
    expect(existsSync(attached)).toBe(true);
    expect(existsSync(delivery)).toBe(true);
  }, 30_000);

  test("cleanup refuses a detached delivery checkout that advanced after its proof", async () => {
    const { ctx, delivery, layer } = await iterationCleanupFixture({ onlyDelivery: true });
    let advanced = false;
    ctx.effects.spawn = async (request) => {
      if (probePhase(request) === "detached") {
        git(["-c", "user.email=process@example.invalid", "-c", "user.name=Process Test", "commit", "-q", "--allow-empty", "-m", "advance"], delivery);
        advanced = true;
      }
      return spawnProcess(request);
    };
    const result = await execCleanup({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(advanced).toBe(true);
    expect(result.status).toBe("refused");
    expect(result.message).toContain("no longer reachable");
    expect(existsSync(delivery)).toBe(true);
    expect(git(["show-ref", "--verify", `refs/heads/${layer}`], ctx.cwd)).toBeTruthy();
  }, 30_000);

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
    const result = await execCleanup({ workflow: "wf-b", harness, allWorkflows: true, remote: true, apply: true }, { ...ctx, cwd: repo });
    expect(injected).toBe(true);
    expect(result.status).toBe("refused");
    expect(result.message).toContain("origin/feature/late");
    expect(result.message).toContain("fresh facts");
  });

  test("cleanup removes an attached recorded delivery checkout, then its unlocked layer ref", async () => {
    const { ctx, delivery, layer, harness } = await attachedDeliveryFixture();
    ctx.effects.spawn = async (request) => (request.argv[0] === "gh" ? { exitCode: 0, signal: null, stdout: "[]", stderr: "" } : spawnProcess(request));
    await execCleanupOk({ workflow: "wf-smoke", harness, apply: true }, ctx);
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
      if (probePhase(request) !== undefined || inventories !== 1) return reply;
      const isCheckout = (line: string) => line.startsWith("worktree ") && line.endsWith("/worktrees/done");
      let within = false;
      misreported = true;
      return {
        ...reply,
        stdout: reply.stdout.split("\n").map((line) => {
          if (line.startsWith("worktree ")) within = isCheckout(line);
          return within && line.startsWith("HEAD ") ? `HEAD ${older}` : line;
        }).join("\n"),
      };
    };
    await execCleanupOk({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(misreported).toBe(true);
    expect(existsSync(worktree)).toBe(false);
    expect(() => git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toThrow();
  }, 30_000);

  test.each([
    { name: "head changed after authorizing plan", mode: "moved" as const, contains: "no longer matches the facts the plan decided on" },
    { name: "turned dirty between plan and removal", mode: "dirty" as const, contains: "no longer clean" },
  ])("cleanup refuses a checkout whose $name", async ({ mode, contains }) => {
    const { ctx, worktree, branch } = await cleanupFixture(true);
    const planTip = git(["rev-parse", "HEAD"], worktree);
    const movedTip = git(["rev-parse", "HEAD~1"], worktree);
    let injected = false;
    ctx.effects.spawn = async (request) => {
      if (probePhase(request) === "opening") {
        if (mode === "moved") git(["reset", "-q", "--hard", movedTip], worktree);
        else writeFileSync(path.join(worktree, "scratch.txt"), "wip\n");
        injected = true;
      }
      return spawnProcess(request);
    };
    const result = await execCleanup({ workflow: "wf-smoke", harness: path.join(ctx.cwd, ".mstar"), apply: true }, ctx);
    expect(injected).toBe(true);
    expect(result.status).toBe("refused");
    expect(result.message).toContain(contains);
    if (mode === "moved") expect(result.message).toContain(`${planTip}/${branch} -> ${movedTip}/${branch}`);
    expect(existsSync(worktree)).toBe(true);
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();
  }, 30_000);

  test.each([
    { name: "locked", reason: "cleanup.refuse.locked-worktree" as const, setup: (wt: string, cwd: string) => git(["worktree", "lock", wt], cwd), clear: (wt: string, cwd: string) => git(["worktree", "unlock", wt], cwd) },
    { name: "dirty", reason: "cleanup.refuse.dirty-worktree" as const, setup: (wt: string) => writeFileSync(path.join(wt, "scratch.txt"), "wip\n"), clear: (wt: string) => git(["-c", "user.name=Process Test", "-c", "user.email=process@example.invalid", "stash", "push", "-u", "-m", "wip"], wt) },
  ])("cleanup retains a $name checkout, names recovery, and clears after recovery", async ({ reason, setup, clear }) => {
    const { ctx, worktree, branch } = await cleanupFixture(true);
    const harness = path.join(ctx.cwd, ".mstar");
    setup(worktree, ctx.cwd);
    const result = await execCleanupOk({ workflow: "wf-smoke", harness, apply: true }, ctx);
    const ref = realpathSync(worktree);
    expect(cleanupRows(result.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref, verdict: "refuse", reason }));
    const expected = renderRecovery(reason, { workflow_id: "wf-smoke", selected_workflow: "wf-smoke", status: "running", path: ref, harness, repo_root: realpathSync(ctx.cwd) });
    expect(cleanupNotes(result.data)).toContain(expected);
    expect(expected.split("mstar worktree cleanup").length - 1).toBe(1);
    expect(existsSync(worktree)).toBe(true);
    expect(git(["show-ref", "--verify", `refs/heads/${branch}`], ctx.cwd)).toBeTruthy();

    clear(worktree, ctx.cwd);
    await execCleanupOk({ workflow: "wf-smoke", harness, apply: true }, ctx);
    expect(existsSync(worktree)).toBe(false);
  });

  test("cleanup removes a released operation checkout inside a running iteration and keeps its unmerged layer ref", async () => {
    const { ctx, checkout, layer, harness } = await operationCheckoutFixture();
    const checkoutRef = realpathSync(checkout);
    const dry = await execCleanupOk({ workflow: "wf-op", harness }, ctx);
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "local-branch", ref: layer, verdict: "refuse", reason: "cleanup.refuse.non-terminal" }));
    await execCleanupOk({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(existsSync(checkout)).toBe(false);
    expect(git(["show-ref", "--verify", `refs/heads/${layer}`], ctx.cwd)).toBeTruthy();
    const again = await execCleanupOk({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(cleanupRows(again.data).some((row) => row.kind === "worktree" && row.ref === checkoutRef)).toBe(false);
  });

  test.each([
    { status: "stopped" as const, flag: { stopped: true } },
    { status: "failed" as const, flag: { failed: true } },
  ])("cleanup names a $status lifecycle's reopen-and-release sequence, and that sequence clears the retention", async ({ status, flag }) => {
    const { ctx, checkout, harness } = await operationCheckoutFixture({ state: "active", ...flag });
    const checkoutRef = realpathSync(checkout);
    const dry = await execCleanupOk({ workflow: "wf-op", harness }, ctx);
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-active" }));
    const expected = renderRecovery("cleanup.refuse.operation-active", {
      workflow_id: "wf-op", selected_workflow: "wf-op", status, path: checkoutRef, active_checkout_paths: [checkoutRef], harness, repo_root: realpathSync(ctx.cwd),
    });
    expect(cleanupNotes(dry.data)).toContain(expected);
    expect(expected.indexOf("mstar worktree register --workflow wf-op")).toBeGreaterThan(expected.indexOf("mstar workflow resume --workflow wf-op --reason <text>"));

    const recover = { ...ctx, sessionId: "coordinator-op" };
    if (status === "stopped") {
      const premature = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release before reopen", harness } as never, recover);
      expect(premature.status).toBe("refused");
      expect(premature.message).toContain('holds no ACTIVE lifecycle "wf-op"');
    }
    expect((await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen to release", harness } as never, recover)).status).toBe("ok");
    expect((await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release", harness } as never, recover)).status).toBe("ok");
    const applied = await execCleanupOk({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  });

  test("a running lifecycle's release needs no reopen, and active checkout blocks completion", async () => {
    const { ctx, checkout, harness, completionRefusal } = await operationCheckoutFixture({ state: "active", completed: true });
    expect(completionRefusal?.message).toContain("active operation checkout");
    expect(completionRefusal?.message).toContain("a completed lifecycle is never amended");
    const checkoutRef = realpathSync(checkout);
    const dry = await execCleanupOk({ workflow: "wf-op", harness }, ctx);
    const expected = renderRecovery("cleanup.refuse.operation-active", {
      workflow_id: "wf-op", selected_workflow: "wf-op", status: "running", path: checkoutRef, active_checkout_paths: [checkoutRef], harness, repo_root: realpathSync(ctx.cwd),
    });
    expect(cleanupNotes(dry.data)).toContain(expected);
    expect(expected).not.toContain("mstar workflow resume");
  });

  test.each([
    { name: "stopped", opts: { moved: true, stopped: true }, needsReopen: true },
    { name: "failed", opts: { moved: true, failed: true }, needsReopen: true },
    { name: "running", opts: { moved: true }, needsReopen: false },
    { name: "paused", opts: { moved: true, paused: true }, needsReopen: false },
  ])("cleanup names a $name changed holder's recovery and clears after execution", async ({ opts, needsReopen }) => {
    const { ctx, checkout, harness } = await operationCheckoutFixture(opts);
    const checkoutRef = realpathSync(checkout);
    const dry = await execCleanupOk({ workflow: "wf-op", harness }, ctx);
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
    const note = expectNote(dry.data, (candidate) => candidate.includes("moved since workflow wf-op released it"));
    const activeAt = note.indexOf(`mstar worktree register --workflow ${q("wf-op")} --path ${q(checkoutRef)} --purpose <purpose> --status active`);
    const releaseAt = note.indexOf(`mstar worktree register --workflow ${q("wf-op")} --path ${q(checkoutRef)} --purpose <purpose> --status released`);
    expect(activeAt).toBeGreaterThanOrEqual(0);
    expect(releaseAt).toBeGreaterThan(activeAt);
    expect(note).toContain(retryOf("wf-op", harness));
    const recover = { ...ctx, sessionId: "coordinator-op" };
    if (needsReopen) {
      const reopenAt = note.indexOf(`mstar workflow resume --workflow ${q("wf-op")} --reason <text> --harness ${q(harness)}`);
      expect(reopenAt).toBeGreaterThanOrEqual(0);
      expect(activeAt).toBeGreaterThan(reopenAt);
      expect((await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen", harness } as never, recover)).status).toBe("ok");
    } else {
      expect(note).not.toContain("mstar workflow resume");
    }
    expect((await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "active", reason: "reactivate", harness } as never, recover)).status).toBe("ok");
    expect((await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "released", reason: "release", harness } as never, recover)).status).toBe("ok");
    const applied = await execCleanupOk({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(cleanupRows(applied.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
    expect(existsSync(checkout)).toBe(false);
  }, 30_000);

  test("cleanup names a completed changed holder's non-reactivation recovery", async () => {
    const { ctx, checkout, harness, head, completionRefusal } = await operationCheckoutFixture({ moved: true, completed: true });
    expect(completionRefusal).toBeUndefined();
    const checkoutRef = realpathSync(checkout);
    const dry = await execCleanupOk({ workflow: "wf-op", harness }, ctx);
    const note = expectNote(dry.data, (candidate) => candidate.includes("moved since workflow wf-op released it"));
    expect(note).toContain("never reopened");
    expect(note).not.toContain("--status active");
    expect(note).not.toContain("mstar workflow resume");
    expect(note).toContain(`detached head ${head}`);
    const restoreAt = note.indexOf(`git -C ${q(checkoutRef)} checkout --detach ${q(head)}`);
    const retryAt = note.indexOf(retryOf("wf-op", harness));
    const discardAt = note.indexOf(`mstar workflow cleanup --workflow ${q("wf-op")} --reason <text> --harness ${q(harness)}`);
    expect(restoreAt).toBeGreaterThanOrEqual(0);
    expect(retryAt).toBeGreaterThan(restoreAt);
    expect(discardAt).toBeGreaterThan(retryAt);

    const reopen = await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen completed", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(reopen).toMatchObject({ status: "refused", code: "workflow.resume-completed" });

    git(["checkout", "-q", "--detach", head], checkout);
    await execCleanupOk({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(existsSync(checkout)).toBe(false);
  }, 30_000);

  test.each([
    { name: "delivery claim removes checkout after discard", sibling: (checkout: string) => ({ delivery_kind: "development", branch: { base: "main", target: "main" }, delivery_worktree_path: checkout, plans: [] }), status: "stopped" as const, expected: "cleanup.remove.merged" },
    { name: "multiple claims stay foreign after discard", sibling: (checkout: string) => ({ delivery_kind: "development", branch: { base: "main", target: "main" }, plans: [{ id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "Done", metadata: { worktree_path: checkout } }, { id: "plan-b", title: "Plan B", file: "plans/plan-b.md", status: "Done", metadata: { worktree_path: checkout } }] }), status: "running" as const, expected: "cleanup.refuse.foreign-worktree" },
    { name: "single covering claim removes checkout after discard", sibling: (checkout: string) => ({ delivery_kind: "development", branch: { base: "main", target: "main" }, plans: [{ id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "Done", metadata: { worktree_path: checkout } }] }), status: "running" as const, expected: "cleanup.remove.merged" },
  ])("cleanup completed-holder discard housekeeping: $name", async ({ sibling, status, expected }) => {
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    const checkoutRef = realpathSync(checkout);
    await seedSiblingWorkflow(storeContext, "wf-other", "iteration", sibling(checkout), status);
    expect((await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard", harness } as never, { ...ctx, sessionId: "coordinator-op" })).status).toBe("ok");
    const after = await execCleanupOk({ workflow: "wf-other", harness, apply: true }, ctx);
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, reason: expected }));
    expect(existsSync(checkout)).toBe(expected !== "cleanup.remove.merged");
  }, 30_000);

  test("cleanup leaves contested live owners ambiguous after completed-holder discard", async () => {
    const { ctx, checkout, harness, storeContext } = await operationCheckoutFixture({ moved: true, completed: true });
    const live = git(["rev-parse", "HEAD"], checkout);
    for (const workflowId of ["wf-live-a", "wf-live-b"]) {
      await seedPriorOwner(storeContext, { workflowId, status: "running", path: checkout, head: live, state: "released", recordedAt: "2026-09-27T01:00:00.000Z" });
    }
    expect((await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard", harness } as never, { ...ctx, sessionId: "coordinator-op" })).status).toBe("ok");
    const after = await execCleanupOk({ workflow: "wf-live-a", harness, apply: true }, ctx);
    expect(cleanupRows(after.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(checkout), verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
    expect(existsSync(checkout)).toBe(true);
  }, 30_000);

  test("cleanup names a completed sibling owner and reconsiders a superseded sibling record after discard", async () => {
    const a = await operationCheckoutFixture({ moved: true, completed: true });
    await seedSiblingWorkflow(a.storeContext, "wf-closed", "plan", { delivery_kind: "verification/report-only", completion_policy: "acceptance report", branch: { base: "main", target: "main" }, delivery_worktree_path: a.checkout, plans: [] }, "completed");
    expect((await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard", harness: a.harness } as never, { ...a.ctx, sessionId: "coordinator-op" })).status).toBe("ok");
    expect(cleanupRows((await execCleanupOk({ workflow: "wf-closed", harness: a.harness }, a.ctx)).data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(a.checkout), verdict: "remove", reason: "cleanup.remove.merged" }));

    const b = await operationCheckoutFixture({ moved: true, completed: true, prior: { status: "stopped" } });
    expect((await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard", harness: b.harness } as never, { ...b.ctx, sessionId: "coordinator-op" })).status).toBe("ok");
    expect(cleanupRows((await execCleanupOk({ workflow: "wf-prior", harness: b.harness }, b.ctx)).data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(b.checkout), verdict: "refuse", reason: "cleanup.refuse.operation-changed" }));
  }, 30_000);

  test("cleanup keeps closed protective-only and mixed claims non-authorizing", async () => {
    const frozen = await operationCheckoutFixture({ moved: true, completed: true });
    const frozenRef = realpathSync(frozen.checkout);
    await seedSiblingWorkflow(frozen.storeContext, "wf-frozen", "plan", {
      branch: { base: "main", target: "main" },
      plans: [{ id: "plan-frozen", title: "Frozen", file: "plans/plan-frozen.md", status: "Done", metadata: { cleanup_protective_worktree_paths: [frozen.checkout] } }],
    });
    expect((await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard", harness: frozen.harness } as never, { ...frozen.ctx, sessionId: "coordinator-op" })).status).toBe("ok");
    const frozenRes = await execCleanupOk({ workflow: "wf-frozen", harness: frozen.harness, apply: true }, frozen.ctx);
    expect(cleanupRows(frozenRes.data).some((r) => r.ref === frozenRef && r.verdict === "remove")).toBe(false);
    expect(expectNote(frozenRes.data, (n) => n.includes("cleanup_protective_worktree_paths") && n.includes("plan-frozen"))).toContain(`mstar workflow resume --workflow ${q("wf-frozen")}`);

    const mixed = await operationCheckoutFixture({ completed: true, protective: true });
    const mixedRes = await execCleanupOk({ workflow: "wf-op", harness: mixed.harness, apply: true }, mixed.ctx);
    expect(cleanupRows(mixedRes.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(mixed.checkout), verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
    const mixedNote = expectNote(mixedRes.data, (n) => n.includes("cleanup_protective_worktree_paths") && n.includes("plan-op"));
    expect(mixedNote).toContain("this completed lifecycle's protection cannot currently be revised or reopened");
    expect(existsSync(mixed.checkout)).toBe(true);

    const compOnly = await operationCheckoutFixture({ moved: true, completed: true });
    await seedSiblingWorkflow(compOnly.storeContext, "wf-frozen", "plan", {
      delivery_kind: "verification/report-only", completion_policy: "acceptance report", branch: { base: "main", target: "main" },
      plans: [{ id: "plan-frozen", title: "Frozen", file: "plans/plan-frozen.md", status: "Done", metadata: { cleanup_protective_worktree_paths: [compOnly.checkout] } }],
    }, "completed");
    expect((await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard", harness: compOnly.harness } as never, { ...compOnly.ctx, sessionId: "coordinator-op" })).status).toBe("ok");
    const compRes = await execCleanupOk({ workflow: "wf-frozen", harness: compOnly.harness, apply: true }, compOnly.ctx);
    expect(expectNote(compRes.data, (n) => n.includes("cleanup_protective_worktree_paths") && n.includes("plan-frozen"))).toContain("this terminal lifecycle's protection is not currently revisable and is not deletion authority");
    expect(existsSync(compOnly.checkout)).toBe(true);
  }, 30_000);

  test("cleanup names completed changed holder's named-branch recovery and executes spaced shell restores", async () => {
    const branch = "validation/named";
    const named = await operationCheckoutFixture({ completed: true, namedBranch: branch });
    const namedRef = realpathSync(named.checkout);
    const namedNote = expectNote((await execCleanupOk({ workflow: "wf-op", harness: named.harness }, named.ctx)).data, (n) => n.includes("moved since workflow wf-op released it"));
    expect(namedNote).not.toContain("--detach");
    expect(namedNote).toContain(`branch ${branch} at head ${named.head}`);
    git(["checkout", "-q", "--detach", named.head], named.checkout);
    expect(cleanupRows((await execCleanupOk({ workflow: "wf-op", harness: named.harness }, named.ctx)).data)).toContainEqual(expect.objectContaining({ ref: namedRef, reason: "cleanup.refuse.operation-changed" }));
    execFileSync("sh", ["-c", /\((git -C [^()]+)\)/.exec(namedNote)![1]!], { cwd: named.ctx.cwd, encoding: "utf8" });
    await execCleanupOk({ workflow: "wf-op", harness: named.harness, apply: true }, named.ctx);
    expect(existsSync(named.checkout)).toBe(false);

    const spaced = await operationCheckoutFixture({ moved: true, completed: true, spaced: true });
    const spacedNote = expectNote((await execCleanupOk({ workflow: "wf-op", harness: spaced.harness }, spaced.ctx)).data, (n) => n.includes("moved since workflow wf-op released it"));
    execFileSync("sh", ["-c", /\((git -C [^();]+ checkout --detach [^();]+)\)/.exec(spacedNote)![1]!], { cwd: spaced.ctx.cwd, encoding: "utf8" });
    await execCleanupOk({ workflow: "wf-op", harness: spaced.harness, apply: true }, spaced.ctx);
    expect(existsSync(spaced.checkout)).toBe(false);
  });

  test("cleanup's emitted workflow recovery keeps spaced path and harness as single shell arguments", async () => {
    const { ctx, checkout, harness } = await operationCheckoutFixture({ moved: true, spaced: true });
    const checkoutRef = realpathSync(checkout);
    const note = expectNote((await execCleanupOk({ workflow: "wf-op", harness }, ctx)).data, (n) => n.includes("moved since workflow wf-op released it"));
    const emitted = /mstar worktree register [^]*?--purpose <purpose> --status active [^]*?--harness '[^']*'/.exec(note)![0];
    const bin = path.join(ctx.cwd, "bin");
    mkdirSync(bin, { recursive: true });
    const argvFile = path.join(ctx.cwd, "argv.txt");
    const stub = path.join(bin, "mstar");
    writeFileSync(stub, `#!/bin/sh\nprintf '%s\\n' "$@" > ${q(argvFile)}\n`);
    chmodSync(stub, 0o755);
    execFileSync("sh", ["-c", emitted.replace("<text>", "fixture-reason").replace("<purpose>", "validation")], { cwd: ctx.cwd, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
    const argv = readFileSync(argvFile, "utf8").trim().split("\n");
    expect(argv[argv.indexOf("--path") + 1]).toBe(checkoutRef);
    expect(argv[argv.indexOf("--harness") + 1]).toBe(harness);

    const retry = /then rerun (mstar worktree cleanup[^;]*)/.exec(note)![1]!;
    const retryArgvFile = path.join(ctx.cwd, "retry-argv.txt");
    writeFileSync(stub, `#!/bin/sh\nprintf '%s\\n' "$@" > ${q(retryArgvFile)}\n`);
    execFileSync("sh", ["-c", retry], { cwd: ctx.cwd, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
    const retryArgv = readFileSync(retryArgvFile, "utf8").trim().split("\n");
    expect(retryArgv[retryArgv.indexOf("--workflow") + 1]).toBe("wf-op");
    expect(retryArgv[retryArgv.indexOf("--harness") + 1]).toBe(harness);
  });

  test("cleanup's restore alternative clears a checkout blocked by an unfinished plan's branch claim", async () => {
    const { ctx, checkout, harness, head } = await operationCheckoutFixture({ blocked: "feature/reserved" });
    const checkoutRef = realpathSync(checkout);
    const note = expectNote((await execCleanupOk({ workflow: "wf-op", harness }, ctx)).data, (n) => n.includes("moved since workflow wf-op released it"));
    const refused = await definition("worktree.register").execute({ workflow: "wf-op", purpose: "validation", path: checkoutRef, status: "active", reason: "reactivate", harness } as never, { ...ctx, sessionId: "coordinator-op" });
    expect(refused.status).toBe("refused");
    execFileSync("sh", ["-c", /\((git -C [^();]+ checkout --detach [^();]+)\)/.exec(note)![1]!], { cwd: ctx.cwd, encoding: "utf8" });
    expect(git(["rev-parse", "HEAD"], checkout)).toBe(head);
    await execCleanupOk({ workflow: "wf-op", harness, apply: true }, ctx);
    expect(existsSync(checkout)).toBe(false);
  }, 20_000);

  test("cleanup ignores a superseded released owner after a later handoff and handles replay", async () => {
    for (const status of ["running", "stopped", "completed"] as const) {
      const { ctx, checkout, harness } = await operationCheckoutFixture({ prior: { status } });
      const checkoutRef = realpathSync(checkout);
      const dry = await execCleanupOk({ workflow: "wf-op", harness }, ctx);
      expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
      expect(expectNote(dry.data, (n) => n.includes("superseded") && n.includes("wf-prior"))).toContain("2026-09-27T01:00:00.000Z");
      const all = await execCleanupOk({ workflow: "wf-op", harness, allWorkflows: true }, ctx);
      expect(cleanupRows(all.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: checkoutRef, verdict: "remove", reason: "cleanup.remove.merged" }));
      const prior = await execCleanupOk({ workflow: "wf-prior", harness }, ctx);
      expect(cleanupRows(prior.data).some((row) => row.kind === "worktree" && row.ref === checkoutRef)).toBe(false);
      await execCleanupOk({ workflow: "wf-op", harness, apply: true }, ctx);
      expect(existsSync(checkout)).toBe(false);
    }
  }, 20_000);

  test("cleanup scoped to a superseded holder never selects the checkout its successor owns", async () => {
    const ctx = context();
    initGitRepo(ctx.cwd);
    const checkout = path.join(ctx.cwd, "worktrees", "handoff");
    mkdirSync(path.dirname(checkout), { recursive: true });
    git(["worktree", "add", "-q", "-b", "review/handoff", checkout], ctx.cwd);
    writeFileSync(path.join(checkout, "review.txt"), "review\n");
    git(["add", "-A"], checkout);
    git(["commit", "-q", "-m", "review"], checkout);
    git(["merge", "-q", "--ff-only", "review/handoff"], ctx.cwd);
    const checkoutRef = realpathSync(checkout);
    const { harness, storeContext } = await initHarnessStore(ctx.cwd);
    const base = Date.parse("2027-03-01T00:00:00.000Z");
    setSystemTime(new Date(base));
    try {
      const holderA = await runningWorkflow(storeContext, "wf-a");
      await checkoutWrite(storeContext, "wf-a", holderA, "op-a-record", { kind: "checkout", path: checkoutRef, purpose: "review", reason: "A" });
      await checkoutWrite(storeContext, "wf-a", holderA, "op-a-release", { kind: "checkout", path: checkoutRef, state: "released", reason: "A rel" });
      setSystemTime(new Date(base + 3_600_000));
      const holderB = await runningWorkflow(storeContext, "wf-b");
      await checkoutWrite(storeContext, "wf-b", holderB, "op-b-record", { kind: "checkout", path: checkoutRef, purpose: "review", reason: "B" });
      await checkoutWrite(storeContext, "wf-b", holderB, "op-b-release", { kind: "checkout", path: checkoutRef, state: "released", reason: "B rel" });
      setSystemTime(new Date(base + 7_200_000));
      await checkoutWrite(storeContext, "wf-a", holderA, "op-a-retry", { kind: "checkout", path: checkoutRef, state: "released", reason: "A rel" });

      expect(cleanupRows((await execCleanupOk({ workflow: "wf-a", harness, apply: true }, ctx)).data)).toEqual([]);
      expect(existsSync(checkout)).toBe(true);
      await execCleanupOk({ workflow: "wf-b", harness, apply: true }, ctx);
      expect(existsSync(checkout)).toBe(false);
    } finally {
      setSystemTime();
    }
  }, 30_000);

  test("cleanup keeps active earlier claim ahead of later release and names active holder in superseded note", async () => {
    const a = await operationCheckoutFixture({ prior: { status: "running", state: "active" } });
    const dry = await execCleanupOk({ workflow: "wf-prior", harness: a.harness }, a.ctx);
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(a.checkout), verdict: "refuse", reason: "cleanup.refuse.operation-active" }));

    const b = await operationCheckoutFixture({ prior: { status: "running" } });
    await seedPriorOwner(b.storeContext, { workflowId: "wf-live", status: "running", path: b.checkout, head: b.head, state: "active", recordedAt: "2026-09-27T00:20:00.000Z" });
    const note = expectNote((await execCleanupOk({ workflow: "wf-live", harness: b.harness }, b.ctx)).data, (n) => n.includes("superseded") && n.includes("wf-prior"));
    expect(note).toContain("the current active ownership of workflow wf-live");
    expect(note).toContain("wf-op");
  }, 30_000);

  test.each([
    { tie: { head: "stale" as const, status: "running" as const }, verdict: "refuse", reason: "cleanup.refuse.operation-changed" },
    { tie: { head: "live" as const, status: "running" as const }, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" },
    { tie: { head: "live" as const, status: "stopped" as const }, verdict: "remove", reason: "cleanup.remove.merged" },
  ])("cleanup tied latest released records: $reason", async ({ tie, verdict, reason }) => {
    const fx = await operationCheckoutFixture({ tie });
    const res = await execCleanupOk({ workflow: "wf-op", harness: fx.harness }, fx.ctx);
    expect(cleanupRows(res.data)).toContainEqual(expect.objectContaining({ kind: "worktree", ref: realpathSync(fx.checkout), verdict, reason }));
  });

  test("cleanup protective paths: Done row retention, paused resume-and-release, mixed stopped/failed recovery, and withheld closed attribution", async () => {
    const done = await operationCheckoutFixture({ protective: true });
    const doneRef = realpathSync(done.checkout);
    const doneDry = await execCleanupOk({ workflow: "wf-op", harness: done.harness }, done.ctx);
    expect(cleanupRows(doneDry.data)).toContainEqual(expect.objectContaining({ ref: doneRef, verdict: "refuse", reason: "cleanup.refuse.protective-path" }));
    expect(cleanupNotes(doneDry.data)).toContain(renderRecovery("cleanup.refuse.protective-path", {
      workflow_id: "wf-op", plan_id: "plan-op", selected_workflow: "wf-op", status: "running", path: doneRef, harness: done.harness, repo_root: realpathSync(done.ctx.cwd),
    }));

    const paused = await operationCheckoutFixture({ protective: true, paused: true });
    const pausedRef = realpathSync(paused.checkout);
    const pausedNote = expectNote((await execCleanupOk({ workflow: "wf-op", harness: paused.harness }, paused.ctx)).data, (n) => n.includes("mstar workflow resume"));
    expect(pausedNote.indexOf("mstar plan prepare")).toBeGreaterThan(pausedNote.indexOf("mstar workflow resume"));
    const pRec = { ...paused.ctx, sessionId: "coordinator-op" };
    expect((await definition("workflow.resume").execute({ workflow: "wf-op", harness: paused.harness, reason: "resume" } as never, pRec)).status).toBe("ok");
    expect((await definition("plan.prepare").execute({ workflow: "wf-op", plan: "plan-op", harness: paused.harness, unprotectWorktreePath: pausedRef } as never, pRec)).status).toBe("ok");
    await execCleanupOk({ workflow: "wf-op", harness: paused.harness, apply: true }, paused.ctx);
    expect(existsSync(paused.checkout)).toBe(false);

    const closed = await operationCheckoutFixture({ closedProtective: true });
    const closedDry = await execCleanupOk({ workflow: "wf-op", harness: closed.harness }, closed.ctx);
    expect(cleanupNotes(closedDry.data).some((n) => n.includes("plan plan-closed of workflow wf-closed"))).toBe(false);
  });

  test.each(["stopped", "failed"] as const)("cleanup mixed protective row (%s) recovers through reopen, unprotect, and rerun (and second close for same-row)", async (status) => {
    const fx = await operationCheckoutFixture({ protective: true, ...(status === "stopped" ? { stopped: true } : { failed: true }) });
    const ref = realpathSync(fx.checkout);
    const dry = await execCleanupOk({ workflow: "wf-op", harness: fx.harness }, fx.ctx);
    expect(cleanupRows(dry.data)).toContainEqual(expect.objectContaining({ ref, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" }));
    const note = expectNote(dry.data, (n) => n.includes("cleanup_protective_worktree_paths") && n.includes("plan-op"));
    expect(note.indexOf("mstar plan prepare")).toBeGreaterThan(note.indexOf("mstar workflow resume"));
    const rec = { ...fx.ctx, sessionId: "coordinator-op" };
    expect((await definition("workflow.resume").execute({ workflow: "wf-op", reason: "reopen", harness: fx.harness } as never, rec)).status).toBe("ok");
    expect((await definition("plan.prepare").execute({ workflow: "wf-op", plan: "plan-op", harness: fx.harness, unprotectWorktreePath: ref } as never, rec)).status).toBe("ok");
    await execCleanupOk({ workflow: "wf-op", harness: fx.harness, apply: true }, fx.ctx);
    expect(existsSync(fx.checkout)).toBe(false);

    const same = await operationCheckoutFixture({ moved: true, completed: true });
    const sameRef = realpathSync(same.checkout);
    await seedSiblingWorkflow(same.storeContext, "wf-frozen", "plan", {
      branch: { base: "main", target: "main" },
      plans: [{ id: "plan-frozen", title: "Frozen", file: "plans/plan-frozen.md", status: "Done", metadata: { worktree_path: same.checkout, cleanup_protective_worktree_paths: [same.checkout] } }],
    }, status);
    expect((await definition("workflow.cleanup").execute({ workflow: "wf-op", reason: "discard", harness: same.harness } as never, { ...same.ctx, sessionId: "coordinator-op" })).status).toBe("ok");
    const sameDry = await execCleanupOk({ workflow: "wf-frozen", harness: same.harness }, same.ctx);
    const sameNote = expectNote(sameDry.data, (n) => n.includes("plan-frozen"));
    expect(sameNote).toContain(`--outcome ${status}`);
    const fRec = { ...same.ctx, sessionId: "coordinator-wf-frozen" };
    expect((await definition("workflow.resume").execute({ workflow: "wf-frozen", reason: "reopen", harness: same.harness } as never, fRec)).status).toBe("ok");
    expect((await definition("plan.prepare").execute({ workflow: "wf-frozen", plan: "plan-frozen", harness: same.harness, unprotectWorktreePath: sameRef } as never, fRec)).status).toBe("ok");
    expect(cleanupRows((await execCleanupOk({ workflow: "wf-frozen", harness: same.harness, apply: true }, same.ctx)).data)).toContainEqual(expect.objectContaining({ ref: sameRef, reason: "cleanup.refuse.non-terminal" }));
    expect((await definition("workflow.close").execute({ workflow: "wf-frozen", outcome: status, reason: "close", harness: same.harness } as never, fRec)).status).toBe("ok");
    await execCleanupOk({ workflow: "wf-frozen", harness: same.harness, apply: true }, same.ctx);
    expect(existsSync(same.checkout)).toBe(false);
  }, 20_000);

  test("cleanup retains a checkout whose head becomes unreadable after the plan and aborts on cancelled probe", async () => {
    const a = await orderingFixture();
    const featureTip = git(["rev-parse", "feature/a"], a.repo);
    a.ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      if (!request.argv.includes("worktree") || !request.argv.includes("list") || probePhase(request) !== "phase") return reply;
      let within = false;
      return { ...reply, stdout: reply.stdout.split("\n").filter((line) => { if (line.startsWith("worktree ")) within = line.endsWith("/worktrees/attached"); return !(within && line.startsWith("HEAD ")); }).join("\n") };
    };
    const r1 = await execCleanup({ workflow: "wf-b", harness: a.harness, allWorkflows: true, remote: true, apply: true }, { ...a.ctx, cwd: a.repo });
    expect(r1.status).toBe("refused");
    expect(r1.message).toContain(`${featureTip}/feature/a -> unreadable/feature/a`);
    expect(existsSync(a.attached)).toBe(true);

    const b = await cleanupFixture(true, { origin: true, layer: true });
    b.ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "gh") throw Object.assign(new Error("process admission cancelled"), { code: "command.cancelled" });
      return spawnProcess(request);
    };
    expect(await execCleanup({ workflow: "wf-smoke", harness: path.join(b.ctx.cwd, ".mstar"), apply: true }, b.ctx)).toMatchObject({ status: "refused", code: "command.cancelled" });
    expect(existsSync(b.worktree)).toBe(true);
  }, 30_000);

  test("review setup rejects ambiguous, missing, non-repo, fetch-failed, add-failed, unexpected, signaled, and aborted modes", async () => {
    const { ctx, repo, commit } = setupRepo();
    const execute = definition("review.prepare").execute;
    expect(await execute({}, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2, message: "usage: review prepare requires exactly one of --pr, --branch, --diff, --working-tree, or --commit" });
    expect(await execute({ pr: "42", branch: "feature/topic" }, ctx)).toMatchObject({ status: "usage", exitCode: 2 });
    expect(await execute({ branch: "missing/topic" }, ctx)).toMatchObject({ status: "refused", code: "prreview.setup.fetch-failed", exitCode: 1, retryable: true });
    expect(await execute({ branch: "feature/topic" }, context())).toMatchObject({ status: "refused", code: "prreview.setup.not-a-repository", exitCode: 1, retryable: true });
    expect(await execute({ branch: "feature/topic" }, { ...ctx, signal: AbortSignal.abort() })).toMatchObject({ status: "refused", code: "command.cancelled" });

    ctx.effects.spawn = async (request) => (request.argv[0] === "git" && request.argv[1] === "fetch" ? { exitCode: 128, signal: null, stdout: "", stderr: "fatal: Authentication failed for 'origin'" } : spawnProcess(request));
    expect(await execute({ branch: "feature/topic", targetPath: path.join(repo, ".worktrees", "fetch-fail") }, ctx)).toMatchObject({ status: "refused", code: "prreview.setup.fetch-failed", details: { fetchError: expect.stringContaining("Authentication failed") } });

    ctx.effects.spawn = async (request) => (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "add" ? { exitCode: 128, signal: null, stdout: "", stderr: "fatal: '/tmp/review' already exists" } : spawnProcess(request));
    expect(await execute({ branch: "feature/topic", targetPath: path.join(repo, ".worktrees", "add-fail") }, ctx)).toMatchObject({ status: "refused", code: "prreview.setup.worktree-add-failed", details: { worktreePath: path.join(repo, ".worktrees", "add-fail") } });

    ctx.effects.spawn = async () => { throw new TypeError("spawn exploded"); };
    expect(await execute({ branch: "feature/topic" }, ctx)).toMatchObject({ status: "error", code: "command.internal", category: "internal", cause: "command.internal", commitState: "unknown", retryable: false });

    ctx.effects.spawn = async (request) => (request.argv[0] === "git" && request.argv[1] === "symbolic-ref" && request.argv[2] === "refs/remotes/origin/HEAD" ? { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "" } : spawnProcess(request));
    expect(await execute({ branch: "feature/topic", targetPath: path.join(repo, ".worktrees", "signaled") }, ctx)).toMatchObject({ status: "refused", code: "prreview.setup.probe-signaled", exitCode: 1 });
    expect(await execute({ commit, targetPath: path.join(repo, ".worktrees", "signal-commit") }, ctx)).toMatchObject({ status: "refused", code: "prreview.setup.probe-signaled", exitCode: 1 });
    expect(existsSync(path.join(repo, ".worktrees", "signal-commit"))).toBe(false);
  }, 30_000);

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
        if (adds === 1) { reached.resolve(); await release.promise; }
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
    expect(second).toMatchObject({ status: "ok", data: { worktreePath: target } });
    expect(firstResult).toMatchObject({ status: "refused", code: "prreview.setup.worktree-add-failed", exitCode: 1, details: { worktreePath: target } });
    expect(git(["worktree", "list", "--porcelain"], repo).split(/\r?\n/).filter((line) => line === `worktree ${realpathSync(target)}`)).toHaveLength(1);
    expect(readdirSync(path.dirname(target)).sort()).toEqual([".collision.prreview.diff", ".collision.prreview.json", "collision"]);
    expect(calls.some((argv) => argv.includes("prune") || argv.includes("-D") || argv.includes("remove"))).toBe(false);
  });

  test("review setup accepts PR, branch, commit, diff, and working-tree modes", async () => {
    const { ctx, repo, commit } = setupRepo();
    await withGhBin(ctx, "#!/bin/sh\nprintf 'main\\n'\n", async () => {
      const execute = definition("review.prepare").execute;
      expect(await execute({ pr: "42", targetPath: path.join(repo, ".worktrees", "pr") }, ctx)).toMatchObject({ status: "ok", data: { worktreePath: path.join(repo, ".worktrees", "pr") } });
      expect(await execute({ branch: "feature/topic", targetPath: path.join(repo, ".worktrees", "branch") }, ctx)).toMatchObject({ status: "ok", data: { worktreePath: path.join(repo, ".worktrees", "branch") } });
      expect(await execute({ commit, targetPath: path.join(repo, ".worktrees", "commit") }, ctx)).toMatchObject({ status: "ok", data: { worktreePath: path.join(repo, ".worktrees", "commit") } });
      expect(await execute({ diff: true }, ctx)).toMatchObject({ status: "ok", data: { worktreePath: git(["rev-parse", "--show-toplevel"], repo) } });
      writeFileSync(path.join(repo, "uncommitted.txt"), "worktree\n");
      expect(await execute({ workingTree: true }, ctx)).toMatchObject({ status: "ok", data: { worktreePath: git(["rev-parse", "--show-toplevel"], repo) } });
    });
  }, 30_000);

  test("review setup rollback removes its own clean checkout without a global prune", async () => {
    const { ctx, repo, commit } = setupRepo();
    const target = prepareReviewTarget(repo, "clean-rollback");
    const calls: string[][] = [];
    ctx.effects.spawn = async (request) => { calls.push([...request.argv]); return spawnProcess(request); };
    const result = await definition("review.prepare").execute({ commit, targetPath: target }, ctx);
    expect(result.status).toBe("refused");
    expect(result.code).not.toBe("prreview.setup.rollback-incomplete");
    expect(existsSync(target)).toBe(false);
    expect(git(["worktree", "list", "--porcelain"], repo)).not.toContain(target);
    expect(calls.some((argv) => argv.includes("prune") || argv.includes("-D"))).toBe(false);
  });

  test.each([
    { name: "spaced paths", prefix: "process family ", wtName: "dirty rollback" },
    { name: "plain paths", prefix: "process-family-", wtName: "dirty-rollback" },
  ])("review setup rollback retains a dirty checkout with exact recovery ($name)", async ({ prefix, wtName }) => {
    const { ctx, repo, commit } = setupRepo(mkdtempSync(path.join(os.tmpdir(), prefix)));
    const target = prepareReviewTarget(repo, wtName);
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
    const repoRoot = String(result.details?.repo_root ?? "");
    if (wtName.includes(" ")) expect(result.message).toContain(`then remove it with git -C '${repoRoot}' worktree remove '${target}'`);
    if (result.status === "refused") {
      expect(result.next).toEqual([
        ["git", "-C", target, "stash", "push", "--include-untracked", "-m", "review-setup-rollback"],
        ["git", "-C", repoRoot, "worktree", "remove", target],
        ["mstar", "review", "prepare", "--path", target, "--commit", commit],
      ]);
    }
    expect(existsSync(target)).toBe(true);
  });

  test("review setup retains a detached checkout that became attached, in both detached modes", async () => {
    for (const mode of ["branch", "commit"] as const) {
      const fx = setupRepo();
      const name = `${mode}-attached`;
      const target = prepareReviewTarget(fx.repo, name);
      fx.ctx.effects.spawn = async (request) => {
        const reply = await spawnProcess(request);
        if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "add" && reply.exitCode === 0) {
          execFileSync("git", ["-C", target, "switch", "-q", "-c", name], { stdio: "ignore" });
        }
        return reply;
      };
      const res = mode === "branch"
        ? await definition("review.prepare").execute({ branch: "feature/topic", targetPath: target }, fx.ctx)
        : await definition("review.prepare").execute({ commit: fx.commit, targetPath: target }, fx.ctx);
      expect(res).toMatchObject({ status: "refused", code: "prreview.setup.rollback-incomplete" });
      expect(res.message).toContain("no longer sits at the head and branch this setup created");
      expect(res.message).toContain(`on refs/heads/${name}`);
      expect(existsSync(target)).toBe(true);
    }
  }, 30_000);

  test("review setup rollback retains moved head, unregistered dir, cancelled rollback, and PR branch", async () => {
    const movedFx = setupRepo();
    const movedTarget = prepareReviewTarget(movedFx.repo, "moved-rollback");
    movedFx.ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      if (request.argv[0] === "git" && request.argv[1] === "log") {
        execFileSync("git", ["-c", "user.name=Moved Fixture", "-c", "user.email=moved@example.invalid", "commit", "-q", "--allow-empty", "-m", "moved"], { cwd: movedTarget });
      }
      return reply;
    };
    const movedRes = await definition("review.prepare").execute({ commit: movedFx.commit, targetPath: movedTarget }, movedFx.ctx);
    expect(movedRes).toMatchObject({ status: "refused", code: "prreview.setup.rollback-incomplete" });
    expect(movedRes.message).toContain(git(["rev-parse", "HEAD"], movedTarget));

    const cancelFx = setupRepo();
    const cancelTarget = prepareReviewTarget(cancelFx.repo, "cancel-rollback");
    const controller = new AbortController();
    cancelFx.ctx.effects.spawn = async (request) => {
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "list") controller.abort();
      return spawnProcess(request);
    };
    expect(await definition("review.prepare").execute({ commit: cancelFx.commit, targetPath: cancelTarget }, { ...cancelFx.ctx, signal: controller.signal })).toMatchObject({ status: "refused", code: "command.cancelled" });

    const unregFx = setupRepo();
    const unregTarget = prepareReviewTarget(unregFx.repo, "unregistered");
    unregFx.ctx.effects.spawn = async (request) => {
      const reply = await spawnProcess(request);
      if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "add" && reply.exitCode === 0) {
        for (const entry of readdirSync(path.join(unregFx.repo, ".git", "worktrees"))) rmSync(path.join(unregFx.repo, ".git", "worktrees", entry), { recursive: true, force: true });
      }
      return reply;
    };
    expect((await definition("review.prepare").execute({ commit: unregFx.commit, targetPath: unregTarget }, unregFx.ctx)).message).toContain(`rm -rf ${unregTarget}`);

    const prFx = setupRepo();
    await withGhBin(prFx.ctx, "#!/bin/sh\nprintf 'main\\n'\n", async () => {
      const target = prepareReviewTarget(prFx.repo, "pr-rollback");
      const before = git(["for-each-ref", "--format=%(refname:short)", "refs/heads"], prFx.repo).split(/\r?\n/).filter(Boolean);
      const res = await definition("review.prepare").execute({ pr: "42", targetPath: target }, prFx.ctx);
      expect(res).toMatchObject({ status: "refused", code: "prreview.setup.rollback-incomplete" });
      const created = git(["for-each-ref", "--format=%(refname:short)", "refs/heads"], prFx.repo).split(/\r?\n/).filter((b) => b && !before.includes(b));
      expect(created).toHaveLength(1);
      expect(res.message).toContain(`git -C ${realpathSync(prFx.repo)} branch -D ${created[0]}`);
    });
  }, 30_000);

  test("the rollback identity predicate retains exactly the registration that left the created head or branch", () => {
    const created = { head: "a".repeat(40), branch: "feature/topic" };
    expect(rollbackIdentityBlocker(created, { head: created.head, branch: `refs/heads/${created.branch}` })).toBeUndefined();
    expect(rollbackIdentityBlocker({ head: created.head, branch: "" }, { head: created.head, branch: "" })).toBeUndefined();
    expect(rollbackIdentityBlocker({ head: created.head, branch: "" }, { head: created.head, branch: "refs/heads/attached" })).toEqual({
      created: `${created.head} detached`,
      observed: `${created.head} on refs/heads/attached`,
    });
    expect(rollbackIdentityBlocker(created, { head: "b".repeat(40), branch: `refs/heads/${created.branch}` })).toEqual({
      created: `${created.head} on ${created.branch}`,
      observed: `${"b".repeat(40)} on refs/heads/${created.branch}`,
    });
    expect(rollbackIdentityBlocker({ head: "", branch: created.branch }, { head: created.head, branch: `refs/heads/${created.branch}` })).toEqual({
      created: `unreadable head on ${created.branch}`,
      observed: `${created.head} on refs/heads/${created.branch}`,
    });
  });

  test("cannot resolve the main worktree — refused, not internal", async () => {
    const ctx = context();
    const result = await execCleanup({ workflow: "wf-smoke" }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "worktree.cleanup.refused", exitCode: 1 });
    expect(result.message).toContain("main worktree");
  });

  test("failure classification: sdd.exec uncoded/aborted, missing harness, TypeError, SIGSEGV, SIGTERM, remote push stale vs non-stale, and adapters", async () => {
    const sddCtx = context();
    const contextFile = path.join(sddCtx.cwd, "context.json");
    writeFileSync(contextFile, "{ not json");
    expect(await execSdd({ context: contextFile, argv: ["/bin/true"] }, sddCtx)).toMatchObject({ status: "error", code: "command.internal", category: "internal", cause: "command.internal", commitState: "unknown", retryable: false });
    expect(await execSdd({ context: contextFile, argv: ["/bin/true"] }, { ...sddCtx, signal: AbortSignal.abort() })).toMatchObject({ status: "error", code: "command.cancelled", category: "state", cause: "command.cancelled", commitState: "unknown", retryable: false, message: "cancelled" });

    const fx = await cleanupFixture();
    const missingHarness = await execCleanup({ workflow: "wf-smoke", harness: path.join(fx.ctx.cwd, "absent") }, fx.ctx);
    expect(missingHarness.status).toBe("refused");
    expect(missingHarness.code).not.toBe("command.internal");
    expect(missingHarness.message).toContain("No execution store exists");

    fx.ctx.effects.spawn = async (request) => { if (request.argv[0] === "git" && request.argv[1] === "worktree" && request.argv[2] === "list") throw new TypeError("undefined is not a function"); return spawnProcess(request); };
    expect(await execCleanup({ workflow: "wf-smoke", harness: path.join(fx.ctx.cwd, ".mstar") }, fx.ctx)).toMatchObject({ status: "error", code: "command.internal", exitCode: 1, message: "undefined is not a function" });

    fx.ctx.effects.spawn = async () => ({ exitCode: null, signal: "SIGSEGV", stdout: "", stderr: "" });
    expect(await execCleanup({ workflow: "wf-smoke", harness: path.join(fx.ctx.cwd, ".mstar") }, fx.ctx)).toMatchObject({ status: "error", code: "command.internal", exitCode: 1, message: "process terminated by SIGSEGV" });

    fx.ctx.effects.spawn = async () => ({ exitCode: 143, signal: "SIGTERM", stdout: "", stderr: "terminated" });
    expect(await execCleanup({ workflow: "wf-smoke", harness: path.join(fx.ctx.cwd, ".mstar") }, { ...fx.ctx, signal: AbortSignal.abort() })).toMatchObject({ code: "command.cancelled", exitCode: 1 });

    const stale = await orderingFixture();
    let moved = false;
    stale.ctx.effects.spawn = async (request) => {
      if (!moved && request.argv[0] === "git" && request.argv[1] === "push" && request.argv.some((arg) => arg.startsWith("--force-with-lease="))) {
        moved = true;
        const second = path.join(stale.ctx.cwd, "second-clone");
        git(["clone", "-q", path.join(stale.ctx.cwd, "origin-repo"), second], stale.ctx.cwd);
        git(["config", "user.email", "process@example.invalid"], second);
        git(["config", "user.name", "Process Test"], second);
        git(["checkout", "-q", "feature/a"], second);
        git(["commit", "-q", "--allow-empty", "-m", "late work"], second);
        git(["push", "-q", "origin", "feature/a"], second);
      }
      return spawnProcess(request);
    };
    expect(await execCleanup({ workflow: "wf-a", harness: stale.harness, allWorkflows: true, remote: true, apply: true }, { ...stale.ctx, cwd: stale.repo })).toMatchObject({ status: "refused", code: "worktree.cleanup.refused", exitCode: 1 });

    const nonStale = await orderingFixture();
    nonStale.ctx.effects.spawn = async (request) => (request.argv[0] === "git" && request.argv[1] === "push" && request.argv.some((arg) => arg.startsWith("--force-with-lease=")) ? { exitCode: 128, signal: null, stdout: "", stderr: "fatal: unable to access: Could not resolve host: github.com\n" } : spawnProcess(request));
    expect((await execCleanup({ workflow: "wf-a", harness: nonStale.harness, allWorkflows: true, remote: true, apply: true }, { ...nonStale.ctx, cwd: nonStale.repo })).code).toBe("command.internal");

    const inv = await orderingFixture();
    inv.ctx.effects.spawn = async (request) => { if (probePhase(request) === "phase") throw new TypeError("cannot read properties of undefined"); return spawnProcess(request); };
    expect(await execCleanup({ workflow: "wf-b", harness: inv.harness, allWorkflows: true, remote: true, apply: true }, { ...inv.ctx, cwd: inv.repo })).toMatchObject({ status: "error", code: "command.internal", message: "cannot read properties of undefined" });

    for (const id of ["worktree.cleanup", "review.cleanup"] as const) {
      expect(failure(id, new Error("boom"), sddCtx)).toMatchObject({ status: "error", code: "command.internal", category: "internal", cause: "command.internal", commitState: "unknown", retryable: false });
      expect(failure(id, new Error("boom"), { ...sddCtx, signal: AbortSignal.abort() })).toMatchObject({ status: "error", code: "command.cancelled", category: "state", cause: "command.cancelled", commitState: "unknown", message: "cancelled" });
    }
  }, 30_000);
});
