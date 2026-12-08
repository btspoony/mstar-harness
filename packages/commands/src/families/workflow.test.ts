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
import { getWorkflowCommandDefinitions } from "./workflow.js";
import { getCommandSchemas } from "./schema.js";
import { terminalRepairStep } from "./navigation.js";
import { refusalMessageBody } from "../envelope.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { planFrontMatter } from "../../../engine/src/plan-frontmatter.test-support.js";

const WORKFLOW = "wf-anchor";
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

async function register(harnessDir: string, branches: { base: string; work: string; target: string }): Promise<CommandEnvelope<unknown>> {
  return executeCommand("workflow.register", {
    workflow: "wf-anchor",
    planId: "plan-anchor",
    planTitle: "Anchor plan",
    planFile: "plans/plan-anchor.md",
    deliveryKind: "development",
    project: "engine",
    branchBase: branches.base,
    branchWork: branches.work,
    branchTarget: branches.target,
    harness: harnessDir,
  }, context());
}

/** The ok envelope's advisory payload; the envelope's data is opaque to this seat. */
function warningsOf(envelope: CommandEnvelope<unknown>): string[] {
  if (envelope.status !== "ok") throw new Error(`expected an ok envelope, got ${envelope.status}: ${envelope.message}`);
  const { data } = envelope;
  if (data === null || typeof data !== "object" || !("warnings" in data)) return [];
  const { warnings } = data as { warnings: unknown };
  if (!Array.isArray(warnings)) throw new Error("envelope data.warnings is not an array");
  return warnings.map((warning) => String(warning));
}

/** Bind the registering identity as coordinator so the repair verb is admitted. */
async function bind(harnessDir: string, workflow: string = WORKFLOW): Promise<void> {
  const authority = await readExecutionAuthority({ harnessDir }, { workflowId: workflow });
  if (!("workflows" in authority.data)) throw new Error("registration did not produce a workflow view");
  const boundWorkflow = authority.data.workflows.find((entry) => entry.state.id === workflow);
  if (boundWorkflow === undefined) throw new Error("registered workflow was absent from the execution view");
  const bound = await executeCommand("plan.bind", {
    workflow,
    expect: boundWorkflow.workflowToken, operation: "anchor-bind", harness: harnessDir,
  }, sessionContext());
  expect(bound).toMatchObject({ status: "ok" });
}

/** The registered anchors as the authority holds them after a repair. */
async function storedBranch(harnessDir: string): Promise<unknown> {
  const authority = await readExecutionAuthority({ harnessDir }, { workflowId: WORKFLOW });
  if (!("workflows" in authority.data)) throw new Error("repair did not produce a workflow view");
  const workflow = authority.data.workflows.find((entry) => entry.state.id === WORKFLOW);
  if (workflow === undefined) throw new Error("registered workflow was absent from the execution view");
  return workflow.state.branch;
}

function deliverAnchors(harnessDir: string, anchors: { base?: string; work?: string; target?: string }): Promise<CommandEnvelope<unknown>> {
  return executeCommand("workflow.delivery-anchors", {
    workflow: WORKFLOW,
    ...(anchors.base === undefined ? {} : { branchBase: anchors.base }),
    ...(anchors.work === undefined ? {} : { branchWork: anchors.work }),
    ...(anchors.target === undefined ? {} : { branchTarget: anchors.target }),
    reason: "anchor repair under test",
    harness: harnessDir,
  }, sessionContext());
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
  const bound = await executeCommand("plan.bind", {
    workflow, expect: boundWorkflow.workflowToken,
    operation: `nav-bind-${workflow}`, harness: harnessDir,
  }, ctx);
  if (bound.status !== "ok") throw new Error(`fixture: navigation bind failed: ${JSON.stringify(bound)}`);
}

async function navigationWorld(prefix?: string): Promise<World> {
  const harnessDir = await harness(prefix);
  const ctx = { ...sessionContext(), cwd: dirname(harnessDir) };
  const registered = await executeCommand("workflow.register", {
    workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
    deliveryKind: "development", project: "engine",
    branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main", harness: harnessDir,
  }, ctx);
  if (registered.status !== "ok") throw new Error(`fixture: registration failed: ${JSON.stringify(registered)}`);
  await bindIn(harnessDir, WORKFLOW, ctx);
  return { root: dirname(harnessDir), harness: harnessDir, workflow: WORKFLOW, plan: PLAN, ctx };
}

/** see packages/commands/src/families/workflow.ts (workflow.compass-ref repairs an iteration workflow's compass_ref) */
async function iterationWorld(): Promise<World> {
  const harnessDir = await harness();
  const ctx = { ...sessionContext(), cwd: dirname(harnessDir) };
  const compassRef = "iterations/iter-compass/delivery-compass.md";
  mkdirSync(dirname(join(harnessDir, compassRef)), { recursive: true });
  writeFileSync(join(harnessDir, compassRef),
    "---\niteration_id: iter-compass\nstart_date: 2026-10-01\nstatus: active\niteration_base_branch: main\ntarget_branch: main\n---\n");
  const registered = await executeCommand("iteration.register", {
    workflow: "iter-compass", compassRef, branchBase: "main", branchTargetIteration: "main",
    row: [JSON.stringify({ id: PLAN, title: "Anchor plan", file: "plans/plan-anchor.md" })],
    harness: harnessDir,
  }, ctx);
  if (registered.status !== "ok") throw new Error(`fixture: iteration registration failed: ${JSON.stringify(registered)}`);
  await bindIn(harnessDir, "iter-compass", ctx);
  return { root: dirname(harnessDir), harness: harnessDir, workflow: "iter-compass", plan: PLAN, ctx };
}

