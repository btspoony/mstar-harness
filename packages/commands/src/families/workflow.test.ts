import { afterAll, describe, expect, mock, test } from "bun:test";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeCollaborationStore, initializeStore, openStore, readCollaborationAuthority, resolveCollaborationLocation, writeCollaborationBinding } from "@mstar-harness/engine/kernel";
import { readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { basename, dirname, join } from "node:path";
import { executeCommand } from "../definitions.js";
import { shellWord } from "../envelope.js";
import { getWorkflowCommandDefinitions } from "./workflow.js";
import { executeWorkflow, workflowRefusedNext } from "./workflow.impl.js";
import { getCommandSchemas } from "./schema.js";
import { terminalRepairStep } from "./navigation.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { planFrontMatter } from "../../../engine/src/plan-frontmatter.test-support.js";

const WORKFLOW = "plan-anchor";
const PLAN = "plan-anchor";
const SESSION = "anchor-session";

/**
 * Handler-level workflow family cases. The schema layer's own diagnostics are
 * covered by `input-diagnostics.test.ts`; these cases pass admission and prove
 * what the handler does with the admitted value.
 */
function context(): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    sessionId: SESSION,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => {
        throw new Error("unused in workflow family tests");
      },
      openBrowser: async () => {
        throw new Error("unused in workflow family tests");
      },
    },
  };
}

/** A caller holding the coordinator session the repair verb requires. */
function sessionContext(): InvocationContext {
  return { ...context(), sessionId: SESSION };
}

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

/**
 * A temp harness holding one ACTIVE store and the plan document the
 * registration resolves its id and title from.
 */
async function harness(prefix = "workflow-family-"): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  // see packages/commands/src/families/workflow.ts (delivery-worktree resolves the registered branch.base)
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  // see packages/engine/src/application/execution-coordination.ts (assertWorkingBranchIsFeature reads the control branch from HEAD)
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  writeFileSync(
    join(root, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  const harnessDir = join(root, ".mstar");
  mkdirSync(join(harnessDir, "plans"), { recursive: true });
  writeFileSync(join(harnessDir, "plans", "plan-anchor.md"), planFrontMatter("plan-anchor", "# Anchor plan\n"));
  (await initializeStore({ harnessDir })).close();
  await ensureCollaborationAuthority({ harnessDir });
  return harnessDir;
}

function completionFile(harnessDir: string, payload: Record<string, unknown>): string {
  const file = join(dirname(harnessDir), "completion-evidence.json");
  writeFileSync(file, JSON.stringify(payload));
  return file;
}

async function register(harnessDir: string, branches: { base: string; work: string; target: string }): Promise<CommandEnvelope<unknown>> {
  return executeCommand("plan.run", planRunInput({
    workflow: "plan-anchor",
    planId: "plan-anchor",
    planTitle: "Anchor plan",
    planFile: "plans/plan-anchor.md",
    deliveryKind: "development",
    project: "engine",
    branchBase: branches.base,
    branchWork: branches.work,
    branchTarget: branches.target,
    harness: harnessDir,
  }), context());
}

let fixtureOpSeq = 0;
function planRunInput(input: Record<string, unknown>): Record<string, unknown> {
  const harness = typeof input.harness === "string" ? input.harness : undefined;
  const planFile = String(input.planFile ?? "plans/plan-anchor.md");
  return {
    planFile: planFile.startsWith("/") || harness === undefined ? planFile : join(harness, planFile),
    ...(input.deliveryKind === undefined ? {} : { deliveryKind: input.deliveryKind }),
    ...(input.branchBase === undefined ? {} : { branchBase: input.branchBase }),
    ...(input.branchWork === undefined ? {} : { branchWork: input.branchWork }),
    ...(input.branchTarget === undefined ? {} : { branchTarget: input.branchTarget }),
    ...(input.completionPolicy === undefined ? {} : { completionPolicy: input.completionPolicy }),
    ...(harness === undefined ? {} : { harness }),
  };
}

/** Bind the registering identity as coordinator so the repair verb is admitted. */
async function bind(harnessDir: string, workflow: string = WORKFLOW): Promise<void> {
  const authority = await readExecutionAuthority({ harnessDir }, { workflowId: workflow });
  if (!("workflows" in authority.data)) throw new Error("registration did not produce a workflow view");
  const boundWorkflow = authority.data.workflows.find((entry) => entry.state.id === workflow);
  if (boundWorkflow === undefined) throw new Error("registered workflow was absent from the execution view");
  const bound = await executeCommand("workflow.resume", {
    workflow, operation: "anchor-bind", harness: harnessDir,
  } as never, sessionContext());
  expect(bound).toMatchObject({ status: "ok" });
}

/** see packages/engine/src/application/execution-coordination.ts (collaborationTarget) */
async function activateCollaboration(harnessDir: string): Promise<void> {
  const storeContext = { harnessDir };
  const location = resolveCollaborationLocation(storeContext);
  await initializeCollaborationStore(location);
  const db = new DatabaseSync(location.dbPath);
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
  } finally {
    db.close();
  }
  writeCollaborationBinding(storeContext, await readCollaborationAuthority(storeContext));
}

/** see packages/engine/src/application/execution-coordination.ts (requireCompletableStatus) */
async function stepToReview(harnessDir: string, workflow: string): Promise<void> {
  for (const status of ["InProgress", "InReview"] as const) {
    const stepped = await executeCommand("plan.progress", {
      workflow, plan: PLAN, progress: { status, summary: "fixture step", evidence_paths: [] }, harness: harnessDir,
    }, sessionContext());
    expect(stepped).toMatchObject({ status: "ok" });
  }
}

/** see packages/engine/src/domains/workflow/coordination.ts (planAreaRoots) */
function writeEvidenceFiles(harnessDir: string): { qc: string; consolidated: string; acceptance: string } {
  const qc = join(harnessDir, "plans", "qc.md");
  const consolidated = join(harnessDir, "plans", "qc-consolidated.md");
  const acceptance = join(harnessDir, "plans", "acceptance.md");
  for (const file of [qc, consolidated, acceptance]) writeFileSync(file, "# fixture evidence\n");
  return { qc, consolidated, acceptance };
}

type World = Readonly<{ root: string; harness: string; workflow: string; plan: string; ctx: InvocationContext }>;

async function bindIn(harnessDir: string, workflow: string, ctx: InvocationContext): Promise<void> {
  const authority = await readExecutionAuthority({ harnessDir }, { workflowId: workflow });
  if (!("workflows" in authority.data)) throw new Error("fixture: registration produced no workflow view");
  const boundWorkflow = authority.data.workflows.find((entry) => entry.state.id === workflow);
  if (boundWorkflow === undefined) throw new Error("fixture: registered workflow was absent from the execution view");
  const bound = await executeCommand("workflow.resume", {
    workflow,
    operation: `nav-bind-${workflow}`, harness: harnessDir,
  }, ctx);
  if (bound.status !== "ok") throw new Error(`fixture: navigation bind failed: ${JSON.stringify(bound)}`);
}

async function navigationWorld(prefix?: string): Promise<World> {
  const harnessDir = await harness(prefix);
  const ctx = { ...sessionContext(), cwd: dirname(harnessDir) };
  const registered = await executeCommand("plan.run", planRunInput({
    workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
    deliveryKind: "development", project: "engine",
    branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main", harness: harnessDir,
  }), ctx);
  if (registered.status !== "ok") throw new Error(`fixture: registration failed: ${JSON.stringify(registered)}`);
  await bindIn(harnessDir, WORKFLOW, ctx);
  return { root: dirname(harnessDir), harness: harnessDir, workflow: WORKFLOW, plan: PLAN, ctx };
}

/** see packages/commands/src/families/workflow.ts (workflow.config repairs an iteration workflow's compass_ref) */
async function iterationWorld(): Promise<World> {
  const harnessDir = await harness();
  const ctx = { ...sessionContext(), cwd: dirname(harnessDir) };
  const compassRef = "iterations/iter-compass/delivery-compass.md";
  mkdirSync(dirname(join(harnessDir, compassRef)), { recursive: true });
  writeFileSync(join(harnessDir, compassRef),
    "---\niteration_id: iter-compass\nstart_date: 2026-10-01\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [plan-anchor]\n---\n\n## Plans\n\n| plan_id | Name | Status | Notes |\n|---|---|---|---|\n| " + PLAN + " | Anchor plan | Todo | |\n");
  const registered = await executeCommand("iteration.run", {
    compass: compassRef, branchBase: "main", branchTargetIteration: "main", mergePolicy: "reviewed-auto", operation: "fixture-iteration-run",
    harness: harnessDir,
  }, ctx);
  if (registered.status !== "ok") throw new Error(`fixture: iteration registration failed: ${JSON.stringify(registered)}`);
  await bindIn(harnessDir, "iter-compass", ctx);
  return { root: dirname(harnessDir), harness: harnessDir, workflow: "iter-compass", plan: PLAN, ctx };
}

function lifecycle(world: World, status: string): Promise<CommandEnvelope<unknown>> {
  if (status === "failed" || status === "stopped") {
    return executeCommand("workflow.close", {
      workflow: world.workflow, outcome: status, reason: `fixture ${status}`, harness: world.harness,
    }, world.ctx);
  }
  return executeCommand("workflow.resume", {
    operation: `fixture-op-${++fixtureOpSeq}`,
    workflow: world.workflow, harness: world.harness,
  }, world.ctx);
}

/** see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence reads the completed rows and the registered route) */
async function reviewCompleteWorld(): Promise<World> {
  const harnessDir = await harness();
  await activateCollaboration(harnessDir);
  const root = dirname(harnessDir);
  const worktree = join(root, "delivery-checkout");
  execFileSync("git", ["worktree", "add", "-q", "-b", "feature/plan-anchor", worktree], { cwd: root });
  const ctx = { ...sessionContext(), cwd: root };
  const registered = await executeCommand("plan.run", planRunInput({
    workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
    deliveryKind: "development", project: "engine",
    branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main", harness: harnessDir,
  }), ctx);
  if (registered.status !== "ok") throw new Error(`fixture: registration failed: ${JSON.stringify(registered)}`);
  await bindIn(harnessDir, WORKFLOW, ctx);
  const prepared = await executeCommand("plan.prepare", {
    workflow: WORKFLOW, plan: PLAN, worktreePath: worktree, workingBranch: "feature/plan-anchor",
    harness: harnessDir,
  }, ctx);
  if (prepared.status !== "ok") throw new Error(`fixture: plan.prepare failed: ${JSON.stringify(prepared)}`);
  await stepToReview(harnessDir, WORKFLOW);
  const files = writeEvidenceFiles(harnessDir);
  const completed = await executeCommand("plan.done", {
    workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "nav-close-complete",
    file: completionFile(harnessDir, {
      qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
    }),
  }, ctx);
  if (completed.status !== "ok") throw new Error(`fixture: plan.complete failed: ${JSON.stringify(completed)}`);
  return { root, harness: harnessDir, workflow: WORKFLOW, plan: PLAN, ctx };
}

/** see packages/engine/src/domains/workflow/execution-store.ts (execution_workflows / execution_sessions are the header and coordinator rows) */
async function insertWorkflow(
  harnessDir: string,
  state: Record<string, unknown> & { id: string },
  session?: Readonly<{ sessionId: string; state: string }>,
): Promise<void> {
  const store = await openStore({ harnessDir }, "write");
  try {
    const at = "2026-10-01T00:00:00.000Z";
    store.db.prepare(
      "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)",
    ).run(state.id, JSON.stringify({ schema_version: 1, type: "plan", started_at: at, updated_at: at, ...state }), at, at);
    if (state.status !== "completed" && state.status !== "stopped" && state.status !== "failed") {
      store.db.prepare("insert or ignore into execution_registry(workflow_id, entry_json) values (?, ?)").run(
        state.id,
        JSON.stringify({ id: state.id, type: "plan", status: state.status, started_at: at, dir: `workflows/${state.id}` }),
      );
    }
    if (session !== undefined) {
      const meta = store.db.prepare("select authority_epoch as epoch from store_meta where id = 1").get() as { epoch: number };
      const epoch = meta.epoch;
      store.db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, ?, ?)",
      ).run(state.id, session.sessionId, epoch, session.state, at);
    }
  } finally {
    store.close();
  }
}

