import { afterAll, describe, expect, test } from "bun:test";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import {
  initializeCollaborationStore,
  initializeStore,
  openStore,
  readCollaborationAuthority,
  readDeclaredNodeFloor,
  resolveCollaborationLocation,
  writeCollaborationBinding,
  type StoreDb,
} from "@mstar-harness/engine/kernel";
import { readExecutionAuthority, readExecutionState } from "@mstar-harness/engine/workflow";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { activationAttestationDocumentSchema } from "../src/activation-attestation.js";
import { executeCommand } from "../src/definitions.js";
import { shellWord } from "../src/envelope.js";
import { terminalRepairStep } from "../src/families/navigation.js";
import { getCommandSchemas } from "../src/families/schema.js";
import { getWorkflowCommandDefinitions } from "../src/families/workflow.js";
import { executeWorkflow, workflowRefusedNext } from "../src/families/workflow.impl.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";

const WORKFLOW = "plan-anchor";
const PLAN = "plan-anchor";
const SESSION = "anchor-session";
const TS = "2026-10-01T00:00:00.000Z";
const TS_END = "2026-10-01T01:00:00.000Z";
const atOrAboveRuntime = `${Number.parseInt((readDeclaredNodeFloor() ?? "0.0.0").split(".")[0]!, 10) + 1}.0.0`;

let fixtureOpSeq = 0;
const nextOp = () => `fixture-op-${++fixtureOpSeq}`;
const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function ctxWith(overrides: Partial<InvocationContext> = {}): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    sessionId: SESSION,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused"); },
      startView: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
    ...overrides,
  };
}

function writeJson(root: string, name: string, value: unknown): string {
  const file = join(root, name);
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

async function withWriter(harnessDir: string, action: (db: StoreDb) => void): Promise<void> {
  const writer = await openStore({ harnessDir }, "write");
  try { action(writer.db); } finally { writer.close(); }
}

const authorityEpoch = (db: StoreDb) =>
  z.object({ authority_epoch: z.number() }).parse(db.prepare("select authority_epoch from store_meta where id = 1").get()).authority_epoch;

const countRow = (row: unknown) => z.object({ n: z.number() }).parse(row).n;

async function harness(prefix = "workflow-family-"): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  const harnessDir = join(root, ".mstar");
  mkdirSync(join(harnessDir, "plans"), { recursive: true });
  writeFileSync(join(harnessDir, "plans", "plan-anchor.md"), planFrontMatter("plan-anchor", "# Anchor plan\n"));
  (await initializeStore({ harnessDir })).close();
  await ensureCollaborationAuthority({ harnessDir });
  return harnessDir;
}

function planRunInput(input: Record<string, unknown>): Record<string, unknown> {
  const h = typeof input.harness === "string" ? input.harness : undefined;
  const planFile = String(input.planFile ?? "plans/plan-anchor.md");
  return {
    planFile: planFile.startsWith("/") || h === undefined ? planFile : join(h, planFile),
    ...(input.deliveryKind === undefined ? {} : { deliveryKind: input.deliveryKind }),
    ...(input.branchBase === undefined ? {} : { branchBase: input.branchBase }),
    ...(input.branchWork === undefined ? {} : { branchWork: input.branchWork }),
    ...(input.branchTarget === undefined ? {} : { branchTarget: input.branchTarget }),
    ...(input.completionPolicy === undefined ? {} : { completionPolicy: input.completionPolicy }),
    ...(h === undefined ? {} : { harness: h }),
  };
}

const register = (harnessDir: string, branches: { base: string; work: string; target: string }, ctx = ctxWith()) =>
  executeCommand("plan.run", planRunInput({
    planFile: "plans/plan-anchor.md", deliveryKind: "development",
    branchBase: branches.base, branchWork: branches.work, branchTarget: branches.target, harness: harnessDir,
  }), ctx);

async function bindIn(harnessDir: string, workflow: string, ctx: InvocationContext): Promise<void> {
  const authority = await readExecutionAuthority({ harnessDir }, { workflowId: workflow });
  if (!("workflows" in authority.data)) throw new Error("registration produced no workflow view");
  if (!authority.data.workflows.some((entry) => entry.state.id === workflow)) throw new Error("workflow absent");
  const bound = await executeCommand("workflow.resume", { workflow, operation: `nav-bind-${workflow}`, harness: harnessDir }, ctx);
  if (bound.status !== "ok") throw new Error(`bind failed: ${JSON.stringify(bound)}`);
}

async function activateCollaboration(harnessDir: string): Promise<void> {
  const location = resolveCollaborationLocation({ harnessDir });
  await initializeCollaborationStore(location);
  const db = new DatabaseSync(location.dbPath);
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
  } finally { db.close(); }
  writeCollaborationBinding({ harnessDir }, await readCollaborationAuthority({ harnessDir }));
}

async function stepToDone(harnessDir: string, workflow: string, ctx: InvocationContext, operation: string): Promise<void> {
  for (const status of ["InProgress", "InReview"] as const) {
    expect(await executeCommand("plan.progress", { workflow, plan: PLAN, progress: { status, summary: "fixture", evidence_paths: [] }, harness: harnessDir }, ctx)).toMatchObject({ status: "ok" });
  }
  const qc = join(harnessDir, "plans", "qc.md");
  const consolidated = join(harnessDir, "plans", "qc-consolidated.md");
  const acceptance = join(harnessDir, "plans", "acceptance.md");
  for (const file of [qc, consolidated, acceptance]) writeFileSync(file, "# fixture evidence\n");
  const file = writeJson(dirname(harnessDir), `done-${operation}.json`, {
    qc: { decision: "Approve", reports: [qc], consolidated },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptance },
  });
  expect(await executeCommand("plan.done", { workflow, plan: PLAN, harness: harnessDir, operation, file }, ctx)).toMatchObject({ status: "ok" });
}

type World = Readonly<{ root: string; harness: string; workflow: string; plan: string; ctx: InvocationContext }>;

async function navigationWorld(prefix?: string): Promise<World> {
  const harnessDir = await harness(prefix);
  const ctx = ctxWith({ cwd: dirname(harnessDir) });
  expect((await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" }, ctx)).status).toBe("ok");
  await bindIn(harnessDir, WORKFLOW, ctx);
  return { root: dirname(harnessDir), harness: harnessDir, workflow: WORKFLOW, plan: PLAN, ctx };
}

async function iterationWorld(): Promise<World> {
  const harnessDir = await harness();
  const ctx = ctxWith({ cwd: dirname(harnessDir) });
  const compassRef = "iterations/iter-compass/delivery-compass.md";
  mkdirSync(dirname(join(harnessDir, compassRef)), { recursive: true });
  writeFileSync(join(harnessDir, compassRef),
    `---\niteration_id: iter-compass\nstart_date: 2026-10-01\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [plan-anchor]\n---\n\n## Plans\n\n| plan_id | Name | Status | Notes |\n|---|---|---|---|\n| ${PLAN} | Anchor plan | Todo | |\n`);
  const reg = await executeCommand("iteration.run", {
    compass: compassRef, branchBase: "main", branchTargetIteration: "main", mergePolicy: "reviewed-auto", operation: "fixture-iteration-run", harness: harnessDir,
  }, ctx);
  if (reg.status !== "ok") throw new Error(`iteration.run failed: ${JSON.stringify(reg)}`);
  await bindIn(harnessDir, "iter-compass", ctx);
  return { root: dirname(harnessDir), harness: harnessDir, workflow: "iter-compass", plan: PLAN, ctx };
}

async function reviewCompleteWorld(): Promise<World> {
  const harnessDir = await harness();
  await activateCollaboration(harnessDir);
  const root = dirname(harnessDir);
  const worktree = join(root, "delivery-checkout");
  execFileSync("git", ["worktree", "add", "-q", "-b", "feature/plan-anchor", worktree], { cwd: root });
  const ctx = ctxWith({ cwd: root });
  expect((await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" }, ctx)).status).toBe("ok");
  await bindIn(harnessDir, WORKFLOW, ctx);
  expect(await executeCommand("plan.prepare", { workflow: WORKFLOW, plan: PLAN, worktreePath: worktree, workingBranch: "feature/plan-anchor", harness: harnessDir }, ctx)).toMatchObject({ status: "ok" });
  await stepToDone(harnessDir, WORKFLOW, ctx, `done-${++fixtureOpSeq}`);
  return { root, harness: harnessDir, workflow: WORKFLOW, plan: PLAN, ctx };
}

const lifecycleClose = (world: World, outcome: "failed" | "stopped") =>
  executeCommand("workflow.close", { workflow: world.workflow, outcome, reason: `fixture ${outcome}`, harness: world.harness }, world.ctx);

async function insertWorkflow(
  harnessDir: string,
  state: Record<string, unknown> & { id: string },
  session?: Readonly<{ sessionId: string; state: string }>,
  creator: string | null = null,
): Promise<void> {
  await withWriter(harnessDir, (db) => {
    db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, ?, ?, ?, ?)")
      .run(state.id, creator, JSON.stringify({ schema_version: 1, type: "plan", started_at: TS, updated_at: TS, ...state }), TS, TS);
    if (state.status !== "completed" && state.status !== "stopped" && state.status !== "failed") {
      db.prepare("insert or ignore into execution_registry(workflow_id, entry_json) values (?, ?)").run(
        state.id, JSON.stringify({ id: state.id, type: "plan", status: state.status, started_at: TS, dir: `workflows/${state.id}` }),
      );
    }
    if (session !== undefined) {
      db.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, ?, ?)")
        .run(state.id, session.sessionId, authorityEpoch(db), session.state, TS);
    }
  });
}

async function insertRegistryRow(harnessDir: string, workflow: string, status: string): Promise<void> {
  await withWriter(harnessDir, (db) => {
    db.prepare("insert or replace into execution_registry(workflow_id, entry_json) values (?, ?)").run(
      workflow, JSON.stringify({ id: workflow, type: "plan", status, started_at: TS, dir: `workflows/${workflow}` }),
    );
  });
}

async function insertPlanRow(harnessDir: string, workflow: string, planId: string, status: string, metadata?: Record<string, unknown>): Promise<void> {
  await withWriter(harnessDir, (db) => {
    db.prepare("insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) values (?, ?, 1, 0, ?, '{}')")
      .run(workflow, planId, JSON.stringify({ id: planId, plan_id: planId, title: planId, file: `plans/${planId}.md`, status, ...(metadata ? { metadata } : {}) }));
  });
}

async function insertPreparedComposite(harnessDir: string, workflow: string, operationId: string): Promise<void> {
  await withWriter(harnessDir, (db) => {
    const meta = db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as { store_id: string; authority_epoch: number };
    const at = new Date().toISOString();
    db.prepare(
      "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
        "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
        "values (?, ?, ?, 'residual-add', 'fixture-hash', ?, null, 'fixture', 'fixture-token', 1, '{}', '{}', 'prepared', ?, ?)",
    ).run(meta.store_id, meta.authority_epoch, operationId, workflow, at, at);
  });
}

async function insertActiveHolder(harnessDir: string, workflow: string, sessionId: string): Promise<void> {
  await withWriter(harnessDir, (db) => {
    db.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'active', ?)")
      .run(workflow, sessionId, authorityEpoch(db), TS);
  });
}

function attestationDoc(stoppedSessionIds: readonly string[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    attestedAt: "2026-10-08T00:00:00.000Z",
    operator: { actor: "recovery-operator", authorizationRef: "operator-authorization-fixture" },
    consumers: [{
      entryId: "mstar-cli", kind: "coordinator", entrypoint: "packages/cli/src/index.ts",
      runtime: "node", runtimeVersion: atOrAboveRuntime, version: "0.0.0-synthetic", current: true, disposition: "reloaded",
    }],
    stoppedSessions: stoppedSessionIds.map((sessionId) => ({ sessionId, host: "fixture-host", state: "stopped" })),
    ...overrides,
  };
}

function writeAttestation(root: string, stoppedSessionIds: readonly string[], overrides: Record<string, unknown> = {}): string {
  const doc = activationAttestationDocumentSchema.parse(attestationDoc(stoppedSessionIds, overrides));
  return writeJson(root, "attestation.json", JSON.stringify(doc, null, 2));
}

function expectAdoptionRefusal(result: CommandEnvelope, firstLine: string, recovery: string): void {
  if (result.status !== "refused") throw new Error(`expected refusal, got ${result.status}`);
  expect(result.message).toBe([
    firstLine,
    "Help: mstar workflow resume --help",
    `Recovery: ${recovery}`,
    ...(result.next === undefined ? [] : [`Next: ${result.next.map((argv) => argv.map(shellWord).join(" ")).join("\n  ")}`]),
  ].join("\n"));
  expect(result.details).toMatchObject({ helpRoute: "mstar workflow resume --help", recovery });
}

const terminalRowSchema = z.object({
  id: z.string(), status: z.enum(["completed", "stopped", "failed"]), revision: z.number(),
});
const terminalStateSchema = z.object({
  authority: z.object({
    terminalUnregistered: z.array(terminalRowSchema).optional(),
    terminalAdoptions: z.array(terminalRowSchema).optional(),
  }),
});
const adoptionReceiptSchema = z.object({ replayed: z.boolean() }).passthrough();
const settlementReceiptSchema = z.object({
  replayed: z.boolean(),
  recovery: z.object({
    outcome: z.string(),
    applied: z.array(z.string()),
    resolvedFrom: z.array(z.object({ path: z.string(), source: z.string() })),
  }).passthrough().optional(),
}).passthrough();
const receiptOf = (data: unknown) =>
  data !== null && typeof data === "object" && "receipt" in data ? (data as { receipt: unknown }).receipt : data;
const terminalStateOf = (data: unknown) => {
  const parsed = terminalStateSchema.parse(data).authority;
  return { terminalUnregistered: parsed.terminalUnregistered ?? [], terminalAdoptions: parsed.terminalAdoptions ?? [] };
};

async function adoptFixture(status: "stopped" | "running" | "failed" = "stopped", active = true): Promise<{ root: string; harness: string; ctx: InvocationContext }> {
  const harnessDir = await harness("mstar-adopt-");
  const root = dirname(harnessDir);
  if (!active) await withWriter(harnessDir, (db) => db.prepare("update execution_meta set authority_state = 'staged' where id = 1").run());
  const state: Record<string, unknown> & { id: string } = {
    id: "wf-command", status, updated_at: TS_END,
    ...(status === "running" ? {} : { ended_at: TS_END }),
    ...(status === "stopped" ? { stop_reason: "fixture terminal stop" } : {}),
  };
  await withWriter(harnessDir, (db) => {
    db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)")
      .run("wf-command", JSON.stringify({ schema_version: 1, type: "plan", started_at: TS, ...state }), TS, TS);
  });
  return { root, harness: harnessDir, ctx: ctxWith({ cwd: root, controlRoot: harnessDir, sessionId: "caller-session" }) };
}

