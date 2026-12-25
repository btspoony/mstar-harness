import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { encodeExecutionSessionRef, evaluatePostMergeCloseFromExecutionAuthority, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { initializeStore, openStore, readCollaborationAuthority, serializeExecutionValue, type ExecutionIdentity, type StoreContext } from "@mstar-harness/engine/kernel";
import { receiptStable, runCli, writeFixtureRepoId, type RunResult } from "./harness";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

const PLAN_ID = "plan-close";
const WORKFLOW_ID = PLAN_ID;
const COORDINATOR_ID = "coord-close";
const COMPLETION_POLICY = "acceptance report at plans/plan-close/report.md";

interface CommandEnvelope {
  version: number;
  command: string;
  status: "ok" | "refused" | "usage" | "error";
  code: string;
  exitCode: number;
  message?: string;
  data?: Record<string, unknown>;
  details?: Record<string, unknown>;
}

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const jsonOf = (r: RunResult) => JSON.parse(r.stdout) as Record<string, unknown>;
const envelope = (r: RunResult) => jsonOf(r) as unknown as CommandEnvelope;
const dataOf = (r: RunResult) => jsonOf(r).data as Record<string, unknown>;
const message = (r: RunResult) => envelope(r).message ?? "";
const recoveryOf = (r: RunResult) => (typeof envelope(r).details?.recovery === "string" ? String(envelope(r).details!.recovery) : "");
const missingFacts = (r: RunResult) => (Array.isArray(envelope(r).details?.missing) ? (envelope(r).details!.missing as unknown[]).filter((x): x is string => typeof x === "string") : []);
const writeText = (p: string, text: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text, "utf8"); };
const writeJson = (p: string, v: unknown) => writeText(p, `${JSON.stringify(v, null, 2)}\n`);
const gitOut = (args: string[], cwd: string) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const identityEnv = (workflowId = WORKFLOW_ID, sessionId = COORDINATOR_ID) => ({
  MSTAR_EXECUTION_IDENTITY: serializeExecutionValue({ source: "local", sessionId, workflowId, role: "coordinator" } satisfies ExecutionIdentity),
});

interface Fixture {
  root: string;
  harness: string;
  context: StoreContext;
  worktree: string;
  baseSha: string;
  sourceSha: string;
  qcReport: string;
  qcConsolidated: string;
  acceptanceReport: string;
}

async function activeFixture(label: string): Promise<Fixture> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `${label}-`)));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context: StoreContext = { harnessDir: harness };
  (await initializeStore(context)).close();
  await ensureCollaborationAuthority(context);
  const baseSha = gitOut(["rev-parse", "HEAD"], root);
  const worktree = join(root, "wt-feature");
  execFileSync("git", ["worktree", "add", "-q", "-b", "feature/close", worktree], { cwd: root });
  writeText(join(worktree, "slice.txt"), "slice\n");
  execFileSync("git", ["add", "slice.txt"], { cwd: worktree });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "feat: slice"], { cwd: worktree });
  const sourceSha = gitOut(["rev-parse", "HEAD"], worktree);
  writeText(join(harness, "plans", `${PLAN_ID}.md`), planFrontMatter(PLAN_ID, "# Close plan\n", { title: "Close plan" }));
  const sdd = join(harness, "sdd", PLAN_ID);
  const qcReport = join(sdd, "review", "qc1.md");
  const qcConsolidated = join(sdd, "review", "qc.md");
  const acceptanceReport = join(sdd, "acceptance.md");
  writeText(qcReport, "# QC 1\ndecision: Approve\n");
  writeText(qcConsolidated, "# QC consolidated\ndecision: Approve\n");
  writeText(acceptanceReport, "# PM acceptance\nverdict: pass\n");
  return { root, harness, context, worktree, baseSha, sourceSha, qcReport, qcConsolidated, acceptanceReport };
}

const closeArgs = (f: Fixture, extra: string[] = []) => ["workflow", "close", "--workflow", WORKFLOW_ID, "--harness", f.harness, ...extra];
const cleanupArgs = (f: Fixture, extra: string[] = []) => ["workflow", "cleanup", "--workflow", WORKFLOW_ID, "--harness", f.harness, ...extra];
const closeCheckArgs = (f: Fixture) => ["workflow", "status", "--workflow", WORKFLOW_ID, "--close-check", "--harness", f.harness];