/** The registry residue a crashed close leaves on an already-terminal header; see packages/engine/src/domains/workflow/execution-discard.ts (discardRefusal) */
async function insertRegistryRow(harnessDir: string, workflow: string, status: string): Promise<void> {
  const store = await openStore({ harnessDir }, "write");
  try {
    const at = "2026-10-01T00:00:00.000Z";
    store.db.prepare("insert or replace into execution_registry(workflow_id, entry_json) values (?, ?)").run(
      workflow,
      JSON.stringify({ id: workflow, type: "plan", status, started_at: at, dir: `workflows/${workflow}` }),
    );
  } finally {
    store.close();
  }
}

/** A plan row as the store holds it; see packages/engine/src/domains/workflow/execution-discard.ts (readDiscardRows) */
async function insertPlanRow(harnessDir: string, workflow: string, planId: string, status: string): Promise<void> {
  const store = await openStore({ harnessDir }, "write");
  try {
    store.db.prepare(
      "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) values (?, ?, 1, 0, ?, '{}')",
    ).run(workflow, planId, JSON.stringify({
      id: planId, plan_id: planId, title: planId, file: `plans/${planId}.md`, status,
    }));
  } finally {
    store.close();
  }
}

function writeJson(root: string, name: string, value: unknown): string {
  const file = join(root, name);
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

/** see packages/engine/src/domains/workflow/execution-discard.ts (a prepared composite intent blocks the discard) */
async function insertPreparedComposite(harnessDir: string, workflow: string, operationId: string): Promise<void> {
  const store = await openStore({ harnessDir }, "write");
  try {
    const meta = store.db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as {
      store_id: string;
      authority_epoch: number;
    };
    const at = new Date().toISOString();
    store.db.prepare(
      "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
        "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
        "values (?, ?, ?, 'residual-add', 'fixture-hash', ?, null, 'fixture', 'fixture-token', 1, '{}', '{}', 'prepared', ?, ?)",
    ).run(meta.store_id, meta.authority_epoch, operationId, workflow, at, at);
  } finally {
    store.close();
  }
}

describe("workflow envelopes carry next", () => {
  test("plan.run names the plan row read with its resolved selectors", async () => {
    const harnessDir = await harness();
    const registered = await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(registered.status).toBe("ok");
    if (registered.status !== "ok") throw new Error(`register failed: ${JSON.stringify(registered)}`);
    expect(registered.next?.[0]).toEqual(expect.arrayContaining([
      "mstar", "plan", "status", "--workflow", WORKFLOW, "--plan", "plan-anchor",
    ]));
  });

  test("a paused lifecycle resumes into running and continues with the row read", async () => {
    const harnessDir = await harness();
    await insertWorkflow(harnessDir, { id: WORKFLOW, status: "paused" }, { sessionId: SESSION, state: "active" });
    const paused = await executeCommand("workflow.resume", {
      workflow: WORKFLOW, reason: "resume the paused lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(paused).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    expect(paused.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
    expect(paused.next?.[0]).toEqual(expect.arrayContaining(["--workflow", WORKFLOW, "--harness", harnessDir]));
  });

  test("a completed lifecycle's continuation is a new registration, never a reopen", async () => {
    // A completed id is create-only: reopening it is refused, so the lawful next
    // step registers a replacement under a new id.
    // see packages/engine/src/domains/workflow/execution-store.ts (resolveCreateWorkflow)
    const harnessDir = await harness();
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)",
      ).run("wf-completed", JSON.stringify({
        id: "wf-completed", schema_version: 1, type: "plan", status: "completed",
        started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z",
      }), "2026-10-01T00:00:00.000Z", "2026-10-01T01:00:00.000Z");
    } finally {
      store.close();
    }
    const refused = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: "wf-completed", reason: "fixture reopen of a completed lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.resume-completed" });
    const retry = refused.next?.[0] ?? [];
    expect(retry.slice(0, 5)).toEqual(["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"]);
    expect(retry.filter((arg) => arg === "--harness")).toHaveLength(1);
  });

  test("a completed development lifecycle's replacement restates its route's required anchors", async () => {
    // see packages/engine/src/domains/workflow/workflow.ts (assertDeliveryRegistrationCoherence)
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const store = await openStore({ harnessDir }, "write");
    try {
      // see packages/engine/src/domains/workflow/execution-store.ts (readExecutionCleanupSnapshots serves the closed header)
      store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.status', 'completed', '$.ended_at', '2026-10-01T01:00:00.000Z') where workflow_id = ?").run(WORKFLOW);
    } finally {
      store.close();
    }
    const refused = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, reason: "fixture reopen of a completed lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.resume-completed" });
    const retry = refused.next?.[0] ?? [];
    // see packages/commands/src/replacement-registration.ts (the closed header supplies the route)
    expect(retry).toEqual(expect.arrayContaining([
      "--delivery-kind", "development", "--branch-work", "feature/plan-anchor", "--branch-target", "main",
    ]));
    expect(retry).not.toContain("--completion-policy");
  });

  test("a reopen from another operator names the preserved holder's recovery, never a bind it cannot win", async () => {
    // Reopening preserves the pre-existing coordinator binding: a different
    // operator's bind is refused against that live holder, so the next step is
    // the audited recovery naming it.
    // see packages/engine/src/application/execution-workflow.ts (reopenExecutionWorkflow)
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("workflow.close", {
      workflow: WORKFLOW, outcome: "failed", reason: "fixture terminal", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    const reopened = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir,
    }, { ...context(), sessionId: "other-operator" });
    expect(reopened).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
    expect(reopened.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--workflow", WORKFLOW, "--prior-session", SESSION]));
    expect(reopened.next?.[0]).not.toContain("plan");
  });

  test("a reopen after terminal adoption names the revoked holder's recovery, never a bind that must refuse", async () => {
    // Adoption terminalizes the header and REVOKES the former holder's row
    // without deleting it, so no live coordinator is projected. The ordinary
    // bind then refuses that revoked row (and the creator fence refuses every
    // other caller), leaving the recovery that names the recorded row as the one
    // step that installs this operator.
    // see packages/engine/src/domains/workflow/execution-store.ts (adoptTerminalWorkflow revokes the holder row)
    const harnessDir = await harness();
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, ?, ?, ?, ?)",
      ).run("wf-adopted", "former-holder", JSON.stringify({
        id: "wf-adopted", schema_version: 1, type: "plan", status: "stopped",
        started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z",
      }), "2026-10-01T00:00:00.000Z", "2026-10-01T01:00:00.000Z");
      store.db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
          "values (?, 'coordinator', ?, (select authority_epoch from store_meta where id = 1), 1, 'revoked', ?)",
      ).run("wf-adopted", "former-holder", "2026-10-01T00:00:00.000Z");
    } finally {
      store.close();
    }
    const reopened = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: "wf-adopted", reason: "fixture reopen after adoption", harness: harnessDir,
    }, sessionContext());
    expect(reopened).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
    expect(reopened.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--prior-session", "former-holder"]));
    expect(reopened.next?.[0]).not.toContain("plan");
    // see packages/commands/src/families/workflow.ts (reopen-not-terminal seat):
    // a fresh invocation before that recovery addresses the same running header
    // and revoked row, so it must name the audited recovery again (with its
    // operator attestation) instead of a bind the engine refuses.
    const repeated = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: "wf-adopted", reason: "fixture second reopen", harness: harnessDir,
    }, sessionContext());
    expect(repeated).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
    expect(repeated.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--prior-session", "former-holder"]));
    expect(repeated.next?.[0]).not.toContain("plan");
  });

  test("a repeated reopen by the recovered active coordinator never renames the revoked predecessor", async () => {
    // The reviewed recovery installs a new ACTIVE coordinator while the former
    // holder's row stays revoked. A later resume by that active coordinator
    // binds cleanly and continues at plan status; the revoked predecessor is
    // history, not a replacement to advertise.
    // see packages/engine/src/domains/workflow/execution-store.ts (readInactiveCoordinatorSessions keeps revoked rows)
    const harnessDir = await harness();
    const store = await openStore({ harnessDir }, "write");
    try {
      const at = "2026-10-01T00:00:00.000Z";
      store.db.prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, ?, ?, ?, ?)",
      ).run("wf-recovered", "former-holder", JSON.stringify({
        id: "wf-recovered", schema_version: 1, type: "plan", status: "running",
        started_at: at, updated_at: at,
      }), at, at);
      store.db.prepare(
        "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) values (?, ?, 1, 0, ?, '{}')",
      ).run("wf-recovered", "plan-a", JSON.stringify({
        id: "plan-a", plan_id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "Todo",
        metadata: { project_id: "_default" },
      }));
      store.db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)")
        .run("wf-recovered", JSON.stringify({ id: "wf-recovered", type: "plan", status: "running", started_at: at, dir: "workflows/wf-recovered" }));
      const epoch = (store.db.prepare("select authority_epoch as epoch from store_meta where id = 1").get() as { epoch: number }).epoch;
      const insert = "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, ?, ?)";
      store.db.prepare(insert).run("wf-recovered", "former-holder", epoch, "revoked", at);
      store.db.prepare(insert).run("wf-recovered", "recovered-holder", epoch, "active", at);
    } finally {
      store.close();
    }
    const resumed = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: "wf-recovered", reason: "fixture repeat reopen", harness: harnessDir,
    }, { ...context(), sessionId: "recovered-holder" });
    expect(resumed).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    expect(resumed.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
    const seatText = `${JSON.stringify(resumed.status === "ok" ? resumed.data : undefined)} ${JSON.stringify(resumed.next)}`;
    expect(seatText).not.toContain("former-holder");
    expect(seatText).not.toContain("--prior-session");
  });

  test("a paused lifecycle's resume publishes one Next suffix", async () => {
    const harnessDir = await harness();
    await insertWorkflow(harnessDir, { id: WORKFLOW, status: "paused" }, { sessionId: SESSION, state: "active" });
    const resumed = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, reason: "resume the paused lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(resumed).toMatchObject({ status: "ok" });
    expect(resumed.next).toHaveLength(1);
    expect(resumed.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
  });

  test("a close before its rows are Done names the row read the refusal lists", async () => {
    // see packages/engine/src/application/execution-workflow.ts (applyLifecycleTransition publishes not_done)
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const refused = await executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect(refused.details?.not_done).toEqual([`${PLAN} (Todo)`]);
    expect(refused.next?.[0]).toEqual([
      "mstar", "plan", "status", "--workflow", WORKFLOW, "--plan", "<plan-id>", "--harness", harnessDir,
    ]);
  });

  test("an adoption refusal keeps the supplied attestation, so its retry never generates the proof", async () => {
    // see packages/engine/src/domains/workflow/execution-store.ts (adoptTerminalWorkflow: omitted --attestation generates the settlement document)
    const harnessDir = await harness();
    const root = dirname(harnessDir);
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)",
      ).run("wf-adopt", JSON.stringify({
        id: "wf-adopt", schema_version: 1, type: "plan", status: "running",
        started_at: "2026-10-01T00:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z",
      }), "2026-10-01T00:00:00.000Z", "2026-10-01T01:00:00.000Z");
      const epoch = (store.db.prepare("select authority_epoch as epoch from store_meta where id = 1").get() as { epoch: number }).epoch;
      store.db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'active', ?)",
      ).run("wf-adopt", "stranded-holder", epoch, "2026-10-01T00:00:00.000Z");
    } finally {
      store.close();
    }
    const attestationPath = join(root, "adoption-attestation.json");
    // One installed current consumer is the attestation's own precondition, so
    // the refusal under test is the uncovered holder, not a malformed document.
    // see packages/commands/src/activation-attestation.ts (consumers)
    writeFileSync(attestationPath, JSON.stringify({
      version: 1, attestedAt: "2026-10-08T00:00:00.000Z",
      operator: { actor: "recovery-operator", authorizationRef: "operator-authorization-fixture" },
      consumers: [{
        entryId: "mstar-cli", kind: "coordinator", entrypoint: "packages/cli/src/index.ts",
        runtime: "node", runtimeVersion: "24.18.0", version: "0.0.0-synthetic", current: true, disposition: "reloaded",
      }],
      stoppedSessions: [{ sessionId: "some-other-session", host: "fixture-host", state: "stopped" }],
    }));
    const refused = await executeCommand("workflow.resume", { adopt: true,
      workflow: "wf-adopt", harness: harnessDir, operation: "adopt-uncovered", reason: "fixture",
      attestation: attestationPath,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "execution.adoption-refused" });
    expect(refused.details?.adoption_refusal).toBe("active-session-proof-incomplete");
    expect(refused.next?.[0]).toEqual(expect.arrayContaining(["--attestation", attestationPath]));
  });

  test("a supplied-proof self-settlement refusal explains the supported relinquishment correction", async () => {
    const harnessDir = await harness();
    const root = dirname(harnessDir);
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)",
      ).run("wf-self", JSON.stringify({
        id: "wf-self", schema_version: 1, type: "plan", status: "stopped",
        started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z",
        updated_at: "2026-10-01T01:00:00.000Z",
      }), "2026-10-01T00:00:00.000Z", "2026-10-01T01:00:00.000Z");
      const epochRow = store.db.prepare("select authority_epoch as epoch from store_meta where id = 1").get();
      if (epochRow === null || typeof epochRow !== "object" || !("epoch" in epochRow) || typeof epochRow.epoch !== "number") {
        throw new Error("fixture: missing authority epoch");
      }
      store.db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'active', ?)",
      ).run("wf-self", SESSION, epochRow.epoch, "2026-10-01T00:00:00.000Z");
    } finally {
      store.close();
    }
    const attestationPath = join(root, "self-settlement-attestation.json");
    writeFileSync(attestationPath, JSON.stringify({
      version: 1, attestedAt: "2026-10-08T00:00:00.000Z",
      operator: { actor: "recovery-operator", authorizationRef: "operator-authorization-fixture" },
      consumers: [{
        entryId: "mstar-cli", kind: "coordinator", entrypoint: "packages/cli/src/index.ts",
        runtime: "node", runtimeVersion: "24.18.0", version: "0.0.0-synthetic", current: true, disposition: "reloaded",
      }],
      stoppedSessions: [{ sessionId: SESSION, host: "fixture-host", state: "stopped" }],
    }));
    const refused = await executeCommand("workflow.resume", {
      adopt: true, workflow: "wf-self", harness: harnessDir, operation: "adopt-self", reason: "fixture",
      attestation: attestationPath,
    }, sessionContext());
    expect(refused).toMatchObject({
      status: "refused", code: "execution.adoption-refused",
      details: { caller_session_id: SESSION, adoption_refusal: "self-settlement" },
    });
    if (refused.status !== "refused") throw new Error("expected the self-settlement refusal");
    const recovery = String(refused.details?.recovery ?? "");
    expect(recovery).toContain("Omit --attestation");
    expect(recovery).toContain("relinquishes the invoking session's own ACTIVE row");
    expect(recovery).toContain("stoppedSessions");
    expect(recovery).not.toContain("distinct operator");
    expect(refused.message).not.toContain("distinct operator identity");
  });

  test("a development close missing its compound disposition names the evidence recording", async () => {
    // The close's delivery gate refuses before the merge proof: the compound
    // disposition is the missing report, and recording it as evidence is the
    // continuation. The row is completed through the public verbs so the gate,
    // not the not-Done guard, is the refusal under test.
    // see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence)
    const harnessDir = await harness();
    await activateCollaboration(harnessDir);
    const root = dirname(harnessDir);
    // The control checkout stays on its default branch; the delivery branch
    // gets its own worktree, which is the checkout plan.complete's Git proof
    // reads. see packages/engine/src/application/execution-coordination.ts (assertWorkingBranchIsFeature)
    const worktree = join(root, "delivery-checkout");
    execFileSync("git", ["worktree", "add", "-q", "-b", "feature/plan-anchor", worktree], { cwd: root });
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("plan.prepare", {
      workflow: WORKFLOW, plan: PLAN, worktreePath: worktree, workingBranch: "feature/plan-anchor",
      harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    await stepToReview(harnessDir, WORKFLOW);
    const reviewed = await executeCommand("plan.status", { workflow: WORKFLOW, plan: PLAN, harness: harnessDir }, sessionContext());
    if (reviewed.status !== "ok") throw new Error(`plan show failed: ${JSON.stringify(reviewed)}`);
    // see packages/engine/src/application/execution-coordination.ts (deliveryRouteOf)
    expect(reviewed.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "done"]));
    expect(reviewed.next?.[0]).not.toContain("--delivery-base-sha");
    const files = writeEvidenceFiles(harnessDir);
    expect(await executeCommand("plan.done", {
      workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "dev-complete",
      file: completionFile(harnessDir, {
        qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
      }),
    }, sessionContext())).toMatchObject({ status: "ok" });
    const refused = await executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
    });
    expect(refused.details?.missing).toEqual(["delivery.compound (compound disposition, \u00a74c)"]);
    expect(refused.next?.[0]).toEqual(["mstar", "workflow", "evidence", "--workflow", WORKFLOW, "--file", "<absolute-json>", "--harness", harnessDir]);
  });

  test("a report-only close missing its completion policy names the replacement registration, not evidence", async () => {
    // completion_policy is fixed at registration, so no evidence payload can
    // supply it: the continuation is the honest failed close that precedes the
    // replacement workflow. Registration enforces the policy today, so the
    // fixture registers one legally and then strips the header field to stand
    // for a workflow registered before that enforcement.
    // see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence)
    const harnessDir = await harness();
    await activateCollaboration(harnessDir);
    const registered = await executeCommand("plan.run", planRunInput({
      workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan",
      planFile: "plans/plan-anchor.md", deliveryKind: "verification/report-only",
      project: "engine", completionPolicy: "report: plans/plan-anchor-report.md", harness: harnessDir,
    }), context());
    expect(registered).toMatchObject({ status: "ok" });
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.completion_policy') where workflow_id = ?").run(WORKFLOW);
    } finally {
      store.close();
    }
    await bind(harnessDir, WORKFLOW);
    await stepToReview(harnessDir, WORKFLOW);
    const files = writeEvidenceFiles(harnessDir);
    expect(await executeCommand("plan.done", {
      workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "report-complete",
      file: completionFile(harnessDir, {
        qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
      }),
    }, sessionContext())).toMatchObject({ status: "ok" });
    const refused = await executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
    });
    expect(refused.next?.[0]).toEqual([
      "mstar", "workflow", "close", "--workflow", WORKFLOW, "--outcome", "failed", "--reason", "<text>", "--harness", harnessDir,
    ]);
    expect(JSON.stringify(refused.next)).not.toContain("workflow evidence");
  });

  test("an unproven delivery merge names the accepted-snapshot repair only when the engine supports it", async () => {
    // see packages/commands/src/families/workflow.impl.ts (workflowRefusedNext: PHASE6_DELIVERY_MERGE_UNPROVEN)
    const next = await workflowRefusedNext(
      "workflow.close",
      "coordination.invalid-transition",
      { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: true, workflow_id: WORKFLOW },
      WORKFLOW,
      { context: sessionContext(), harness: undefined },
      undefined,
    );
    expect(next?.[0]).toEqual([
      "mstar", "workflow", "delivery-snapshot", "--workflow", WORKFLOW,
      "--head-ref", "<ref>", "--head-sha", "<sha>", "--reason", "<text>",
    ]);
    const rewrite = await workflowRefusedNext(
      "workflow.close",
      "coordination.invalid-transition",
      { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: false, snapshot_rewrite_supported: true, workflow_id: WORKFLOW },
      WORKFLOW,
      { context: sessionContext(), harness: undefined },
      undefined,
    );
    expect(rewrite?.[0]).toEqual([
      "mstar", "workflow", "delivery-snapshot", "--workflow", WORKFLOW,
      "--head-ref", "<ref>", "--head-sha", "<sha>", "--accept-rewritten", "--reason", "<text>",
    ]);
    // see packages/engine/src/domains/workflow/coordination.ts (snapshotRepairAdmissibility) - the
    // command never infers a recovery the engine did not prove.
    const unsupported = await workflowRefusedNext(
      "workflow.close",
      "coordination.invalid-transition",
      { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: false, snapshot_rewrite_supported: false, workflow_id: WORKFLOW },
      WORKFLOW,
      { context: sessionContext(), harness: undefined },
      undefined,
    );
    expect(unsupported).toBeUndefined();
  });

  test("workflow.resume attestation refusals distinguish adopt from reopen", async () => {
    const reopen = await workflowRefusedNext(
      "workflow.resume",
      "workflow.resume.attestation-malformed",
      undefined,
      WORKFLOW,
      { context: sessionContext(), harness: undefined },
      undefined,
    );
    expect(reopen?.[0]?.slice(0, 4)).toEqual(["mstar", "workflow", "resume", "--workflow"]);
    expect(reopen?.[0]).not.toContain("--adopt");

    const adopt = await workflowRefusedNext(
      "workflow.resume",
      "workflow.resume.attestation-malformed",
      undefined,
      WORKFLOW,
      { context: sessionContext(), harness: undefined, adopt: true },
      undefined,
    );
    expect(adopt?.[0]?.slice(0, 4)).toEqual(["mstar", "workflow", "resume", "--adopt"]);

    const adoptInvalid = await workflowRefusedNext(
      "workflow.resume",
      "store.attestation-invalid",
      undefined,
      WORKFLOW,
      { context: sessionContext(), harness: undefined, adopt: true },
      undefined,
    );
    expect(adoptInvalid?.[0]?.slice(0, 4)).toEqual(["mstar", "workflow", "resume", "--adopt"]);
  });

