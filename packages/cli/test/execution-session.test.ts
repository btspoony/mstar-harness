import { afterEach, describe, expect, test } from "bun:test";
import { initializeStore, openStore, readCollaborationAuthority, readDeclaredNodeFloor, serializeExecutionValue, type ExecutionIdentity, type StoreContext } from "@mstar-harness/engine/kernel";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { executeCommand } from "@mstar-harness/commands";
import { receiptStable, runCli as runCliProcess, SRC_ENTRY, writeFixtureRepoId, type RunResult } from "./harness";
import { captureIssue } from "@mstar-harness/engine/application/issue";
import { encodeExecutionSessionRef, evaluatePostMergeCloseFromExecutionAuthority, readExecutionAuthority, type ExecutionPlanView, type ExecutionSessionRef } from "@mstar-harness/engine/workflow";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

const atOrAboveRuntime = `${Number.parseInt((readDeclaredNodeFloor() ?? "0.0.0").split(".")[0]!, 10) + 1}.0.0`;
const CLI_ENTRY = process.env.MSTAR_CLI_ENTRY ?? SRC_ENTRY;
const WORKFLOW_ID = "20260921-execution-session-plan";
const PLAN_ID = WORKFLOW_ID;
const COORDINATOR_ID = "coord-exec-session";
const SUCCESSOR_ID = "coord-exec-session-2";
const WIRE_PREFIX = "exec-session-v1:";

interface Fixture {
  root: string;
  harnessDir: string;
  context: StoreContext;
  planMarkdown: string;
  worktreePath: string;
  sddDir: string;
  evidencePath: string;
}

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const writeText = (p: string, text: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text, "utf8"); };
const writeJson = (p: string, v: unknown) => writeText(p, `${JSON.stringify(v, null, 2)}\n`);
const headOf = (cwd: string) => execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
const coordinatorIdentity = (sessionId = COORDINATOR_ID, workflowId = WORKFLOW_ID): ExecutionIdentity => ({ source: "local", sessionId, workflowId, role: "coordinator" });
const cliEnv = (f: Fixture, id?: ExecutionIdentity): Record<string, string> => ({ MSTAR_HARNESS_DIR: f.harnessDir, ...(id ? { MSTAR_EXECUTION_IDENTITY: serializeExecutionValue(id) } : {}) });
const spawnCli = (args: string[], f: Fixture, env: Record<string, string>) => runCliProcess(args, { cwd: f.root, env });
const runCli = (args: string[], f: Fixture, id?: ExecutionIdentity) => spawnCli(args, f, cliEnv(f, id));
const jsonOf = (r: RunResult) => JSON.parse(r.stdout) as Record<string, unknown>;
const dataOf = (r: RunResult) => jsonOf(r).data as Record<string, unknown>;
const fieldOf = (v: unknown, key: string) => (typeof v === "object" && v !== null ? Object.getOwnPropertyDescriptor(v, key)?.value : undefined);
const strOf = (v: unknown, key: string) => (typeof fieldOf(v, key) === "string" ? (fieldOf(v, key) as string) : undefined);
const objOf = (v: unknown, key: string) => { const m = fieldOf(v, key); return typeof m === "object" && m !== null && !Array.isArray(m) ? (m as Record<string, unknown>) : undefined; };

async function initGitRoot(label: string, withCollab: boolean): Promise<{ root: string; harnessDir: string; context: StoreContext }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `${label}-`)));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  if (withCollab) writeFixtureRepoId(root);
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const context: StoreContext = { harnessDir };
  (await initializeStore(context)).close();
  if (withCollab) await ensureCollaborationAuthority(context);
  return { root, harnessDir, context };
}

async function activeFixture(label: string): Promise<Fixture> {
  const { root, harnessDir, context } = await initGitRoot(label, true);
  const planMarkdown = join(harnessDir, "plans", `${PLAN_ID}.md`);
  const sddDir = join(harnessDir, "sdd", PLAN_ID);
  const worktreePath = join(root, "wt-exec-session");
  const evidencePath = join(sddDir, "evidence.md");
  writeText(planMarkdown, planFrontMatter(PLAN_ID, "# Execution session transport plan\n"));
  writeText(evidencePath, "# evidence\n");
  execFileSync("git", ["worktree", "add", "-q", "-b", "feature/exec-session", worktreePath], { cwd: root });
  return { root, harnessDir, context, planMarkdown, worktreePath, sddDir, evidencePath };
}

async function activeDeliveryFixture(label: string) {
  const f = await activeFixture(label);
  const baseSha = headOf(f.root);
  writeText(join(f.worktreePath, "slice.txt"), "slice\n");
  execFileSync("git", ["add", "slice.txt"], { cwd: f.worktreePath });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "feat: slice"], { cwd: f.worktreePath });
  const sourceSha = headOf(f.worktreePath);
  const qcReport = join(f.sddDir, "review", "qc1.md");
  const qcConsolidated = join(f.sddDir, "review", "qc.md");
  const acceptanceReport = join(f.sddDir, "acceptance.md");
  writeText(qcReport, "# QC 1\ndecision: Approve\n");
  writeText(qcConsolidated, "# QC consolidated\ndecision: Approve\n");
  writeText(acceptanceReport, "# PM acceptance\nverdict: pass\n");
  return { ...f, baseSha, sourceSha, qcReport, qcConsolidated, acceptanceReport };
}