function registerAndBind(f: Fixture, kind: "verification/report-only" | "development" = "verification/report-only"): void {
  const args = kind === "development"
    ? ["--delivery-kind", "development", "--branch-base", "main", "--branch-work", "feature/close", "--branch-target", "main"]
    : ["--delivery-kind", "verification/report-only", "--completion-policy", COMPLETION_POLICY];
  const r = runCli(["plan", "run", "--plan-file", join(f.harness, "plans", `${PLAN_ID}.md`), ...args, "--operation", "run-1", "--harness", f.harness], { cwd: f.root, env: identityEnv() });
  if (r.exitCode !== 0) throw new Error(`plan run failed: ${r.stdout}${r.stderr}`);
}

function driveToDone(f: Fixture, sourceSha = f.sourceSha): void {
  const p = runCli(["plan", "prepare", "--plan", PLAN_ID, "--worktree-path", f.worktree, "--working-branch", "feature/close", "--findings-cleanup", "allow-residual", "--harness", f.harness], { cwd: f.root, env: identityEnv() });
  if (p.exitCode !== 0) throw new Error(`plan prepare failed: ${p.stdout}${p.stderr}`);
  for (const status of ["InProgress", "InReview"]) {
    const file = join(f.root, `progress-${status}.json`);
    writeJson(file, { status, summary: `${status} for close`, evidence_paths: [f.qcReport] });
    const m = runCli(["plan", "progress", "--plan", PLAN_ID, "--file", file, "--harness", f.harness], { cwd: f.root, env: identityEnv() });
    if (m.exitCode !== 0) throw new Error(`plan progress ${status} failed: ${m.stdout}${m.stderr}`);
  }
  const doneFile = join(f.root, "completion.json");
  writeJson(doneFile, { source_sha: sourceSha, review_base: f.baseSha, review_head: sourceSha, qc: { decision: "Approve", reports: [f.qcReport], consolidated: f.qcConsolidated }, acceptance: { gate: "pm-acceptance", decision: "pass", report: f.acceptanceReport } });
  const c = runCli(["plan", "done", "--plan", PLAN_ID, "--file", doneFile, "--harness", f.harness], { cwd: f.root, env: identityEnv() });
  if (c.exitCode !== 0) throw new Error(`plan done failed: ${c.stdout}${c.stderr}`);
}

async function closedFixture(label: string): Promise<Fixture> {
  const f = await activeFixture(label);
  registerAndBind(f);
  driveToDone(f);
  const c = runCli(closeArgs(f, ["--reason", "delivery complete"]), { cwd: f.root, env: identityEnv() });
  if (c.exitCode !== 0) throw new Error(`close failed: ${c.stdout}${c.stderr}`);
  return f;
}

async function withDb<T>(context: StoreContext, mode: "read" | "write", fn: (db: Awaited<ReturnType<typeof openStore>>["db"]) => T): Promise<T> {
  const handle = await openStore(context, mode);
  try { return fn(handle.db); } finally { handle.close(); }
}

const storedRow = (f: Fixture, id = WORKFLOW_ID) =>
  withDb(f.context, "read", (db) => db.prepare("select revision, state_json from execution_workflows where workflow_id = ?").get(id) as { revision: number; state_json: string });
const storedHeader = async (f: Fixture, id = WORKFLOW_ID) => {
  const parsed = JSON.parse((await storedRow(f, id)).state_json) as { status?: unknown; ended_at?: unknown; delivery?: Record<string, unknown> };
  return { status: parsed.status, ended_at: parsed.ended_at, delivery: parsed.delivery ?? {} };
};
const servedRoot = async (f: Fixture) => {
  const r = await readExecutionAuthority(f.context);
  return "workflows" in r.data ? r.data.root.workflows : [];
};
const inventory = (f: Fixture) =>
  withDb(f.context, "read", (db) => {
    const count = (t: string) => Number((db.prepare(`select count(*) as n from ${t} where workflow_id = ?`).get(WORKFLOW_ID) as { n?: unknown })?.n ?? 0);
    return { workflows: count("execution_workflows"), plans: count("execution_plans"), sessions: count("execution_sessions"), inputs: count("execution_inputs"), registry: count("execution_registry"), operations: count("execution_operations") };
  });