/**
 * see packages/engine/src/domains/workflow/coordination.ts (iterationDeliveryViolations) -
 * a RUNNING iteration whose recorded delivery line no longer carries the
 * accepted snapshot on the target: the target moved on, and the line
 * reconciled it by DROPPING the delivered path, so the tip carries the
 * target's tree without the accepted content. The linked checkout sits outside
 * the repository, so the target's `git add -A` never stages it.
 */
async function deliveryDroppedWorld(workflow: string): Promise<{
  harnessDir: string;
  integration: string;
  ctx: InvocationContext;
  delivery: Record<string, unknown>;
}> {
  const harnessDir = await harness();
  const root = dirname(harnessDir);
  const sandbox = mkdtempSync(join(tmpdir(), "mstar-workflow-iteration-"));
  roots.push(sandbox);
  const integration = join(sandbox, "checkout");
  execFileSync("git", ["worktree", "add", "-q", "--detach", integration], { cwd: root });
  const layerRef = `iteration-stack/${workflow}/s1`;
  writeFileSync(join(integration, "layer.txt"), "the delivered layer\n");
  execFileSync("git", ["add", "-A"], { cwd: integration });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], { cwd: integration });
  const accepted = execFileSync("git", ["rev-parse", "HEAD"], { cwd: integration, encoding: "utf8" }).trim();
  execFileSync("git", ["update-ref", `refs/heads/${layerRef}`, accepted], { cwd: root });
  writeFileSync(join(root, "target.txt"), "target work\n");
  execFileSync("git", ["add", "-A"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target work"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "--no-commit", "main"], { cwd: integration });
  execFileSync("git", ["rm", "-q", "-f", "layer.txt"], { cwd: integration });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "reconcile by dropping the delivery"], { cwd: integration });
  const reconciled = execFileSync("git", ["rev-parse", "HEAD"], { cwd: integration, encoding: "utf8" }).trim();
  execFileSync("git", ["update-ref", `refs/heads/${layerRef}`, reconciled], { cwd: root });
  return {
    harnessDir,
    integration,
    ctx: { ...sessionContext(), cwd: root },
    delivery: { head_ref: layerRef, head_sha: reconciled, accepted_floor: { head_ref: layerRef, head_sha: accepted } },
  };
}

async function rewrittenLandedWorld(workflow: string): Promise<{
  harnessDir: string;
  integration: string;
  ctx: InvocationContext;
  delivery: Record<string, unknown>;
}> {
  const harnessDir = await harness();
  const root = dirname(harnessDir);
  const sandbox = mkdtempSync(join(tmpdir(), "mstar-workflow-rewrite-"));
  roots.push(sandbox);
  const integration = join(sandbox, "checkout");
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  execFileSync("git", ["worktree", "add", "-q", "--detach", integration], { cwd: root });
  writeFileSync(join(integration, "layer.txt"), "accepted layer\n");
  git(integration, "add", "-A");
  git(integration, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "accepted layer");
  const previous = git(integration, "rev-parse", "HEAD");
  git(integration, "reset", "-q", "--hard", base);
  writeFileSync(join(integration, "layer.txt"), "rewritten layer\n");
  git(integration, "add", "-A");
  git(integration, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "rewritten layer");
  const landed = git(integration, "rev-parse", "HEAD");
  const landedRef = `iteration-stack/${workflow}/s2`;
  git(root, "update-ref", `refs/heads/${landedRef}`, landed);
  git(root, "-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land rewritten layer", landedRef);
  return {
    harnessDir,
    integration,
    ctx: { ...sessionContext(), cwd: root },
    delivery: { head_ref: landedRef, head_sha: previous, base_sha: base },
  };
}