async function legacyFixture(label: string): Promise<Fixture> {
  const { root, harnessDir, context } = await initGitRoot(label, false);
  const planMarkdown = join(harnessDir, "plans", `${PLAN_ID}.md`);
  const sddDir = join(harnessDir, "sdd", PLAN_ID);
  const worktreePath = join(root, "wt-exec-session");
  const evidencePath = join(sddDir, "evidence.md");
  writeText(planMarkdown, planFrontMatter(PLAN_ID, "# Execution session transport plan\n"));
  writeText(evidencePath, "# evidence\n");
  writeJson(join(harnessDir, "status.json"), { version: 2, updated_at: "2026-09-21", workflows: [] });
  mkdirSync(worktreePath, { recursive: true });
  return { root, harnessDir, context, planMarkdown, worktreePath, sddDir, evidencePath };
}

const registerArgs = (f: Fixture, op: string, extra: string[] = []) => [
  "plan", "run", "--plan-file", `${f.harnessDir}/plans/${PLAN_ID}.md`, "--delivery-kind", "development",
  "--branch-work", "feature/exec-session", "--branch-target", "main", "--operation", op, "--harness", f.harnessDir, ...extra,
];

function registerThroughAuthority(f: Fixture, id: ExecutionIdentity, planFile = `plans/${PLAN_ID}.md`): void {
  const r = runCli(["plan", "run", "--plan-file", planFile.startsWith("/") ? planFile : `${f.harnessDir}/${planFile}`, "--delivery-kind", "development", "--branch-work", "feature/exec-session", "--branch-target", "main", "--operation", "register-1", "--harness", f.harnessDir], f, id);
  expect(r.exitCode, r.stdout).toBe(0);
  expect(dataOf(r).workflowId).toBe(WORKFLOW_ID);
}

function activeBind(f: Fixture, id: ExecutionIdentity, op: string): { ref: ExecutionSessionRef; wire: string } {
  const r = runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--operation", op, "--harness", f.harnessDir], f, id);
  expect(r.exitCode, r.stdout).toBe(0);
  const ref = (objOf(dataOf(r), "steps")?.bind as { data?: ExecutionSessionRef } | undefined)?.data!;
  const wire = encodeExecutionSessionRef(ref);
  expect(wire.startsWith(WIRE_PREFIX)).toBe(true);
  return { ref, wire };
}

const prepareConfig = (f: Fixture, worktreePath = f.worktreePath, workingBranch = "feature/exec-session") => ["--worktree-path", worktreePath, "--working-branch", workingBranch, "--findings-cleanup", "allow-residual"];
const attestationFor = (priorSessionId: string) => ({
  version: 1, attestedAt: "2026-09-22T00:00:00.000Z",
  operator: { actor: "cli-test-operator", authorizationRef: "exec-session-test" },
  consumers: [{ entryId: "mstar-cli", kind: "coordinator", entrypoint: "packages/cli/src/index.ts", runtime: "node", runtimeVersion: atOrAboveRuntime, version: "0.0.0-synthetic", current: true, disposition: "reloaded" }],
  stoppedSessions: [{ sessionId: priorSessionId, host: "omp", state: "stopped" }],
});

async function boundFixture(label: string) {
  const f = await activeFixture(label);
  const id = coordinatorIdentity();
  registerThroughAuthority(f, id);
  const coord = activeBind(f, id, "bind-coordinator");
  return { f, id, coord };
}

async function prepareRow(f: Fixture) {
  const id = coordinatorIdentity();
  registerThroughAuthority(f, id);
  const coord = activeBind(f, id, "bind-coordinator");
  const p = runCli(["plan", "prepare", "--plan", PLAN_ID, ...prepareConfig(f), "--operation", "prepare-1", "--harness", f.harnessDir], f, id);
  expect(p.exitCode, p.stdout).toBe(0);
  return { coord: coord.ref, wire: coord.wire };
}

async function workflowStateOf(f: Fixture) {
  const s = await readExecutionAuthority(f.context, { workflowId: WORKFLOW_ID });
  if (!("workflows" in s.data)) throw new Error("no workflow view");
  return s.data.workflows.find((e) => e.state.id === WORKFLOW_ID)!;
}

async function storedRowStatus(f: Fixture) {
  const r = await readExecutionAuthority(f.context, { workflowId: WORKFLOW_ID, planId: PLAN_ID });
  return "plan" in r.data ? fieldOf(r.data.plan, "status") : undefined;
}

async function tokensOf(f: Fixture) {
  const r = await readExecutionAuthority(f.context);
  if (!("workflows" in r.data)) throw new Error("no register view");
  const wf = r.data.workflows.find((e) => e.state.id === WORKFLOW_ID)!;
  return { root: r.token, workflow: wf.workflowToken, plan: (await readExecutionAuthority(f.context, { workflowId: WORKFLOW_ID, planId: PLAN_ID })).token };
}

async function plantHeldLease(f: Fixture, holder: string): Promise<void> {
  const h = await openStore(f.context, "write");
  try {
    const epoch = Number(fieldOf(h.db.prepare("select authority_epoch from store_meta where id = 1").get(), "authority_epoch"));
    h.db.prepare("insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)").run(
      WORKFLOW_ID, epoch, JSON.stringify({ holder, claimed_at: "2026-09-01T00:00:00.000Z", plan_id: PLAN_ID, source_branch: "feature/exec-session", target_branch: "main" }),
    );
  } finally { h.close(); }
}