const opIds = (f: Fixture) =>
  withDb(f.context, "read", (db) => (db.prepare("select operation_id from execution_operations where workflow_id = ? order by rowid").all(WORKFLOW_ID) as Array<{ operation_id: string }>).map((r) => r.operation_id));

async function rewriteIterationFixture(label: string) {
  const f = await activeFixture(label);
  const workflow = "iter-rewrite";
  const compassRef = `iterations/${workflow}/delivery-compass.md`;
  writeText(join(f.harness, compassRef), `---\niteration_id: ${workflow}\nstart_date: 2026-12-15\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [${PLAN_ID}]\npr_merge_policy: reviewed-auto\n---\n\n# ${workflow}\n\n## Plans\n\n| plan_id | Name | Status | Notes |\n|---|---|---|---|\n| ${PLAN_ID} | Plan | Todo | |\n\n## PR stack\n\n| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |\n|---|---|---|---|---|---|---|\n`);
  const env = identityEnv(workflow);
  const reg = runCli(["iteration", "run", "--compass", join(f.harness, compassRef), "--operation", "iter-rewrite-run", "--harness", f.harness], { cwd: f.root, env });
  if (reg.exitCode !== 0) throw new Error(`iteration run failed: ${reg.stdout}${reg.stderr}`);
  const bound = runCli(["workflow", "resume", "--workflow", workflow, "--operation", "iter-rewrite-bind", "--harness", f.harness], { cwd: f.root, env });
  if (bound.exitCode !== 0) throw new Error(`iteration bind failed: ${bound.stdout}${bound.stderr}`);
  const base = f.baseSha;
  const delivery = join(f.root, "wt-rewrite-delivery");
  const id = ["-c", "user.email=t@t", "-c", "user.name=t"];
  execFileSync("git", ["worktree", "add", "-q", "--detach", delivery, base], { cwd: f.root });
  const commit = (msg: string, text: string) => {
    writeText(join(delivery, "layer.txt"), text);
    execFileSync("git", ["add", "-A"], { cwd: delivery });
    execFileSync("git", [...id, "commit", "-q", "-m", msg], { cwd: delivery });
    return gitOut(["rev-parse", "HEAD"], delivery);
  };
  const previousRef = `iteration-stack/${workflow}/s1`;
  const previous = commit("accepted layer", "accepted layer\n");
  execFileSync("git", ["update-ref", `refs/heads/${previousRef}`, previous], { cwd: f.root });
  execFileSync("git", ["reset", "-q", "--hard", base], { cwd: delivery });
  const landed = commit("rewritten layer", "rewritten layer\n");
  const landedRef = `iteration-stack/${workflow}/s2`;
  execFileSync("git", ["update-ref", `refs/heads/${landedRef}`, landed], { cwd: f.root });
  execFileSync("git", [...id, "merge", "-q", "--no-ff", "-m", "land rewritten layer", landedRef], { cwd: f.root });
  await withDb(f.context, "write", (db) => {
    const wf = JSON.parse((db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflow) as { state_json: string }).state_json) as Record<string, unknown>;
    wf.delivery = { head_ref: landedRef, head_sha: landed, accepted_floor: { head_ref: previousRef, head_sha: previous }, base_sha: base };
    wf.delivery_worktree_path = realpathSync(delivery);
    db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(wf), workflow);
    const pr = JSON.parse((db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(workflow, PLAN_ID) as { state_json: string }).state_json) as Record<string, unknown>;
    db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify({ ...pr, status: "Done" }), workflow, PLAN_ID);
  });
  return { ...f, workflow, env, landedRef, landed, previousRef, previous, base };
}