async function iterSnapshotWorld(mode: "dropped" | "rewritten", workflow: string) {
  const harnessDir = await harness();
  const root = dirname(harnessDir);
  const sandbox = mkdtempSync(join(tmpdir(), `mstar-wf-${mode}-`));
  roots.push(sandbox);
  const integration = join(sandbox, "checkout");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const base = git(root, "rev-parse", "HEAD");
  execFileSync("git", ["worktree", "add", "-q", "--detach", integration], { cwd: root });
  const layerRef = `iteration-stack/${workflow}/s1`;
  let delivery: Record<string, unknown>;
  if (mode === "dropped") {
    writeFileSync(join(integration, "layer.txt"), "the delivered layer\n");
    git(integration, "add", "-A");
    git(integration, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one");
    const accepted = git(integration, "rev-parse", "HEAD");
    git(root, "update-ref", `refs/heads/${layerRef}`, accepted);
    writeFileSync(join(root, "target.txt"), "target work\n");
    git(root, "add", "-A");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target work");
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "--no-commit", "main"], { cwd: integration });
    execFileSync("git", ["rm", "-q", "-f", "layer.txt"], { cwd: integration });
    git(integration, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "drop delivery");
    const reconciled = git(integration, "rev-parse", "HEAD");
    git(root, "update-ref", `refs/heads/${layerRef}`, reconciled);
    delivery = { head_ref: layerRef, head_sha: reconciled, accepted_floor: { head_ref: layerRef, head_sha: accepted } };
  } else {
    writeFileSync(join(integration, "layer.txt"), "accepted layer\n");
    git(integration, "add", "-A");
    git(integration, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "accepted");
    const previous = git(integration, "rev-parse", "HEAD");
    git(integration, "reset", "-q", "--hard", base);
    writeFileSync(join(integration, "layer.txt"), "rewritten layer\n");
    git(integration, "add", "-A");
    git(integration, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "rewritten");
    const landed = git(integration, "rev-parse", "HEAD");
    git(root, "update-ref", `refs/heads/${layerRef}`, landed);
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land rewritten", layerRef);
    delivery = { head_ref: layerRef, head_sha: previous, base_sha: base };
  }
  return { harnessDir, integration, ctx: ctxWith({ cwd: root }), delivery };
}