function closeRefused(harnessDir: string, workflow: string, ctx: InvocationContext): Promise<CommandEnvelope<unknown>> {
  return executeCommand("workflow.close", {
    operation: `fixture-op-${++fixtureOpSeq}`,
    workflow, reason: "fixture close", harness: harnessDir,
  }, ctx);
}

describe("accepted-snapshot repair advertisement", () => {
  test("a running iteration whose target lost the accepted content closes with delivery.merge-unverified-locally", async () => {
    const workflow = "iter-snapshot";
    const world = await deliveryDroppedWorld(workflow);
    await insertWorkflow(world.harnessDir, {
      id: workflow, type: "iteration", status: "running",
      branch: { base: "main", target: "main" },
      delivery_worktree_path: world.integration,
      delivery: world.delivery,
    }, { sessionId: SESSION, state: "active" });
    await insertPlanRow(world.harnessDir, workflow, "row-plan", "Done");
    const closed = await closeRefused(world.harnessDir, workflow, world.ctx);
    expect(closed).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    if (closed.status !== "ok") throw new Error("expected workflow.close ok");
    const warnings = ((closed.data as { recovery?: { warnings?: Array<{ code?: string; message?: string }> } }).recovery?.warnings) ?? [];
    const warning = warnings.find((entry) => entry.code === "delivery.merge-unverified-locally");
    expect(warning).toBeDefined();
    expect(warning?.message ?? "").toContain("main");
  });

  test("a rewritten landed layer closes with delivery.merge-unverified-locally", async () => {
    const workflow = "iter-rewrite-ad";
    const world = await rewrittenLandedWorld(workflow);
    await insertWorkflow(world.harnessDir, {
      id: workflow, type: "iteration", status: "running",
      branch: { base: "main", target: "main" },
      delivery_worktree_path: world.integration,
      delivery: world.delivery,
    }, { sessionId: SESSION, state: "active" });
    await insertPlanRow(world.harnessDir, workflow, "row-plan", "Done");
    const closed = await closeRefused(world.harnessDir, workflow, world.ctx);
    expect(closed).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    if (closed.status !== "ok") throw new Error("expected workflow.close ok");
    const warnings = ((closed.data as { recovery?: { warnings?: Array<{ code?: string; message?: string }> } }).recovery?.warnings) ?? [];
    const warning = warnings.find((entry) => entry.code === "delivery.merge-unverified-locally");
    expect(warning).toBeDefined();
    expect(warning?.message ?? "").toContain("main");
  });

  test("a development plan's unproven merge never advertises the iteration-only repair", async () => {
    // see packages/engine/src/domains/workflow/coordination.ts (deliveryMergeViolations)
    const harnessDir = await harness();
    const workflow = "wf-plan-merge";
    await insertWorkflow(harnessDir, {
      id: workflow, status: "running", delivery_kind: "development",
      branch: { base: "main", work: "feature/plan-merge", target: "main" },
      delivery: { compound: { outcome: "created" } },
    }, { sessionId: SESSION, state: "active" });
    await insertPlanRow(harnessDir, workflow, "row-plan", "Done");
    const refused = await closeRefused(harnessDir, workflow, { ...sessionContext(), cwd: dirname(harnessDir) });
    expect(refused).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: false },
    });
    expect(refused.next).toBeUndefined();
    expect(String(refused.details?.recovery ?? "")).not.toContain("delivery-snapshot");
  });

  test("an iteration without an accepted floor never advertises the snapshot repair", async () => {
    // see packages/engine/src/domains/workflow/coordination.ts (snapshotRepairSupported needs delivery.accepted_floor)
    const harnessDir = await harness();
    const workflow = "wf-iter-no-floor";
    await insertWorkflow(harnessDir, {
      id: workflow, type: "iteration", status: "running",
      branch: { base: "main", target: "main" },
      delivery: { head_ref: `iteration-stack/${workflow}/s1`, head_sha: "a".repeat(40) },
    }, { sessionId: SESSION, state: "active" });
    await insertPlanRow(harnessDir, workflow, "row-plan", "Done");
    const refused = await closeRefused(harnessDir, workflow, { ...sessionContext(), cwd: dirname(harnessDir) });
    expect(refused).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: false },
    });
    expect(refused.next).toBeUndefined();
    expect(String(refused.details?.recovery ?? "")).not.toContain("delivery-snapshot");
  });

  test("an iteration whose delivery checkout is not a directory never advertises the snapshot repair", async () => {
    // see packages/engine/src/domains/workflow/coordination.ts (snapshotRepairSupported needs a readable delivery_worktree_path)
    const harnessDir = await harness();
    const workflow = "wf-iter-stale-checkout";
    const staleCheckout = join(dirname(harnessDir), "stale-checkout");
    writeFileSync(staleCheckout, "");
    await insertWorkflow(harnessDir, {
      id: workflow, type: "iteration", status: "running",
      branch: { base: "main", target: "main" },
      delivery_worktree_path: staleCheckout,
      delivery: {
        head_ref: `iteration-stack/${workflow}/s1`, head_sha: "a".repeat(40),
        accepted_floor: { head_ref: `iteration-stack/${workflow}/s1`, head_sha: "b".repeat(40) },
      },
    }, { sessionId: SESSION, state: "active" });
    await insertPlanRow(harnessDir, workflow, "row-plan", "Done");
    const refused = await closeRefused(harnessDir, workflow, { ...sessionContext(), cwd: dirname(harnessDir) });
    expect(refused).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: false },
    });
    expect(refused.next).toBeUndefined();
    expect(String(refused.details?.recovery ?? "")).not.toContain("delivery-snapshot");
  });
});

  test("a refused reopen attestation names the same verb without --attestation", async () => {
    // The engine refuses a SUPPLIED document on its version before anything
    // else, and the verb's own generated document is the supported recovery.
    // see packages/engine/src/application/store-activation.ts (attestationHeader)
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("workflow.close", {
      workflow: WORKFLOW, outcome: "failed", reason: "fixture terminal", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    const attestationPath = join(dirname(harnessDir), "attestation.json");
    writeFileSync(attestationPath, JSON.stringify({ version: 2 }));
    const refused = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, reason: "fixture reopen", attestation: attestationPath, recover: true, priorSession: SESSION, harness: harnessDir,
    }, { ...sessionContext(), sessionId: "other-operator" });
    expect(refused).toMatchObject({ status: "refused", code: "store.attestation-invalid" });
    expect(refused.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "resume"]);
    expect(refused.next?.[0]).not.toContain("--adopt");
    expect(refused.next?.[0]).not.toContain("--attestation");
    expect(JSON.stringify(refused.next)).not.toContain("--attestation");
  });

  test("a terminal close names the reopen, and a reused operation never replays a changed reason", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const closed = await executeCommand("workflow.close", {
      workflow: WORKFLOW, outcome: "failed", reason: "fixture terminal", harness: harnessDir,
    }, sessionContext());
    expect(closed).toMatchObject({ status: "ok" });
    expect(closed.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]);

    expect(await executeCommand("workflow.resume", {
      operation: "reopen-first", workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    const changed = await executeCommand("workflow.resume", {
      operation: "reopen-first", workflow: WORKFLOW, reason: "fixture changed reason", harness: harnessDir,
    }, sessionContext());
    expect(changed).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(JSON.stringify(changed)).not.toContain("--expect");
    expect("message" in changed ? changed.message : "").toContain("--reason does not match");
    expect(JSON.stringify(changed.details?.recovery ?? "")).toContain("mstar plan status");
  });

  test("a running lifecycle's own holder resumes through the same entry", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const refused = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "ok" });
    expect(refused.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
    expect(refused.next?.[0]).toEqual(expect.arrayContaining(["--workflow", WORKFLOW, "--harness", harnessDir]));
  });

  test("a refused reopen of a running lifecycle names the live holder's recovery, never a bind from another operator", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    // The seat is held by SESSION; a bind from another identity is refused, so
    // the only step that installs this operator is the recovery naming the holder.
    // see packages/engine/src/domains/workflow/execution-store.ts (bindExecutionSession: a live holder is never replaced by a bind)
    const refused = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, harness: harnessDir,
    }, { ...context(), sessionId: "other-operator" });
    expect(refused).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
    expect(refused.next?.[0]).toEqual(expect.arrayContaining([
      "mstar", "workflow", "resume", "--workflow", WORKFLOW, "--prior-session", SESSION,
    ]));
    const recoveryText = `${typeof refused.details?.recovery === "string" ? refused.details.recovery : ""} ${JSON.stringify(refused.next)}`;
    expect(recoveryText).toContain("--session-id <new-session-id>");
    expect(recoveryText).toContain("--attestation");
    expect(recoveryText).not.toMatch(/session recover|plan bind|workflow register/);
  });

  test("a refused reopen of a running lifecycle emits no bind when the seat cannot be read", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    // One unrelated damaged registry row refuses the whole graph read, so the
    // seat is unprovable — not free — and only this workflow's own header row is
    // still readable by the reopen.
    // see packages/engine/src/domains/workflow/execution-store.ts (readExecutionGraph reads every registry row)
    const store = await openStore({ harnessDir }, "write");
    try {
      const now = new Date().toISOString();
      store.db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values('wf-damaged', 1, null, ?, ?, ?)")
        .run(JSON.stringify({ status: "running" }), now, now);
      store.db.prepare("insert into execution_registry(workflow_id, entry_json) values('wf-damaged', 'not-json')").run();
    } finally {
      store.close();
    }
    await expect(readExecutionAuthority({ harnessDir }, { workflowId: WORKFLOW })).rejects.toThrow();
    const refused = await executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.resume-authority-unreadable" });
    expect(refused.next).toBeUndefined();
  });

  test("a development close missing a registered anchor names the anchor repair, not evidence", async () => {
    const harnessDir = await harness();
    await activateCollaboration(harnessDir);
    const root = dirname(harnessDir);
    const worktree = join(root, "delivery-checkout");
    execFileSync("git", ["worktree", "add", "-q", "-b", "feature/plan-anchor", worktree], { cwd: root });
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("plan.prepare", {
      workflow: WORKFLOW, plan: PLAN, worktreePath: worktree, workingBranch: "feature/plan-anchor",
      harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    await stepToReview(harnessDir, WORKFLOW);
    const files = writeEvidenceFiles(harnessDir);
    expect(await executeCommand("plan.done", {
      workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "anchor-complete",
      file: completionFile(harnessDir, {
        qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
      }),
    }, sessionContext())).toMatchObject({ status: "ok" });
    // see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence: an anchor is repaired, never recorded as evidence)
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.branch.target') where workflow_id = ?").run(WORKFLOW);
    } finally {
      store.close();
    }
    const refused = await executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
      workflow: WORKFLOW, reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" } });
    expect(refused.details?.missing).toEqual(expect.arrayContaining(["branch.target"]));
    expect(refused.next?.[0]).toEqual([
      "mstar", "workflow", "config", "--workflow", WORKFLOW, "--branch-target", "<branch>", "--reason", "<text>", "--harness", harnessDir,
    ]);
  });
});

/**
 * One row of the workflow-family navigation enumeration: the command and
 * scenario, the invocation, and either the top-level `next[]` it must carry or
 * the named reason no lawful argv step exists.
 * see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md
 */
type NavigationRow = {
  command: string;
  scenario: string;
  noNextReason?: string;
  run: () => Promise<CommandEnvelope<unknown>>;
  assert?: (envelope: CommandEnvelope<unknown>) => void;
};