describe("mstar workflow close — CLI journeys, refusals, and retired flags", () => {
  test("closes completed lifecycle, replays idempotently, and refuses stopped/foreign/unfinished/unauthenticated calls", async () => {
    const f = await activeFixture("mstar-close-active");
    registerAndBind(f);
    expect(runCli(closeArgs(f, ["--reason", "too early"]), { cwd: f.root, env: identityEnv() }).exitCode).toBe(1);
    const noId = runCli(closeArgs(f), f.root);
    expect(envelope(noId).code).toBe("coordination.identity-missing");
    expect(message(noId)).toContain("mstar session run");
    expect(message(noId)).toContain("mstar workflow resume --workflow");
    driveToDone(f);
    const closed = runCli(closeArgs(f, ["--reason", "delivery complete"]), { cwd: f.root, env: identityEnv() });
    expect(closed.exitCode, closed.stdout).toBe(0);
    expect((await storedHeader(f)).status).toBe("completed");
    expect(typeof (await storedHeader(f)).ended_at).toBe("string");
    expect(await servedRoot(f)).toHaveLength(0);
    expect(await evaluatePostMergeCloseFromExecutionAuthority(f.context, WORKFLOW_ID)).toMatchObject({ ok: true, violations: [] });
    const row = await storedRow(f);
    const retry = runCli(closeArgs(f, ["--reason", "again"]), { cwd: f.root, env: identityEnv() });
    expect(retry.exitCode, retry.stdout).toBe(0);
    expect(jsonOf(retry)).toMatchObject({ command: "workflow.close", status: "ok", data: { workflowId: WORKFLOW_ID, status: "completed", alreadyClosed: true, outcome: "completed" } });
    expect(await storedRow(f)).toEqual(row);
    const foreign = runCli(["workflow", "close", "--workflow", "wf-foreign", "--harness", f.harness, "--reason", "x"], { cwd: f.root, env: identityEnv("wf-foreign", "coord-foreign") });
    expect(foreign.exitCode).toBe(1);
    expect(envelope(foreign).code).toBe("coordination.session-not-found");

    const stoppedF = await activeFixture("mstar-close-stopped");
    registerAndBind(stoppedF);
    expect(runCli(["workflow", "close", "--workflow", WORKFLOW_ID, "--outcome", "stopped", "--reason", "stop", "--harness", stoppedF.harness], { cwd: stoppedF.root, env: identityEnv() }).exitCode).toBe(0);
    const stoppedRetry = runCli(closeArgs(stoppedF), { cwd: stoppedF.root, env: identityEnv() });
    expect(stoppedRetry.exitCode).toBe(1);
    expect(envelope(stoppedRetry).code).toBe("coordination.workflow-not-found");
  }, 60_000);

  test("development two-squash delivery and report-only progress -> done -> close smokes", async () => {
    const f = await activeFixture("mstar-close-two-squashes");
    registerAndBind(f, "development");
    const id = ["-c", "user.email=t@t", "-c", "user.name=t"];
    gitOut(["merge", "--squash", "-q", "feature/close"], f.root);
    gitOut([...id, "commit", "-q", "-m", "land 1"], f.root);
    const first = gitOut(["rev-parse", "HEAD"], f.root);
    gitOut([...id, "merge", "-q", "-m", "sync", "main"], f.worktree);
    writeText(join(f.worktree, "fix.txt"), "fix\n");
    gitOut(["add", "fix.txt"], f.worktree);
    gitOut([...id, "commit", "-q", "-m", "fix"], f.worktree);
    const tip = gitOut(["rev-parse", "HEAD"], f.worktree);
    gitOut(["merge", "--squash", "-q", "feature/close"], f.root);
    gitOut([...id, "commit", "-q", "-m", "land 2"], f.root);
    const last = gitOut(["rev-parse", "HEAD"], f.root);
    driveToDone(f, tip);
    const ev = join(f.root, "ev.json");
    writeJson(ev, { compound: { outcome: "created" }, merge: { commits: [first, last] } });
    expect(runCli(["workflow", "evidence", "--workflow", WORKFLOW_ID, "--file", ev, "--operation", "dev-ev-1", "--harness", f.harness], { cwd: f.root, env: identityEnv() }).exitCode).toBe(0);
    expect(runCli(closeArgs(f, ["--reason", "done"]), { cwd: f.root, env: identityEnv() }).exitCode).toBe(0);
    expect((await storedHeader(f)).status).toBe("completed");

    const ro = await activeFixture("mstar-close-report-only");
    registerAndBind(ro);
    const started = join(ro.root, "p.json");
    writeJson(started, { status: "InProgress", summary: "ro", evidence_paths: [ro.qcReport] });
    expect(runCli(["plan", "progress", "--plan", PLAN_ID, "--file", started, "--harness", ro.harness], { cwd: ro.root, env: identityEnv() }).exitCode).toBe(0);
    const comp = join(ro.root, "c.json");
    writeJson(comp, { qc: { decision: "Approve", reports: [ro.qcReport], consolidated: ro.qcConsolidated }, acceptance: { gate: "pm-acceptance", decision: "pass", report: ro.acceptanceReport } });
    expect(runCli(["plan", "done", "--plan", PLAN_ID, "--file", comp, "--harness", ro.harness], { cwd: ro.root, env: identityEnv() }).exitCode).toBe(0);
    expect(runCli(closeArgs(ro, ["--reason", "ro done"]), { cwd: ro.root, env: identityEnv() }).exitCode).toBe(0);
    expect((await storedHeader(ro)).status).toBe("completed");
  }, 60_000);

  test("CLI usage checks: missing selector, retired flags, hostile id, uninitialized store, and bad SHA", async () => {
    const f = await activeFixture("mstar-close-cli-checks");
    registerAndBind(f);
    expect(envelope(runCli(["workflow", "close", "--harness", f.harness], { cwd: f.root }))).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const help = runCli(["workflow", "close", "--help"], f.root).stdout;
    expect(help).not.toContain("--ended-at");
    expect(help).not.toContain("--session <");
    for (const [flag, val] of [["--ended-at", "2026-09-12"], ["--session", join(f.harness, "session.json")]] as const) {
      const r = runCli(closeArgs(f, [flag, val]), { cwd: f.root, env: identityEnv() });
      expect(r.exitCode).toBe(2);
      expect(message(r)).toContain(flag);
    }
    const hostile = runCli(["workflow", "close", "--workflow", "../escape", "--harness", f.harness], { cwd: f.root });
    expect(hostile.exitCode).toBe(1);
    expect(envelope(hostile).code).toBe("workflow.invalid-id");
    expect(existsSync(join(f.root, "escape"))).toBe(false);
    const gate = runCli(["plan", "prepare", "--workflow", WORKFLOW_ID, "--plan", PLAN_ID, "--harness", f.harness, "--acceptance-gate", "mandatory"], { cwd: f.root, env: identityEnv() });
    expect(gate.exitCode).toBe(2);
    expect(message(gate)).toContain("--acceptance-gate");
    const prog = join(f.root, "p.json");
    writeJson(prog, { status: "InProgress", summary: "s", evidence_paths: [f.qcReport] });
    expect(runCli(["plan", "progress", "--plan", PLAN_ID, "--file", prog, "--harness", f.harness], { cwd: f.root, env: identityEnv() }).exitCode).toBe(0);
    const badSha = join(f.root, "bad-sha.json");
    writeJson(badSha, { source_sha: "abc123", qc: { decision: "Approve", reports: [f.qcReport], consolidated: f.qcConsolidated }, acceptance: { gate: "pm-acceptance", decision: "pass", report: f.acceptanceReport } });
    const shaRef = runCli(["plan", "done", "--plan", PLAN_ID, "--file", badSha, "--harness", f.harness], { cwd: f.root, env: identityEnv() });
    expect(shaRef.exitCode).toBe(1);
    expect(envelope(shaRef).details).toMatchObject({ field: "source_sha", actual: "abc123" });
    expect(recoveryOf(shaRef)).not.toContain("absolute path");
    const emptyRoot = realpathSync(mkdtempSync(join(tmpdir(), "mstar-close-empty-")));
    roots.push(emptyRoot);
    const uninit = runCli(["workflow", "close", "--workflow", WORKFLOW_ID, "--harness", join(emptyRoot, ".mstar"), "--reason", "x"], { cwd: emptyRoot, env: identityEnv() });
    expect(uninit.exitCode).toBe(1);
    expect(envelope(uninit).code).toBe("store.not-initialized");
    expect(recoveryOf(uninit)).toContain("mstar store init");
    const resumeHelp = runCli(["workflow", "resume", "--help"], f.root).stdout.replace(/\s+/g, " ");
    for (const flag of ["--workflow <value>", "--reason <value>", "--attestation <value>", "--recover", "--adopt", "--operation <value>", "--session-id <value>"]) expect(resumeHelp).toContain(flag);
    const attRef = runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--reason", "r", "--attestation", join(f.root, "a.json"), "--harness", f.harness], { cwd: f.root, env: identityEnv() });
    expect(attRef.exitCode).toBe(2);
    expect(message(attRef)).toContain("--attestation");
  }, 60_000);
});