describe("workflow envelopes carry next", () => {
  test("plan.run and paused/running resume carry the row read suffix", async () => {
    const harnessDir = await harness();
    const reg = await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(reg.status).toBe("ok");
    expect(reg.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "status", "--workflow", WORKFLOW, "--plan", PLAN]));

    await bindIn(harnessDir, WORKFLOW, ctxWith());
    const running = await executeCommand("workflow.resume", { operation: nextOp(), workflow: WORKFLOW, harness: harnessDir }, ctxWith());
    expect(running).toMatchObject({ status: "ok" });
    expect(running.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
    expect(running.next?.[0]).toEqual(expect.arrayContaining(["--workflow", WORKFLOW, "--harness", harnessDir]));

    await insertWorkflow(harnessDir, { id: "wf-paused", status: "paused" }, { sessionId: SESSION, state: "active" });
    const paused = await executeCommand("workflow.resume", { operation: nextOp(), workflow: "wf-paused", reason: "resume", harness: harnessDir }, ctxWith());
    expect(paused).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    expect(paused.next).toHaveLength(1);
    expect(paused.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
    expect(paused.next?.[0]).toEqual(expect.arrayContaining(["--workflow", "wf-paused", "--harness", harnessDir]));
  });

  test("completed lifecycles direct to replacement registration with route anchors", async () => {
    const harnessDir = await harness();
    await insertWorkflow(harnessDir, { id: "wf-completed", status: "completed", ended_at: TS_END });
    const bare = await executeCommand("workflow.resume", { operation: nextOp(), workflow: "wf-completed", reason: "reopen", harness: harnessDir }, ctxWith());
    expect(bare).toMatchObject({ status: "refused", code: "workflow.resume-completed" });
    expect(bare.next?.[0]?.slice(0, 5)).toEqual(["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"]);
    expect(bare.next?.[0]?.filter((arg) => arg === "--harness")).toHaveLength(1);
    expect(String(bare.message)).toContain("mstar plan run --plan-file <absolute-plan.md>");
    const bareState = await readExecutionState({ harnessDir });
    expect(bareState.data.workflows).toEqual([]);
    expect(bareState.data.terminalUnregistered?.map((entry) => [entry.id, entry.status])).toEqual([["wf-completed", "completed"]]);

    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bindIn(harnessDir, WORKFLOW, ctxWith());
    await withWriter(harnessDir, (db) =>
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.status', 'completed', '$.ended_at', ?) where workflow_id = ?").run(TS_END, WORKFLOW));
    const dev = await executeCommand("workflow.resume", { operation: nextOp(), workflow: WORKFLOW, reason: "reopen", harness: harnessDir }, ctxWith());
    expect(dev).toMatchObject({ status: "refused", code: "workflow.resume-completed" });
    expect(dev.next?.[0]).toEqual(expect.arrayContaining(["--delivery-kind", "development", "--branch-work", "feature/plan-anchor", "--branch-target", "main"]));
    expect(dev.next?.[0]).not.toContain("--completion-policy");
  });

  test("holder conflicts, terminal adoption, and recovered coordinators route resume accurately", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bindIn(harnessDir, WORKFLOW, ctxWith());
    const runningForeign = await executeCommand("workflow.resume", { operation: nextOp(), workflow: WORKFLOW, harness: harnessDir }, ctxWith({ sessionId: "other-operator" }));
    expect(runningForeign).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
    expect(runningForeign.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--workflow", WORKFLOW, "--prior-session", SESSION]));
    const recText = `${String(runningForeign.details?.recovery ?? "")} ${JSON.stringify(runningForeign.next)}`;
    expect(recText).toContain("--session-id <new-session-id>");
    expect(recText).toContain("--attestation");
    expect(recText).not.toMatch(/session recover|plan bind|workflow register/);

    const closed = await executeCommand("workflow.close", { workflow: WORKFLOW, outcome: "failed", reason: "fixture terminal", harness: harnessDir }, ctxWith());
    expect(closed).toMatchObject({ status: "ok" });
    expect(closed.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]);

    const reopenForeign = await executeCommand("workflow.resume", { operation: nextOp(), workflow: WORKFLOW, reason: "reopen", harness: harnessDir }, ctxWith({ sessionId: "other-operator" }));
    expect(reopenForeign).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
    expect(reopenForeign.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--workflow", WORKFLOW, "--prior-session", SESSION]));
    expect(reopenForeign.next?.[0]).not.toContain("plan");

    const badDoc = writeJson(dirname(harnessDir), "attestation.json", { version: 2 });
    const badAtt = await executeCommand("workflow.resume", {
      operation: nextOp(), workflow: WORKFLOW, reason: "reopen", attestation: badDoc, recover: true, priorSession: SESSION, harness: harnessDir,
    }, ctxWith({ sessionId: "other-operator" }));
    expect(badAtt).toMatchObject({ status: "refused", code: "store.attestation-invalid" });
    expect(badAtt.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "resume"]);
    expect(badAtt.next?.[0]).not.toContain("--adopt");
    expect(JSON.stringify(badAtt.next)).not.toContain("--attestation");

    expect(await executeCommand("workflow.resume", { operation: "reopen-first", workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir }, ctxWith())).toMatchObject({ status: "ok" });
    const changedReason = await executeCommand("workflow.resume", { operation: "reopen-first", workflow: WORKFLOW, reason: "changed reason", harness: harnessDir }, ctxWith());
    expect(changedReason).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(JSON.stringify(changedReason)).not.toContain("--expect");
    expect("message" in changedReason ? changedReason.message : "").toContain("--reason does not match");
    expect(String(changedReason.details?.recovery ?? "")).toContain("mstar plan status");

    await insertWorkflow(harnessDir, { id: "wf-adopted", status: "stopped", ended_at: TS_END }, { sessionId: "former-holder", state: "revoked" }, "former-holder");
    for (let i = 0; i < 2; i++) {
      const r = await executeCommand("workflow.resume", { operation: nextOp(), workflow: "wf-adopted", reason: "reopen", harness: harnessDir }, ctxWith());
      expect(r).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
      expect(r.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--prior-session", "former-holder"]));
      expect(r.next?.[0]).not.toContain("plan");
    }

    await insertWorkflow(harnessDir, { id: "wf-recovered", status: "running" }, { sessionId: "former-holder", state: "revoked" }, "former-holder");
    await insertPlanRow(harnessDir, "wf-recovered", "plan-a", "Todo", { project_id: "_default" });
    await insertActiveHolder(harnessDir, "wf-recovered", "recovered-holder");
    const resumed = await executeCommand("workflow.resume", { operation: nextOp(), workflow: "wf-recovered", reason: "repeat", harness: harnessDir }, ctxWith({ sessionId: "recovered-holder" }));
    expect(resumed).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    expect(resumed.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]);
    const seatText = `${JSON.stringify(resumed.status === "ok" ? resumed.data : undefined)} ${JSON.stringify(resumed.next)}`;
    expect(seatText).not.toContain("former-holder");
    expect(seatText).not.toContain("--prior-session");
  });

  test("unreadable authority refuses resume without emitting bind", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bindIn(harnessDir, WORKFLOW, ctxWith());
    await withWriter(harnessDir, (db) => {
      db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values('wf-damaged', 1, null, ?, ?, ?)").run(JSON.stringify({ status: "running" }), TS, TS);
      db.prepare("insert into execution_registry(workflow_id, entry_json) values('wf-damaged', 'not-json')").run();
    });
    await expect(readExecutionAuthority({ harnessDir }, { workflowId: WORKFLOW })).rejects.toThrow();
    const refused = await executeCommand("workflow.resume", { operation: nextOp(), workflow: WORKFLOW, harness: harnessDir }, ctxWith());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.resume-authority-unreadable" });
    expect(refused.next).toBeUndefined();
  });

  test("close gates direct to row read, compound warning, anchor repair, or failed close", async () => {
    const world = await navigationWorld();
    const notDone = await executeCommand("workflow.close", { operation: nextOp(), workflow: WORKFLOW, reason: "close", harness: world.harness }, world.ctx);
    expect(notDone).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect(notDone.details?.not_done).toEqual([`${PLAN} (Todo)`]);
    expect(notDone.next?.[0]).toEqual(["mstar", "plan", "status", "--workflow", WORKFLOW, "--plan", "<plan-id>", "--harness", world.harness]);

    const reviewed = await reviewCompleteWorld();
    const closed = await executeCommand("workflow.close", { operation: nextOp(), workflow: WORKFLOW, reason: "close", harness: reviewed.harness }, reviewed.ctx);
    expect(closed.status).toBe("ok");
    const warnings = closed.status === "ok" ? (((closed.data as { recovery?: { warnings?: Array<{ code: string }> } })?.recovery?.warnings) ?? []) : [];
    expect(warnings.some((entry) => entry.code === "delivery.compound-advisory")).toBe(true);
    expect(JSON.stringify(closed)).not.toContain("PHASE6_");

    const preDone = await navigationWorld();
    await executeCommand("plan.progress", { workflow: WORKFLOW, plan: PLAN, progress: { status: "InProgress", summary: "s", evidence_paths: [] }, harness: preDone.harness }, preDone.ctx);
    await executeCommand("plan.progress", { workflow: WORKFLOW, plan: PLAN, progress: { status: "InReview", summary: "s", evidence_paths: [] }, harness: preDone.harness }, preDone.ctx);
    const shown = await executeCommand("plan.status", { workflow: WORKFLOW, plan: PLAN, harness: preDone.harness }, preDone.ctx);
    expect(shown.status === "ok" && shown.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "done"]));
    expect(shown.next?.[0]).not.toContain("--delivery-base-sha");

    const missingAnchor = await reviewCompleteWorld();
    await withWriter(missingAnchor.harness, (db) =>
      db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.branch.target') where workflow_id = ?").run(WORKFLOW));
    const anchorRefused = await executeCommand("workflow.close", { operation: nextOp(), workflow: WORKFLOW, reason: "close", harness: missingAnchor.harness }, missingAnchor.ctx);
    expect(anchorRefused).toMatchObject({ status: "refused", code: "coordination.invalid-transition", details: { code: "PLAN_DELIVERY_EVIDENCE_INCOMPLETE" } });
    expect(anchorRefused.details?.missing).toEqual(expect.arrayContaining(["branch.target"]));
    expect(anchorRefused.next?.[0]).toEqual(["mstar", "workflow", "config", "--workflow", WORKFLOW, "--branch-target", "<branch>", "--reason", "<text>", "--harness", missingAnchor.harness]);

    const roHarness = await harness();
    await activateCollaboration(roHarness);
    const roCtx = ctxWith({ cwd: dirname(roHarness) });
    expect(await executeCommand("plan.run", planRunInput({
      planFile: "plans/plan-anchor.md", deliveryKind: "verification/report-only", completionPolicy: "report: plans/r.md", harness: roHarness,
    }), roCtx)).toMatchObject({ status: "ok" });
    await withWriter(roHarness, (db) =>
      db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.completion_policy') where workflow_id = ?").run(WORKFLOW));
    await bindIn(roHarness, WORKFLOW, roCtx);
    await stepToDone(roHarness, WORKFLOW, roCtx, "report-complete");
    const roRefused = await executeCommand("workflow.close", { operation: nextOp(), workflow: WORKFLOW, reason: "close", harness: roHarness }, roCtx);
    expect(roRefused).toMatchObject({ status: "refused", code: "coordination.invalid-transition", details: { code: "PLAN_DELIVERY_EVIDENCE_INCOMPLETE" } });
    expect(roRefused.next?.[0]).toEqual(["mstar", "workflow", "close", "--workflow", WORKFLOW, "--outcome", "failed", "--reason", "<text>", "--harness", roHarness]);
    expect(JSON.stringify(roRefused.next)).not.toContain("workflow evidence");
    expect(JSON.stringify(roRefused)).not.toContain("PHASE6_");
  }, 30000);

  test("workflow.resume attestation refusals distinguish adopt from reopen", async () => {
    const cases: ReadonlyArray<readonly [string, boolean | undefined, string, boolean]> = [
      ["workflow.resume.attestation-malformed", undefined, "workflow", false],
      ["workflow.resume.attestation-malformed", true, "--adopt", true],
      ["store.attestation-invalid", true, "--adopt", true],
    ];
    for (const [code, adopt, expected, hasAdopt] of cases) {
      const next = await workflowRefusedNext("workflow.resume", code, undefined, WORKFLOW, { context: ctxWith(), harness: undefined, adopt }, undefined);
      expect(next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "resume"]);
      if (hasAdopt) expect(next?.[0]).toContain(expected);
      else expect(next?.[0]).not.toContain("--adopt");
    }
  });
});