describe("workflow.config combined anchor and compass repair", () => {
  async function configState(harnessDir: string, workflow: string): Promise<{ revision: number; state: Record<string, unknown>; operations: number }> {
    const store = await openStore({ harnessDir }, "write");
    try {
      const row = store.db.prepare("select revision, state_json from execution_workflows where workflow_id = ?").get(workflow) as { revision: number; state_json: string };
      const [count] = store.db.prepare("select count(*) as total from execution_operations where workflow_id = ?").all(workflow) as Array<{ total: number }>;
      return { revision: Number(row.revision), state: JSON.parse(row.state_json) as Record<string, unknown>, operations: Number(count!.total) };
    } finally {
      store.close();
    }
  }

  test("a combined repair commits one operation and one header revision, and replays idempotently", async () => {
    const world = await iterationWorld();
    const repairedCompass = "iterations/iter-compass/repaired-compass.md";
    mkdirSync(dirname(join(world.harness, repairedCompass)), { recursive: true });
    writeFileSync(join(world.harness, repairedCompass),
      "---\niteration_id: iter-compass\nstart_date: 2026-10-01\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [plan-anchor]\n---\n\n## Plans\n\n| plan_id | Name | Status | Notes |\n|---|---|---|---|\n| " + PLAN + " | Anchor plan | Todo | |\n");
    const before = await configState(world.harness, world.workflow);
    const operation = "config-combined-1";
    const input = {
      workflow: world.workflow,
      branchTarget: "release",
      compass: repairedCompass,
      reason: "the target and compass pointer were recorded on the wrong values",
      operation,
      harness: world.harness,
    };
    const applied = await executeCommand("workflow.config", input, world.ctx);
    expect(applied).toMatchObject({ status: "ok", code: "workflow.config.ok", data: { operationId: operation, replayed: false } });
    const after = await configState(world.harness, world.workflow);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.operations).toBe(before.operations + 1);
    expect(after.state.branch).toEqual({ base: "main", target: "release" });
    expect(after.state.compass_ref).toBe(repairedCompass);

    const replayed = await executeCommand("workflow.config", input, world.ctx);
    expect(replayed).toMatchObject({ status: "ok", data: { operationId: operation, replayed: true } });
    expect(await configState(world.harness, world.workflow)).toEqual(after);
  });

  test("an invalid combined repair leaves the registered target and revision untouched", async () => {
    const world = await navigationWorld("workflow-config-invalid-");
    const compassRef = "iterations/iter-compass/delivery-compass.md";
    mkdirSync(dirname(join(world.harness, compassRef)), { recursive: true });
    writeFileSync(join(world.harness, compassRef),
      "---\niteration_id: iter-compass\nstart_date: 2026-10-01\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [plan-anchor]\n---\n");
    const before = await configState(world.harness, world.workflow);
    expect(before.state.branch).toEqual({ base: "main", work: "feature/plan-anchor", target: "main" });

    const planCompass = await executeCommand("workflow.config", {
      workflow: world.workflow,
      branchTarget: "release",
      compass: compassRef,
      reason: "a plan workflow carries no reviewed compass",
      harness: world.harness,
    }, world.ctx);
    expect(planCompass).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect(await configState(world.harness, world.workflow)).toEqual(before);

    const iteration = await iterationWorld();
    const iterationBefore = await configState(iteration.harness, iteration.workflow);
    const missingCompass = await executeCommand("workflow.config", {
      workflow: iteration.workflow,
      branchTarget: "release",
      compass: "iterations/iter-compass/missing.md",
      reason: "the compass pointer does not name a document",
      harness: iteration.harness,
    }, iteration.ctx);
    expect(missingCompass).toMatchObject({ status: "refused", code: "coordination.invalid-input" });
    expect(await configState(iteration.harness, iteration.workflow)).toEqual(iterationBefore);
  });
});