describe("mstar workflow cleanup — promotion-guarded terminal cleanup", () => {
  test("deletes a completed lifecycle's execution rows and keeps only its own receipt", async () => {
    const fixture = await closedFixture("mstar-discard-completed");
    const before = await inventory(fixture);
    const collaboration = await readCollaborationAuthority(fixture.context);
    expect(before.workflows).toBe(1);

    const discarded = runCli(cleanupArgs(fixture, ["--reason", "post-merge cleanup", "--operation", "discard-1"]), { cwd: fixture.root, env: identityEnv() });
    expect(discarded.exitCode, discarded.stdout).toBe(0);
    expect(jsonOf(discarded)).toMatchObject({ command: "workflow.cleanup", status: "ok", code: "workflow.cleanup.ok" });
    const receipt = dataOf(discarded);
    expect(receipt).toMatchObject({ workflowId: WORKFLOW_ID, deleted: true });
    expect(receipt.receipt as Record<string, unknown>).toMatchObject({
      operationId: "discard-1", replayed: false,
      data: { workflowId: WORKFLOW_ID, status: "completed", discarded: { plans: before.plans, sessions: before.sessions, inputs: before.inputs, receipts: before.operations } },
    });
    expect(await inventory(fixture)).toEqual({ workflows: 0, plans: 0, sessions: 0, inputs: 0, registry: 0, operations: 1 });
    expect(await opIds(fixture)).toEqual(["discard-1"]);
    expect((await readCollaborationAuthority(fixture.context)).storeId).toBe(collaboration.storeId);
    expect(existsSync(join(fixture.harness, "plans", `${PLAN_ID}.md`))).toBe(true);
    expect(gitOut(["rev-parse", "HEAD"], fixture.root)).toBe(fixture.baseSha);

    const replay = runCli(cleanupArgs(fixture, ["--reason", "post-merge cleanup", "--operation", "discard-1"]), { cwd: fixture.root, env: identityEnv() });
    expect(replay.exitCode, replay.stdout).toBe(0);
    expect((dataOf(replay).receipt as Record<string, unknown>).replayed).toBe(true);
    const unknown = runCli(cleanupArgs(fixture, ["--reason", "cleanup", "--operation", "discard-2"]), { cwd: fixture.root, env: identityEnv() });
    expect(unknown.exitCode).toBe(1);
    expect(envelope(unknown)).toMatchObject({ status: "refused", code: "workflow.cleanup-unknown" });

    registerAndBind(fixture);
    driveToDone(fixture);
    expect(runCli(closeArgs(fixture, ["--reason", "second"]), { cwd: fixture.root, env: identityEnv() }).exitCode).toBe(0);
    const second = runCli(cleanupArgs(fixture, ["--reason", "second cleanup", "--operation", "discard-2"]), { cwd: fixture.root, env: identityEnv() });
    expect((dataOf(second).receipt as Record<string, unknown>).data).toMatchObject({ workflowId: WORKFLOW_ID, status: "completed", discarded: { receipts: 1 } });
    expect((await opIds(fixture)).sort()).toEqual(["discard-1", "discard-2"]);
  }, 60_000);

  test("cleanup refuses running/composite/missing-completion and repairs terminal delivery gaps", async () => {
    const running = await activeFixture("mstar-discard-running");
    registerAndBind(running);
    const runRef = runCli(cleanupArgs(running, ["--reason", "early"]), { cwd: running.root, env: identityEnv() });
    expect(envelope(runRef)).toMatchObject({ status: "refused", code: "workflow.cleanup-not-terminal", details: { status: "running", registry_present: true } });

    const f = await closedFixture("mstar-discard-gaps");
    await withDb(f.context, "write", (db) => {
      const now = new Date().toISOString();
      db.prepare("insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) values ((select store_id from store_meta where id = 1), (select authority_epoch from store_meta where id = 1), 'composite-1', 'residual-add', 'fixture-hash', ?, ?, 'fixture', 'fixture-token', 1, '{}', '{}', 'prepared', ?, ?)").run(WORKFLOW_ID, PLAN_ID, now, now);
    });
    const compRef = runCli(cleanupArgs(f, ["--reason", "cleanup"]), { cwd: f.root, env: identityEnv() });
    expect(envelope(compRef)).toMatchObject({ status: "refused", code: "workflow.cleanup-composite-open", details: { prepared_operations: ["composite-1"] } });
    expect(recoveryOf(compRef)).toContain("mstar store composite-abandon");
    await withDb(f.context, "write", (db) => db.prepare("delete from execution_collaboration_intents").run());

    await withDb(f.context, "write", (db) => db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery_kind', 'development', '$.branch.work', 'feature/close', '$.branch.target', 'main') where workflow_id = ?").run(WORKFLOW_ID));
    const auth = await readExecutionAuthority(f.context);
    const staleRef = encodeExecutionSessionRef({ storeId: auth.storeId, epoch: auth.epoch, workflowId: WORKFLOW_ID, role: "coordinator", sessionId: "coord-stale" });
    const payload = join(f.root, "term.json");
    writeJson(payload, { compound: { outcome: "skipped", reason: "repaired" } });
    const refRef = runCli(["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "r", "--session-ref", staleRef, "--file", payload, "--harness", f.harness], { cwd: f.root, env: identityEnv() });
    expect(refRef.exitCode).toBe(2);
    expect(envelope(refRef).code).toBe("command.invalid-input");
    const staleCas = runCli(["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "r", "--expect", String((await storedRow(f)).revision + 1), "--file", payload, "--harness", f.harness], { cwd: f.root, env: identityEnv() });
    expect(envelope(staleCas).code).toBe("execution.header-revision-conflict");
    expect(runCli(["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "r", "--file", payload, "--harness", f.harness], { cwd: f.root, env: identityEnv() }).exitCode).toBe(0);
    expect(runCli(cleanupArgs(f, ["--reason", "done"]), { cwd: f.root, env: identityEnv() }).exitCode).toBe(0);
    expect((await inventory(f)).workflows).toBe(0);

    const help = runCli(["workflow", "cleanup", "--help"], running.root).stdout.replace(/\s+/g, " ");
    for (const flag of ["--workflow <value>", "--reason <value>", "--operation <value>"]) expect(help).toContain(flag);
    const evSchema = dataOf(runCli(["schema", "--command", "workflow.evidence"], running.root)).descriptor as { requirements: Array<{ name?: string; tokenKind?: unknown }> };
    const expReqs = evSchema.requirements.filter((e) => e.name === "expect");
    expect(expReqs.length).toBeGreaterThan(0);
    expect(expReqs.every((e) => e.tokenKind === undefined)).toBe(true);
  }, 60_000);
});

describe("mstar workflow close — rewritten iteration delivery recovery", () => {
  test("a rewritten landed layer recovers through --accept-rewritten, replays, and closes completed", async () => {
    const f = await rewriteIterationFixture("mstar-close-rewrite");
    const snapArgs = ["workflow", "delivery-snapshot", "--workflow", f.workflow, "--head-ref", f.landedRef, "--head-sha", f.landed];
    expect(runCli([...snapArgs, "--accept-rewritten", "--harness", f.harness], { cwd: f.root, env: f.env }).exitCode).toBe(2);
    expect(envelope(runCli([...snapArgs, "--reason", "strict", "--harness", f.harness], { cwd: f.root, env: f.env })).code).toBe("coordination.invalid-transition");
    const opArgs = [...snapArgs, "--accept-rewritten", "--reason", "rewritten", "--operation", "cli-rewrite-1", "--harness", f.harness];
    const rec = runCli(opArgs, { cwd: f.root, env: f.env });
    expect(rec.exitCode, rec.stdout).toBe(0);
    expect(jsonOf(rec)).toMatchObject({ command: "workflow.delivery-snapshot", status: "ok", data: { replayed: false } });
    expect((await storedHeader(f, f.workflow)).delivery).toMatchObject({ head_ref: f.landedRef, head_sha: f.landed, accepted_floor: { head_ref: f.landedRef, head_sha: f.landed } });
    expect(jsonOf(runCli(opArgs, { cwd: f.root, env: f.env }))).toMatchObject({ status: "ok", data: { replayed: true } });
    expect(runCli(["workflow", "close", "--workflow", f.workflow, "--reason", "done", "--harness", f.harness], { cwd: f.root, env: f.env }).exitCode).toBe(0);
    expect((await storedHeader(f, f.workflow)).status).toBe("completed");
    const help = runCli(["workflow", "delivery-snapshot", "--help"], f.root).stdout.replace(/\s+/g, " ");
    expect(help).toContain("--accept-rewritten");
    expect(help).not.toContain("--accept-rewritten <value>");
    expect(help).toContain("delivery.accepted_floor");
    const schema = dataOf(runCli(["schema", "--command", "workflow.delivery-snapshot"], f.root)).descriptor as { input: { properties: { acceptRewritten: { type: string } } } };
    expect(schema.input.properties.acceptRewritten.type).toBe("boolean");
  }, 60_000);
});

describe("mstar workflow status --close-check — the terminal-aware close verdict", () => {
  test("verifies clean, running, unfinished-row, dangling-lease, help, schema, and --plan refusal", async () => {
    const clean = await closedFixture("mstar-close-check-clean");
    const cleanOut = runCli(closeCheckArgs(clean), { cwd: clean.root });
    expect(cleanOut.exitCode, cleanOut.stdout).toBe(0);
    expect(dataOf(cleanOut).closeCheck).toEqual({ ok: true, violations: [] });
    expect(JSON.stringify(jsonOf(cleanOut))).not.toContain("workflowToken");

    await withDb(clean.context, "write", (db) => db.prepare("update execution_plans set state_json = json_set(state_json, '$.status', 'InReview') where workflow_id = ? and plan_id = ?").run(WORKFLOW_ID, PLAN_ID));
    expect((envelope(runCli(closeCheckArgs(clean), { cwd: clean.root })).details?.violations as Array<{ code: string }>).map((v) => v.code)).toContain("PHASE6_PLAN_ROW_NOT_DONE");

    await withDb(clean.context, "write", (db) => {
      const epoch = Number((db.prepare("select authority_epoch from store_meta where id = 1").get() as { authority_epoch: number }).authority_epoch);
      db.prepare("insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)").run(WORKFLOW_ID, epoch, JSON.stringify({ holder: COORDINATOR_ID, claimed_at: "2026-09-01T00:00:00.000Z", plan_id: PLAN_ID, source_branch: "feature/close", target_branch: "main" }));
    });
    const leaseOut = runCli(closeCheckArgs(clean), { cwd: clean.root });
    expect(leaseOut.exitCode).toBe(1);
    expect((envelope(leaseOut).details?.violations as Array<{ code: string }>).map((v) => v.code)).toContain("PHASE6_DANGLING_LEASE");
    expect((jsonOf(leaseOut).next as string[][]).some((argv) => argv.includes("resume") && argv.includes("--recover"))).toBe(true);

    const running = await activeFixture("mstar-close-check-running");
    expect(runCli(["workflow", "status", "--help"], { cwd: running.root }).stdout).toContain("--close-check");
    const combined = runCli(["workflow", "status", "--workflow", WORKFLOW_ID, "--plan", PLAN_ID, "--close-check", "--harness", running.harness], { cwd: running.root });
    expect(combined.exitCode).toBe(2);
    expect(message(combined)).toContain("--close-check");
    registerAndBind(running);
    const runOut = runCli(closeCheckArgs(running), { cwd: running.root });
    expect(runOut.exitCode).toBe(1);
    expect((envelope(runOut).details?.violations as Array<{ code: string }>).map((v) => v.code)).toEqual(expect.arrayContaining(["PHASE6_ROOT_ENTRY_PRESENT", "PHASE6_NOT_TERMINAL"]));
    expect(dataOf(runCli(["workflow", "status", "--workflow", WORKFLOW_ID, "--harness", running.harness], { cwd: running.root }))).not.toHaveProperty("closeCheck");
  }, 60_000);
});