describe("accepted-snapshot repair advertisement", () => {
  test.each(["dropped", "rewritten"] as const)("iteration (%s) closes with delivery.merge-unverified-locally", async (mode) => {
    const workflow = `iter-snap-${mode}`;
    const world = await iterSnapshotWorld(mode, workflow);
    await insertWorkflow(world.harnessDir, {
      id: workflow, type: "iteration", status: "running",
      branch: { base: "main", target: "main" },
      delivery_worktree_path: world.integration,
      delivery: world.delivery,
    }, { sessionId: SESSION, state: "active" });
    await insertPlanRow(world.harnessDir, workflow, "row-plan", "Done");
    const closed = await executeCommand("workflow.close", { operation: nextOp(), workflow, reason: "close", harness: world.harnessDir }, world.ctx);
    expect(closed).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    const warnings = closed.status === "ok" ? (((closed.data as { recovery?: { warnings?: Array<{ code?: string; message?: string }> } }).recovery?.warnings) ?? []) : [];
    expect(warnings.find((entry) => entry.code === "delivery.merge-unverified-locally")?.message ?? "").toContain("main");
  });

  test("workflowRefusedNext advertises delivery-snapshot only when engine supports it", async () => {
    const base = { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", workflow_id: WORKFLOW };
    const snap = await workflowRefusedNext("workflow.close", "coordination.invalid-transition", { ...base, snapshot_repair_supported: true }, WORKFLOW, { context: ctxWith(), harness: undefined }, undefined);
    expect(snap?.[0]).toEqual(["mstar", "workflow", "delivery-snapshot", "--workflow", WORKFLOW, "--head-ref", "<ref>", "--head-sha", "<sha>", "--reason", "<text>"]);
    const rw = await workflowRefusedNext("workflow.close", "coordination.invalid-transition", { ...base, snapshot_repair_supported: false, snapshot_rewrite_supported: true }, WORKFLOW, { context: ctxWith(), harness: undefined }, undefined);
    expect(rw?.[0]).toEqual(["mstar", "workflow", "delivery-snapshot", "--workflow", WORKFLOW, "--head-ref", "<ref>", "--head-sha", "<sha>", "--accept-rewritten", "--reason", "<text>"]);
    expect(await workflowRefusedNext("workflow.close", "coordination.invalid-transition", { ...base, snapshot_repair_supported: false, snapshot_rewrite_supported: false }, WORKFLOW, { context: ctxWith(), harness: undefined }, undefined)).toBeUndefined();
  });

  test("plan merge and unsupported iterations never advertise delivery-snapshot", async () => {
    const h = await harness();
    const ctx = ctxWith({ cwd: dirname(h) });
    await insertWorkflow(h, { id: "wf-plan-merge", status: "running", delivery_kind: "development", branch: { base: "main", work: "feature/plan-merge", target: "main" }, delivery: { compound: { outcome: "created" } } }, { sessionId: SESSION, state: "active" });
    await insertPlanRow(h, "wf-plan-merge", "row-plan", "Done");
    const planClose = await executeCommand("workflow.close", { workflow: "wf-plan-merge", reason: "close", harness: h }, ctx);
    expect(planClose).toMatchObject({ status: "ok", code: "workflow.close.ok", exitCode: 0 });
    expect(JSON.stringify(planClose)).not.toContain("delivery-snapshot");
    expect(JSON.stringify(planClose)).not.toContain("PHASE6_");

    const staleCheckout = join(dirname(h), "stale-checkout");
    writeFileSync(staleCheckout, "");
    for (const [id, extra] of [
      ["wf-iter-no-floor", { delivery: { head_ref: "iteration-stack/wf-iter-no-floor/s1", head_sha: "a".repeat(40) } }],
      ["wf-iter-stale", { delivery_worktree_path: staleCheckout, delivery: { head_ref: "iteration-stack/wf-iter-stale/s1", head_sha: "a".repeat(40), accepted_floor: { head_ref: "iteration-stack/wf-iter-stale/s1", head_sha: "b".repeat(40) } } }],
    ] as const) {
      await insertWorkflow(h, { id, type: "iteration", status: "running", branch: { base: "main", target: "main" }, ...extra }, { sessionId: SESSION, state: "active" });
      await insertPlanRow(h, id, "row-plan", "Done");
      const refused = await executeCommand("workflow.close", { operation: nextOp(), workflow: id, reason: "close", harness: h }, ctx);
      expect(refused).toMatchObject({ status: "refused", code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: false } });
      expect(refused.next).toBeUndefined();
      expect(String(refused.details?.recovery ?? "")).not.toContain("delivery-snapshot");
    }
  });
});

describe("workflow.config combined anchor and compass repair", () => {
  async function configState(harnessDir: string, workflow: string) {
    let out!: { revision: number; state: Record<string, unknown>; operations: number };
    await withWriter(harnessDir, (db) => {
      const row = db.prepare("select revision, state_json from execution_workflows where workflow_id = ?").get(workflow) as { revision: number; state_json: string };
      const count = db.prepare("select count(*) as n from execution_operations where workflow_id = ?").get(workflow);
      out = { revision: Number(row.revision), state: JSON.parse(row.state_json) as Record<string, unknown>, operations: countRow(count) };
    });
    return out;
  }

  test("commits one operation and header revision, replays idempotently, and refuses invalid repairs atomically", async () => {
    const world = await iterationWorld();
    const repairedCompass = "iterations/iter-compass/repaired-compass.md";
    writeFileSync(join(world.harness, repairedCompass),
      `---\niteration_id: iter-compass\nstart_date: 2026-10-01\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [plan-anchor]\n---\n\n## Plans\n\n| plan_id | Name | Status | Notes |\n|---|---|---|---|\n| ${PLAN} | Anchor plan | Todo | |\n`);
    const before = await configState(world.harness, world.workflow);
    const input = { workflow: world.workflow, branchTarget: "release", compass: repairedCompass, reason: "repair anchors", operation: "config-combined-1", harness: world.harness };
    expect(await executeCommand("workflow.config", input, world.ctx)).toMatchObject({ status: "ok", code: "workflow.config.ok", data: { operationId: "config-combined-1", replayed: false } });
    const after = await configState(world.harness, world.workflow);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.operations).toBe(before.operations + 1);
    expect(after.state.branch).toEqual({ base: "main", target: "release" });
    expect(after.state.compass_ref).toBe(repairedCompass);
    expect(await executeCommand("workflow.config", input, world.ctx)).toMatchObject({ status: "ok", data: { operationId: "config-combined-1", replayed: true } });
    expect(await configState(world.harness, world.workflow)).toEqual(after);

    const missing = await executeCommand("workflow.config", { workflow: world.workflow, branchTarget: "other", compass: "iterations/iter-compass/missing.md", reason: "missing", harness: world.harness }, world.ctx);
    expect(missing).toMatchObject({ status: "refused", code: "coordination.invalid-input" });
    expect(await configState(world.harness, world.workflow)).toEqual(after);

    const planWorld = await navigationWorld("workflow-config-invalid-");
    mkdirSync(join(planWorld.harness, "iterations/iter-compass"), { recursive: true });
    writeFileSync(join(planWorld.harness, "iterations/iter-compass/delivery-compass.md"), "---\niteration_id: iter-compass\nstart_date: 2026-10-01\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [plan-anchor]\n---\n");
    const planBefore = await configState(planWorld.harness, planWorld.workflow);
    expect(await executeCommand("workflow.config", { workflow: planWorld.workflow, branchTarget: "release", compass: "iterations/iter-compass/delivery-compass.md", reason: "plan has no compass", harness: planWorld.harness }, planWorld.ctx)).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect(await configState(planWorld.harness, planWorld.workflow)).toEqual(planBefore);
  });
});