describe("workflow navigation enumeration", () => {
  test("every workflow navigation branch carries a top-level next or a named no-argv reason", async () => {
    const world = await navigationWorld();
    const otherOperator = { ...world.ctx, sessionId: "other-operator" };
    const iteration = await iterationWorld();
    const compound = writeJson(world.root, "nav-compound.json", { compound: { outcome: "created" } });
    const terminalEvidence = {
      workflow: "wf-repair-ok", reason: "fixture terminal repair", file: compound, harness: world.harness,
    };
    const rows: NavigationRow[] = [
      {
        command: "plan.run",
        scenario: "anonymous caller",
        run: async () => {
          const harnessDir = await harness();
          return executeCommand("plan.run", planRunInput({
            workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
            deliveryKind: "development", branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
            harness: harnessDir,
          }), { ...context(), cwd: dirname(harnessDir) });
        },
        assert: (envelope) => expect(envelope.next?.[0]).toEqual(expect.arrayContaining([
          "mstar", "plan", "status", "--workflow", WORKFLOW, "--plan", PLAN,
        ])),
      },
      {
        command: "plan.run",
        scenario: "identified caller",
        run: async () => {
          const harnessDir = await harness();
          return executeCommand("plan.run", planRunInput({
            workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
            deliveryKind: "development", branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
            harness: harnessDir,
          }), { ...sessionContext(), cwd: dirname(harnessDir) });
        },
        assert: (envelope) => {
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
          expect(envelope.next?.[0]).not.toContain("<session-id>");
        },
      },
      {
        command: "workflow.close",
        scenario: "running to failed",
        run: async () => {
          const failing = await navigationWorld();
          return lifecycle(failing, "failed");
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]),
      },
      {
        command: "workflow.close",
        scenario: "running to stopped",
        run: async () => {
          const stopping = await navigationWorld();
          return lifecycle(stopping, "stopped");
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]),
      },
      {
        command: "workflow.close",
        scenario: "close before its rows are Done",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: active.workflow, reason: "fixture close", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "coordination.invalid-transition" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
        },
      },
      {
        command: "workflow.close",
        scenario: "delivery evidence incomplete: compound",
        run: async () => {
          const reviewed = await reviewCompleteWorld();
          return executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: reviewed.workflow, reason: "fixture close", harness: reviewed.harness,
          }, reviewed.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
          });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "evidence"]);
        },
      },
      {
        command: "workflow.close",
        scenario: "delivery evidence incomplete: branch anchor",
        run: async () => {
          const reviewed = await reviewCompleteWorld();
          const store = await openStore({ harnessDir: reviewed.harness }, "write");
          try {
            store.db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.branch.target') where workflow_id = ?")
              .run(reviewed.workflow);
          } finally {
            store.close();
          }
          return executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: reviewed.workflow, reason: "fixture close", harness: reviewed.harness,
          }, reviewed.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
          });
          expect(envelope.details?.missing).toEqual(expect.arrayContaining(["branch.target"]));
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "config", "--branch-target"]));
        },
      },
      {
        command: "workflow.close",
        scenario: "delivery evidence incomplete: delivery branch",
        run: async () => {
          const reviewed = await reviewCompleteWorld();
          const store = await openStore({ harnessDir: reviewed.harness }, "write");
          try {
            store.db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.branch.work') where workflow_id = ?")
              .run(reviewed.workflow);
          } finally {
            store.close();
          }
          return executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: reviewed.workflow, reason: "fixture close", harness: reviewed.harness,
          }, reviewed.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
          });
          expect(envelope.details?.missing).toEqual(expect.arrayContaining(["branch.work"]));
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "config", "--branch-work"]));
        },
      },
      {
        command: "workflow.close",
        scenario: "delivery evidence incomplete: completion policy",
        run: async () => {
          const harnessDir = await harness();
          await activateCollaboration(harnessDir);
          const ctx = { ...sessionContext(), cwd: dirname(harnessDir) };
          const registered = await executeCommand("plan.run", planRunInput({
            workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan",
            planFile: "plans/plan-anchor.md", deliveryKind: "verification/report-only",
            project: "engine", completionPolicy: "report: plans/plan-anchor-report.md", harness: harnessDir,
          }), ctx);
          if (registered.status !== "ok") throw new Error(`fixture: registration failed: ${JSON.stringify(registered)}`);
          const store = await openStore({ harnessDir }, "write");
          try {
            store.db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.completion_policy') where workflow_id = ?")
              .run(WORKFLOW);
          } finally {
            store.close();
          }
          await bindIn(harnessDir, WORKFLOW, ctx);
          await stepToReview(harnessDir, WORKFLOW);
          const files = writeEvidenceFiles(harnessDir);
          const completed = await executeCommand("plan.done", {
            workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "nav-close-policy",
            file: completionFile(harnessDir, {
              qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
              acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
            }),
          }, ctx);
          if (completed.status !== "ok") throw new Error(`fixture: plan.complete failed: ${JSON.stringify(completed)}`);
          return executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: WORKFLOW, reason: "fixture close", harness: harnessDir,
          }, ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
          });
          expect(envelope.details?.missing).toEqual(expect.arrayContaining([expect.stringContaining("completion_policy")]));
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "close", "--outcome", "failed"]));
        },
      },
      {
        command: "workflow.close",
        scenario: "delivery kind unregistered",
        run: async () => {
          // see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence reads the registered kind before any row route)
          const harnessDir = await harness();
          await insertWorkflow(harnessDir, { id: "wf-kind", status: "running" }, { sessionId: SESSION, state: "active" });
          const store = await openStore({ harnessDir }, "write");
          try {
            store.db.prepare("insert or replace into execution_registry(workflow_id, entry_json) values(?, ?)").run(
              "wf-kind",
              JSON.stringify({ id: "wf-kind", type: "plan", started_at: "2026-10-01T00:00:00.000Z", dir: "workflows/wf-kind" }),
            );
          } finally {
            store.close();
          }
          return executeCommand("workflow.close", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: "wf-kind", reason: "fixture close", harness: harnessDir,
          }, { ...sessionContext(), cwd: dirname(harnessDir) });
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_KIND_UNREGISTERED" },
          });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "close", "--outcome", "failed"]));
        },
      },
      {
        command: "workflow.evidence",
        scenario: "active route",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.evidence", {
            workflow: active.workflow, file: writeJson(active.root, "nav-compound.json", { compound: { outcome: "created" } }),
            harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]),
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair on a completed development header",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-repair-ok", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
          });
          return executeCommand("workflow.evidence", terminalEvidence, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ status: "ok" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "cleanup"]);
        },
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair on a failed header",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-repair-failed", status: "failed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
          });
          return executeCommand("workflow.evidence", {
            ...terminalEvidence, workflow: "wf-repair-failed",
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "not-completed" } });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "cleanup"]);
        },
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair on an unrepairable header",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-repair-kind", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "verification/report-only",
          });
          return executeCommand("workflow.evidence", {
            ...terminalEvidence, workflow: "wf-repair-kind",
          }, world.ctx);
        },
        assert: (envelope) => expect(envelope).toMatchObject({
          code: "workflow.evidence-terminal-refused", details: { cause: "unrepairable" },
        }),
        noNextReason: "no argv supplies a missing delivery kind on terminal history; the store is preserved and escalated",
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair on a registered header",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.evidence", {
            workflow: active.workflow, reason: "fixture terminal repair",
            file: writeJson(active.root, "nav-compound.json", { compound: { outcome: "created" } }), harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "not-terminal" } });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "evidence"]);
          expect(envelope.next?.[0]).not.toContain("--reason");
        },
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair with an unexpected member",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-payload-member", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
          });
          return executeCommand("workflow.evidence", {
            ...terminalEvidence, workflow: "wf-payload-member",
            file: writeJson(world.root, "nav-unexpected.json", { compound: { outcome: "created" }, extra: "x" }),
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "unexpected-member" } });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "evidence", "--reason"]));
        },
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair missing its compound",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-payload-missing", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
          });
          return executeCommand("workflow.evidence", {
            ...terminalEvidence, workflow: "wf-payload-missing",
            file: writeJson(world.root, "nav-empty.json", {}),
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "missing-compound" } });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "evidence", "--reason"]));
        },
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair over a recorded compound",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-payload-recorded", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
            delivery: { compound: { outcome: "skipped", reason: "fixture recorded" } },
          });
          return executeCommand("workflow.evidence", { ...terminalEvidence, workflow: "wf-payload-recorded" }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "workflow.evidence-terminal-refused",
            details: { cause: "already-recorded", members: ["compound"] },
          });
          // see packages/engine/src/domains/workflow/execution-discard.ts (promotionGapDisposition):
          // no replacement document is admissible once compound is recorded; the
          // recorded evidence is consumed by the discard, never rewritten.
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "cleanup"]);
        },
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair over a recorded optional merge",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-merge-recorded", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
            delivery: { merge: { commit: "a".repeat(40) } },
          });
          return executeCommand("workflow.evidence", {
            ...terminalEvidence, workflow: "wf-merge-recorded",
            // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded members):
            // compound is the genuinely missing member, and the supplied merge is
            // the recorded one this payload would overwrite.
            file: writeJson(world.root, "nav-merge-overwrite.json", { compound: { outcome: "created" }, merge: { commit: "b".repeat(40) } }),
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "workflow.evidence-terminal-refused",
            details: { cause: "already-recorded", members: ["merge"] },
          });
          // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded members):
          // dropping the recorded optional merge and supplying the missing
          // compound leaves an admissible repair.
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "evidence", "--reason"]));
        },
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair over a recorded merge with a remaining promotion gap",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-merge-gapped", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
            delivery: { merge: { commit: "a".repeat(40) } },
          });
          await insertPlanRow(world.harness, "wf-merge-gapped", "row-todo", "Todo");
          return executeCommand("workflow.evidence", {
            ...terminalEvidence, workflow: "wf-merge-gapped",
            file: writeJson(world.root, "nav-merge-gapped.json", { compound: { outcome: "created" }, merge: { commit: "b".repeat(40) } }),
          }, world.ctx);
        },
        noNextReason: "an unfinished row is history a corrected document cannot fill",
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "workflow.evidence-terminal-refused",
            details: {
              cause: "already-recorded",
              members: ["merge"],
              promotionGaps: expect.arrayContaining([expect.stringContaining("row-todo")]),
            },
          });
          // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded repairable):
          // the compound alone would not promote the header, so no payload retry
          // is advertised and the disposition is preserve-and-escalate.
          expect(envelope.next).toBeUndefined();
          expect(String(envelope.details?.recovery ?? "")).toContain("Preserve the execution store");
        },
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair with a stale expected revision",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-revision", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
          });
          return executeCommand("workflow.evidence", { ...terminalEvidence, workflow: "wf-revision", expect: "99" }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "execution.header-revision-conflict" });
          // The status re-read and the retry both name the addressed root.
          // see packages/commands/src/families/navigation.ts (statusRead, scopedNext)
          expect(envelope.next).toEqual([
            ["mstar", "status", "validate", "--harness", world.harness],
            ["mstar", "workflow", "evidence", "--workflow", "wf-revision", "--reason", "<text>", "--file", "<absolute-json>", "--harness", world.harness],
          ]);
        },
      },
      {
        command: "workflow.evidence",
        scenario: "terminal repair with a stale expected revision from a foreign harness",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-revision-foreign", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
          });
          return executeCommand("workflow.evidence", { ...terminalEvidence, workflow: "wf-revision-foreign", expect: "99" },
            { ...world.ctx, cwd: process.cwd() });
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "execution.header-revision-conflict" });
          // see packages/commands/src/families/navigation.ts (statusRead names the resolved harness)
          expect(envelope.next).toEqual([
            ["mstar", "status", "validate", "--harness", world.harness],
            ["mstar", "workflow", "evidence", "--workflow", "wf-revision-foreign", "--reason", "<text>", "--file", "<absolute-json>", "--harness", world.harness],
          ]);
        },
      },
      {
        command: "workflow.evidence",
        scenario: "malformed payload file",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.evidence", {
            workflow: active.workflow, file: writeJson(active.root, "nav-malformed.json", "{"), harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.evidence.file-malformed" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "evidence"]);
        },
      },
      {
        command: "workflow.config",
        scenario: "running workflow",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.config", {
            workflow: active.workflow, branchWork: "feature/plan-anchor", reason: "fixture anchor repair", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]),
      },
      {
        command: "worktree.register",
        scenario: "detached delivery checkout at the creation base",
        run: async () => {
          const active = await navigationWorld();
          const checkout = mkdtempSync(join(tmpdir(), "workflow-delivery-checkout-"));
          roots.push(checkout);
          execFileSync("git", ["worktree", "add", "-q", "--detach", checkout, "HEAD"], { cwd: active.root });
          return executeCommand("worktree.register", {
            workflow: active.workflow, path: checkout, delivery: true, reason: "fixture delivery checkout", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "worktree", "verify"]),
      },
      {
        command: "worktree.register",
        scenario: "linked review checkout of this repository",
        run: async () => {
          const active = await navigationWorld();
          const checkout = mkdtempSync(join(tmpdir(), "workflow-operation-checkout-"));
          roots.push(checkout);
          execFileSync("git", ["worktree", "add", "-q", "--detach", checkout, "HEAD"], { cwd: active.root });
          return executeCommand("worktree.register", {
            workflow: active.workflow, path: checkout, purpose: "review", reason: "fixture operation checkout", harness: active.harness,
          }, active.ctx);
        },
        noNextReason: "an operation-checkout record completes the request; the contract defines no further argv",
      },
      {
        command: "workflow.delivery-snapshot",
        scenario: "plan workflow (not an iteration)",
        run: () =>
          executeCommand("workflow.delivery-snapshot", {
            workflow: world.workflow,
            headRef: `iteration-stack/${world.workflow}/s2`,
            headSha: "a".repeat(40),
            reason: "fixture accepted-snapshot repair",
            harness: world.harness,
          }, world.ctx),
        noNextReason: "a plan workflow carries no accepted close snapshot, so no argv step repairs it",
      },
      {
        command: "workflow.config",
        scenario: "iteration workflow",
        run: () => executeCommand("workflow.config", {
          workflow: iteration.workflow, compass: "iterations/iter-compass/delivery-compass.md",
          reason: "fixture compass repair", harness: iteration.harness,
        }, iteration.ctx),
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]),
      },
      {
        command: "iteration.next",
        scenario: "gate does not produce the requested phase",
        run: () => executeCommand("iteration.next", {
          iteration: "wf-anchor", harness: world.harness,
        }, world.ctx),
        assert: (envelope) => expect(envelope.status).toBe("refused"),
        noNextReason: "the phase gate names its blocking evidence; no argv jumps a phase the compass does not produce",
      },
      {
        command: "workflow.resume",
        scenario: "unregistered terminal header",
        run: async () => {
          const store = await openStore({ harnessDir: world.harness }, "write");
          try {
            const at = "2026-10-01T00:00:00.000Z";
            store.db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values(?, 1, null, ?, ?, ?)")
              .run("wf-adopt-ok", JSON.stringify({ id: "wf-adopt-ok", schema_version: 1, type: "plan", status: "stopped", started_at: at, ended_at: at, updated_at: at }), at, at);
          } finally {
            store.close();
          }
          return executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`, adopt: true,
            workflow: "wf-adopt-ok", reason: "fixture adoption", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "resume"]),
      },
      {
        command: "workflow.resume",
        scenario: "self-held adoption relinquishes the invoking row",
        run: async () => {
          await insertWorkflow(world.harness, { id: "wf-adopt-self", status: "stopped", ended_at: "2026-10-01T01:00:00.000Z" }, { sessionId: SESSION, state: "active" });
          return executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`, adopt: true,
            workflow: "wf-adopt-self", reason: "fixture adoption", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "resume"]);
        },
      },
      {
        command: "workflow.resume",
        scenario: "ok after a failed close preserves the holder through a bind",
        run: async () => {
          const failing = await navigationWorld();
          await lifecycle(failing, "failed");
          const input = {
            workflow: failing.workflow, reason: "fixture reopen", operation: "nav-reopen-replay", harness: failing.harness,
          };
          const first = await executeCommand("workflow.resume", input, failing.ctx);
          expect(first).toMatchObject({ status: "ok" });
          const retried = await executeCommand("workflow.resume", input, failing.ctx);
          expect(retried.next).toEqual(first.next);
          return retried;
        },
        assert: (envelope) => {
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
          expect(JSON.stringify(envelope.next)).not.toContain("--prior-session");
        },
      },
      {
        command: "workflow.resume",
        scenario: "completed lifecycle",
        run: async () => {
          await insertWorkflow(world.harness, { id: "wf-reopen-completed", status: "completed", ended_at: "2026-10-01T01:00:00.000Z" });
          return executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: "wf-reopen-completed", reason: "fixture reopen of a completed lifecycle", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.resume-completed" });
          expect(envelope.next?.[0]?.slice(0, 5)).toEqual(["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"]);
        },
      },
      {
        command: "workflow.resume",
        scenario: "retired integration anchor",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-reopen-retired", status: "failed", ended_at: "2026-10-01T01:00:00.000Z",
            branch: { base: "main", work: "feature/retired", target: "main", integration: { base: "main", target: "main" } },
          });
          return executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: "wf-reopen-retired", reason: "fixture reopen of a retired header", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.resume-retired-anchor" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "run"]);
        },
      },
      {
        command: "workflow.resume",
        scenario: "paused lifecycle",
        run: async () => {
          const paused = await navigationWorld();
          await insertWorkflow(paused.harness, { id: "wf-paused-nav", status: "paused" }, { sessionId: SESSION, state: "active" });
          return executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: "wf-paused-nav", reason: "fixture resume of a paused lifecycle", harness: paused.harness,
          }, paused.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ status: "ok" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
        },
      },
      {
        command: "workflow.resume",
        scenario: "running lifecycle held by another operator",
        run: () => executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
          workflow: WORKFLOW, harness: world.harness,
        }, otherOperator),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "execution.session-unavailable" });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--workflow", WORKFLOW, "--prior-session", SESSION]));
          expect(envelope.next?.[0]).not.toContain("bind");
        },
      },
      {
        command: "workflow.resume",
        scenario: "running lifecycle whose seat cannot be read",
        run: async () => {
          const damaged = await navigationWorld();
          const store = await openStore({ harnessDir: damaged.harness }, "write");
          try {
            const now = new Date().toISOString();
            store.db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values('wf-damaged-nav', 1, null, ?, ?, ?)")
              .run(JSON.stringify({ status: "running" }), now, now);
            store.db.prepare("insert into execution_registry(workflow_id, entry_json) values('wf-damaged-nav', 'not-json')").run();
          } finally {
            store.close();
          }
          return executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: damaged.workflow, harness: damaged.harness,
          }, damaged.ctx);
        },
        assert: (envelope) => expect(envelope).toMatchObject({ code: "workflow.resume-authority-unreadable" }),
        noNextReason: "a failed authority read proves neither a free seat nor a holder, so no bind or recovery is lawful",
      },
      {
        command: "workflow.resume",
        scenario: "malformed attestation document",
        run: async () => {
          const failing = await navigationWorld();
          await lifecycle(failing, "failed");
          return executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: failing.workflow, reason: "fixture reopen", recover: true, priorSession: SESSION,
            attestation: writeJson(failing.root, "nav-attestation.json", "{"), harness: failing.harness,
          }, otherOperator);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.resume.attestation-malformed" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "resume"]);
          expect(envelope.next?.[0]).not.toContain("--adopt");
        },
      },
      {
        command: "workflow.resume",
        scenario: "unreadable attestation document",
        run: async () => {
          const failing = await navigationWorld();
          await lifecycle(failing, "failed");
          return executeCommand("workflow.resume", {
      operation: `fixture-op-${++fixtureOpSeq}`,
            workflow: failing.workflow, reason: "fixture reopen", recover: true, priorSession: SESSION,
            attestation: join(failing.root, "nav-missing-attestation.json"), harness: failing.harness,
          }, otherOperator);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ status: "refused" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]);
          expect(JSON.stringify(envelope.next)).not.toContain("--attestation");
        },
      },
      {
        command: "workflow.cleanup",
        scenario: "running workflow",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.cleanup", {
            workflow: active.workflow, reason: "fixture discard", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.cleanup-not-terminal" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "close"]);
          // A non-terminal header still owes the close itself: no outcome is restated.
          // see packages/engine/src/application/execution-workflow.ts (residueRepair)
          expect(envelope.next?.[0]).not.toContain("--outcome");
        },
      },
      {
        command: "workflow.cleanup",
        scenario: "completed header holding a registry residue",
        run: async () => {
          await insertWorkflow(world.harness, { id: "wf-residue-completed", status: "completed", type: "iteration", ended_at: "2026-10-01T01:00:00.000Z" });
          await insertRegistryRow(world.harness, "wf-residue-completed", "completed");
          return executeCommand("workflow.cleanup", {
            workflow: "wf-residue-completed", reason: "fixture discard of a residue", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.cleanup-not-terminal", details: { status: "completed", registry_present: true } });
          // The residue repair is the SAME terminal outcome replayed, which drops the row.
          // see packages/engine/src/application/execution-workflow.ts (residueRepair)
          expect(envelope.next?.[0]).toEqual(["mstar", "workflow", "close", "--workflow", "wf-residue-completed", "--harness", world.harness]);
        },
      },
      {
        command: "workflow.cleanup",
        scenario: "stopped header holding a registry residue",
        run: async () => {
          await insertWorkflow(world.harness, { id: "wf-residue-stopped", status: "stopped", type: "iteration", ended_at: "2026-10-01T01:00:00.000Z" });
          await insertRegistryRow(world.harness, "wf-residue-stopped", "stopped");
          return executeCommand("workflow.cleanup", {
            workflow: "wf-residue-stopped", reason: "fixture discard of a residue", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.cleanup-not-terminal", details: { status: "stopped", registry_present: true } });
          expect(envelope.next?.[0]).toEqual([
            "mstar", "workflow", "close", "--workflow", "wf-residue-stopped", "--outcome", "stopped", "--reason", "<text>", "--harness", world.harness,
          ]);
        },
      },
      {
        command: "workflow.cleanup",
        scenario: "ok from the store's own root",
        run: async () => {
          const world2 = await navigationWorld();
          await lifecycle(world2, "failed");
          return executeCommand("workflow.cleanup", {
            workflow: world2.workflow, reason: "fixture discard", operation: "nav-discard-local", harness: world2.harness,
          }, world2.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ status: "ok" });
          // see packages/commands/src/families/navigation.ts (statusRead)
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]);
          expect(envelope.next?.[0]).toContain("--harness");
        },
      },
      {
        command: "workflow.cleanup",
        scenario: "ok from an invocation outside the store root",
        run: async () => {
          const world3 = await navigationWorld();
          await lifecycle(world3, "failed");
          return executeCommand("workflow.cleanup", {
            workflow: world3.workflow, reason: "fixture discard", operation: "nav-discard-foreign", harness: world3.harness,
          }, { ...world3.ctx, cwd: process.cwd() });
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ status: "ok" });
          // see packages/commands/src/families/navigation.ts (statusRead)
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]);
          expect(envelope.next?.[0]).toContain("--harness");
        },
      },
      {
        command: "workflow.cleanup",
        scenario: "header already discarded",
        run: async () => {
          const world4 = await navigationWorld();
          await lifecycle(world4, "failed");
          expect(await executeCommand("workflow.cleanup", {
            workflow: world4.workflow, reason: "fixture discard", operation: "nav-discard-first", harness: world4.harness,
          }, world4.ctx)).toMatchObject({ status: "ok" });
          return executeCommand("workflow.cleanup", {
            workflow: world4.workflow, reason: "fixture discard again", operation: "nav-discard-again", harness: world4.harness,
          }, world4.ctx);
        },
        assert: (envelope) => expect(envelope).toMatchObject({ code: "workflow.cleanup-unknown" }),
        noNextReason: "the deleted header has no address; an identical retry replays its receipt and no other argv removes it again",
      },
      {
        command: "workflow.cleanup",
        scenario: "completed header missing its delivery block",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-promotion", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
          });
          return executeCommand("workflow.cleanup", {
            workflow: "wf-promotion", reason: "fixture discard", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.cleanup-promotion-missing" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "evidence"]);
        },
      },
      {
        command: "workflow.cleanup",
        scenario: "a prepared composite operation",
        run: async () => {
          const active = await navigationWorld();
          await lifecycle(active, "failed");
          await insertPreparedComposite(active.harness, active.workflow, "op-nav-prepared");
          return executeCommand("workflow.cleanup", {
            workflow: active.workflow, reason: "fixture discard", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.cleanup-composite-open" });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining([
            "mstar", "store", "composite-abandon", "--operation", "op-nav-prepared",
          ]));
        },
      },
      {
        command: "workflow.cleanup",
        scenario: "stale header revision",
        run: async () => {
          const active = await navigationWorld();
          await lifecycle(active, "failed");
          return executeCommand("workflow.cleanup", {
            workflow: active.workflow, reason: "fixture discard", expect: "99", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input" });
          expect(JSON.stringify(envelope)).not.toContain("--expect");
        },
        noNextReason: "an unknown input field is refused at admission; no continuation is defined",
      },
    ];

    // The guard owns the inventory: an owned command with no row, or a required
    // branch whose row was removed, fails here rather than only checking the
    // rows a change happened to supply.
    // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md
    const requiredBranches: ReadonlyArray<readonly [string, string]> = [
      ["plan.run", "anonymous caller"],
      ["plan.run", "identified caller"],
      ["workflow.close", "running to failed"],
      ["workflow.close", "running to stopped"],
      ["workflow.close", "close before its rows are Done"],
      ["workflow.close", "delivery evidence incomplete: compound"],
      ["workflow.close", "delivery evidence incomplete: branch anchor"],
      ["workflow.close", "delivery evidence incomplete: delivery branch"],
      ["workflow.close", "delivery evidence incomplete: completion policy"],
      ["workflow.close", "delivery kind unregistered"],
      ["workflow.evidence", "active route"],
      ["workflow.evidence", "terminal repair on a completed development header"],
      ["workflow.evidence", "terminal repair on a failed header"],
      ["workflow.evidence", "terminal repair on an unrepairable header"],
      ["workflow.evidence", "terminal repair on a registered header"],
      ["workflow.evidence", "terminal repair with an unexpected member"],
      ["workflow.evidence", "terminal repair missing its compound"],
      ["workflow.evidence", "terminal repair over a recorded compound"],
      ["workflow.evidence", "terminal repair over a recorded optional merge"],
      ["workflow.evidence", "terminal repair over a recorded merge with a remaining promotion gap"],
      ["workflow.evidence", "terminal repair with a stale expected revision"],
      ["workflow.evidence", "terminal repair with a stale expected revision from a foreign harness"],
      ["workflow.evidence", "malformed payload file"],
      ["workflow.config", "running workflow"],
      ["workflow.delivery-snapshot", "plan workflow (not an iteration)"],
      ["worktree.register", "detached delivery checkout at the creation base"],
      ["worktree.register", "linked review checkout of this repository"],
      ["workflow.config", "iteration workflow"],
      ["iteration.next", "gate does not produce the requested phase"],
      ["workflow.resume", "unregistered terminal header"],
      ["workflow.resume", "self-held adoption relinquishes the invoking row"],
      ["workflow.resume", "ok after a failed close preserves the holder through a bind"],
      ["workflow.resume", "completed lifecycle"],
      ["workflow.resume", "retired integration anchor"],
      ["workflow.resume", "paused lifecycle"],
      ["workflow.resume", "running lifecycle held by another operator"],
      ["workflow.resume", "running lifecycle whose seat cannot be read"],
      ["workflow.resume", "malformed attestation document"],
      ["workflow.resume", "unreadable attestation document"],
      ["workflow.cleanup", "running workflow"],
      ["workflow.cleanup", "completed header holding a registry residue"],
      ["workflow.cleanup", "stopped header holding a registry residue"],
      ["workflow.cleanup", "ok from the store's own root"],
      ["workflow.cleanup", "ok from an invocation outside the store root"],
      ["workflow.cleanup", "header already discarded"],
      ["workflow.cleanup", "completed header missing its delivery block"],
      ["workflow.cleanup", "a prepared composite operation"],
      ["workflow.cleanup", "stale header revision"],
    ];
    const ownedCommands = getWorkflowCommandDefinitions()
      .map(({ id }) => id)
      .filter((id) => id.startsWith("workflow."));
    expect(ownedCommands.filter((id) => !rows.some((row) => row.command === id)), "workflow commands with no navigation row").toEqual([]);
    const covered = new Set(rows.map((row) => `${row.command} / ${row.scenario}`));
    expect(
      requiredBranches.map(([command, scenario]) => `${command} / ${scenario}`).filter((label) => !covered.has(label)),
      "workflow branches with no navigation row",
    ).toEqual([]);


    const missing: string[] = [];
    const envelopes: CommandEnvelope<unknown>[] = [];
    for (const row of rows) {
      const label = `${row.command} / ${row.scenario}`;
      const envelope = await row.run();
      envelopes.push(envelope);
      const next = envelope.next;
      if (row.noNextReason === undefined) {
        if (next === undefined || next.length === 0) missing.push(label);
        for (const argv of next ?? []) {
          expect(argv.length, label).toBeGreaterThan(0);
          expect(argv[0], label).toBe("mstar");
        }
      } else if (next !== undefined) {
        missing.push(`${label} (unexpected next: ${row.noNextReason})`);
      }
    }
    expect(missing, "workflow branches without a lawful continuation").toEqual([]);
    for (const [index, row] of rows.entries()) row.assert?.(envelopes[index]!);
  }, 240000);
});