const phase6Codes = async (f: Fixture) => (await evaluatePostMergeCloseFromExecutionAuthority(f.context, WORKFLOW_ID)).violations.map((v) => v.code);

describe("mstar session run — documented invocation and inherited identity", () => {
  test("propagates exit code, signal, missing-binary 127, inherited CLI call, and refuses plan selector", async () => {
    const { f, id } = await boundFixture("mstar-session-run");
    const child = runCli(["session", "run", "--workflow", WORKFLOW_ID, "--harness", f.harnessDir, "--", process.execPath, "-e", "console.log(process.env.MSTAR_EXECUTION_IDENTITY);process.exit(3);"], f, id);
    expect(child.exitCode).toBe(3);
    expect(JSON.parse(strOf(objOf(jsonOf(child), "details"), "stdout")!)).toMatchObject({ source: "local", role: "coordinator", workflowId: WORKFLOW_ID, sessionId: COORDINATOR_ID });
    expect(objOf(objOf(jsonOf(child), "details"), "binding")).toMatchObject({ verified: true, coordinator: { sessionId: COORDINATOR_ID, workflowId: WORKFLOW_ID, role: "coordinator" } });

    const missing = runCli(["session", "run", "--workflow", WORKFLOW_ID, "--harness", f.harnessDir, "--", "mstar-binary-that-does-not-exist"], f, id);
    expect(missing.exitCode).toBe(127);
    expect(jsonOf(missing)).toMatchObject({ command: "session.run", status: "error", code: "session.child-exit", details: { exitCode: 127, signal: null } });

    const killed = runCli(["session", "run", "--workflow", WORKFLOW_ID, "--harness", f.harnessDir, "--", "sh", "-c", "kill -TERM $$"], f, id);
    expect(killed.exitCode).toBe(143);
    expect(strOf(objOf(jsonOf(killed), "details"), "signal")).toBe("SIGTERM");

    for (const bad of [["--role", "plan-pm", "--plan", PLAN_ID], ["--role", "coordinator", "--plan", PLAN_ID]] as const) {
      const r = runCli(["session", "run", "--workflow", WORKFLOW_ID, ...bad, "--", "true"], f, id);
      expect(r.exitCode).toBe(2);
      expect(jsonOf(r).code).toBe("command.invalid-input");
    }

    const inherited = runCli(["session", "run", "--workflow", WORKFLOW_ID, "--harness", f.harnessDir, "--", process.execPath, "run", CLI_ENTRY, "plan", "status", "--workflow", WORKFLOW_ID, "--plan", PLAN_ID, "--harness", f.harnessDir], f, id);
    expect(inherited.exitCode, inherited.stdout).toBe(0);
    expect(JSON.parse(String(dataOf(inherited).stdout).trim())).toMatchObject({ command: "plan.status", status: "ok" });
  }, 60_000);

  test("binds, resumes, mutates, and replays identically in a temporary DB", async () => {
    const f = await activeFixture("mstar-session-chain");
    const { wire } = await prepareRow(f);
    const id = coordinatorIdentity();
    expect(runCli(["plan", "status", "--workflow", WORKFLOW_ID, "--plan", PLAN_ID, "--harness", f.harnessDir], f, id).exitCode).toBe(0);
    const resumed = runCli(["workflow", "resume", "--resume-ref", wire], f, id);
    expect(resumed.exitCode, resumed.stdout).toBe(0);
    expect(dataOf(resumed).replayed).toBe(true);
    const startPath = join(f.root, "start.json");
    writeJson(startPath, { status: "InProgress", summary: "started", evidence_paths: [f.evidencePath] });
    expect(runCli(["plan", "progress", "--session-ref", wire, "--plan", PLAN_ID, "--file", startPath, "--operation", "p-start", "--harness", f.harnessDir], f, id).exitCode).toBe(0);
    const progPath = join(f.root, "prog.json");
    writeJson(progPath, { status: "InReview", summary: "review", evidence_paths: [f.evidencePath] });
    const args = ["plan", "progress", "--session-ref", wire, "--plan", PLAN_ID, "--file", progPath, "--operation", "p-1", "--harness", f.harnessDir];
    const first = runCli(args, f, id);
    expect(first.exitCode, first.stdout).toBe(0);
    const retry = runCli(args, f, id);
    expect(retry.exitCode, retry.stdout).toBe(0);
    expect(dataOf(retry).replayed).toBe(true);
    expect(receiptStable(dataOf(retry))).toEqual(receiptStable(dataOf(first)));
    expect(await storedRowStatus(f)).toBe("InReview");
  }, 60_000);

  test("identity precedence, malformed transport, missing identity, and ambient fallback", async () => {
    const f = await activeFixture("mstar-minted-precedence");
    const foreign = coordinatorIdentity("minted-foreign", "wf-elsewhere");
    expect(jsonOf(spawnCli(registerArgs(f, "reg-scope"), f, { ...cliEnv(f), MSTAR_EXECUTION_IDENTITY: serializeExecutionValue(foreign) })).code).toBe("execution.scope-mismatch");
    for (const bad of ["not-json", "[]", serializeExecutionValue(coordinatorIdentity(""))]) {
      const r = spawnCli(registerArgs(f, "reg-bad"), f, { ...cliEnv(f), MSTAR_EXECUTION_IDENTITY: bad, MSTAR_HOST_SESSION_ID: "ambient-nope" });
      expect(r.exitCode).toBe(2);
      expect(jsonOf(r).code).toBe("command.invalid-input");
    }
    const absent = spawnCli(registerArgs(f, "reg-absent"), f, cliEnv(f));
    expect(absent.exitCode).toBe(2);
    expect(String(jsonOf(absent).message)).toContain("plan run requires an acquired coordinator identity");

    const minted = coordinatorIdentity("minted-loses");
    expect(spawnCli(registerArgs(f, "reg-flag-wins", ["--session-id", "explicit-wins"]), f, { ...cliEnv(f), MSTAR_EXECUTION_IDENTITY: serializeExecutionValue(minted) }).exitCode).toBe(0);
    expect(runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--operation", "bind-flag", "--harness", f.harnessDir, "--session-id", "explicit-wins"], f).exitCode).toBe(0);
    expect(spawnCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--operation", "bind-lose", "--harness", f.harnessDir], f, cliEnv(f, minted)).exitCode).toBe(1);

    const amb = await activeFixture("mstar-minted-ambient");
    expect(spawnCli(registerArgs(amb, "reg-amb"), amb, { ...cliEnv(amb), MSTAR_HOST_SESSION_ID: "ambient-host" }).exitCode).toBe(0);
    expect(runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--operation", "bind-none", "--harness", amb.harnessDir], amb).exitCode).toBe(2);
  }, 60_000);
});

describe("mstar plan — transport disjointness and copied reference refusal", () => {
  test("refuses mixed pre-activation flags, numeric --expect, and copied/unheld session refs", async () => {
    const f = await activeFixture("mstar-session-mixed");
    const { wire, coord } = await prepareRow(f);
    const id = coordinatorIdentity();
    const mixed = runCli(["plan", "progress", "--session", join(f.sddDir, "session.json"), "--session-ref", `${WIRE_PREFIX}AAAA`, "--operation", "m", "--file", f.evidencePath], f, id);
    expect(jsonOf(mixed).code).toBe("command.invalid-input");
    const numeric = runCli(["plan", "progress", "--session-ref", `${WIRE_PREFIX}AAAA`, "--plan", PLAN_ID, "--expect", "3", "--operation", "n", "--file", f.evidencePath], f, id);
    expect(jsonOf(numeric).code).toBe("command.invalid-input");
    expect(runCli(["workflow", "resume", "--resume-ref", `${WIRE_PREFIX}AAAA`, "--resume", "/tmp/x.json"], f, id).exitCode).toBe(2);
    expect(runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--session-id", "unrelated", "--operation", "u", "--harness", f.harnessDir], f, id).exitCode).toBe(1);

    const progPath = join(f.root, "copied.json");
    writeJson(progPath, { status: "InReview", summary: "copied", evidence_paths: [f.evidencePath] });
    const before = (await tokensOf(f)).plan;
    expect(runCli(["plan", "progress", "--session-ref", wire, "--plan", PLAN_ID, "--file", progPath, "--operation", "c", "--harness", f.harnessDir], f, coordinatorIdentity("other")).exitCode).toBe(1);
    const unheld = encodeExecutionSessionRef({ ...coord, sessionId: "unheld" });
    expect(runCli(["workflow", "resume", "--resume-ref", unheld, "--harness", f.harnessDir], f, coordinatorIdentity("unheld")).exitCode).toBe(1);
    expect((await tokensOf(f)).plan).toBe(before);
  }, 60_000);
});

describe("mstar workflow resume --recover — coordinator replacement and terminal lease release", () => {
  test("replaces stopped coordinator, refuses missing prior-session/--plan, and clears held lease on stopped and adopted lifecycles", async () => {
    const f = await activeFixture("mstar-session-recover");
    const id = coordinatorIdentity();
    registerThroughAuthority(f, id);
    activeBind(f, id, "bind-coord");
    const att = join(f.root, "att.json");
    writeJson(att, attestationFor(COORDINATOR_ID));
    const succ = coordinatorIdentity(SUCCESSOR_ID);
    const rec = runCli(["workflow", "resume", "--recover", "--workflow", WORKFLOW_ID, "--prior-session", COORDINATOR_ID, "--reason", "stopped", "--attestation", att, "--operation", "rec-1", "--harness", f.harnessDir], f, succ);
    expect(rec.exitCode, rec.stdout).toBe(0);
    expect((await workflowStateOf(f)).coordinator?.sessionId).toBe(SUCCESSOR_ID);
    expect(runCli(["workflow", "resume", "--recover", "--workflow", WORKFLOW_ID, "--reason", "guess", "--attestation", att, "--operation", "rec-2", "--harness", f.harnessDir], f, succ).exitCode).toBe(2);
    expect(runCli(["workflow", "resume", "--recover", "--workflow", WORKFLOW_ID, "--plan", PLAN_ID, "--prior-session", SUCCESSOR_ID, "--reason", "bad", "--attestation", att, "--operation", "rec-p", "--harness", f.harnessDir], f, succ).exitCode).toBe(2);

    for (const adopt of [false, true]) {
      const lf = await activeFixture(`mstar-lease-${adopt}`);
      registerThroughAuthority(lf, id);
      activeBind(lf, id, "bind-lease");
      expect(runCli(["workflow", "close", "--workflow", WORKFLOW_ID, "--outcome", "stopped", "--reason", "stop", "--operation", "stop-op", "--harness", lf.harnessDir], lf, id).exitCode).toBe(0);
      const lAtt = join(lf.root, "l-att.json");
      writeJson(lAtt, attestationFor(COORDINATOR_ID));
      if (adopt) expect(runCli(["workflow", "resume", "--adopt", "--workflow", WORKFLOW_ID, "--reason", "adopt", "--attestation", lAtt, "--operation", "adopt-op", "--harness", lf.harnessDir], lf, succ).exitCode).toBe(0);
      await plantHeldLease(lf, COORDINATOR_ID);
      expect(await phase6Codes(lf)).toContain("PHASE6_DANGLING_LEASE");
      const rel = runCli(["workflow", "resume", "--recover", "--workflow", WORKFLOW_ID, "--prior-session", COORDINATOR_ID, "--reason", "release", "--attestation", lAtt, "--operation", "rel-op", "--harness", lf.harnessDir], lf, succ);
      expect(rel.exitCode, rel.stdout).toBe(0);
      const h = await openStore(lf.context, "read");
      try {
        expect(JSON.parse(strOf(h.db.prepare("select lease_json from execution_integration_leases where workflow_id = ?").get(WORKFLOW_ID), "lease_json")!)).toMatchObject({ status: "released", prior_holder: COORDINATOR_ID, released_by: SUCCESSOR_ID });
      } finally { h.close(); }
      expect(await phase6Codes(lf)).not.toContain("PHASE6_DANGLING_LEASE");
    }
  }, 60_000);
});

describe("mstar status validate and plan run document paths", () => {
  test("publishes redacted active state without tokens, refuses unreadable store, and hides adopter ids", async () => {
    const active = await activeFixture("mstar-status-redaction");
    const id = coordinatorIdentity("session-status-redaction");
    registerThroughAuthority(active, id);
    expect(runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--operation", "bind-red", "--harness", active.harnessDir], active, id).exitCode).toBe(0);
    const val = runCli(["status", "validate"], active);
    expect(val.exitCode, val.stdout).toBe(0);
    expect(val.stdout).not.toMatch(/"(?:token|workflowToken|planTokens)"/);
    expect(val.stdout).not.toContain(id.sessionId);
    expect((dataOf(val).authority as { workflows: Array<{ coordinator: unknown }> }).workflows[0]?.coordinator).toMatchObject({ role: "coordinator", sessionId: "[redacted]" });

    const h = await openStore(active.context, "write");
    try {
      h.db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)").run(
        "wf-adopted-legacy", JSON.stringify({ id: "wf-adopted-legacy", schema_version: 1, type: "plan", status: "stopped", started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z", lifecycle_adopted_at: "2026-10-02T00:00:00.000Z", adopt_reason: "legacy closeout", adoption_actor_session_id: "session-adopter-live", adoption_operation_id: "op-adopt-1" }), "2026-10-01T00:00:00.000Z", "2026-10-01T01:00:00.000Z",
      );
    } finally { h.close(); }
    const adoptedOut = jsonOf(runCli(["status", "validate"], active));
    expect(adoptedOut.data).not.toHaveProperty("terminalAdoptions");
    expect(Object.keys(((adoptedOut.data as { authority: { terminalAdoptions: Array<Record<string, unknown>> } }).authority.terminalAdoptions)[0]!).sort()).toEqual(["id", "revision", "status"]);
    expect(JSON.stringify(adoptedOut)).not.toContain("session-adopter-live");

    const broken = await legacyFixture("mstar-status-broken");
    rmSync(join(broken.harnessDir, "store.db"));
    mkdirSync(join(broken.harnessDir, "store.db"));
    const bRes = runCli(["status", "validate"], broken);
    expect(bRes.exitCode).toBe(1);
    expect(jsonOf(bRes)).toMatchObject({ status: "refused", code: "store.corrupt", details: { state: "unreadable" } });
    const rec = (jsonOf(bRes).details as { selfCheck: { recovery: string } }).selfCheck.recovery;
    expect(rec).toContain("mstar store init --harness <new-clone-root>/.mstar");
    expect(rec).not.toContain("--harness <root>");
  }, 60_000);

  test("plan.run accepts relative, absolute, and configured plan_dir paths, and refuses retired --expect", async () => {
    for (const [label, configured] of [["rel", false], ["abs", true], ["cfg", true]] as const) {
      const f = await activeFixture(`mstar-reg-path-${label}`);
      let planFile = label === "rel" ? `plans/${PLAN_ID}.md` : f.planMarkdown;
      if (label === "cfg") {
        writeText(join(f.harnessDir, ".mstarc"), "[config]\nplan_dir=custom-plans\n");
        planFile = join(f.harnessDir, "custom-plans", `${PLAN_ID}.md`);
        writeText(planFile, planFrontMatter(PLAN_ID, "# Custom\n"));
        f.planMarkdown = planFile;
      }
      const id = coordinatorIdentity();
      registerThroughAuthority(f, id, planFile);
      const pv = await readExecutionAuthority(f.context, { workflowId: WORKFLOW_ID, planId: PLAN_ID });
      expect("plan" in pv.data && pv.data.plan.file).toBe(f.planMarkdown);
      const coord = activeBind(f, id, "bind-p");
      expect(runCli(["plan", "prepare", "--session-ref", coord.wire, "--plan", PLAN_ID, ...prepareConfig(f), "--expect", pv.token, "--operation", "prep-p", "--harness", f.harnessDir], f, id).exitCode).toBe(0);
    }
    const leg = await legacyFixture("mstar-legacy-expect");
    const legBefore = readFileSync(join(leg.harnessDir, "store.db"));
    expect(runCli(["plan", "run", "--plan-file", `${leg.harnessDir}/plans/${PLAN_ID}.md`, "--delivery-kind", "development", "--branch-work", "feature/x", "--branch-target", "main", "--expect", "retired", "--operation", "l", "--harness", leg.harnessDir], leg, coordinatorIdentity(COORDINATOR_ID, PLAN_ID)).exitCode).toBe(2);
    expect(readFileSync(join(leg.harnessDir, "store.db")).equals(legBefore)).toBe(true);
  }, 60_000);
});

describe("mstar plan — direct coordinator delivery tail, refusals, and removed transfer verbs", () => {
  test("drives prepare -> progress -> done -> evidence -> close, and checks refusals and removed verbs", async () => {
    const f = await activeDeliveryFixture("mstar-direct-delivery");
    const id = coordinatorIdentity();
    registerThroughAuthority(f, id);
    const coord = activeBind(f, id, "bind-d");
    const before = await readExecutionAuthority(f.context);
    for (const verb of ["handoff", "accept", "return", "integration-start", "integration-accept", "reconcile", "release", "repair-delivery-source"] as const) {
      const r = runCli(["plan", verb, "--session-ref", coord.wire, "--plan", PLAN_ID, "--harness", f.harnessDir], f, id);
      expect(r.exitCode).toBe(2);
      expect(jsonOf(r)).toMatchObject({ status: "usage", code: "command.invalid-input" });
    }
    expect(await readExecutionAuthority(f.context)).toEqual(before);

    const direct = await executeCommand("plan.done", { plan: PLAN_ID, harness: f.harnessDir, file: join(f.root, "absent.json") }, {
      cwd: f.root, controlRoot: null, versions: { engine: null, cli: "direct", plugin: null, host: null, platform: "test" }, signal: new AbortController().signal,
      effects: { async readInput() { return ""; }, async spawn() { throw new Error("unused"); }, async startDashboard() { throw new Error("unused"); }, async startView() { throw new Error("unused"); }, async openBrowser() { throw new Error("unused"); } },
    });
    expect(direct).toMatchObject({ exitCode: 2, code: "command.invalid-input" });

    expect(runCli(["plan", "prepare", "--session-ref", coord.wire, "--plan", PLAN_ID, ...prepareConfig(f), "--operation", "prep-d", "--harness", f.harnessDir], f, id).exitCode).toBe(0);
    for (const status of ["InProgress", "InReview"]) {
      const p = join(f.root, `p-${status}.json`);
      writeJson(p, { status, summary: status, evidence_paths: [f.acceptanceReport] });
      expect(runCli(["plan", "progress", "--plan", PLAN_ID, "--file", p, "--harness", f.harnessDir], f, id).exitCode).toBe(0);
    }
    const ev = join(f.root, "done.json");
    writeJson(ev, { source_sha: f.sourceSha, review_base: f.baseSha, review_head: f.sourceSha, qc: { decision: "Approve", reports: [f.qcReport], consolidated: f.qcConsolidated }, acceptance: { gate: "pm-acceptance", decision: "pass", report: f.acceptanceReport } });
    expect(runCli(["plan", "done", "--plan", PLAN_ID, "--file", ev, "--delivery-base-sha", f.baseSha, "--harness", f.harnessDir], f, id).exitCode).toBe(2);
    expect(runCli(["plan", "done", "--plan", PLAN_ID, "--file", ev, "--delivery-base-sha", f.baseSha, "--delivery-result-sha", f.sourceSha, "--delivery-layer-ref", "iteration-stack/x/s1", "--harness", f.harnessDir], f, id).exitCode).toBe(1);
    expect(runCli(["plan", "done", "--plan", PLAN_ID, "--file", ev, "--harness", f.harnessDir], f, id).exitCode).toBe(0);
    const del = join(f.root, "del.json");
    writeJson(del, { compound: { outcome: "skipped", reason: "fixture" } });
    expect(runCli(["workflow", "evidence", "--workflow", WORKFLOW_ID, "--file", del, "--harness", f.harnessDir], f, id).exitCode).toBe(0);
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "merge", "feature/exec-session"], { cwd: f.root });
    expect(runCli(["workflow", "close", "--workflow", WORKFLOW_ID, "--reason", "done", "--harness", f.harnessDir], f, id).exitCode).toBe(0);
    expect(await phase6Codes(f)).toEqual([]);
  }, 60_000);

  test("scope-mismatch advertises workflow config and absent scope soft-lands with plan.scope-advisory", async () => {
    const f = await activeDeliveryFixture("mstar-completion-scope");
    const id = coordinatorIdentity();
    registerThroughAuthority(f, id);
    activeBind(f, id, "bind-s");
    const start = join(f.root, "start.json");
    writeJson(start, { status: "InProgress", summary: "s", evidence_paths: [f.acceptanceReport] });
    expect(runCli(["plan", "progress", "--plan", PLAN_ID, "--file", start, "--harness", f.harnessDir], f, id).exitCode).toBe(0);
    const ev = join(f.root, "ev.json");
    writeJson(ev, { source_sha: f.sourceSha, review_base: f.baseSha, review_head: f.sourceSha, qc: { decision: "Approve", reports: [f.qcReport], consolidated: f.qcConsolidated }, acceptance: { gate: "pm-acceptance", decision: "pass", report: f.acceptanceReport } });
    const soft = runCli(["plan", "done", "--plan", PLAN_ID, "--file", ev, "--harness", f.harnessDir], f, id);
    expect(soft.exitCode, soft.stdout).toBe(0);
    const warnings = (objOf(objOf(jsonOf(soft), "data"), "recovery")?.warnings ?? []) as Array<{ code?: string }>;
    expect(warnings.some((w) => w.code === "plan.scope-advisory")).toBe(true);

    const mm = await activeDeliveryFixture("mstar-completion-mismatch");
    registerThroughAuthority(mm, id);
    activeBind(mm, id, "bind-mm");
    const wt = join(mm.root, "wt-bad");
    execFileSync("git", ["worktree", "add", "-q", "-b", "feature/bad", wt], { cwd: mm.root });
    expect(runCli(["plan", "prepare", "--plan", PLAN_ID, ...prepareConfig(mm, wt, "feature/bad"), "--operation", "p-mm", "--harness", mm.harnessDir], mm, id).exitCode).toBe(0);
    const st = join(mm.root, "st.json");
    writeJson(st, { status: "InProgress", summary: "s", evidence_paths: [mm.acceptanceReport] });
    expect(runCli(["plan", "progress", "--plan", PLAN_ID, "--file", st, "--harness", mm.harnessDir], mm, id).exitCode).toBe(0);
    const mEv = join(mm.root, "ev.json");
    writeJson(mEv, { source_sha: mm.sourceSha, review_base: mm.baseSha, review_head: mm.sourceSha, qc: { decision: "Approve", reports: [mm.qcReport], consolidated: mm.qcConsolidated }, acceptance: { gate: "pm-acceptance", decision: "pass", report: mm.acceptanceReport } });
    const refused = jsonOf(runCli(["plan", "done", "--plan", PLAN_ID, "--file", mEv, "--harness", mm.harnessDir], mm, id));
    expect(refused).toMatchObject({ code: "coordination.scope-mismatch", details: { expected: "feature/exec-session", actual: "feature/bad" } });
    expect((refused.next as string[][])[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "config"]);
  }, 60_000);
});

const CONT_WF = "wf-exec-session-continuation";
const CONT_A = "20260924-continuation-plan-a";
const CONT_B = "20260924-continuation-plan-b";
const CONT_COMPASS = `iterations/${CONT_WF}/delivery-compass.md`;

describe("mstar plan — ONE session drives two plans of one workflow (issue #400 acceptance #5)", () => {
  test("the same session id prepares, progresses and completes plan A, then plan B, with no session/role gate", async () => {
    const { root, harnessDir, context } = await initGitRoot("mstar-multi-plan-continuation", true);
    const rootCommit = headOf(root);
    writeText(join(harnessDir, CONT_COMPASS), `---\niteration_id: ${CONT_WF}\nstart_date: 2026-09-24\nstatus: active\niteration_base_branch: main\ntarget_branch: main\npr_merge_policy: reviewed-auto\nplans:\n  - ${CONT_A}\n  - ${CONT_B}\n---\n## PR stack\n\n| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |\n|---|---|---|---|---|---|---|\n`);
    const integration = join(root, "wt-integration");
    execFileSync("git", ["worktree", "add", "-q", "--detach", integration, "main"], { cwd: root });
    const plans = [CONT_A, CONT_B].map((planId, idx) => {
      writeText(join(harnessDir, "plans", `${planId}.md`), planFrontMatter(planId, `# Plan ${idx + 1}\n`));
      const wt = join(root, `wt-${planId}`);
      const branch = `feature/${planId}`;
      execFileSync("git", ["worktree", "add", "-q", "-b", branch, wt], { cwd: root });
      writeText(join(wt, `slice-${idx + 1}.txt`), `slice ${idx + 1}\n`);
      execFileSync("git", ["add", "."], { cwd: wt });
      execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", `feat: ${idx + 1}`], { cwd: wt });
      const sdd = join(harnessDir, "sdd", planId);
      const acceptanceReport = join(sdd, "acceptance.md");
      const qcReport = join(sdd, "review", "qc1.md");
      const qcConsolidated = join(sdd, "review", "qc.md");
      writeText(acceptanceReport, "# PM\nverdict: pass\n");
      writeText(qcReport, "# QC\ndecision: Approve\n");
      writeText(qcConsolidated, "# QC\ndecision: Approve\n");
      return { id: planId, wt, branch, acceptanceReport, qcReport, qcConsolidated, sourceSha: headOf(wt), deliveryRef: `iteration-stack/${CONT_WF}/s${idx + 1}` };
    });
    const f: Fixture = { root, harnessDir, context, planMarkdown: "", worktreePath: plans[0]!.wt, sddDir: "", evidencePath: "" };
    const sArg = ["--session-id", COORDINATOR_ID];
    const hArg = ["--harness", harnessDir];
    const wArg = ["--workflow", CONT_WF];
    const step = (args: string[]) => { const r = runCli(args, f); expect(r.exitCode, `${args.join(" ")}: ${r.stdout}${r.stderr}`).toBe(0); return r; };

    step(["iteration", "run", "--compass", CONT_COMPASS, "--branch-base", "main", "--branch-target-iteration", "main", "--operation", "reg-cont", ...hArg]);
    const bound = step(["workflow", "resume", "--workflow", CONT_WF, "--operation", "bind-cont", ...sArg, ...hArg]);
    expect((objOf(objOf(dataOf(bound), "steps"), "bind")?.data as ExecutionSessionRef | undefined)?.sessionId).toBe(COORDINATOR_ID);
    step(["worktree", "register", "--workflow", CONT_WF, "--operation", "iw-cont", "--path", integration, "--delivery", "--reason", "cont", ...sArg, ...hArg]);

    let mergeBase = headOf(integration);
    for (const [idx, plan] of plans.entries()) {
      step(["plan", "prepare", "--plan", plan.id, "--worktree-path", plan.wt, "--working-branch", plan.branch, "--findings-cleanup", "allow-residual", "--operation", `prep-${plan.id}`, ...sArg, ...wArg, ...hArg]);
      for (const status of ["InProgress", "InReview"] as const) {
        const p = join(root, `prog-${plan.id}-${status}.json`);
        writeJson(p, { status, summary: status, evidence_paths: [plan.acceptanceReport] });
        step(["plan", "progress", "--plan", plan.id, "--file", p, ...sArg, ...wArg, ...hArg]);
      }
      execFileSync("git", ["-C", integration, "-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", plan.sourceSha, "-m", `Merge ${plan.id}`], { stdio: "ignore" });
      const mergeResult = headOf(integration);
      execFileSync("git", ["-C", root, "update-ref", `refs/heads/${plan.deliveryRef}`, mergeResult]);
      const ev = join(root, `comp-${plan.id}.json`);
      writeJson(ev, { source_sha: plan.sourceSha, review_base: rootCommit, review_head: plan.sourceSha, qc: { decision: "Approve", reports: [plan.qcReport], consolidated: plan.qcConsolidated }, acceptance: { gate: "pm-acceptance", decision: "pass", report: plan.acceptanceReport } });
      step(["plan", "done", "--plan", plan.id, "--file", ev, "--delivery-base-sha", mergeBase, "--delivery-result-sha", mergeResult, "--delivery-layer-ref", plan.deliveryRef, ...sArg, ...wArg, ...hArg]);
      appendFileSync(join(harnessDir, CONT_COMPASS), `| s${idx + 1} | ${plan.id} | \u2014 | ${plan.branch} | ${mergeBase} -> ${mergeResult} | landed | merged |\n`, "utf8");
      const row = (await readExecutionAuthority(context, { workflowId: CONT_WF, planId: plan.id })).data as ExecutionPlanView;
      expect(row.plan.status).toBe("Done");
      expect(row.coordination?.completion?.completed_by).toBe(COORDINATOR_ID);
      expect(row.coordination?.completion?.delivery).toEqual({ base_sha: mergeBase, result_sha: mergeResult, layer_ref: plan.deliveryRef });
      mergeBase = mergeResult;
    }
    const h = await openStore(context, "read");
    try {
      expect(h.db.prepare("select role, session_id, state from execution_sessions where workflow_id = ?").all(CONT_WF)).toEqual([{ role: "coordinator", session_id: COORDINATOR_ID, state: "active" }]);
    } finally { h.close(); }
  }, 120_000);
});

describe("mstar milestone assign — no execution identity required", () => {
  test("assign succeeds with no identity, replays its receipt, and refuses a non-PM actor", async () => {
    const f = await activeFixture("mstar-milestone-seat");
    const { issueId } = await captureIssue(f.context, {
      title: "CLI issue", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
      sourceIdentity: "CLI issue", rootCauseKey: "CLI issue", acceptanceKey: "CLI issue", occurrenceKey: "CLI issue",
      sourceKind: "test", location: "execution-session.test.ts", observedBehavior: "CLI issue", evidence: ["fixture"], discoveredAt: "2026-09-21T00:00:00.000Z",
    }, { actor: "pm", operationId: "capture-ms-cli" });
    const added = runCli(["milestone", "add", "--name", "CLI ms", "--ordinal", "0", "--expect-store", String((await readCollaborationAuthority(f.context)).revision), "--operation", "ms-add", "--harness", f.harnessDir], f);
    expect(added.exitCode, added.stdout).toBe(0);
    const args = ["milestone", "assign", "--issue", issueId, "--id", String(dataOf(added).milestoneId), "--reason", "smoke", "--expect-issue", "1", "--expect-store", String(dataOf(added).storeRevision), "--operation", "ms-assign", "--actor", "pm", "--harness", f.harnessDir];
    const assigned = runCli(args, f);
    expect(assigned.exitCode, assigned.stdout).toBe(0);
    expect(dataOf(runCli(args, f))).toEqual(dataOf(assigned));
    const refused = runCli(["milestone", "assign", "--issue", issueId, "--id", String(dataOf(added).milestoneId), "--reason", "no", "--expect-issue", String(dataOf(assigned).revision), "--expect-store", String(dataOf(assigned).storeRevision), "--operation", "ms-leaf", "--actor", "fullstack-dev", "--harness", f.harnessDir], f);
    expect(refused.exitCode).not.toBe(0);
    expect(jsonOf(refused)).toMatchObject({ status: "refused", code: "issue.scope-refused" });
  }, 60_000);
});