describe("workflow navigation enumeration", () => {
  type Row = readonly [string, string, () => Promise<CommandEnvelope<unknown>>, ((e: CommandEnvelope<unknown>) => void)?, string?];

  test("every workflow navigation branch carries a top-level next or a named no-argv reason", async () => {
    const world = await navigationWorld();
    const other = { ...world.ctx, sessionId: "other-operator" };
    const iteration = await iterationWorld();
    const compound = writeJson(world.root, "nav-compound.json", { compound: { outcome: "created" } });
    const termEv = { workflow: "wf-repair-ok", reason: "fixture terminal repair", file: compound, harness: world.harness };
    const mkTerm = (id: string, extra: Record<string, unknown> = {}) =>
      insertWorkflow(world.harness, { id, status: "completed", ended_at: TS_END, delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" }, ...extra });
    const closeCheck = async (setup: (w: World) => Promise<void>) => {
      const w = await reviewCompleteWorld();
      await setup(w);
      return executeCommand("workflow.close", { operation: nextOp(), workflow: w.workflow, reason: "close", harness: w.harness }, w.ctx);
    };
    const isNext = (prefix: readonly string[]) => (e: CommandEnvelope<unknown>) => expect(e.next?.[0]?.slice(0, prefix.length)).toEqual(prefix);

    const rows: Row[] = [
      ["plan.run", "anonymous caller", async () => { const h = await harness(); return register(h, { base: "main", work: "feature/plan-anchor", target: "main" }, ctxWith({ cwd: dirname(h) })); }, (e) => expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "status", "--workflow", WORKFLOW, "--plan", PLAN]))],
      ["plan.run", "identified caller", async () => { const h = await harness(); return register(h, { base: "main", work: "feature/plan-anchor", target: "main" }, ctxWith({ cwd: dirname(h) })); }, (e) => { expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]); expect(e.next?.[0]).not.toContain("<session-id>"); }],
      ["workflow.close", "running to failed", async () => lifecycleClose(await navigationWorld(), "failed"), isNext(["mstar", "status", "validate"])],
      ["workflow.close", "running to stopped", async () => lifecycleClose(await navigationWorld(), "stopped"), isNext(["mstar", "status", "validate"])],
      ["workflow.close", "close before its rows are Done", async () => { const a = await navigationWorld(); return executeCommand("workflow.close", { operation: nextOp(), workflow: a.workflow, reason: "close", harness: a.harness }, a.ctx); }, (e) => { expect(e).toMatchObject({ code: "coordination.invalid-transition" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]); }],
      ["workflow.close", "delivery evidence incomplete: compound", () => closeCheck(async () => {}), (e) => { expect(e).toMatchObject({ status: "ok" }); expect((((e.data as { recovery?: { warnings?: Array<{ code: string }> } })?.recovery?.warnings) ?? []).some((x) => x.code === "delivery.compound-advisory")).toBe(true); }],
      ["workflow.close", "delivery evidence incomplete: branch anchor", () => closeCheck((w) => withWriter(w.harness, (db) => db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.branch.target') where workflow_id = ?").run(w.workflow))), (e) => { expect(e).toMatchObject({ code: "coordination.invalid-transition", details: { code: "PLAN_DELIVERY_EVIDENCE_INCOMPLETE" } }); expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "config", "--branch-target"])); }],
      ["workflow.close", "delivery evidence incomplete: delivery branch", () => closeCheck((w) => withWriter(w.harness, (db) => db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.branch.work') where workflow_id = ?").run(w.workflow))), (e) => { expect(e).toMatchObject({ code: "coordination.invalid-transition", details: { code: "PLAN_DELIVERY_EVIDENCE_INCOMPLETE" } }); expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "config", "--branch-work"])); }],
      ["workflow.close", "delivery evidence incomplete: completion policy", async () => {
        const h = await harness(); await activateCollaboration(h); const ctx = ctxWith({ cwd: dirname(h) });
        expect((await executeCommand("plan.run", planRunInput({ planFile: "plans/plan-anchor.md", deliveryKind: "verification/report-only", completionPolicy: "report: plans/r.md", harness: h }), ctx)).status).toBe("ok");
        await withWriter(h, (db) => db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.completion_policy') where workflow_id = ?").run(WORKFLOW));
        await bindIn(h, WORKFLOW, ctx); await stepToDone(h, WORKFLOW, ctx, "nav-close-policy");
        return executeCommand("workflow.close", { operation: nextOp(), workflow: WORKFLOW, reason: "close", harness: h }, ctx);
      }, (e) => { expect(e).toMatchObject({ code: "coordination.invalid-transition", details: { code: "PLAN_DELIVERY_EVIDENCE_INCOMPLETE" } }); expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "close", "--outcome", "failed"])); }],
      ["workflow.close", "delivery kind unregistered", async () => {
        const h = await harness();
        await insertWorkflow(h, { id: "wf-kind", status: "running" }, { sessionId: SESSION, state: "active" });
        await insertRegistryRow(h, "wf-kind", "running");
        return executeCommand("workflow.close", { operation: nextOp(), workflow: "wf-kind", reason: "close", harness: h }, ctxWith({ cwd: dirname(h) }));
      }, (e) => { expect(e).toMatchObject({ code: "coordination.invalid-transition", details: { code: "PLAN_DELIVERY_KIND_UNREGISTERED" } }); expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "close", "--outcome", "failed"])); }],
      ["workflow.evidence", "active route", async () => { const a = await navigationWorld(); return executeCommand("workflow.evidence", { workflow: a.workflow, file: writeJson(a.root, "nav-compound.json", { compound: { outcome: "created" } }), harness: a.harness }, a.ctx); }, isNext(["mstar", "plan", "status"])],
      ["workflow.evidence", "terminal repair on a completed development header", async () => { await mkTerm("wf-repair-ok"); return executeCommand("workflow.evidence", termEv, world.ctx); }, (e) => { expect(e).toMatchObject({ status: "ok" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "cleanup"]); }],
      ["workflow.evidence", "terminal repair on a failed header", async () => { await mkTerm("wf-repair-failed", { status: "failed" }); return executeCommand("workflow.evidence", { ...termEv, workflow: "wf-repair-failed" }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "not-completed" } }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "cleanup"]); }],
      ["workflow.evidence", "terminal repair on an unrepairable header", async () => { await insertWorkflow(world.harness, { id: "wf-repair-kind", status: "completed", ended_at: TS_END, delivery_kind: "verification/report-only" }); return executeCommand("workflow.evidence", { ...termEv, workflow: "wf-repair-kind" }, world.ctx); }, (e) => expect(e).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "unrepairable" } }), "no argv supplies a missing delivery kind on terminal history"],
      ["workflow.evidence", "terminal repair on a registered header", async () => { const a = await navigationWorld(); return executeCommand("workflow.evidence", { workflow: a.workflow, reason: "repair", file: writeJson(a.root, "c.json", { compound: { outcome: "created" } }), harness: a.harness }, a.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "not-terminal" } }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "evidence"]); expect(e.next?.[0]).not.toContain("--reason"); }],
      ["workflow.evidence", "terminal repair with an unexpected member", async () => { await mkTerm("wf-payload-member"); return executeCommand("workflow.evidence", { ...termEv, workflow: "wf-payload-member", file: writeJson(world.root, "u.json", { compound: { outcome: "created" }, extra: "x" }) }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "unexpected-member" } }); expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "evidence", "--reason"])); }],
      ["workflow.evidence", "terminal repair missing its compound", async () => { await mkTerm("wf-payload-missing"); return executeCommand("workflow.evidence", { ...termEv, workflow: "wf-payload-missing", file: writeJson(world.root, "e.json", {}) }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "missing-compound" } }); expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "evidence", "--reason"])); }],
      ["workflow.evidence", "terminal repair over a recorded compound", async () => { await mkTerm("wf-payload-recorded", { delivery: { compound: { outcome: "skipped", reason: "recorded" } } }); return executeCommand("workflow.evidence", { ...termEv, workflow: "wf-payload-recorded" }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "already-recorded", members: ["compound"] } }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "cleanup"]); }],
      ["workflow.evidence", "terminal repair over a recorded optional merge", async () => { await mkTerm("wf-merge-recorded", { delivery: { merge: { commit: "a".repeat(40) } } }); return executeCommand("workflow.evidence", { ...termEv, workflow: "wf-merge-recorded", file: writeJson(world.root, "mo.json", { compound: { outcome: "created" }, merge: { commit: "b".repeat(40) } }) }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "already-recorded", members: ["merge"] } }); expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "evidence", "--reason"])); }],
      ["workflow.evidence", "terminal repair over a recorded merge with a remaining promotion gap", async () => { await mkTerm("wf-merge-gapped", { delivery: { merge: { commit: "a".repeat(40) } } }); await insertPlanRow(world.harness, "wf-merge-gapped", "row-todo", "Todo"); return executeCommand("workflow.evidence", { ...termEv, workflow: "wf-merge-gapped", file: writeJson(world.root, "mg.json", { compound: { outcome: "created" }, merge: { commit: "b".repeat(40) } }) }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.evidence-terminal-refused", details: { cause: "already-recorded", members: ["merge"] } }); expect(e.next).toBeUndefined(); expect(String(e.details?.recovery ?? "")).toContain("Preserve the execution store"); }, "an unfinished row cannot be filled by a corrected document"],
      ["workflow.evidence", "terminal repair with a stale expected revision", async () => { await mkTerm("wf-revision"); return executeCommand("workflow.evidence", { ...termEv, workflow: "wf-revision", expect: "99" }, world.ctx); }, (e) => expect(e.next).toEqual([["mstar", "status", "validate", "--harness", world.harness], ["mstar", "workflow", "evidence", "--workflow", "wf-revision", "--reason", "<text>", "--file", "<absolute-json>", "--harness", world.harness]])],
      ["workflow.evidence", "terminal repair with a stale expected revision from a foreign harness", async () => { await mkTerm("wf-revision-foreign"); return executeCommand("workflow.evidence", { ...termEv, workflow: "wf-revision-foreign", expect: "99" }, { ...world.ctx, cwd: process.cwd() }); }, (e) => expect(e.next).toEqual([["mstar", "status", "validate", "--harness", world.harness], ["mstar", "workflow", "evidence", "--workflow", "wf-revision-foreign", "--reason", "<text>", "--file", "<absolute-json>", "--harness", world.harness]])],
      ["workflow.evidence", "malformed payload file", async () => { const a = await navigationWorld(); return executeCommand("workflow.evidence", { workflow: a.workflow, file: writeJson(a.root, "bad.json", "{"), harness: a.harness }, a.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.evidence.file-malformed" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "evidence"]); }],
      ["workflow.config", "running workflow", async () => { const a = await navigationWorld(); return executeCommand("workflow.config", { workflow: a.workflow, branchWork: "feature/plan-anchor", reason: "anchor", harness: a.harness }, a.ctx); }, isNext(["mstar", "plan", "status"])],
      ["worktree.register", "detached delivery checkout at the creation base", async () => { const a = await navigationWorld(); const co = mkdtempSync(join(tmpdir(), "wf-del-")); roots.push(co); execFileSync("git", ["worktree", "add", "-q", "--detach", co, "HEAD"], { cwd: a.root }); return executeCommand("worktree.register", { workflow: a.workflow, path: co, delivery: true, reason: "delivery", harness: a.harness }, a.ctx); }, isNext(["mstar", "worktree", "verify"])],
      ["worktree.register", "linked review checkout of this repository", async () => { const a = await navigationWorld(); const co = mkdtempSync(join(tmpdir(), "wf-op-")); roots.push(co); execFileSync("git", ["worktree", "add", "-q", "--detach", co, "HEAD"], { cwd: a.root }); return executeCommand("worktree.register", { workflow: a.workflow, path: co, purpose: "review", reason: "review", harness: a.harness }, a.ctx); }, undefined, "operation-checkout record completes the request"],
      ["workflow.delivery-snapshot", "plan workflow (not an iteration)", () => executeCommand("workflow.delivery-snapshot", { workflow: world.workflow, headRef: `iteration-stack/${world.workflow}/s2`, headSha: "a".repeat(40), reason: "repair", harness: world.harness }, world.ctx), undefined, "plan workflows carry no accepted close snapshot"],
      ["workflow.config", "iteration workflow", () => executeCommand("workflow.config", { workflow: iteration.workflow, compass: "iterations/iter-compass/delivery-compass.md", reason: "compass", harness: iteration.harness }, iteration.ctx), isNext(["mstar", "plan", "status"])],
      ["iteration.next", "gate does not produce the requested phase", () => executeCommand("iteration.next", { iteration: "wf-anchor", harness: world.harness }, world.ctx), (e) => expect(e.status).toBe("refused"), "phase gate names blocking evidence"],
      ["workflow.resume", "unregistered terminal header", async () => { await insertWorkflow(world.harness, { id: "wf-adopt-ok", status: "stopped", ended_at: TS_END }); return executeCommand("workflow.resume", { operation: nextOp(), adopt: true, workflow: "wf-adopt-ok", reason: "adopt", harness: world.harness }, world.ctx); }, isNext(["mstar", "workflow", "resume"])],
      ["workflow.resume", "self-held adoption relinquishes the invoking row", async () => { await insertWorkflow(world.harness, { id: "wf-adopt-self", status: "stopped", ended_at: TS_END }, { sessionId: SESSION, state: "active" }); return executeCommand("workflow.resume", { operation: nextOp(), adopt: true, workflow: "wf-adopt-self", reason: "adopt", harness: world.harness }, world.ctx); }, (e) => { expect(e).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "resume"]); }],
      ["workflow.resume", "ok after a failed close preserves the holder through a bind", async () => { const f = await navigationWorld(); await lifecycleClose(f, "failed"); const input = { workflow: f.workflow, reason: "reopen", operation: "nav-reopen-replay", harness: f.harness }; const first = await executeCommand("workflow.resume", input, f.ctx); expect(first).toMatchObject({ status: "ok" }); const retried = await executeCommand("workflow.resume", input, f.ctx); expect(retried.next).toEqual(first.next); return retried; }, (e) => { expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]); expect(JSON.stringify(e.next)).not.toContain("--prior-session"); }],
      ["workflow.resume", "completed lifecycle", async () => { await insertWorkflow(world.harness, { id: "wf-reopen-completed", status: "completed", ended_at: TS_END }); return executeCommand("workflow.resume", { operation: nextOp(), workflow: "wf-reopen-completed", reason: "reopen", harness: world.harness }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.resume-completed" }); expect(e.next?.[0]?.slice(0, 5)).toEqual(["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"]); }],
      ["workflow.resume", "retired integration anchor", async () => { await insertWorkflow(world.harness, { id: "wf-reopen-retired", status: "failed", ended_at: TS_END, branch: { base: "main", work: "feature/retired", target: "main", integration: { base: "main", target: "main" } } }); return executeCommand("workflow.resume", { operation: nextOp(), workflow: "wf-reopen-retired", reason: "reopen", harness: world.harness }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.resume-retired-anchor" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "run"]); }],
      ["workflow.resume", "paused lifecycle", async () => { await insertWorkflow(world.harness, { id: "wf-paused-nav", status: "paused" }, { sessionId: SESSION, state: "active" }); return executeCommand("workflow.resume", { operation: nextOp(), workflow: "wf-paused-nav", reason: "resume", harness: world.harness }, world.ctx); }, (e) => { expect(e).toMatchObject({ status: "ok" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "status"]); }],
      ["workflow.resume", "running lifecycle held by another operator", () => executeCommand("workflow.resume", { operation: nextOp(), workflow: WORKFLOW, harness: world.harness }, other), (e) => { expect(e).toMatchObject({ code: "execution.session-unavailable" }); expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--workflow", WORKFLOW, "--prior-session", SESSION])); expect(e.next?.[0]).not.toContain("bind"); }],
      ["workflow.resume", "running lifecycle whose seat cannot be read", async () => { const d = await navigationWorld(); await withWriter(d.harness, (db) => { db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values('wf-damaged-nav', 1, null, ?, ?, ?)").run(JSON.stringify({ status: "running" }), TS, TS); db.prepare("insert into execution_registry(workflow_id, entry_json) values('wf-damaged-nav', 'not-json')").run(); }); return executeCommand("workflow.resume", { operation: nextOp(), workflow: d.workflow, harness: d.harness }, d.ctx); }, (e) => expect(e).toMatchObject({ code: "workflow.resume-authority-unreadable" }), "unreadable authority proves neither a free seat nor a holder"],
      ["workflow.resume", "malformed attestation document", async () => { const f = await navigationWorld(); await lifecycleClose(f, "failed"); return executeCommand("workflow.resume", { operation: nextOp(), workflow: f.workflow, reason: "reopen", recover: true, priorSession: SESSION, attestation: writeJson(f.root, "nav-att.json", "{"), harness: f.harness }, other); }, (e) => { expect(e).toMatchObject({ code: "workflow.resume.attestation-malformed" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "resume"]); expect(e.next?.[0]).not.toContain("--adopt"); }],
      ["workflow.resume", "unreadable attestation document", async () => { const f = await navigationWorld(); await lifecycleClose(f, "failed"); return executeCommand("workflow.resume", { operation: nextOp(), workflow: f.workflow, reason: "reopen", recover: true, priorSession: SESSION, attestation: join(f.root, "missing.json"), harness: f.harness }, other); }, (e) => { expect(e).toMatchObject({ status: "refused" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]); expect(JSON.stringify(e.next)).not.toContain("--attestation"); }],
      ["workflow.cleanup", "running workflow", async () => { const a = await navigationWorld(); return executeCommand("workflow.cleanup", { workflow: a.workflow, reason: "discard", harness: a.harness }, a.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.cleanup-not-terminal" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "close"]); expect(e.next?.[0]).not.toContain("--outcome"); }],
      ["workflow.cleanup", "completed header holding a registry residue", async () => { await insertWorkflow(world.harness, { id: "wf-residue-completed", status: "completed", type: "iteration", ended_at: TS_END }); await insertRegistryRow(world.harness, "wf-residue-completed", "completed"); return executeCommand("workflow.cleanup", { workflow: "wf-residue-completed", reason: "discard", harness: world.harness }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.cleanup-not-terminal", details: { status: "completed", registry_present: true } }); expect(e.next?.[0]).toEqual(["mstar", "workflow", "close", "--workflow", "wf-residue-completed", "--harness", world.harness]); }],
      ["workflow.cleanup", "stopped header holding a registry residue", async () => { await insertWorkflow(world.harness, { id: "wf-residue-stopped", status: "stopped", type: "iteration", ended_at: TS_END }); await insertRegistryRow(world.harness, "wf-residue-stopped", "stopped"); return executeCommand("workflow.cleanup", { workflow: "wf-residue-stopped", reason: "discard", harness: world.harness }, world.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.cleanup-not-terminal", details: { status: "stopped", registry_present: true } }); expect(e.next?.[0]).toEqual(["mstar", "workflow", "close", "--workflow", "wf-residue-stopped", "--outcome", "stopped", "--reason", "<text>", "--harness", world.harness]); }],
      ["workflow.cleanup", "ok from the store's own root", async () => { const w = await navigationWorld(); await lifecycleClose(w, "failed"); return executeCommand("workflow.cleanup", { workflow: w.workflow, reason: "discard", operation: "nav-discard-local", harness: w.harness }, w.ctx); }, (e) => { expect(e).toMatchObject({ status: "ok" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]); expect(e.next?.[0]).toContain("--harness"); }],
      ["workflow.cleanup", "ok from an invocation outside the store root", async () => { const w = await navigationWorld(); await lifecycleClose(w, "failed"); return executeCommand("workflow.cleanup", { workflow: w.workflow, reason: "discard", operation: "nav-discard-foreign", harness: w.harness }, { ...w.ctx, cwd: process.cwd() }); }, (e) => { expect(e).toMatchObject({ status: "ok" }); expect(e.next?.[0]?.slice(0, 3)).toEqual(["mstar", "status", "validate"]); expect(e.next?.[0]).toContain("--harness"); }],
      ["workflow.cleanup", "header already discarded", async () => { const w = await navigationWorld(); await lifecycleClose(w, "failed"); expect(await executeCommand("workflow.cleanup", { workflow: w.workflow, reason: "discard", operation: "nav-discard-first", harness: w.harness }, w.ctx)).toMatchObject({ status: "ok" }); return executeCommand("workflow.cleanup", { workflow: w.workflow, reason: "again", operation: "nav-discard-again", harness: w.harness }, w.ctx); }, (e) => expect(e).toMatchObject({ code: "workflow.cleanup-unknown" }), "deleted header has no address"],
      ["workflow.cleanup", "completed header missing its delivery block", async () => { await mkTerm("wf-promotion"); return executeCommand("workflow.cleanup", { workflow: "wf-promotion", reason: "discard", harness: world.harness }, world.ctx); }, (e) => expect(e).toMatchObject({ status: "ok", data: { deleted: true } })],
      ["workflow.cleanup", "a prepared composite operation", async () => { const a = await navigationWorld(); await lifecycleClose(a, "failed"); await insertPreparedComposite(a.harness, a.workflow, "op-nav-prepared"); return executeCommand("workflow.cleanup", { workflow: a.workflow, reason: "discard", harness: a.harness }, a.ctx); }, (e) => { expect(e).toMatchObject({ code: "workflow.cleanup-composite-open" }); expect(e.next?.[0]).toEqual(expect.arrayContaining(["mstar", "store", "composite-abandon", "--operation", "op-nav-prepared"])); }],
      ["workflow.cleanup", "stale header revision", async () => { const a = await navigationWorld(); await lifecycleClose(a, "failed"); return executeCommand("workflow.cleanup", { workflow: a.workflow, reason: "discard", expect: "99", harness: a.harness }, a.ctx); }, (e) => { expect(e).toMatchObject({ status: "usage", code: "command.invalid-input" }); expect(JSON.stringify(e)).not.toContain("--expect"); }, "unknown input field is refused at admission"],
    ];

    const ownedCommands = getWorkflowCommandDefinitions().map(({ id }) => id).filter((id) => id.startsWith("workflow."));
    expect(ownedCommands.filter((id) => !rows.some(([command]) => command === id)), "workflow commands with no navigation row").toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(48);

    const missing: string[] = [];
    for (const [command, scenario, run, assert, noNextReason] of rows) {
      const label = `${command} / ${scenario}`;
      const envelope = await run();
      if (noNextReason === undefined) {
        if (!envelope.next?.length) missing.push(label);
        for (const argv of envelope.next ?? []) { expect(argv.length, label).toBeGreaterThan(0); expect(argv[0], label).toBe("mstar"); }
      } else if (envelope.next !== undefined) {
        missing.push(`${label} (unexpected next: ${noNextReason})`);
      }
      assert?.(envelope);
    }
    expect(missing, "workflow branches without a lawful continuation").toEqual([]);
  }, 240000);
});

describe("workflow recovery prose, stale-revision scope, disposition, payloads, checkout, and cleanup hints", () => {
  test("recovery prose stays rootless with spaced paths while continuations carry the addressed harness", async () => {
    for (const prefix of ["workflow-family-", "workflow family "]) {
      const w = await navigationWorld(prefix);
      await lifecycleClose(w, "failed");
      expect((await executeCommand("workflow.cleanup", { workflow: w.workflow, reason: "discard", operation: `first-${prefix}`, harness: w.harness }, w.ctx)).status).toBe("ok");
      const refused = await executeCommand("workflow.cleanup", { workflow: w.workflow, reason: "again", operation: `again-${prefix}`, harness: w.harness }, { ...w.ctx, cwd: tmpdir() });
      expect(refused).toMatchObject({ code: "workflow.cleanup-unknown" });
      expect(refused.next).toBeUndefined();
      const rec = String(refused.details?.recovery ?? "");
      expect(rec).toContain("mstar status validate");
      if (prefix === "workflow-family-") expect(rec).toContain("details.harness");
      expect(rec).not.toContain(w.harness);
      expect(refused.details?.harness).toBe(w.harness);
    }
  });

  test("stale-revision status read resolves a relative harness to its absolute root", async () => {
    const w = await navigationWorld();
    await insertWorkflow(w.harness, { id: "wf-rel", status: "completed", ended_at: TS_END, delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" } });
    const refused = await executeCommand("workflow.evidence", {
      workflow: "wf-rel", reason: "repair", file: writeJson(w.root, "rel.json", { compound: { outcome: "created" } }), harness: basename(w.harness), expect: "99",
    }, { ...w.ctx, cwd: w.root });
    expect(refused).toMatchObject({ code: "execution.header-revision-conflict" });
    expect(refused.next).toEqual([
      ["mstar", "status", "validate", "--harness", w.harness],
      ["mstar", "workflow", "evidence", "--workflow", "wf-rel", "--reason", "<text>", "--file", "<absolute-json>", "--harness", w.harness],
    ]);
    expect(String(refused.details?.recovery ?? "")).not.toContain(w.harness);
    expect(refused.details?.harness).toBe(w.harness);
  });

  test("terminalRepairStep and workflow.evidence delivery payload schemas", () => {
    expect(terminalRepairStep({ members: ["merge"], recorded: ["merge", "compound"], promotionGaps: [] })).toBe("discard");
    expect(terminalRepairStep({ members: ["merge"], recorded: ["merge"], promotionGaps: [] })).toBe("retry");
    expect(terminalRepairStep({ members: ["merge"], recorded: ["merge", "compound"], promotionGaps: ["plans[row-a].status is 'Todo', not 'Done'"] })).toBe("escalate");

    const schema = getWorkflowCommandDefinitions().find(({ id }) => id === "workflow.evidence")?.payloads?.delivery?.schema;
    if (schema === undefined) throw new Error("workflow.evidence publishes no delivery payload schema");
    const a = "a".repeat(40);
    const b = "b".repeat(40);
    for (const ok of [
      { delivery_close: { base_sha: a, result_sha: b, layer_ref: `iteration-stack/${WORKFLOW}/s2` } },
      { merge: { commit: a } },
      { merge: { commits: [a] } },
      { merge: { commits: [a, b] } },
    ]) expect(schema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { delivery_close: { base_sha: "a", result_sha: b, layer_ref: "x" } },
      { merge: { commit: a, commits: [b] } },
      { merge: { commits: [] } },
      { merge: { commits: [a.slice(0, 12)] } },
      { merge: {} },
    ]) expect(schema.safeParse(bad).success).toBe(false);
  });

  test("worktree.register publishes its schema, records/releases linked checkouts, and refuses control checkout and bad status", async () => {
    const def = getWorkflowCommandDefinitions().find((entry) => entry.id === "worktree.register");
    if (def === undefined) throw new Error("worktree.register missing");
    const desc = getCommandSchemas([def])[0]!;
    expect(desc.required).toEqual(["workflow", "path", "reason"]);
    const options = new Map(desc.cli.options.map((o) => [o.key, o]));
    for (const key of ["path", "purpose", "status", "reason", "delivery"]) expect(options.get(key)?.help, key).toBeTruthy();
    expect(options.get("path")?.help).toContain("linked checkout");
    expect(options.get("purpose")?.help).toContain("review-fix");
    expect(options.get("status")?.help).toContain("released");
    for (const absent of ["phase", "compass", "file"]) expect(options.has(absent)).toBe(false);
    expect(desc.requirements.find((r) => r.name === "purpose")?.allowedValues).toEqual(["review", "review-fix", "propagation", "validation"]);
    expect(desc.requirements.find((r) => r.name === "status")?.allowedValues).toEqual(["active", "released"]);
    expect(desc.requirements.find((r) => r.name === "reason")?.required).toBe(true);
    expect((desc.input as { properties?: Record<string, { enum?: unknown }> }).properties?.purpose?.enum).toEqual(["review", "review-fix", "propagation", "validation"]);

    const w = await navigationWorld("workflow-checkout-record-");
    const co = join(w.root, "wt-review");
    execFileSync("git", ["worktree", "add", "-q", "--detach", co, "HEAD"], { cwd: w.root });
    expect(await executeCommand("worktree.register", { workflow: w.workflow, path: co, purpose: "review", reason: "review", harness: w.harness }, w.ctx)).toMatchObject({ status: "ok", code: "worktree.register.ok" });
    const recordOf = async () => {
      const auth = await readExecutionAuthority({ harnessDir: w.harness }, { workflowId: w.workflow });
      return ("workflows" in auth.data ? auth.data.workflows : []).find((e) => e.state.id === w.workflow)?.state.operation_checkouts?.[0];
    };
    expect(await recordOf()).toMatchObject({ purpose: "review", state: "active", branch: null });
    expect(await executeCommand("worktree.register", { workflow: w.workflow, path: co, purpose: "review", status: "released", reason: "stopped", harness: w.harness }, w.ctx)).toMatchObject({ status: "ok", code: "worktree.register.ok" });
    expect(await recordOf()).toMatchObject({ purpose: "review", state: "released", reason: "stopped" });
    expect(typeof (await recordOf())!.released_at).toBe("string");
    const control = await executeCommand("worktree.register", { workflow: w.workflow, path: w.root, purpose: "review", reason: "control", harness: w.harness }, w.ctx);
    expect(control).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect(JSON.stringify(control)).toContain("mstar worktree register");
    const badState = await executeCommand("worktree.register", { workflow: w.workflow, path: co, purpose: "review", status: "done", reason: "bad", harness: w.harness }, w.ctx);
    expect(badState).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(JSON.stringify(badState)).toContain("active | released");
  });

  test("cleanup, terminal evidence, and checkout refusal hints quote spaced paths cleanly", async () => {
    const w = await navigationWorld("workflow space ");
    await insertWorkflow(w.harness, { id: "wf-promotion-space", status: "completed", ended_at: TS_END, delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" } });
    expect(await executeCommand("workflow.cleanup", { workflow: "wf-promotion-space", reason: "discard", harness: w.harness }, w.ctx)).toMatchObject({ status: "ok", data: { deleted: true } });

    const missCo = await executeWorkflow("worktree.register.checkout", { workflow: w.workflow, path: join(w.root, "missing checkout space"), purpose: "validation", reason: "missing", harness: w.harness } as never, w.ctx);
    expect(missCo).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    const rec = String(missCo.details?.recovery ?? "");
    expect(rec).toContain("git worktree add --detach <fresh-path> <commit>");
    expect(rec).toContain(`mstar worktree register --workflow ${w.workflow} --path <path> --purpose <purpose> --reason <text> --harness ${shellWord(w.harness)}`);
    expect(rec).toContain(`mstar worktree register --workflow ${w.workflow} --path <path> --purpose <purpose> --status released --reason <text> --harness ${shellWord(w.harness)}`);
    expect(rec).not.toContain("<workflow-id>");

    await lifecycleClose(w, "failed");
    await insertPreparedComposite(w.harness, w.workflow, "op-prepared-space");
    const comp = await executeCommand("workflow.cleanup", { workflow: w.workflow, reason: "discard", harness: w.harness }, w.ctx);
    expect(comp).toMatchObject({ code: "workflow.cleanup-composite-open" });
    expect(String(comp.details?.recovery ?? "")).toContain(`mstar store composite-abandon --operation <operation-id> --operator <name> --reason <text> --harness ${shellWord(w.harness)}`);
    expect(String(comp.details?.recovery ?? "")).toContain("no prepared composite operation open");
    expect(comp.next?.[0]).toEqual(expect.arrayContaining(["mstar", "store", "composite-abandon", "--operation", "op-prepared-space"]));

    await insertWorkflow(w.harness, { id: "wf-recorded-space", status: "completed", ended_at: TS_END, delivery_kind: "development", branch: { base: "main", work: "feature/plan-anchor", target: "main" }, delivery: { compound: { outcome: "skipped", reason: "recorded" } } });
    const ev = await executeCommand("workflow.evidence", { workflow: "wf-recorded-space", reason: "repair", file: writeJson(w.root, "rc.json", { compound: { outcome: "created" } }), harness: w.harness }, w.ctx);
    expect(ev).toMatchObject({ code: "workflow.evidence-terminal-refused" });
    expect(String(ev.details?.recovery ?? "")).toContain(`mstar workflow cleanup --workflow wf-recorded-space --reason <text> --harness ${shellWord(w.harness)}`);
    expect(String(ev.details?.recovery ?? "")).toContain("terminal unregistered header");
  });
});

describe("workflow adopt-terminal command contracts", () => {
  test("read refusals retain distinct POSIX codes and staged/missing/registered refusals name their recoveries", async () => {
    const { root, harness: h, ctx } = await adoptFixture();
    const base = { adopt: true, workflow: "wf-command", harness: h, reason: "read failure" };
    expect(await executeCommand("workflow.resume", { ...base, attestation: join(root, "missing.json") }, ctx)).toMatchObject({ status: "refused", code: "ENOENT" });
    expect(await executeCommand("workflow.resume", { ...base, attestation: h }, ctx)).toMatchObject({ status: "refused", code: "EISDIR" });

    const staged = await adoptFixture("stopped", false);
    expectAdoptionRefusal(
      await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: staged.harness, operation: "adopt-inactive", reason: "inactive" }, staged.ctx),
      "[execution.not-active] the execution authority is staged; terminal adoption requires an active authority. This staged execution store comes from a retired legacy-input discard: finish or abandon that discard on the 5.x release line described in docs/migration-6.0.md, move the staged store and its sidecars aside, then initialize a fresh execution store (`mstar harness init` then `mstar store init`).",
      "Run mstar status validate against the harness named in details.harness when present.",
    );

    const missing = await adoptFixture();
    await withWriter(missing.harness, (db) => db.prepare("delete from execution_workflows where workflow_id = 'wf-command'").run());
    expectAdoptionRefusal(
      await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: missing.harness, operation: "adopt-missing", reason: "absent" }, missing.ctx),
      "[execution.adoption-refused] workflow wf-command has no header to adopt; register the workflow through the supported workflow registration route",
      "The missing header cannot be adopted; create/register a new workflow through `mstar plan run --plan-file <absolute-plan.md>` with a plan document it can read.",
    );

    const registered = await adoptFixture();
    await withWriter(registered.harness, (db) => {
      db.prepare("update execution_workflows set state_json = ? where workflow_id = 'wf-command'")
        .run(JSON.stringify({ id: "wf-command", schema_version: 1, type: "plan", status: "completed", started_at: TS, ended_at: TS_END, updated_at: TS_END }));
      db.prepare("insert into execution_registry(workflow_id, entry_json) values ('wf-command', ?)")
        .run(JSON.stringify({ id: "wf-command", type: "plan", started_at: TS, dir: "workflows/wf-command" }));
      db.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values ('wf-command', 'coordinator', 'caller-session', ?, 1, 'active', ?)").run(authorityEpoch(db), TS);
    });
    expectAdoptionRefusal(
      await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: registered.harness, operation: "adopt-registered", reason: "registered" }, registered.ctx),
      "[execution.adoption-refused] workflow wf-command is already registered; finish its lifecycle through mstar workflow close",
      "Run `mstar workflow close --workflow <id> --reason <text>` through the existing registered-workflow close path under the ACTIVE coordinator holder's binding.",
    );
    expect((await executeCommand("workflow.close", { workflow: "wf-command", harness: registered.harness, reason: "close", operation: "registered-close" }, registered.ctx)).status).toBe("ok");
  });

  test("publishes revision source, replays, reports terminalAdoptions, refuses fresh duplicate, and adopts running/no-reason headers", async () => {
    const { harness: h, ctx } = await adoptFixture();
    const input = { adopt: true, workflow: "wf-command", harness: h, operation: "command-adopt-1", reason: "close imported" };
    const before = await executeCommand("status.validate", {}, ctx);
    expect(before.status === "ok" && terminalStateOf(before.data)).toEqual({ terminalUnregistered: [{ id: "wf-command", status: "stopped", revision: 1 }], terminalAdoptions: [] });
    expect(await executeCommand("workflow.resume", input, ctx)).toMatchObject({ status: "ok" });
    const replay = await executeCommand("workflow.resume", input, ctx);
    expect(replay.status === "ok" && adoptionReceiptSchema.parse(receiptOf(replay.data)).replayed).toBe(true);
    const after = await executeCommand("status.validate", {}, ctx);
    expect(after.status === "ok" && terminalStateOf(after.data).terminalAdoptions).toEqual([{ id: "wf-command", status: "stopped", revision: 2 }]);
    expectAdoptionRefusal(
      await executeCommand("workflow.resume", { ...input, operation: "fresh-op" }, ctx),
      "[execution.adoption-refused] workflow wf-command already has a terminal-adoption record; read status validate and use the recorded result",
      "Read `mstar status validate`; the existing terminal-adoption record is already the close receipt, so no further adoption is needed.",
    );
    const schema = await executeCommand("schema", { command: "workflow.resume" }, ctx);
    expect(schema.status === "ok" && z.object({ kind: z.literal("command"), descriptor: z.object({ id: z.string() }) }).parse(schema.data).descriptor.id).toBe("workflow.resume");
    expect(activationAttestationDocumentSchema.safeParse({ version: 2 }).success).toBe(false);

    const running = await adoptFixture("running");
    await insertActiveHolder(running.harness, "wf-command", "stranded-holder");
    const uncovered = await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: running.harness, operation: "adopt-uncov", reason: "close", attestation: writeAttestation(running.root, ["other"]) }, running.ctx);
    expect(uncovered).toMatchObject({ status: "refused", code: "execution.adoption-refused", exitCode: 1, details: { active_holder_sessions: ["stranded-holder"], unattested_sessions: ["stranded-holder"], adoption_refusal: "active-session-proof-incomplete" } });
    expect(String(uncovered.details?.recovery ?? "")).toContain("GENERATES the settlement document");
    expect(String(uncovered.details?.recovery ?? "")).toContain("Omit --attestation");

    const generated = await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: running.harness, operation: "adopt-gen", reason: "close" }, running.ctx);
    expect(generated).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
    const genRec = (receiptOf(generated.status === "ok" ? generated.data : undefined) as { recovery?: { applied?: string[]; resolvedFrom?: Array<{ path: string; source: string }> } }).recovery;
    expect(genRec?.applied).toEqual(["execution_sessions(wf-command, coordinator, stranded-holder) revoked"]);
    expect(genRec?.resolvedFrom).toContainEqual({ path: "attestation.stoppedSessions", source: "stranded-holder" });
    await withWriter(running.harness, (db) => {
      expect(db.prepare("select state, revision from execution_sessions where session_id = 'stranded-holder'").get()).toEqual({ state: "revoked", revision: 2 });
      expect(db.prepare("select json_extract(state_json, '$.status') as status from execution_workflows where workflow_id = 'wf-command'").get()).toEqual({ status: "stopped" });
    });

    const noReason = await adoptFixture("failed");
    expect(await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: noReason.harness, operation: "adopt-no-reason", reason: "no stop reason" }, noReason.ctx)).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
    const nrStatus = await executeCommand("status.validate", {}, noReason.ctx);
    expect(nrStatus.status === "ok" && terminalStateOf(nrStatus.data).terminalAdoptions).toEqual([{ id: "wf-command", status: "failed", revision: 2 }]);
  });

  test("uncovered supplied proof emits a usable contract schema, settles cleanly on retry, and rejects changed proofs", async () => {
    const { root, harness: h, ctx } = await adoptFixture();
    await insertActiveHolder(h, "wf-command", "stranded-holder");
    const refused = await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: h, reason: "active", attestation: writeAttestation(root, ["other"]) }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "execution.adoption-refused", exitCode: 1 });
    const contract = z.object({ schema: z.record(z.string(), z.unknown()), constraints: z.array(z.object({ path: z.string(), rule: z.string() })).min(1) }).parse(refused.details?.attestationContract);
    const jsonSchema: Record<string, unknown> = { ...contract.schema };
    delete jsonSchema["~standard"];
    const validator = z.fromJSONSchema(jsonSchema as Parameters<typeof z.fromJSONSchema>[0]);
    const targets = z.array(z.string()).min(1).parse(refused.details?.active_holder_sessions);
    expect(targets).toEqual(["stranded-holder"]);
    const doc = attestationDoc(targets);
    const missingReq = { ...doc };
    delete missingReq.version;
    expect(validator.safeParse(missingReq).success).toBe(false);
    expect(validator.safeParse(doc).success).toBe(true);

    const input = { adopt: true, workflow: "wf-command", harness: h, operation: "command-settle-1", reason: "settle", attestation: writeJson(root, "attestation.json", JSON.stringify(doc, null, 2)) };
    const applied = await executeCommand("workflow.resume", input, ctx);
    expect(applied).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
    const receipt = settlementReceiptSchema.parse(receiptOf(applied.status === "ok" ? applied.data : undefined));
    expect(receipt.replayed).toBe(false);
    expect(receipt.recovery).toMatchObject({ outcome: "applied", applied: ["execution_sessions(wf-command, coordinator, stranded-holder) revoked"] });
    expect(receipt.recovery?.resolvedFrom).toContainEqual({ path: "attestation.operator", source: "recovery-operator (operator-authorization-fixture)" });
    const replay = await executeCommand("workflow.resume", input, ctx);
    expect(replay.status === "ok" && replay.data).not.toHaveProperty("operationRecovery");
    expect({ ...settlementReceiptSchema.parse(receiptOf(replay.status === "ok" ? replay.data : undefined)), replayed: false }).toEqual(receipt);
    const changed = await executeCommand("workflow.resume", { ...input, attestation: writeAttestation(root, ["stranded-holder"], { attestedAt: "2026-10-08T09:00:00.000Z" }) }, ctx);
    expect(changed).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    await withWriter(h, (db) => {
      expect(db.prepare("select state, revision from execution_sessions where session_id = 'stranded-holder'").get()).toEqual({ state: "revoked", revision: 2 });
      expect(countRow(db.prepare("select count(*) as n from execution_registry where workflow_id = 'wf-command'").get())).toBe(0);
      expect(countRow(db.prepare("select count(*) as n from execution_operations where operation_id = 'command-settle-1'").get())).toBe(1);
    });
  });

  test("refuses malformed, relative, and self-settling attestations without leaking tokens or mutating state", async () => {
    const f = await adoptFixture();
    await insertActiveHolder(f.harness, "wf-command", "stranded-holder");
    const parserSchema = z.object({ parser: z.object({ cause: z.string().min(1), location: z.string().min(1).optional() }) });
    const synthetic = "F5SYNTH9C41E7D2";
    const drive = async (name: string, text: string) => {
      const env = await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: f.harness, operation: `bad-${name}`, reason: "bad", attestation: writeJson(f.root, `${name}.json`, text) }, f.ctx);
      expect(env).toMatchObject({ status: "refused", code: "workflow.resume.attestation-malformed", exitCode: 1 });
      expect(String(env.details?.recovery ?? "")).toContain("adoptionAttestation");
      let actual = "";
      try { JSON.parse(text); } catch (error) { actual = error instanceof Error ? error.message : String(error); }
      const { parser } = parserSchema.parse(env.details);
      const pos = actual.match(/\bposition\s+(\d+)\b/i)?.[1];
      const lc = actual.match(/\bline\s+(\d+)\s+column\s+(\d+)\b/i);
      expect(parser.location).toBe(pos !== undefined ? `position ${pos}` : lc ? `line ${lc[1]} column ${lc[2]}` : undefined);
      return { env, actual, cause: parser.cause };
    };
    for (const [name, text] of [
      ["identifier", `{"token":${synthetic}}`],
      ["trailing-comma", `{"token":"${synthetic}",}`],
      ["truncated", '{"version":1,'],
      ["unexpected-token", '{"version":@}'],
    ] as const) {
      const { env, actual, cause } = await drive(name, text);
      const base = actual.replace(/^(?:JSON Parse error|SyntaxError):\s*/i, "").replace(/\s+in JSON at position \d+.*$/i, "").replace(/\s+at position \d+.*$/i, "").replace(/\s*\(line \d+ column \d+\).*$/i, "");
      const category = (base.match(/^[A-Za-z]+(?:-[A-Za-z]+)*(?:\s+[A-Za-z]+(?:-[A-Za-z]+)*)*/) ?? [""])[0].trim();
      expect(cause.startsWith(category)).toBe(true);
      const operand = actual.match(/\b(?:Unexpected token|Unexpected identifier|Unrecognized token)\b\s*(?:'([^']*)'|"([^"]*)")/i)?.slice(1).find((c) => c !== undefined);
      if (operand !== undefined) expect(cause).not.toContain(operand);
      expect(JSON.stringify(env)).not.toContain(synthetic);
    }
    const { actual, cause } = await drive("unterminated", `{"actor":"${synthetic}"`);
    for (const span of actual.match(/'[^']*'/g) ?? []) expect(cause).toContain(span);
    expect(await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: f.harness, operation: "adopt-rel", reason: "rel", attestation: "attestation.json" }, f.ctx)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });

    const self = await adoptFixture();
    await insertActiveHolder(self.harness, "wf-command", "caller-session");
    const refused = await executeCommand("workflow.resume", { adopt: true, workflow: "wf-command", harness: self.harness, operation: "adopt-self", reason: "self", attestation: writeAttestation(self.root, ["caller-session"]) }, self.ctx);
    expect(refused).toMatchObject({ status: "refused", code: "execution.adoption-refused", details: { caller_session_id: "caller-session", adoption_refusal: "self-settlement" } });
    const rec = String(refused.details?.recovery ?? "");
    expect(rec).toContain("Omit --attestation");
    expect(rec).toContain("relinquishes the invoking session's own ACTIVE row");
    expect(rec).toContain("stoppedSessions");
    expect(rec).not.toContain("distinct operator");
    for (const [h, sid] of [[f.harness, "stranded-holder"], [self.harness, "caller-session"]] as const) {
      await withWriter(h, (db) => expect(db.prepare("select state from execution_sessions where session_id = ?").get(sid)).toEqual({ state: "active" }));
    }
  });
});

describe("workflow.reopen command-layer CAS, reason, and --recover contracts", () => {
  test("reopens stopped lifecycle without --expect, replays idempotently, and enforces reason and --recover", async () => {
    const { harness: h, ctx } = await adoptFixture("stopped");
    const request = { workflow: "wf-command", harness: h, reason: "resume stopped", operation: "op-reopen-retry" };
    expect(await executeCommand("workflow.resume", request, ctx)).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
    const committed = await readExecutionState({ harnessDir: h });
    expect(committed.data.workflows.map((e) => e.state.status)).toEqual(["running"]);
    expect(committed.data.terminalUnregistered).toBeUndefined();

    const retry = await executeCommand("workflow.resume", request, ctx);
    expect(retry).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
    expect(JSON.stringify(retry.data)).toContain('"replayed":true');
    expect(JSON.stringify(retry.data)).toContain("op-reopen-retry");
    expect(await readExecutionState({ harnessDir: h })).toEqual(committed);

    const wrongMode = await adoptFixture("stopped");
    const att = writeJson(wrongMode.root, "reopen-att.json", { version: 1, attestedAt: "2026-10-23T00:00:00.000Z", operator: { actor: "ops", authorizationRef: "fixture" }, stoppedSessions: [] });
    const withAtt = await executeCommand("workflow.resume", { workflow: "wf-command", harness: wrongMode.harness, reason: "r", attestation: att, operation: "op-att" }, wrongMode.ctx);
    expect(withAtt).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect("message" in withAtt ? withAtt.message : "").toContain("--recover");
    expect(await executeCommand("workflow.resume", { workflow: "wf-command", harness: wrongMode.harness, operation: "op-no-reason" }, wrongMode.ctx)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
  });
});