let uncodedThrowFlag = false;
let uncodedProbeInstalled = false;
async function installUncodedThrowProbe(): Promise<void> {
  if (uncodedProbeInstalled) return;
  const engine = await import("@mstar-harness/engine/workflow");
  const kernel = await import("@mstar-harness/engine/kernel");
  const realResolve = kernel.resolveProcessHarnessDir;
  mock.module("@mstar-harness/engine/kernel", () => ({
    ...kernel,
    resolveProcessHarnessDir: (...args: Parameters<typeof realResolve>) => {
      if (uncodedThrowFlag) throw new Error("boom");
      return realResolve(...args);
    },
  }));
  const realRead = engine.readExecutionAuthority;
  const realState = engine.readExecutionState;
  mock.module("@mstar-harness/engine/workflow", () => ({
    ...engine,
    readExecutionAuthority: (...args: Parameters<typeof realRead>) => {
      // see packages/commands/src/families/workflow.ts (engineRefusal)
      if (uncodedThrowFlag) throw new Error("boom");
      return realRead(...args);
    },
    readExecutionState: (...args: Parameters<typeof realState>) => {
      if (uncodedThrowFlag) throw new Error("boom");
      return realState(...args);
    },
  }));
  uncodedProbeInstalled = true;
}

describe("workflow uncoded failures", () => {
  test("an uncoded workflow throw publishes the classifier failure facts", async () => {
    const world = await navigationWorld();
    await installUncodedThrowProbe();
    uncodedThrowFlag = true;
    let envelope;
    try {
      envelope = await executeCommand("workflow.resume", { workflow: world.workflow, harness: world.harness }, world.ctx);
    } finally {
      uncodedThrowFlag = false;
    }
    expect(envelope).toMatchObject({
      status: "error", code: "command.internal",
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect((envelope as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

  test("an aborted uncoded workflow throw is command.cancelled with the carried commit state", async () => {
    const world = await navigationWorld();
    await installUncodedThrowProbe();
    uncodedThrowFlag = true;
    let envelope;
    try {
      envelope = await executeCommand("workflow.resume", { workflow: world.workflow, harness: world.harness }, { ...world.ctx, signal: AbortSignal.abort() });
    } finally {
      uncodedThrowFlag = false;
    }
    expect(envelope).toMatchObject({
      status: "error", code: "command.cancelled",
      category: "state", cause: "command.cancelled", commitState: "unknown", retryable: false, message: "cancelled",
    });
    expect((envelope as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });
});

describe("workflow recovery prose", () => {
  test("keeps prose rootless while continuations carry the addressed harness", async () => {
    const world = await navigationWorld();
    await lifecycle(world, "failed");
    const first = await executeCommand("workflow.cleanup", {
      workflow: world.workflow, reason: "fixture discard", operation: "nav-foreign-recovery-first", harness: world.harness,
    }, world.ctx);
    expect(first.status).toBe("ok");
    const refused = await executeCommand("workflow.cleanup", {
      workflow: world.workflow, reason: "fixture discard again", operation: "nav-foreign-recovery-again", harness: world.harness,
    }, { ...world.ctx, cwd: tmpdir() });
    expect(refused).toMatchObject({ code: "workflow.cleanup-unknown" });
    expect(refused.next).toBeUndefined();
    const recovery = String(refused.details?.recovery ?? "");
    expect(recovery).toContain("mstar status validate");
    expect(recovery).toContain("details.harness");
    expect(recovery).not.toContain(world.harness);
    expect(refused.details?.harness).toBe(world.harness);
  });

  test("does not split a spaced harness path into prose shell tokens", async () => {
    const world = await navigationWorld("workflow family ");
    await lifecycle(world, "failed");
    const first = await executeCommand("workflow.cleanup", {
      workflow: world.workflow, reason: "fixture discard", operation: "nav-space-recovery-first", harness: world.harness,
    }, world.ctx);
    expect(first.status).toBe("ok");
    const refused = await executeCommand("workflow.cleanup", {
      workflow: world.workflow, reason: "fixture discard again", operation: "nav-space-recovery-again", harness: world.harness,
    }, { ...world.ctx, cwd: tmpdir() });
    expect(refused).toMatchObject({ code: "workflow.cleanup-unknown" });
    const recovery = String(refused.details?.recovery ?? "");
    expect(recovery).toContain("mstar status validate");
    expect(recovery).not.toContain(world.harness);
    expect(refused.details?.harness).toBe(world.harness);
  });
});

describe("workflow.evidence — the stale-revision status read is harness-scoped", () => {
  test("names the addressed root even when the caller passes a relative harness", async () => {
    const world = await navigationWorld();
    await insertWorkflow(world.harness, {
      id: "wf-revision-relative", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
      delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
    });
    // A relative --harness must still reach the store the caller addressed: the
    // status read is resolved against the caller's own cwd, never forwarded as the
    // literal relative segment a fresh process would resolve elsewhere.
    // see packages/commands/src/families/navigation.ts (statusRead)
    const refused = await executeCommand("workflow.evidence", {
      workflow: "wf-revision-relative", reason: "fixture terminal repair",
      file: writeJson(world.root, "nav-relative-compound.json", { compound: { outcome: "created" } }),
      harness: basename(world.harness), expect: "99",
    }, { ...world.ctx, cwd: world.root });
    expect(refused).toMatchObject({ code: "execution.header-revision-conflict" });
    // see packages/commands/src/families/navigation.ts (scopedNext): the read and retry carry the absolute root a fresh process resolves the relative --harness to.
    expect(refused.next).toEqual([
      ["mstar", "status", "validate", "--harness", world.harness],
      ["mstar", "workflow", "evidence", "--workflow", "wf-revision-relative", "--reason", "<text>", "--file", "<absolute-json>", "--harness", world.harness],
    ]);
    expect(String(refused.details?.recovery ?? "")).toContain("mstar status validate");
    expect(String(refused.details?.recovery ?? "")).not.toContain(world.harness);
    expect(refused.details?.harness).toBe(world.harness);
  });
});

describe("workflow.evidence — terminal repair disposition", () => {
  test("a recorded compound suppresses the merge-only retry", () => {
    // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded recorded):
    // the stored block names compound, so the repair is spent and only the discard remains.
    expect(terminalRepairStep({ members: ["merge"], recorded: ["merge", "compound"], promotionGaps: [] })).toBe("discard");
    // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded members):
    // a recorded optional merge with no recorded compound still leaves an admissible repair.
    expect(terminalRepairStep({ members: ["merge"], recorded: ["merge"], promotionGaps: [] })).toBe("retry");
    // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded promotionGaps):
    // a remaining non-delivery gap outranks the recorded facts.
    expect(terminalRepairStep({ members: ["merge"], recorded: ["merge", "compound"], promotionGaps: ["plans[row-a].status is 'Todo', not 'Done'"] })).toBe("escalate");
  });
});

describe("workflow.evidence — the published iteration close-delta payload", () => {
  test("accepts the verified delivery_close block and refuses a non-commit base", () => {
    const payload = getWorkflowCommandDefinitions()
      .find(({ id }) => id === "workflow.evidence")
      ?.payloads?.delivery?.schema;
    if (payload === undefined) throw new Error("workflow.evidence publishes no delivery payload schema");
    expect(payload.safeParse({
      delivery_close: { base_sha: "a".repeat(40), result_sha: "b".repeat(40), layer_ref: `iteration-stack/${WORKFLOW}/s2` },
    }).success).toBe(true);
    expect(payload.safeParse({ delivery_close: { base_sha: "a", result_sha: "b".repeat(40), layer_ref: "x" } }).success).toBe(false);
  });

  test("accepts either recorded merge form and refuses a mixed, empty or short record", () => {
    const payload = getWorkflowCommandDefinitions()
      .find(({ id }) => id === "workflow.evidence")
      ?.payloads?.delivery?.schema;
    if (payload === undefined) throw new Error("workflow.evidence publishes no delivery payload schema");
    const first = "a".repeat(40);
    const last = "b".repeat(40);
    // see packages/cli/AGENTS.md (self-describing payloads) — one landing, or several in landing
    // order, is buildable from the published schema alone.
    expect(payload.safeParse({ merge: { commit: first } }).success).toBe(true);
    expect(payload.safeParse({ merge: { commits: [first] } }).success).toBe(true);
    expect(payload.safeParse({ merge: { commits: [first, last] } }).success).toBe(true);
    // see packages/engine/src/domains/workflow/workflow.ts (deliveryEvidenceViolations) — one shape per
    // delivery, at least one landing, full object ids only.
    expect(payload.safeParse({ merge: { commit: first, commits: [last] } }).success).toBe(false);
    expect(payload.safeParse({ merge: { commits: [] } }).success).toBe(false);
    expect(payload.safeParse({ merge: { commits: [first.slice(0, 12)] } }).success).toBe(false);
    expect(payload.safeParse({ merge: {} }).success).toBe(false);
  });
});

describe("workflow checkout — the operation-checkout record", () => {
  test("the public surface publishes its required fields, the purpose enum and the state values", () => {
    const definition = getWorkflowCommandDefinitions().find((entry) => entry.id === "worktree.register");
    if (definition === undefined) throw new Error("worktree.register is not published");
    const descriptor = getCommandSchemas([definition])[0]!;
    expect(descriptor.required).toEqual(["workflow", "path", "reason"]);

    const options = new Map(descriptor.cli.options.map((option) => [option.key, option]));
    for (const key of ["path", "purpose", "status", "reason", "delivery"]) expect(options.get(key)?.help, key).toBeTruthy();
    expect(options.get("path")?.help).toContain("linked checkout");
    expect(options.get("purpose")?.help).toContain("review-fix");
    expect(options.get("status")?.help).toContain("released");
    // see docs/specs/architecture/store-authority.md - this verb writes one record, so another flag would invite a header patch.
    expect(options.has("phase")).toBe(false);
    expect(options.has("compass")).toBe(false);
    expect(options.has("file")).toBe(false);

    const requirement = (name: string) => descriptor.requirements.find((entry) => entry.name === name);
    expect(requirement("purpose")?.allowedValues).toEqual(["review", "review-fix", "propagation", "validation"]);
    expect(requirement("status")?.allowedValues).toEqual(["active", "released"]);
    expect(requirement("reason")?.required).toBe(true);

    const input = descriptor.input as { properties?: Record<string, { enum?: unknown }> };
    expect(input.properties?.purpose?.enum).toEqual(["review", "review-fix", "propagation", "validation"]);
  });

  test("a linked checkout is recorded and released through the same verb; the control checkout is refused", async () => {
    const world = await navigationWorld("workflow-checkout-record-");
    const checkout = join(world.root, "wt-review");
    execFileSync("git", ["worktree", "add", "-q", "--detach", checkout, "HEAD"], { cwd: world.root });

    const recorded = await executeCommand("worktree.register", {
      workflow: world.workflow, path: checkout, purpose: "review", reason: "fixture operation checkout", harness: world.harness,
    }, world.ctx);
    expect(recorded).toMatchObject({ status: "ok", code: "worktree.register.ok" });
    const recordOf = async (): Promise<Record<string, unknown> | undefined> => {
      const authority = await readExecutionAuthority({ harnessDir: world.harness }, { workflowId: world.workflow });
      const workflows = "workflows" in authority.data ? authority.data.workflows : [];
      return workflows.find((entry) => entry.state.id === world.workflow)?.state.operation_checkouts?.[0];
    };
    expect(await recordOf()).toMatchObject({ purpose: "review", state: "active", branch: null });

    const released = await executeCommand("worktree.register", {
      workflow: world.workflow, path: checkout, purpose: "review", status: "released", reason: "the review stopped", harness: world.harness,
    }, world.ctx);
    expect(released).toMatchObject({ status: "ok", code: "worktree.register.ok" });
    expect(await recordOf()).toMatchObject({ purpose: "review", state: "released", reason: "the review stopped" });
    expect(typeof (await recordOf())!.released_at).toBe("string");

    const control = await executeCommand("worktree.register", {
      workflow: world.workflow, path: world.root, purpose: "review", reason: "the control checkout", harness: world.harness,
    }, world.ctx);
    expect(control).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect(JSON.stringify(control)).toContain("mstar worktree register");

    const badState = await executeCommand("worktree.register", {
      workflow: world.workflow, path: checkout, purpose: "review", status: "done", reason: "not a disposition", harness: world.harness,
    }, world.ctx);
    expect(badState).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(JSON.stringify(badState)).toContain("active | released");
  });
});

describe("workflow cleanup recovery hints render through the shared renderer", () => {
  test("discard promotion and composite-open hints name the workflow, spaced harness, and preconditions", async () => {
    const world = await navigationWorld("workflow space ");
    const harnessWord = shellWord(world.harness);
    await insertWorkflow(world.harness, {
      id: "wf-promotion-space", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
      delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
    });
    const promotion = await executeCommand("workflow.cleanup", {
      workflow: "wf-promotion-space", reason: "fixture discard", harness: world.harness,
    }, world.ctx);
    expect(promotion).toMatchObject({ code: "workflow.cleanup-promotion-missing" });
    const promotionRecovery = String(promotion.details?.recovery ?? "");
    expect(promotionRecovery).toContain(
      `mstar workflow evidence --workflow wf-promotion-space --reason <text> --file <absolute-json> --harness ${harnessWord}`,
    );
    expect(promotionRecovery).toContain("terminal unregistered header");
    expect(promotionRecovery).toContain("promotion gap");
    expect(promotionRecovery).not.toContain("<workflow-id>");
    expect(promotionRecovery).not.toContain("<harness>");

    const active = await navigationWorld("workflow space ");
    await lifecycle(active, "failed");
    await insertPreparedComposite(active.harness, active.workflow, "op-prepared-space");
    const composite = await executeCommand("workflow.cleanup", {
      workflow: active.workflow, reason: "fixture discard", harness: active.harness,
    }, active.ctx);
    expect(composite).toMatchObject({ code: "workflow.cleanup-composite-open" });
    const compositeRecovery = String(composite.details?.recovery ?? "");
    expect(compositeRecovery).toContain(
      `mstar store composite-abandon --operation <operation-id> --operator <name> --reason <text> --harness ${shellWord(active.harness)}`,
    );
    expect(compositeRecovery).toContain("no prepared composite operation open");
    expect(composite.next?.[0]).toEqual(expect.arrayContaining(["mstar", "store", "composite-abandon", "--operation", "op-prepared-space"]));
  });

  test("merge-evidence terminal hints name the workflow, spaced harness, and discard preconditions", async () => {
    const world = await navigationWorld("workflow space ");
    const compound = writeJson(world.root, "recovery-compound.json", { compound: { outcome: "created" } });
    await insertWorkflow(world.harness, {
      id: "wf-recorded-space", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
      delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
      delivery: { compound: { outcome: "skipped", reason: "fixture recorded" } },
    });
    const refused = await executeCommand("workflow.evidence", {
      workflow: "wf-recorded-space", reason: "fixture terminal repair", file: compound, harness: world.harness,
    }, world.ctx);
    expect(refused).toMatchObject({ code: "workflow.evidence-terminal-refused" });
    const recovery = String(refused.details?.recovery ?? "");
    expect(recovery).toContain(
      `mstar workflow cleanup --workflow wf-recorded-space --reason <text> --harness ${shellWord(world.harness)}`,
    );
    expect(recovery).toContain("terminal unregistered header");
    expect(recovery).toContain("no prepared composite operation open");
  });

  test("a checkout registration refusal quotes a spaced checkout path and names workflow and harness", async () => {
    const world = await navigationWorld("workflow space ");
    const checkout = join(world.root, "missing checkout space");
    const refused = await executeWorkflow("worktree.register.checkout", {
      workflow: world.workflow, path: checkout, purpose: "validation", reason: "fixture missing checkout",
      harness: world.harness,
    } as never, world.ctx);
    expect(refused).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    const recovery = String(refused.details?.recovery ?? "");
    expect(recovery).toContain("git worktree add --detach <fresh-path> <commit>");
    expect(recovery).toContain(
      `mstar worktree register --workflow ${world.workflow} --path <path> --purpose <purpose> --reason <text> --harness ${shellWord(world.harness)}`,
    );
    expect(recovery).toContain(
      `mstar worktree register --workflow ${world.workflow} --path <path> --purpose <purpose> --status released --reason <text> --harness ${shellWord(world.harness)}`,
    );
    expect(recovery).not.toContain("<workflow-id>");
  });
});