function lifecycle(world: World, status: string): Promise<CommandEnvelope<unknown>> {
  return executeCommand("workflow.lifecycle", {
    workflow: world.workflow, status, reason: `fixture ${status}`, harness: world.harness,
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
  const registered = await executeCommand("workflow.register", {
    workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
    deliveryKind: "development", project: "engine",
    branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main", harness: harnessDir,
  }, ctx);
  if (registered.status !== "ok") throw new Error(`fixture: registration failed: ${JSON.stringify(registered)}`);
  await bindIn(harnessDir, WORKFLOW, ctx);
  const prepared = await executeCommand("plan.prepare", {
    workflow: WORKFLOW, plan: PLAN, worktreePath: worktree, workingBranch: "feature/plan-anchor",
    acceptanceGate: "pm-acceptance", harness: harnessDir,
  }, ctx);
  if (prepared.status !== "ok") throw new Error(`fixture: plan.prepare failed: ${JSON.stringify(prepared)}`);
  await stepToReview(harnessDir, WORKFLOW);
  const files = writeEvidenceFiles(harnessDir);
  const completed = await executeCommand("plan.complete", {
    workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "nav-close-complete",
    evidence: {
      qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
    },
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

describe("workflow family advisories", () => {
  test("workflow.register refuses an array-shaped project instead of dropping it", async () => {
    // `project` is repeatable for `iteration.register` and shares one schema,
    // so an MCP caller can reach this handler with an array. A plan workflow
    // records one project id: the value is refused by name, never discarded.
    const envelope = await executeCommand(
      "workflow.register",
      {
        workflow: "wf-plan-project",
        planId: "plan-project",
        planTitle: "Plan project",
        planFile: "plans/plan-project.md",
        deliveryKind: "development",
        project: ["proj-a"],
      },
      context(),
    );
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (envelope.status !== "usage") throw new Error(`expected a usage envelope, got ${envelope.status}`);
    expect(envelope.message).toContain("project takes one value");
    expect(envelope.message).toContain('["proj-a"]');
    // The recovery names the supported single-project form and the iteration
    // surface that does carry many.
    expect(String(envelope.details?.recovery)).toContain("--project <projectId>");
    expect(String(envelope.details?.recovery)).toContain("mstar iteration register");
  });

  test("a delivery branch created from the delivery branch warns and still registers", async () => {
    // The creation base recorded as the work branch makes the delivery branch
    // the source of its own change, so the anchors cannot describe a delivery
    // PR. The target names a different branch here: only `base === work` trips.
    const harnessDir = await harness();
    const envelope = await register(harnessDir, { base: "feature/plan-anchor", work: "feature/plan-anchor", target: "main" });
    expect(envelope).toMatchObject({ status: "ok", code: "workflow.register.ok", exitCode: 0 });
    const warnings = warningsOf(envelope);
    expect(warnings).toHaveLength(1);
    // The advisory names both anchors in the collision and both corrections
    // that can break it, so neither the anchor nor the repair is one-sided.
    expect(warnings[0]).toContain("--branch-base/--branch-work");
    expect(warnings[0]).toContain('"feature/plan-anchor"');
    expect(warnings[0]).toContain("--branch-base");
    expect(warnings[0]).toContain("--branch-work");
    expect(warnings[0]).toContain("mstar workflow delivery-anchors");
    // Registration still stores the suspicious pair it warned about.
    expect(await storedBranch(harnessDir)).toEqual({ base: "feature/plan-anchor", work: "feature/plan-anchor", target: "main" });
  });

  test("the correction the advisory names on `base === work` clears the collision", async () => {
    // `base` holds the real creation anchor here, so moving the work branch is
    // the legitimate repair - the one the advisory must name, because
    // `--branch-base` on this shape re-records an anchor that is already right
    // and returns ok with the collision intact.
    const harnessDir = await harness();
    expect(warningsOf(await register(harnessDir, { base: "main", work: "main", target: "release" }))).toHaveLength(1);
    await bind(harnessDir);
    expect(await deliverAnchors(harnessDir, { work: "feature/plan-anchor" })).toMatchObject({
      status: "ok", code: "workflow.delivery-anchors.ok",
    });
    expect(await storedBranch(harnessDir)).toEqual({ base: "main", work: "feature/plan-anchor", target: "release" });
  });

  test("the correction the advisory names on `work === target` clears the collision", async () => {
    // The mirrored shape: `work` holds the real delivery branch, so the target
    // is what gets re-recorded. Without the second correction the advisory
    // would send the operator to rewrite an anchor that is already right.
    const harnessDir = await harness();
    expect(warningsOf(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "feature/plan-anchor" }))).toHaveLength(1);
    await bind(harnessDir);
    expect(await deliverAnchors(harnessDir, { target: "main" })).toMatchObject({
      status: "ok", code: "workflow.delivery-anchors.ok",
    });
    expect(await storedBranch(harnessDir)).toEqual({ base: "main", work: "feature/plan-anchor", target: "main" });
  });

  test("all three anchors recorded as one branch warns twice and still registers", async () => {
    // Such a triple names no delivery at all: the delivery branch is its own
    // target and its own creation base. Each collision keeps its own sentence,
    // and the work === target one comes first.
    const harnessDir = await harness();
    const envelope = await register(harnessDir, { base: "main", work: "main", target: "main" });
    expect(envelope).toMatchObject({ status: "ok", code: "workflow.register.ok", exitCode: 0 });
    const warnings = warningsOf(envelope);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("--branch-work/--branch-target");
    expect(warnings[1]).toContain("--branch-base/--branch-work");
    // Registration still stores the triple it warned about.
    expect(await storedBranch(harnessDir)).toEqual({ base: "main", work: "main", target: "main" });
  });

  test("a coherent anchor triple carries no advisory", async () => {
    // base and target name the protected merge anchor; only work is a feature.
    const envelope = await register(await harness(), { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(envelope).toMatchObject({ status: "ok", code: "workflow.register.ok" });
    expect(warningsOf(envelope)).toEqual([]);
  });

  test("a front-matter plan registers; a body-label plan refuses and names the front matter recovery", async () => {
    // The helper renders the front matter form; registration consumes the
    // declared plan_id through resolveRegisteredPlanFile.
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md
    const harnessDir = await harness();
    const passed = await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(passed).toMatchObject({ status: "ok", code: "workflow.register.ok" });

    // The same call against a body-label plan: `**plan_id:**` outside the fence
    // declares nothing, so the identity proof refuses and names the recovery.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const bodyHarness = await harness();
    writeFileSync(join(bodyHarness, "plans", "plan-anchor.md"), "# Anchor plan\n\n**plan_id:** plan-anchor\n");
    const refused = await register(bodyHarness, { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(refused).toMatchObject({ status: "refused", code: "plan-path.identity-mismatch" });
    if (refused.status === "ok") throw new Error("the body-label plan registered; the front matter comparison did not run");
    expect(refused.message).toContain("front matter");
    expect(refused.message).toContain("plan_id: line inside the front matter fence");
  });
});

describe("workflow envelopes carry next", () => {
  test("an anonymous workflow.register names the bind with the identity it still needs", async () => {
    // Registration admits an unset identity; the bind never does, so the emitted
    // argv states the identity the caller has yet to supply.
    // see packages/cli/src/command-adapter.ts (resolveCliSessionIdentity)
    const harnessDir = await harness();
    const registered = await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(registered.status).toBe("ok");
    if (registered.status !== "ok") throw new Error(`register failed: ${JSON.stringify(registered)}`);
    expect(registered.next?.[0]).toEqual(expect.arrayContaining([
      "mstar", "plan", "bind", "--workflow", WORKFLOW, "--session-id", "<session-id>",
    ]));
  });

  test("a paused lifecycle's ok envelope names its resume, not a row read", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const paused = await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "paused", reason: "fixture pause", harness: harnessDir,
    }, sessionContext());
    expect(paused).toMatchObject({ status: "ok", code: "workflow.lifecycle.ok" });
    expect(paused.next?.[0]).toEqual(["mstar", "workflow", "lifecycle", "--workflow", WORKFLOW, "--status", "running", "--reason", "<text>", "--harness", harnessDir]);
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
    const refused = await executeCommand("workflow.reopen", {
      workflow: "wf-completed", reason: "fixture reopen of a completed lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-completed" });
    const retry = refused.next?.[0] ?? [];
    expect(retry.slice(0, 5)).toEqual(["mstar", "workflow", "register", "--workflow", "<new-workflow-id>"]);
    // see packages/engine/src/domains/workflow/workflow.ts (assertDeliveryRegistrationCoherence)
    expect(retry).toEqual(expect.arrayContaining(["--branch-work", "--branch-target", "--completion-policy"]));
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
    const refused = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen of a completed lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-completed" });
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
    expect(await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "failed", reason: "fixture terminal", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    const reopened = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir,
    }, { ...context(), sessionId: "other-operator" });
    expect(reopened).toMatchObject({ status: "ok" });
    expect(reopened.next?.[0]).toEqual(expect.arrayContaining(["mstar", "session", "recover", "--prior-session", SESSION]));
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
    const reopened = await executeCommand("workflow.reopen", {
      workflow: "wf-adopted", reason: "fixture reopen after adoption", harness: harnessDir,
    }, sessionContext());
    expect(reopened).toMatchObject({ status: "ok" });
    expect(reopened.next?.[0]).toEqual(expect.arrayContaining([
      "mstar", "session", "recover", "--prior-session", "former-holder",
    ]));
    expect(reopened.next?.[0]).not.toContain("plan");
    // see packages/commands/src/families/workflow.ts (reopen-not-terminal seat):
    // a fresh invocation before that recovery addresses the same running header
    // and revoked row, so it must name the audited recovery again (with its
    // operator attestation) instead of a bind the engine refuses.
    const repeated = await executeCommand("workflow.reopen", {
      workflow: "wf-adopted", reason: "fixture second reopen", harness: harnessDir,
    }, sessionContext());
    expect(repeated).toMatchObject({ status: "refused", code: "workflow.reopen-not-terminal", details: { status: "running" } });
    expect(repeated.next?.[0]).toEqual(expect.arrayContaining([
      "mstar", "session", "recover", "--prior-session", "former-holder", "--attestation", "<absolute-attestation.json>",
    ]));
    expect(repeated.next?.[0]).not.toContain("plan");
  });

  test("a repeated reopen by the recovered active coordinator never renames the revoked predecessor", async () => {
    // The reviewed recovery installs a new ACTIVE coordinator while the former
    // holder's row stays revoked. A later reopen by that active coordinator is a
    // refused reopen of a running lifecycle whose LIVE seat is its own: the
    // revoked predecessor is history, not a replacement to advertise.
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
    const refused = await executeCommand("workflow.reopen", {
      workflow: "wf-recovered", reason: "fixture repeat reopen", harness: harnessDir,
    }, { ...context(), sessionId: "recovered-holder" });
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-not-terminal", details: { status: "running" } });
    // see packages/engine/src/domains/workflow/execution-store.ts (readWorkflowView: the ACTIVE session row is the seat):
    // the live seat is this caller's, so the repair is the bind replay that
    // resolves the same root; no recovery names the revoked former holder.
    expect(refused.next?.[0]).toEqual(["mstar", "plan", "bind", "--workflow", "wf-recovered", "--harness", harnessDir]);
    expect(refused.next?.[0]).not.toContain("--prior-session");
  });

  test("a refused reopen of a paused lifecycle names its resume and one Next suffix", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "paused", reason: "fixture pause", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    const refused = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen of a paused lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-not-terminal", details: { status: "paused" } });
    if (refused.status === "ok") throw new Error("the paused lifecycle reopened; the guard did not run");
    expect(refused.next?.[0]).toEqual(["mstar", "workflow", "lifecycle", "--workflow", WORKFLOW, "--status", "running", "--reason", "<text>", "--harness", harnessDir]);
    expect(refused.message).toContain("\nNext: mstar workflow lifecycle");
    expect(refused.message.trimEnd().split("\n").at(-1)).toContain("mstar workflow lifecycle");

    const again = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen of a paused lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(again.next).toEqual(refused.next);

    const details = refused.details ?? {};
    expect(refusalMessageBody(refused.message, String(details.helpRoute), String(details.recovery), refused.next))
      .not.toContain("Next:");
  });

  test("a title the plan document contradicts names the same registration with the canonical H1", async () => {
    const harnessDir = await harness();
    const refused = await executeCommand("workflow.register", {
      workflow: "wf-title-next", planId: "plan-anchor", planTitle: "A title the document does not state",
      planFile: "plans/plan-anchor.md", deliveryKind: "development",
      branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
      harness: harnessDir,
      // see packages/commands/src/replacement-registration.ts (registerArgv restates these request facts)
      startedAt: "2026-10-01T00:00:00.000Z", expect: "stale-root-token", operation: "register-title-repair",
    }, context());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.register.title-constraint" });
    // The retry restates this request with the document's own H1, so only the
    // title changes and no document edit is implied.
    // see packages/engine/src/domains/workflow/workflow.ts (derivePlanRegistration)
    expect(refused.next?.[0]).toEqual([
      "mstar", "workflow", "register", "--workflow", "wf-title-next", "--plan-id", "plan-anchor",
      "--plan-title", "Anchor plan", "--plan-file", "plans/plan-anchor.md", "--delivery-kind", "development",
      "--branch-base", "main", "--branch-work", "feature/plan-anchor", "--branch-target", "main",
      "--started-at", "2026-10-01T00:00:00.000Z", "--expect", "stale-root-token", "--operation", "register-title-repair",
      "--harness", harnessDir,
    ]);
    expect(refused.status === "refused" ? refused.message : "").toContain("\nNext: mstar workflow register");
  });

  test("a title repair also supplies the delivery evidence its kind requires", async () => {
    // see packages/engine/src/domains/workflow/workflow.ts (assertDeliveryRegistrationCoherence)
    const harnessDir = await harness();
    const base = {
      workflow: "wf-title-next", planId: "plan-anchor", planTitle: "A title the document does not state",
      planFile: "plans/plan-anchor.md", harness: harnessDir,
    };
    const development = await executeCommand("workflow.register", { ...base, deliveryKind: "development" }, context());
    expect(development).toMatchObject({ status: "refused", code: "workflow.register.title-constraint" });
    expect(development.next?.[0]).toEqual([
      "mstar", "workflow", "register", "--workflow", "wf-title-next", "--plan-id", "plan-anchor",
      "--plan-title", "Anchor plan", "--plan-file", "plans/plan-anchor.md", "--delivery-kind", "development",
      "--branch-work", "<branch>", "--branch-target", "<branch>", "--harness", harnessDir,
    ]);
    const reportOnly = await executeCommand("workflow.register", { ...base, deliveryKind: "verification/report-only" }, context());
    expect(reportOnly).toMatchObject({ status: "refused", code: "workflow.register.title-constraint" });
    expect(reportOnly.next?.[0]).toEqual([
      "mstar", "workflow", "register", "--workflow", "wf-title-next", "--plan-id", "plan-anchor",
      "--plan-title", "Anchor plan", "--plan-file", "plans/plan-anchor.md", "--delivery-kind", "verification/report-only",
      "--completion-policy", "<completion-policy>", "--harness", harnessDir,
    ]);
  });

  test("a close before its rows are Done names the row read the refusal lists", async () => {
    // see packages/engine/src/application/execution-workflow.ts (applyLifecycleTransition publishes not_done)
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const refused = await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "completed", reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect(refused.details?.not_done).toEqual([`${PLAN} (Todo)`]);
    expect(refused.next?.[0]).toEqual([
      "mstar", "plan", "show", "--workflow", WORKFLOW, "--plan", "<plan-id>", "--harness", harnessDir,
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
    const refused = await executeCommand("workflow.adopt-terminal", {
      workflow: "wf-adopt", harness: harnessDir, expect: "1", operation: "adopt-uncovered", reason: "fixture",
      attestation: attestationPath,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "execution.adoption-refused" });
    expect(refused.details?.adoption_refusal).toBe("active-session-proof-incomplete");
    expect(refused.next?.[0]).toEqual(expect.arrayContaining(["--attestation", attestationPath]));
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
      acceptanceGate: "pm-acceptance", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    await stepToReview(harnessDir, WORKFLOW);
    const reviewed = await executeCommand("plan.show", { workflow: WORKFLOW, plan: PLAN, harness: harnessDir }, sessionContext());
    if (reviewed.status !== "ok") throw new Error(`plan show failed: ${JSON.stringify(reviewed)}`);
    // see packages/engine/src/application/execution-coordination.ts (deliveryRouteOf)
    expect(reviewed.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "complete"]));
    expect(reviewed.next?.[0]).not.toContain("--delivery-base-sha");
    const files = writeEvidenceFiles(harnessDir);
    expect(await executeCommand("plan.complete", {
      workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "dev-complete",
      evidence: {
        qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
      },
    }, sessionContext())).toMatchObject({ status: "ok" });
    const refused = await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "completed", reason: "fixture close", harness: harnessDir,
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
    const registered = await executeCommand("workflow.register", {
      workflow: "wf-report-next", planId: PLAN, planTitle: "Anchor plan",
      planFile: "plans/plan-anchor.md", deliveryKind: "verification/report-only",
      project: "engine", completionPolicy: "report: plans/plan-anchor-report.md", harness: harnessDir,
    }, context());
    expect(registered).toMatchObject({ status: "ok" });
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.completion_policy') where workflow_id = ?").run("wf-report-next");
    } finally {
      store.close();
    }
    await bind(harnessDir, "wf-report-next");
    await stepToReview(harnessDir, "wf-report-next");
    const files = writeEvidenceFiles(harnessDir);
    expect(await executeCommand("plan.complete", {
      workflow: "wf-report-next", plan: PLAN, harness: harnessDir, operation: "report-complete",
      evidence: {
        qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
      },
    }, sessionContext())).toMatchObject({ status: "ok" });
    const refused = await executeCommand("workflow.lifecycle", {
      workflow: "wf-report-next", status: "completed", reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
    });
    expect(refused.next?.[0]).toEqual([
      "mstar", "workflow", "lifecycle", "--workflow", "wf-report-next", "--status", "failed", "--reason", "<text>", "--harness", harnessDir,
    ]);
    expect(JSON.stringify(refused.next)).not.toContain("workflow evidence");
  });

  test("a refused reopen attestation names the same verb without --attestation", async () => {
    // The engine refuses a SUPPLIED document on its version before anything
    // else, and the verb's own generated document is the supported recovery.
    // see packages/engine/src/application/store-activation.ts (attestationHeader)
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "failed", reason: "fixture terminal", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    const attestationPath = join(dirname(harnessDir), "attestation.json");
    writeFileSync(attestationPath, JSON.stringify({ version: 2 }));
    const refused = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen", attestation: attestationPath, harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "store.attestation-invalid" });
    expect(refused.next?.[0]).toEqual(["mstar", "workflow", "reopen", "--workflow", WORKFLOW, "--reason", "<text>", "--harness", harnessDir]);
    expect(JSON.stringify(refused.next)).not.toContain("--attestation");
  });

  test("a terminal close names the reopen, and a stale reopen token is never re-sent", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const closed = await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "failed", reason: "fixture terminal", harness: harnessDir,
    }, sessionContext());
    expect(closed).toMatchObject({ status: "ok" });
    // see packages/engine/src/domains/workflow/execution-store.ts (the terminal projection serves a closed header)
    expect(closed.next?.[0]).toEqual(["mstar", "workflow", "reopen", "--workflow", WORKFLOW, "--reason", "<text>", "--harness", harnessDir]);

    const authority = await readExecutionAuthority({ harnessDir });
    const terminalToken = "terminalUnregistered" in authority.data
      ? authority.data.terminalUnregistered?.find((entry) => entry.id === WORKFLOW)?.token
      : undefined;
    if (terminalToken === undefined) throw new Error("fixture: the closed header published no terminal token");
    expect(await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir, expect: terminalToken, operation: "reopen-first",
    }, sessionContext())).toMatchObject({ status: "ok" });
    expect(await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "failed", reason: "fixture terminal again", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });

    const stale = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture stale reopen", harness: harnessDir, expect: terminalToken, operation: "reopen-stale",
    }, sessionContext());
    expect(stale).toMatchObject({ status: "refused", code: "execution.stale-token" });
    // see packages/engine/src/domains/workflow/execution-store.ts (assertExecutionToken: a terminal header publishes no token)
    expect(stale.next?.[0]).toEqual(["mstar", "workflow", "reopen", "--workflow", WORKFLOW, "--reason", "<text>", "--harness", harnessDir]);
  });

  test("a refused reopen of a running lifecycle names the bind that resolves the same root", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const refused = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-not-terminal", details: { status: "running" } });
    // `status validate` declares no --harness, so it cannot reach the root this
    // reopen named; the bind can, and it is the step a running lifecycle needs.
    // see packages/commands/src/families/status.ts (status.validate declares no --harness)
    expect(refused.next?.[0]).toEqual([
      "mstar", "plan", "bind", "--workflow", WORKFLOW, "--harness", harnessDir,
    ]);
  });

  test("a refused reopen of a running lifecycle names the live holder's recovery, never a bind from another operator", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    // The seat is held by SESSION; a bind from another identity is refused, so
    // the only step that installs this operator is the recovery naming the holder.
    // see packages/engine/src/domains/workflow/execution-store.ts (bindExecutionSession: a live holder is never replaced by a bind)
    const refused = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir,
    }, { ...context(), sessionId: "other-operator" });
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-not-terminal", details: { status: "running" } });
    expect(refused.next?.[0]).toEqual(expect.arrayContaining([
      "mstar", "session", "recover", "--workflow", WORKFLOW, "--prior-session", SESSION,
    ]));
    expect(refused.next?.[0]).not.toContain("bind");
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
    const refused = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-not-terminal", details: { status: "running" } });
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
      acceptanceGate: "pm-acceptance", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    await stepToReview(harnessDir, WORKFLOW);
    const files = writeEvidenceFiles(harnessDir);
    expect(await executeCommand("plan.complete", {
      workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "anchor-complete",
      evidence: {
        qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
      },
    }, sessionContext())).toMatchObject({ status: "ok" });
    // see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence: an anchor is repaired, never recorded as evidence)
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.branch.target') where workflow_id = ?").run(WORKFLOW);
    } finally {
      store.close();
    }
    const refused = await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "completed", reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" } });
    expect(refused.details?.missing).toEqual(expect.arrayContaining(["branch.target"]));
    expect(refused.next?.[0]).toEqual([
      "mstar", "workflow", "delivery-anchors", "--workflow", WORKFLOW, "--branch-target", "<branch>", "--reason", "<text>", "--harness", harnessDir,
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
        command: "workflow.register",
        scenario: "anonymous caller",
        run: async () => {
          const harnessDir = await harness();
          return executeCommand("workflow.register", {
            workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
            deliveryKind: "development", branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
            harness: harnessDir,
          }, { ...context(), cwd: dirname(harnessDir) });
        },
        assert: (envelope) => expect(envelope.next?.[0]).toEqual(expect.arrayContaining([
          "mstar", "plan", "bind", "--workflow", WORKFLOW, "--session-id", "<session-id>",
        ])),
      },
      {
        command: "workflow.register",
        scenario: "identified caller",
        run: async () => {
          const harnessDir = await harness();
          return executeCommand("workflow.register", {
            workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
            deliveryKind: "development", branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
            harness: harnessDir,
          }, { ...sessionContext(), cwd: dirname(harnessDir) });
        },
        assert: (envelope) => {
          expect(envelope.next?.[0]?.slice(0, 5)).toEqual(["mstar", "plan", "bind", "--workflow", WORKFLOW]);
          expect(envelope.next?.[0]).not.toContain("<session-id>");
        },
      },
      {
        command: "workflow.register",
        scenario: "title constrained by the plan document",
        run: async () => {
          const harnessDir = await harness();
          return executeCommand("workflow.register", {
            workflow: "wf-title", planId: PLAN, planTitle: "A title the document does not state",
            planFile: "plans/plan-anchor.md", deliveryKind: "development", harness: harnessDir,
          }, { ...sessionContext(), cwd: dirname(harnessDir) });
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.register.title-constraint" });
          expect(envelope.next?.[0]?.slice(0, 5)).toEqual(["mstar", "workflow", "register", "--workflow", "wf-title"]);
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["--plan-title", "Anchor plan"]));
        },
      },
      {
        command: "workflow.register",
        scenario: "root token from another revision",
        run: async () => {
          const harnessDir = await harness();
          const ctx = { ...sessionContext(), cwd: dirname(harnessDir) };
          const stale = (await readExecutionAuthority({ harnessDir })).token;
          const first = await executeCommand("workflow.register", {
            workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
            deliveryKind: "development", branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
            harness: harnessDir,
          }, ctx);
          if (first.status !== "ok") throw new Error(`fixture: first registration failed: ${JSON.stringify(first)}`);
          return executeCommand("workflow.register", {
            workflow: "wf-stale", planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
            deliveryKind: "development", branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
            expect: stale, operation: "nav-stale-register", harness: harnessDir,
          }, ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "execution.stale-token" });
          // see packages/commands/src/families/navigation.ts (statusRead)
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]);
          expect(envelope.next?.[0]).toContain("--harness");
        },
      },
      {
        command: "workflow.register",
        scenario: "root token from another revision from a foreign harness",
        run: async () => {
          const harnessDir = await harness();
          const stale = (await readExecutionAuthority({ harnessDir })).token;
          const first = await executeCommand("workflow.register", {
            workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
            deliveryKind: "development", branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
            harness: harnessDir,
          }, { ...sessionContext(), cwd: dirname(harnessDir) });
          if (first.status !== "ok") throw new Error(`fixture: first registration failed: ${JSON.stringify(first)}`);
          return executeCommand("workflow.register", {
            workflow: "wf-stale", planId: PLAN, planTitle: "Anchor plan", planFile: "plans/plan-anchor.md",
            deliveryKind: "development", branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
            expect: stale, operation: "nav-stale-register", harness: harnessDir,
          }, { ...sessionContext(), cwd: process.cwd() });
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "execution.stale-token" });
          // A foreign harness is named by the resolved status read.
          // see packages/commands/src/families/navigation.ts (statusRead)
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]);
          expect(envelope.next?.[0]).toContain("--harness");
        },
      },
      {
        command: "workflow.lifecycle",
        scenario: "running to paused",
        run: async () => {
          const paused = await navigationWorld();
          return lifecycle(paused, "paused");
        },
        assert: (envelope) => {
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "lifecycle"]);
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["--status", "running"]));
        },
      },
      {
        command: "workflow.lifecycle",
        scenario: "running to failed",
        run: async () => {
          const failing = await navigationWorld();
          return lifecycle(failing, "failed");
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "reopen"]),
      },
      {
        command: "workflow.lifecycle",
        scenario: "running to stopped",
        run: async () => {
          const stopping = await navigationWorld();
          return lifecycle(stopping, "stopped");
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "reopen"]),
      },
      {
        command: "workflow.lifecycle",
        scenario: "close before its rows are Done",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.lifecycle", {
            workflow: active.workflow, status: "completed", reason: "fixture close", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "coordination.invalid-transition" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]);
        },
      },
      {
        command: "workflow.lifecycle",
        scenario: "delivery evidence incomplete: compound",
        run: async () => {
          const reviewed = await reviewCompleteWorld();
          return executeCommand("workflow.lifecycle", {
            workflow: reviewed.workflow, status: "completed", reason: "fixture close", harness: reviewed.harness,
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
        command: "workflow.lifecycle",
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
          return executeCommand("workflow.lifecycle", {
            workflow: reviewed.workflow, status: "completed", reason: "fixture close", harness: reviewed.harness,
          }, reviewed.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
          });
          expect(envelope.details?.missing).toEqual(expect.arrayContaining(["branch.target"]));
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "delivery-anchors", "--branch-target"]));
        },
      },
      {
        command: "workflow.lifecycle",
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
          return executeCommand("workflow.lifecycle", {
            workflow: reviewed.workflow, status: "completed", reason: "fixture close", harness: reviewed.harness,
          }, reviewed.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
          });
          expect(envelope.details?.missing).toEqual(expect.arrayContaining(["branch.work"]));
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "delivery-anchors", "--branch-work"]));
        },
      },
      {
        command: "workflow.lifecycle",
        scenario: "delivery evidence incomplete: completion policy",
        run: async () => {
          const harnessDir = await harness();
          await activateCollaboration(harnessDir);
          const ctx = { ...sessionContext(), cwd: dirname(harnessDir) };
          const registered = await executeCommand("workflow.register", {
            workflow: WORKFLOW, planId: PLAN, planTitle: "Anchor plan",
            planFile: "plans/plan-anchor.md", deliveryKind: "verification/report-only",
            project: "engine", completionPolicy: "report: plans/plan-anchor-report.md", harness: harnessDir,
          }, ctx);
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
          const completed = await executeCommand("plan.complete", {
            workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "nav-close-policy",
            evidence: {
              qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
              acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
            },
          }, ctx);
          if (completed.status !== "ok") throw new Error(`fixture: plan.complete failed: ${JSON.stringify(completed)}`);
          return executeCommand("workflow.lifecycle", {
            workflow: WORKFLOW, status: "completed", reason: "fixture close", harness: harnessDir,
          }, ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
          });
          expect(envelope.details?.missing).toEqual(expect.arrayContaining([expect.stringContaining("completion_policy")]));
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "lifecycle", "--status", "failed"]));
        },
      },
      {
        command: "workflow.lifecycle",
        scenario: "delivery kind unregistered",
        run: async () => {
          // see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence reads the registered kind before any row route)
          const harnessDir = await harness();
          await insertWorkflow(harnessDir, { id: "wf-kind", status: "running" }, { sessionId: SESSION, state: "active" });
          const store = await openStore({ harnessDir }, "write");
          try {
            store.db.prepare("insert into execution_registry(workflow_id, entry_json) values(?, ?)").run(
              "wf-kind",
              JSON.stringify({ id: "wf-kind", type: "plan", started_at: "2026-10-01T00:00:00.000Z", dir: "workflows/wf-kind" }),
            );
          } finally {
            store.close();
          }
          return executeCommand("workflow.lifecycle", {
            workflow: "wf-kind", status: "completed", reason: "fixture close", harness: harnessDir,
          }, { ...sessionContext(), cwd: dirname(harnessDir) });
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({
            code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_KIND_UNREGISTERED" },
          });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "lifecycle", "--status", "failed"]));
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
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]),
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
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "discard"]);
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
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "discard"]);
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
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "discard"]);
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
        command: "workflow.execution-policy",
        scenario: "running workflow",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.execution-policy", {
            workflow: active.workflow, file: writeJson(active.root, "nav-policy.json", { plan_parallelism: "serial" }),
            harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]),
      },
      {
        command: "workflow.execution-policy",
        scenario: "malformed policy file",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.execution-policy", {
            workflow: active.workflow, file: writeJson(active.root, "nav-malformed.json", "{"), harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.execution-policy.file-malformed" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "execution-policy"]);
        },
      },
      {
        command: "workflow.delivery-anchors",
        scenario: "running workflow",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.delivery-anchors", {
            workflow: active.workflow, branchWork: "feature/plan-anchor", reason: "fixture anchor repair", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]),
      },
      {
        command: "workflow.delivery-worktree",
        scenario: "detached delivery checkout at the creation base",
        run: async () => {
          const active = await navigationWorld();
          const checkout = mkdtempSync(join(tmpdir(), "workflow-delivery-checkout-"));
          roots.push(checkout);
          execFileSync("git", ["worktree", "add", "-q", "--detach", checkout, "HEAD"], { cwd: active.root });
          return executeCommand("workflow.delivery-worktree", {
            workflow: active.workflow, path: checkout, harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]),
      },
      {
        command: "workflow.checkout",
        scenario: "linked review checkout of this repository",
        run: async () => {
          const active = await navigationWorld();
          const checkout = mkdtempSync(join(tmpdir(), "workflow-operation-checkout-"));
          roots.push(checkout);
          execFileSync("git", ["worktree", "add", "-q", "--detach", checkout, "HEAD"], { cwd: active.root });
          return executeCommand("workflow.checkout", {
            workflow: active.workflow, path: checkout, purpose: "review", reason: "fixture operation checkout", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]),
      },
      {
        command: "workflow.compass-ref",
        scenario: "iteration workflow",
        run: () => executeCommand("workflow.compass-ref", {
          workflow: iteration.workflow, compass: "iterations/iter-compass/delivery-compass.md",
          reason: "fixture compass repair", harness: iteration.harness,
        }, iteration.ctx),
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]),
      },
      {
        command: "workflow.phase",
        scenario: "gate does not produce the requested phase",
        run: () => executeCommand("workflow.phase", {
          workflow: WORKFLOW, phase: "Execute",
          compass: writeJson(world.root, "nav-compass.md", "---\niteration_id: wf-anchor\n---\n"),
          harness: world.harness,
        }, world.ctx),
        assert: (envelope) => expect(envelope.status).toBe("refused"),
        noNextReason: "the phase gate names its blocking evidence; no argv jumps a phase the compass does not produce",
      },
      {
        command: "workflow.adopt-terminal",
        scenario: "unregistered running header",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-adopt-ok", status: "running",
          });
          return executeCommand("workflow.adopt-terminal", {
            workflow: "wf-adopt-ok", reason: "fixture adoption", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "reopen"]),
      },
      {
        command: "workflow.adopt-terminal",
        scenario: "self-settlement refused",
        run: async () => {
          await insertWorkflow(world.harness, { id: "wf-adopt-self", status: "running" }, { sessionId: SESSION, state: "active" });
          return executeCommand("workflow.adopt-terminal", {
            workflow: "wf-adopt-self", reason: "fixture adoption", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => expect(envelope).toMatchObject({
          code: "execution.adoption-refused", details: { adoption_refusal: "self-settlement" },
        }),
        noNextReason: "only a distinct operator identity can settle the caller's own row, and argv cannot change the caller",
      },
      {
        command: "workflow.reopen",
        scenario: "ok after a failed close preserves the holder through a bind",
        run: async () => {
          const failing = await navigationWorld();
          await lifecycle(failing, "failed");
          const input = {
            workflow: failing.workflow, reason: "fixture reopen", operation: "nav-reopen-replay", harness: failing.harness,
          };
          const first = await executeCommand("workflow.reopen", input, failing.ctx);
          expect(first).toMatchObject({ status: "ok" });
          const retried = await executeCommand("workflow.reopen", input, failing.ctx);
          expect(retried.next).toEqual(first.next);
          return retried;
        },
        assert: (envelope) => {
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "bind"]);
          expect(JSON.stringify(envelope.next)).not.toContain("session");
        },
      },
      {
        command: "workflow.reopen",
        scenario: "completed lifecycle",
        run: async () => {
          await insertWorkflow(world.harness, { id: "wf-reopen-completed", status: "completed", ended_at: "2026-10-01T01:00:00.000Z" });
          return executeCommand("workflow.reopen", {
            workflow: "wf-reopen-completed", reason: "fixture reopen of a completed lifecycle", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.reopen-completed" });
          expect(envelope.next?.[0]?.slice(0, 5)).toEqual(["mstar", "workflow", "register", "--workflow", "<new-workflow-id>"]);
        },
      },
      {
        command: "workflow.reopen",
        scenario: "retired integration anchor",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-reopen-retired", status: "failed", ended_at: "2026-10-01T01:00:00.000Z",
            branch: { base: "main", work: "feature/retired", target: "main", integration: { base: "main", target: "main" } },
          });
          return executeCommand("workflow.reopen", {
            workflow: "wf-reopen-retired", reason: "fixture reopen of a retired header", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.reopen-retired-anchor" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "register"]);
        },
      },
      {
        command: "workflow.reopen",
        scenario: "paused lifecycle",
        run: async () => {
          const paused = await navigationWorld();
          await lifecycle(paused, "paused");
          return executeCommand("workflow.reopen", {
            workflow: paused.workflow, reason: "fixture reopen of a paused lifecycle", harness: paused.harness,
          }, paused.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.reopen-not-terminal", details: { status: "paused" } });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "lifecycle"]);
        },
      },
      {
        command: "workflow.reopen",
        scenario: "running lifecycle held by another operator",
        run: () => executeCommand("workflow.reopen", {
          workflow: WORKFLOW, reason: "fixture reopen", harness: world.harness,
        }, otherOperator),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.reopen-not-terminal", details: { status: "running" } });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "session", "recover", "--prior-session", SESSION]));
          expect(envelope.next?.[0]).not.toContain("bind");
        },
      },
      {
        command: "workflow.reopen",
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
          return executeCommand("workflow.reopen", {
            workflow: damaged.workflow, reason: "fixture reopen", harness: damaged.harness,
          }, damaged.ctx);
        },
        assert: (envelope) => expect(envelope).toMatchObject({ code: "workflow.reopen-not-terminal" }),
        noNextReason: "a failed authority read proves neither a free seat nor a holder, so no bind or recovery is lawful",
      },
      {
        command: "workflow.reopen",
        scenario: "malformed attestation document",
        run: async () => {
          const failing = await navigationWorld();
          await lifecycle(failing, "failed");
          return executeCommand("workflow.reopen", {
            workflow: failing.workflow, reason: "fixture reopen",
            attestation: writeJson(failing.root, "nav-attestation.json", "{"), harness: failing.harness,
          }, failing.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.reopen.attestation-malformed" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "reopen"]);
        },
      },
      {
        command: "workflow.reopen",
        scenario: "unreadable attestation document",
        run: async () => {
          const failing = await navigationWorld();
          await lifecycle(failing, "failed");
          return executeCommand("workflow.reopen", {
            workflow: failing.workflow, reason: "fixture reopen",
            attestation: join(failing.root, "nav-missing-attestation.json"), harness: failing.harness,
          }, failing.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ status: "refused" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "reopen"]);
        },
      },
      {
        command: "workflow.discard",
        scenario: "running workflow",
        run: async () => {
          const active = await navigationWorld();
          return executeCommand("workflow.discard", {
            workflow: active.workflow, reason: "fixture discard", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.discard-not-terminal" });
          expect(envelope.next?.[0]?.slice(0, 4)).toEqual(["mstar", "status", "workflow-close", "--workflow"]);
        },
      },
      {
        command: "workflow.discard",
        scenario: "ok from the store's own root",
        run: async () => {
          const world2 = await navigationWorld();
          await lifecycle(world2, "failed");
          return executeCommand("workflow.discard", {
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
        command: "workflow.discard",
        scenario: "ok from an invocation outside the store root",
        run: async () => {
          const world3 = await navigationWorld();
          await lifecycle(world3, "failed");
          return executeCommand("workflow.discard", {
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
        command: "workflow.discard",
        scenario: "header already discarded",
        run: async () => {
          const world4 = await navigationWorld();
          await lifecycle(world4, "failed");
          expect(await executeCommand("workflow.discard", {
            workflow: world4.workflow, reason: "fixture discard", operation: "nav-discard-first", harness: world4.harness,
          }, world4.ctx)).toMatchObject({ status: "ok" });
          return executeCommand("workflow.discard", {
            workflow: world4.workflow, reason: "fixture discard again", operation: "nav-discard-again", harness: world4.harness,
          }, world4.ctx);
        },
        assert: (envelope) => expect(envelope).toMatchObject({ code: "workflow.discard-unknown" }),
        noNextReason: "the deleted header has no address; an identical retry replays its receipt and no other argv removes it again",
      },
      {
        command: "workflow.discard",
        scenario: "completed header missing its delivery block",
        run: async () => {
          await insertWorkflow(world.harness, {
            id: "wf-promotion", status: "completed", ended_at: "2026-10-01T01:00:00.000Z",
            delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" },
          });
          return executeCommand("workflow.discard", {
            workflow: "wf-promotion", reason: "fixture discard", harness: world.harness,
          }, world.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.discard-promotion-missing" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "evidence"]);
        },
      },
      {
        command: "workflow.discard",
        scenario: "a prepared composite operation",
        run: async () => {
          const active = await navigationWorld();
          await lifecycle(active, "failed");
          await insertPreparedComposite(active.harness, active.workflow, "op-nav-prepared");
          return executeCommand("workflow.discard", {
            workflow: active.workflow, reason: "fixture discard", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "workflow.discard-composite-open" });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining([
            "mstar", "store", "composite-abandon", "--operation", "op-nav-prepared",
          ]));
        },
      },
      {
        command: "workflow.discard",
        scenario: "stale header revision",
        run: async () => {
          const active = await navigationWorld();
          await lifecycle(active, "failed");
          return executeCommand("workflow.discard", {
            workflow: active.workflow, reason: "fixture discard", expect: "99", harness: active.harness,
          }, active.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "execution.header-revision-conflict" });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining([
            "mstar", "workflow", "discard", "--workflow", WORKFLOW, "--reason", "<text>", "--harness",
          ]));
          expect(envelope.next?.[0]).not.toContain("--expect");
        },
      },
    ];

    // The guard owns the inventory: an owned command with no row, or a required
    // branch whose row was removed, fails here rather than only checking the
    // rows a change happened to supply.
    // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md
    const requiredBranches: ReadonlyArray<readonly [string, string]> = [
      ["workflow.register", "anonymous caller"],
      ["workflow.register", "identified caller"],
      ["workflow.register", "title constrained by the plan document"],
      ["workflow.register", "root token from another revision"],
      ["workflow.register", "root token from another revision from a foreign harness"],
      ["workflow.lifecycle", "running to paused"],
      ["workflow.lifecycle", "running to failed"],
      ["workflow.lifecycle", "running to stopped"],
      ["workflow.lifecycle", "close before its rows are Done"],
      ["workflow.lifecycle", "delivery evidence incomplete: compound"],
      ["workflow.lifecycle", "delivery evidence incomplete: branch anchor"],
      ["workflow.lifecycle", "delivery evidence incomplete: delivery branch"],
      ["workflow.lifecycle", "delivery evidence incomplete: completion policy"],
      ["workflow.lifecycle", "delivery kind unregistered"],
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
      ["workflow.execution-policy", "running workflow"],
      ["workflow.execution-policy", "malformed policy file"],
      ["workflow.delivery-anchors", "running workflow"],
      ["workflow.delivery-worktree", "detached delivery checkout at the creation base"],
      ["workflow.checkout", "linked review checkout of this repository"],
      ["workflow.compass-ref", "iteration workflow"],
      ["workflow.phase", "gate does not produce the requested phase"],
      ["workflow.adopt-terminal", "unregistered running header"],
      ["workflow.adopt-terminal", "self-settlement refused"],
      ["workflow.reopen", "ok after a failed close preserves the holder through a bind"],
      ["workflow.reopen", "completed lifecycle"],
      ["workflow.reopen", "retired integration anchor"],
      ["workflow.reopen", "paused lifecycle"],
      ["workflow.reopen", "running lifecycle held by another operator"],
      ["workflow.reopen", "running lifecycle whose seat cannot be read"],
      ["workflow.reopen", "malformed attestation document"],
      ["workflow.reopen", "unreadable attestation document"],
      ["workflow.discard", "running workflow"],
      ["workflow.discard", "ok from the store's own root"],
      ["workflow.discard", "ok from an invocation outside the store root"],
      ["workflow.discard", "header already discarded"],
      ["workflow.discard", "completed header missing its delivery block"],
      ["workflow.discard", "a prepared composite operation"],
      ["workflow.discard", "stale header revision"],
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
  const realRead = engine.readExecutionAuthority;
  mock.module("@mstar-harness/engine/workflow", () => ({
    ...engine,
    readExecutionAuthority: (...args: Parameters<typeof realRead>) => {
      // see packages/commands/src/families/workflow.ts (engineRefusal)
      if (uncodedThrowFlag) throw new Error("boom");
      return realRead(...args);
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
      envelope = await executeCommand("workflow.lifecycle", { workflow: world.workflow, status: "running", harness: world.harness }, world.ctx);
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
      envelope = await executeCommand("workflow.lifecycle", { workflow: world.workflow, status: "running", harness: world.harness }, { ...world.ctx, signal: AbortSignal.abort() });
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
    const first = await executeCommand("workflow.discard", {
      workflow: world.workflow, reason: "fixture discard", operation: "nav-foreign-recovery-first", harness: world.harness,
    }, world.ctx);
    expect(first.status).toBe("ok");
    const refused = await executeCommand("workflow.discard", {
      workflow: world.workflow, reason: "fixture discard again", operation: "nav-foreign-recovery-again", harness: world.harness,
    }, { ...world.ctx, cwd: tmpdir() });
    expect(refused).toMatchObject({ code: "workflow.discard-unknown" });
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
    const first = await executeCommand("workflow.discard", {
      workflow: world.workflow, reason: "fixture discard", operation: "nav-space-recovery-first", harness: world.harness,
    }, world.ctx);
    expect(first.status).toBe("ok");
    const refused = await executeCommand("workflow.discard", {
      workflow: world.workflow, reason: "fixture discard again", operation: "nav-space-recovery-again", harness: world.harness,
    }, { ...world.ctx, cwd: tmpdir() });
    expect(refused).toMatchObject({ code: "workflow.discard-unknown" });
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
    expect(payload.safeParse({ merge: { commits: [first, last] } }).success).toBe(true);
    // see packages/engine/src/domains/workflow/workflow.ts (deliveryEvidenceViolations) — a one-entry list is
    // refused by name, with the stronger single-commit form as its recovery.
    const oneEntry = payload.safeParse({ merge: { commits: [first] } });
    expect(oneEntry.success).toBe(false);
    expect(JSON.stringify(oneEntry.error?.issues)).toContain("record merge.commit");
    // see packages/engine/src/domains/workflow/workflow.ts (deliveryEvidenceViolations) — the several form
    // aggregates DIFFERENT landings, so one commit listed twice is refused with the same recovery.
    const repeated = payload.safeParse({ merge: { commits: [first, first] } });
    expect(repeated.success).toBe(false);
    expect(JSON.stringify(repeated.error?.issues)).toContain("must record distinct landings");
    // see packages/engine/src/domains/workflow/workflow.ts (deliveryEvidenceViolations) — one shape per
    // delivery, at least two landings, full object ids only.
    expect(payload.safeParse({ merge: { commit: first, commits: [last] } }).success).toBe(false);
    expect(payload.safeParse({ merge: { commits: [] } }).success).toBe(false);
    expect(payload.safeParse({ merge: { commits: [first.slice(0, 12)] } }).success).toBe(false);
    expect(payload.safeParse({ merge: {} }).success).toBe(false);
  });
});

describe("workflow checkout — the operation-checkout record", () => {
  test("the public surface publishes its required fields, the purpose enum and the state values", () => {
    const definition = getWorkflowCommandDefinitions().find((entry) => entry.id === "workflow.checkout");
    if (definition === undefined) throw new Error("workflow.checkout is not published");
    const descriptor = getCommandSchemas([definition])[0]!;
    expect(descriptor.required).toEqual(["workflow", "path", "reason"]);

    const options = new Map(descriptor.cli.options.map((option) => [option.key, option]));
    for (const key of ["path", "purpose", "status", "reason"]) expect(options.get(key)?.help).toBeTruthy();
    expect(options.get("path")?.help).toContain("linked checkout");
    expect(options.get("purpose")?.help).toContain("review-fix");
    expect(options.get("status")?.help).toContain("released");
    // see docs/specs/architecture/store-authority.md - this verb writes one record, so another flag would invite a header patch.
    expect(options.has("phase")).toBe(false);
    expect(options.has("compass")).toBe(false);
    expect(options.has("file")).toBe(false);

    const requirement = (name: string) => descriptor.requirements.find((entry) => entry.name === name)?.constraint ?? "";
    expect(requirement("purpose")).toContain("review | review-fix | propagation | validation");
    expect(requirement("status")).toContain("active | released");
    expect(requirement("reason")).toContain("justification");

    const input = descriptor.input as { properties?: Record<string, { enum?: unknown }> };
    expect(input.properties?.purpose?.enum).toEqual(["review", "review-fix", "propagation", "validation"]);
  });

  test("a linked checkout is recorded and released through the same verb; the control checkout is refused", async () => {
    const world = await navigationWorld("workflow-checkout-record-");
    const checkout = join(world.root, "wt-review");
    execFileSync("git", ["worktree", "add", "-q", "--detach", checkout, "HEAD"], { cwd: world.root });

    const recorded = await executeCommand("workflow.checkout", {
      workflow: world.workflow, path: checkout, purpose: "review", reason: "fixture operation checkout", harness: world.harness,
    }, world.ctx);
    expect(recorded).toMatchObject({ status: "ok", code: "workflow.checkout.ok" });
    const recordOf = (envelope: CommandEnvelope<unknown>): Record<string, unknown> | undefined => {
      const receipt = (envelope as { data?: { data?: { workflows?: Array<{ state?: { id?: string; operation_checkouts?: Array<Record<string, unknown>> } }> } } }).data;
      return receipt?.data?.workflows?.find((entry) => entry.state?.id === world.workflow)?.state?.operation_checkouts?.[0];
    };
    expect(recordOf(recorded)).toMatchObject({ purpose: "review", state: "active", branch: null });

    const released = await executeCommand("workflow.checkout", {
      workflow: world.workflow, path: checkout, status: "released", reason: "the review stopped", harness: world.harness,
    }, world.ctx);
    expect(released).toMatchObject({ status: "ok", code: "workflow.checkout.ok" });
    expect(recordOf(released)).toMatchObject({ purpose: "review", state: "released", reason: "the review stopped" });
    expect(typeof recordOf(released)!.released_at).toBe("string");

    const control = await executeCommand("workflow.checkout", {
      workflow: world.workflow, path: world.root, purpose: "review", reason: "the control checkout", harness: world.harness,
    }, world.ctx);
    expect(control).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect(JSON.stringify(control)).toContain("mstar workflow checkout");

    const badState = await executeCommand("workflow.checkout", {
      workflow: world.workflow, path: checkout, status: "done", reason: "not a disposition", harness: world.harness,
    }, world.ctx);
    expect(badState).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(JSON.stringify(badState)).toContain("active | released");
  });
});
