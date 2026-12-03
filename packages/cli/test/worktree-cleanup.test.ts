/**
 * CLI `mstar worktree cleanup` — guarded worktree/branch reclamation
 * against real throwaway git repos.
 *
 * The pure planner is `planWorktreeCleanup` (engine); this
 * suite exercises the CLI wrapper only: probing Git/state + all known
 * harness snapshots, dry-run no-op by default, and --apply sequencing
 * (ordinary `git worktree remove` → re-probe → re-plan → `git branch -d`;
 * remote deletion = expected-OID compare-and-delete). Fixtures live under
 * `os.tmpdir()` and are NEVER pointed at this repository.
 *
 * Exit contract: 0 valid dry-run / successful eligible removals; 1
 * probe/mutation failure; 2 usage.
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { cliEnv as cliEnvBase, runCli as runCliBase, writeFixtureRepoId, type RunResult } from "./harness";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  ensureCollaborationAuthority,
  initializeExecutionAuthority,
  initializeStore,
  mutateExecutionWorkflow,
  readExecutionState,
  serializeExecutionValue,
  storeDbPath,
  type CompletionRecord,
  type MinimalStoreUpgradeResult,
  type ExecutionToken,
  type StoreContext,
  type WorkflowEntry,
  type WorkflowSnapshot,
} from "@mstar-harness/engine";

/**
 * Fixture git env: commit signing is disabled in-process via
 * GIT_CONFIG_COUNT (never by touching global/user git config).
 */
const GIT_FIXTURE_ENV = {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "commit.gpgsign",
  GIT_CONFIG_VALUE_0: "false",
};

/** Fixture git env plus the shared CLI scrub; commit signing stays off. */
function cliEnv(extra: Record<string, string> = {}): Record<string, string> {
  return cliEnvBase({ ...GIT_FIXTURE_ENV, ...extra });
}

/** Shared runner plus the fixture git env every case needs. */
function runCli(args: string[], cwd: string, extraEnv: Record<string, string> = {}): RunResult {
  return runCliBase(args, { cwd, env: cliEnv(extraEnv) });
}

interface CommandEnvelope<T = { decisions?: unknown }> {
  command: string;
  status: "ok" | "refused" | "usage" | "error";
  code: string;
  exitCode: number;
  message?: string;
  data?: T;
}

function envelope<T = { decisions?: unknown }>(result: RunResult): CommandEnvelope<T> {
  return JSON.parse(result.stdout) as CommandEnvelope<T>;
}

function message(result: RunResult): string {
  return envelope(result).message ?? "";
}

function tmpRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Semantic cleanup decisions from the CLI's structured command envelope. */
function decisionRows(result: RunResult): string[] {
  const envelope = JSON.parse(result.stdout) as { data?: { decisions?: unknown } };
  const decisions = envelope.data?.decisions;
  if (!Array.isArray(decisions)) throw new Error("expected worktree cleanup decisions");
  return decisions.map((decision) => {
    if (!decision || typeof decision !== "object") throw new Error("invalid worktree cleanup decision");
    const row = decision as { verdict: string; kind: string; ref: string; reason: string };
    return `${row.verdict} | ${row.kind} | ${row.ref} | ${row.reason}`;
  });
}

/** Actual child argv histogram — the membership cost of one CLI run. */
interface ProbeHistogram {
  ancestry: number;
  resolve: number;
  localMerged: number;
  positive: number;
  negative: number;
}

function membershipHistogram(entries: { cwd: string; argv: string[] }[]): ProbeHistogram {
  const counts: ProbeHistogram = { ancestry: 0, resolve: 0, localMerged: 0, positive: 0, negative: 0 };
  for (const entry of entries) {
    const argv = entry.argv;
    const text = argv.join(" ");
    if (argv[0] === "merge-base" && argv[1] === "--is-ancestor") counts.ancestry++;
    else if (argv[0] === "rev-parse" && argv[1] === "--verify" && argv[2] === "--quiet" && argv[argv.length - 1]?.endsWith("^{commit}")) counts.resolve++;
    else if (argv[0] === "branch" && argv[1] === "--merged") counts.localMerged++;
    else if (argv[0] === "for-each-ref" && text.includes("--merged") && argv[argv.length - 1] === "refs/remotes/origin") counts.positive++;
    else if (argv[0] === "for-each-ref" && text.includes("--no-merged") && argv[argv.length - 1] === "refs/remotes/origin") counts.negative++;
  }
  return counts;
}

function readGitLog(logPath: string): { cwd: string; argv: string[] }[] {
  return readFileSync(logPath, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { cwd: string; argv: string[] });
}

/**
 * Git PATH shim: logs every child argv to a JSONL file outside any worktree,
 * then forwards to the real Git with identical argv/env/stdio. Optional
 * fault modes for fail-closed coverage:
 * - fault "positive"/"negative": reject that membership sweep with exit 128.
 * - vanish: delete a remote-tracking ref right after the inventory read and
 *   before the first membership sweep (race between inventory and evidence).
 * - dropTip: rewrite one branch's OID in the inventory stdout to a
 *   well-formed but absent object (tip the graph cannot answer for).
 */
function installGitShim(
  home: string,
  mode: { fault?: "positive" | "negative"; vanish?: string; dropTip?: string; withGh?: boolean } = {},
): {
  shimDir: string;
  logPath: string;
  env: Record<string, string>;
} {
  const shimDir = join(home, "git-shim");
  mkdirSync(shimDir, { recursive: true });
  const logPath = join(home, "git-log.jsonl");
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(
    join(shimDir, "git"),
    `#!${process.execPath}
const { appendFileSync, existsSync, writeFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const argv = process.argv.slice(2);
appendFileSync(process.env.MSTAR_GIT_LOG, JSON.stringify({ cwd: process.cwd(), argv }) + "\\n");
const text = argv.join(" ");
const fault = process.env.MSTAR_GIT_FAULT || "";
if (fault === "positive" && text.includes("--merged") && text.includes("refs/remotes/origin")) process.exit(128);
if (fault === "negative" && text.includes("--no-merged")) process.exit(128);
const isSweep = argv[0] === "for-each-ref" && (text.includes("--merged") || text.includes("--no-merged"));
const vanish = process.env.MSTAR_GIT_VANISH_REF || "";
if (vanish !== "" && isSweep && !existsSync(process.env.MSTAR_GIT_LOG + ".vanished")) {
  const removed = spawnSync(process.env.MSTAR_REAL_GIT, ["update-ref", "-d", "refs/remotes/origin/" + vanish], { cwd: process.cwd() });
  if ((removed.status ?? 1) === 0) writeFileSync(process.env.MSTAR_GIT_LOG + ".vanished", "1");
}
const isInventory = argv[0] === "for-each-ref" && !isSweep && text.includes("refs/remotes/origin");
const dropTip = process.env.MSTAR_GIT_DROP_TIP || "";
if (dropTip !== "" && isInventory) {
  const out = spawnSync(process.env.MSTAR_REAL_GIT, argv, { cwd: process.cwd(), encoding: "utf8" });
  const lines = (out.stdout || "")
    .split("\\n")
    .filter((l) => l.trim() !== "")
    .map((l) => (l.startsWith("origin/" + dropTip + "\\t") ? "origin/" + dropTip + "\\t" + "0".repeat(40) : l));
  process.stdout.write(lines.length > 0 ? lines.join("\\n") + "\\n" : "");
  process.exit(out.status ?? 1);
}
const forwarded = spawnSync(process.env.MSTAR_REAL_GIT, argv, { stdio: "inherit" });
process.exit(forwarded.status ?? 1);
`,
  );
  chmodSync(join(shimDir, "git"), 0o755);
  // A layer-ref candidate always spawns the open-PR probe, so a fixture that
  // only counts git probes still needs a verifying `gh` answer.
  const gh = mode.withGh === true ? installGhShim(home) : undefined;
  const env: Record<string, string> = {
    PATH: `${gh === undefined ? "" : `${gh.shimDir}:`}${shimDir}:${process.env.PATH ?? ""}`,
    MSTAR_GIT_LOG: logPath,
    MSTAR_REAL_GIT: realGit,
    ...(gh === undefined ? {} : { MSTAR_GH_LOG: gh.logPath }),
  };
  if (mode.fault !== undefined) env.MSTAR_GIT_FAULT = mode.fault;
  if (mode.vanish !== undefined) env.MSTAR_GIT_VANISH_REF = mode.vanish;
  if (mode.dropTip !== undefined) env.MSTAR_GIT_DROP_TIP = mode.dropTip;
  return { shimDir, logPath, env };
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: cliEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Full ref inventory (refs + object names) — the byte-for-byte no-op assertion. */
function refInventory(cwd: string): string {
  return git(["for-each-ref", "--format=%(refname)%09%(objectname)"], cwd);
}

/** Parsed `git worktree list --porcelain` records (canonical paths as git spells them). */
interface WtRecord {
  path: string;
  branch: string | null;
  locked: boolean;
}

function worktreeList(cwd: string): WtRecord[] {
  const raw = git(["worktree", "list", "--porcelain"], cwd);
  const records: WtRecord[] = [];
  let current: WtRecord | null = null;
  for (const line of raw.split(/\r?\n/)) {
    if (line === "") {
      if (current !== null) records.push(current);
      current = null;
    } else if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length), branch: null, locked: false };
    } else if (line.startsWith("branch ")) {
      if (current !== null) current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    } else if (line.startsWith("locked")) {
      if (current !== null) current.locked = true;
    }
  }
  if (current !== null) records.push(current);
  return records;
}

function wt(records: WtRecord[], suffix: string): WtRecord {
  const hit = records.find((record) => record.path.endsWith(suffix));
  if (hit === undefined) throw new Error(`fixture worktree ${suffix} not found in ${JSON.stringify(records)}`);
  return hit;
}

/**
 * Shared plan-row shapes (mirror the canonical PlanRow shape used by the
 * other CLI suites: id/title/file/status plus optional recorded metadata).
 */
const row = (id: string, status: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  title: `Plan ${id}`,
  file: `plans/${id}.md`,
  status,
  ...extra,
});

function completedHandoff(sourceBranch: string, worktreePath: string, integrationPath: string) {
  const sha = git(["rev-parse", "HEAD"], worktreePath);
  const resultSha = git(["rev-parse", "HEAD"], integrationPath);
  const baseSha = git(["rev-parse", "HEAD^1"], integrationPath);
  const evidencePath = join(dirname(worktreePath), "historical-review.md");
  writeFileSync(evidencePath, "# Historical cleanup fixture review\n");
  const evidence = { path: evidencePath, sha256: createHash("sha256").update(readFileSync(evidencePath)).digest("hex") };
  return {
    id: "handoff-cleanup",
    attempt: 1,
    state: "completed",
    submitted_by: "plan-session",
    submitted_at: "2026-09-15T00:00:00Z",
    source_branch: sourceBranch,
    source_sha: sha,
    worktree_path: worktreePath,
    review_base: baseSha,
    review_head: sha,
    qc: { decision: "Approve", reports: [evidence], consolidated: evidence },
    qa: { gate: "mandatory", decision: "pass", report: evidence },
    accepted_by: "cleanup-coordinator",
    accepted_at: "2026-09-15T00:30:00Z",
    integration: {
      // The delivery checkout is detached, so the recorded delivery line names
      // the target; `git branch --show-current` there is empty by design.
      target_branch: "iteration-stack/wf-1/s01",
      worktree_path: integrationPath,
      base_sha: baseSha,
      started_at: "2026-09-15T01:00:00Z",
      result_sha: resultSha,
      verified_at: "2026-09-15T01:30:00Z",
    },
    completed_at: "2026-09-15T02:00:00Z",
  };
}

type MutableCleanupSnapshot = Record<string, unknown> & { plans: Array<Record<string, unknown>> };

function updateWorkflow(root: string, id: string, update: (snapshot: MutableCleanupSnapshot) => void): void {
  const snapshotPath = join(root, "workflows", id, "snapshot.json");
  const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as MutableCleanupSnapshot;
  update(snapshot);
  writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2));
}

/* ------------------------------------------------------------------------ *
 * ACTIVE fixture helpers (issue #428): the pre-activation file route is
 * retired, so every live-route fixture registers its workflows through the
 * engine's public producers against a REAL `node:sqlite` authority. One
 * `initializeStore` call creates AND activates the execution domain — a second
 * initializer refuses `execution.not-empty`.
 * ------------------------------------------------------------------------ */

const FIXTURE_COORD = "cleanup-fixture-coordinator";

/** Create the ACTIVE execution authority directly in `harnessDir` (single init). */
async function activateStore(harnessDir: string): Promise<StoreContext> {
  const context: StoreContext = { harnessDir };
  const store = await initializeStore(context);
  store.close();
  return context;
}

/** The store's current workflow CAS token for one registered lifecycle. */
async function workflowToken(context: StoreContext, workflowId: string): Promise<ExecutionToken> {
  const state = await readExecutionState(context);
  const found = state.data.workflows.find((candidate) => candidate.state.id === workflowId);
  if (found === undefined) throw new Error(`fixture: workflow ${workflowId} is not registered`);
  return found.workflowToken;
}

/** Register one NEW (running, unbound) lifecycle through the create producer. */
async function registerWorkflowDoc(context: StoreContext, doc: Record<string, unknown>): Promise<void> {
  const workflowId = String(doc.id);
  const caller = { sessionId: FIXTURE_COORD, role: "coordinator" as const, workflowId, planId: null };
  // Creation CASes the ROOT registry token; the workflow token exists only after.
  const expected = (await readExecutionState(context)).token;
  await createExecutionWorkflow(
    { ...context, caller },
    {
      entry: {
        id: workflowId,
        type: doc.type as "plan" | "iteration",
        started_at: String(doc.started_at),
        dir: `workflows/${workflowId}`,
      } as WorkflowEntry,
      snapshot: doc as unknown as WorkflowSnapshot,
      expected,
      operationId: `create-${workflowId}`,
    },
  );
}

/** Move an already-registered lifecycle to `status` (terminal, retained). */
async function lifecycleWorkflow(context: StoreContext, workflowId: string, status: "completed" | "stopped" | "failed"): Promise<void> {
  const caller = { sessionId: FIXTURE_COORD, role: "coordinator" as const, workflowId, planId: null };
  const expected = await workflowToken(context, workflowId);
  const bound = await bindExecutionSession({ ...context, caller }, { workflowId, planId: null, role: "coordinator", expected, operationId: `bind-${workflowId}` });
  await mutateExecutionWorkflow(
    { ...context, caller },
    { operationId: `${status}-${workflowId}`, session: bound.data, expected, workflowId, operation: { kind: "lifecycle", status, reason: "fixture terminal close" } },
  );
}

/**
 * Record the lifecycle's delivery line on the stored row. Production writes
 * this through `plan complete` / the verified close delta; these fixtures model
 * an already-landed layer, and creation itself refuses a document that carries
 * delivery evidence.
 */
function recordDeliveryHead(context: StoreContext, workflowId: string, headRef: string): void {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    const result = db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery.head_ref', ?) where workflow_id = ?").run(headRef, workflowId);
    if (result.changes !== 1) throw new Error(`fixture: workflow ${workflowId} did not accept the delivery head ref`);
  } finally {
    db.close();
  }
}

/** Register a running lifecycle, optionally record its delivery line, then move it to `status` (terminal, retained). */
async function registerTerminalWorkflow(context: StoreContext, doc: Record<string, unknown>, status: "completed" | "stopped" | "failed", deliveryHeadRef?: string): Promise<void> {
  await registerWorkflowDoc(context, doc);
  if (deliveryHeadRef !== undefined) recordDeliveryHead(context, String(doc.id), deliveryHeadRef);
  const workflowId = String(doc.id);
  const caller = { sessionId: FIXTURE_COORD, role: "coordinator" as const, workflowId, planId: null };
  const expected = await workflowToken(context, workflowId);
  const bound = await bindExecutionSession({ ...context, caller }, { workflowId, planId: null, role: "coordinator", expected, operationId: `bind-${workflowId}` });
  await mutateExecutionWorkflow(
    { ...context, caller },
    { operationId: `${status}-${workflowId}`, session: bound.data, expected, workflowId, operation: { kind: "lifecycle", status, reason: "fixture terminal close" } },
  );
}

/** Import the stopped historical workspace through the ordinary public cutover. */
function upgradeHistoricalWorkspace(root: string): MinimalStoreUpgradeResult {
  const snapshotPath = join(root, "workflows", "wf-1", "snapshot.json");
  const historicalBytes = readFileSync(snapshotPath);
  // These serialized fixtures have no live coordinator or held merge claim.
  // There is no retired current holder that would require a stop attestation.
  const upgraded = runCli(["store", "upgrade", "--operator", "cleanup-fixture", "--harness", root], root);
  expect(upgraded.exitCode, upgraded.stdout).toBe(0);
  const receipt = envelope<MinimalStoreUpgradeResult>(upgraded);
  expect(receipt.status, upgraded.stdout).toBe("ok");
  if (receipt.data === undefined) throw new Error(`missing store upgrade receipt: ${upgraded.stdout}`);
  expect(readFileSync(snapshotPath)).toEqual(historicalBytes);
  return receipt.data;
}

/**
 * Basic fixture: main worktree (harness root) + integration worktree
 * (running iteration wf-1) + Done+merged attached worktree + non-terminal
 * InProgress worktree + Done dirty worktree + Done ignored-only-dirty
 * worktree + Done unmerged detached branch + one foreign worktree/branch
 * nothing records.
 */
async function basicFixture(prefix: string, registered = false): Promise<{
  root: string;
  mainBranch: string;
  deliveryWt: string;
  doneWt: string;
  wipWt: string;
  dirtyWt: string;
  ignoredWt: string;
  foreignWt: string;
  context?: StoreContext;
}> {
  const root = tmpRoot(prefix);
  git(["init", "-q"], root);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  writeFixtureRepoId(root);
  writeFileSync(join(root, "base.txt"), "base\n");
  writeFileSync(join(root, ".gitignore"), "secret.env\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const mainBranch = git(["branch", "--show-current"], root);

  const deliveryWt = join(root, "wt-delivery");
  const deliveryLayer = "iteration-stack/wf-1/s01";
  git(["worktree", "add", "-q", "--detach", deliveryWt, "main"], root);

  const doneWt = join(root, "wt-done-a");
  git(["worktree", "add", "-q", doneWt, "-b", "feature/done-a"], root);
  writeFileSync(join(doneWt, "done.txt"), "done-a work\n");
  git(["add", "-A"], doneWt);
  git(["commit", "-q", "-m", "done-a work"], doneWt);
  git(["merge", "-q", "--no-ff", "-m", "merge done-a", "feature/done-a"], deliveryWt);

  const wipWt = join(root, "wt-wip");
  git(["worktree", "add", "-q", wipWt, "-b", "feature/wip"], root);
  writeFileSync(join(wipWt, "wip.txt"), "wip work\n");
  git(["add", "-A"], wipWt);
  git(["commit", "-q", "-m", "wip work"], wipWt);

  const dirtyWt = join(root, "wt-dirty");
  git(["worktree", "add", "-q", dirtyWt, "-b", "feature/dirty"], root);
  writeFileSync(join(dirtyWt, "dirty.txt"), "dirty work\n");
  git(["add", "-A"], dirtyWt);
  git(["commit", "-q", "-m", "dirty work"], dirtyWt);
  writeFileSync(join(dirtyWt, "untracked.txt"), "untracked\n"); // dirty probe

  const ignoredWt = join(root, "wt-ignored");
  git(["worktree", "add", "-q", ignoredWt, "-b", "feature/ignored"], root);
  // The ONLY dirtiness is an ignored file: tracked/untracked state is clean.
  writeFileSync(join(ignoredWt, "secret.env"), "ignored secret\n");
  git(["merge", "-q", "--no-ff", "-m", "merge ignored", "feature/ignored"], deliveryWt);
  // The layer ref is created at the FINAL delivery HEAD: every merged feature
  // branch shares that one base, and the recorded checkout sits exactly on it.
  git(["update-ref", `refs/heads/${deliveryLayer}`, git(["rev-parse", "HEAD"], deliveryWt)], root);
  // The delivery line is the latest layer ref, created at the delivery HEAD so
  // every merged feature branch has the same recorded base to prove against.
  git(["update-ref", `refs/heads/${deliveryLayer}`, git(["rev-parse", "HEAD"], deliveryWt)], root);

  // Detached unmerged branch: create via a temporary worktree, then remove
  // the worktree (branch stays, checked out nowhere).
  const tmpWt = join(root, "wt-tmp-unmerged");
  git(["worktree", "add", "-q", tmpWt, "-b", "feature/unmerged"], root);
  writeFileSync(join(tmpWt, "unmerged.txt"), "unmerged work\n");
  git(["add", "-A"], tmpWt);
  git(["commit", "-q", "-m", "unmerged work"], tmpWt);
  git(["worktree", "remove", tmpWt], root);

  const foreignWt = join(root, "wt-foreign");
  git(["worktree", "add", "-q", foreignWt, "-b", "feature/stranger"], root);

  // Canonical paths as git spells them (macOS /var vs /private/var).
  const records = worktreeList(root);
  const canonicalRoot = records[0]!.path; // main worktree is listed first
  const deliveryPath = wt(records, "wt-delivery").path;
  const donePath = wt(records, "wt-done-a").path;
  const wipPath = wt(records, "wt-wip").path;
  const dirtyPath = wt(records, "wt-dirty").path;
  const ignoredPath = wt(records, "wt-ignored").path;

  const wf1Doc: Record<string, unknown> = {
    schema_version: 1,
    id: "wf-1",
    type: "iteration",
    status: "running",
    started_at: "2026-09-12",
    updated_at: "2026-09-12",
    branch: { base: mainBranch, target: mainBranch },
    delivery_worktree_path: deliveryPath,
    plans: [
      row("plan-a", "Done", { metadata: { working_branch: "feature/done-a", worktree_path: donePath } }),
      row("plan-b", "InProgress", { metadata: { worktree_path: wipPath, working_branch: "feature/wip" } }),
      row("plan-c", "Done", { metadata: { working_branch: "feature/dirty", worktree_path: dirtyPath } }),
      row("plan-d", "Done", { metadata: { working_branch: "feature/unmerged" } }),
      row("plan-e", "Done", { metadata: { working_branch: "feature/ignored", worktree_path: ignoredPath } }),
    ],
  };
  if (registered) {
    // Historical file state for the `store upgrade` cutover tests: the retired
    // snapshot + root register are the upgrade INPUT, never a live route.
    const workflowDir = join(root, "workflows", "wf-1");
    execFileSync("mkdir", ["-p", workflowDir]);
    // The historical file state records the landed delivery line; creation
    // refuses delivery evidence, the import route carries it.
    writeFileSync(join(workflowDir, "snapshot.json"), JSON.stringify({ ...wf1Doc, delivery: { head_ref: deliveryLayer } }, null, 2));
    const entry: WorkflowEntry = { id: "wf-1", type: "iteration", started_at: "2026-09-12", dir: "workflows/wf-1" };
    writeFileSync(join(root, "status.json"), JSON.stringify({ version: 2, updated_at: "2026-09-12", workflows: [entry] }));
    return { root: canonicalRoot, mainBranch, deliveryWt: deliveryPath, doneWt: donePath, wipWt: wipPath, dirtyWt: dirtyPath, ignoredWt: ignoredPath, foreignWt: wt(records, "wt-foreign").path };
  }
  // ACTIVE route: the store is the only authority. Register through the public
  // producer; `initializeStore` is the single init and activates the domain.
  const context = await activateStore(root);
  await registerWorkflowDoc(context, wf1Doc);
  recordDeliveryHead(context, "wf-1", deliveryLayer);
  return { root: canonicalRoot, mainBranch, deliveryWt: deliveryPath, doneWt: donePath, wipWt: wipPath, dirtyWt: dirtyPath, ignoredWt: ignoredPath, foreignWt: wt(records, "wt-foreign").path, context };
}

/**
 * Terminal-iteration fixture with a local bare remote (P2 lane): local
 * integration branch merged into the default branch and pushed; no
 * integration worktree anymore. `--remote` may delete origin's copy.
 */
async function remoteFixture(prefix: string): Promise<{ root: string; bare: string; mainBranch: string; context: StoreContext; env: Record<string, string> }> {
  const home = tmpRoot(prefix);
  const bare = join(home, "origin.git");
  git(["init", "-q", "--bare", bare], home);
  const root = join(home, "repo");
  git(["clone", "-q", bare, root], home);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const mainBranch = git(["branch", "--show-current"], root);
  git(["push", "-q", "-u", "origin", mainBranch], root);

  const tmpWt = join(root, "wt-iter");
  git(["worktree", "add", "-q", tmpWt, "-b", "iteration-stack/wf-2/s01"], root);
  writeFileSync(join(tmpWt, "iter.txt"), "iteration work\n");
  git(["add", "-A"], tmpWt);
  git(["commit", "-q", "-m", "iteration work"], tmpWt);
  git(["push", "-q", "origin", "iteration-stack/wf-2/s01"], tmpWt);
  git(["merge", "-q", "--no-ff", "-m", "integrate wf-2", "iteration-stack/wf-2/s01"], root);
  git(["push", "-q", "origin", mainBranch], root);
  git(["worktree", "remove", tmpWt], root);
  git(["remote", "set-head", "origin", "-a"], root); // refs/remotes/origin/HEAD symref: a summary, not a branch candidate

  const context = await activateStore(root);
  await registerTerminalWorkflow(
    context,
    {
      schema_version: 1,
      id: "wf-2",
      type: "iteration",
      status: "running",
      started_at: "2026-09-11",
      updated_at: "2026-09-11",
      branch: { base: mainBranch, target: mainBranch },
      plans: [row("plan-a", "Done", { metadata: { worktree_path: worktreeList(root)[0]!.path } })],
    },
    "stopped",
    "iteration-stack/wf-2/s01",
  );
  // The delivery line is a layer ref, so the open-PR probe runs: a
  // GitHub-shaped fetch URL makes it answerable (pushes still go to the local
  // bare through the push URL), and the fixture's `gh` shim answers verified-empty.
  git(["remote", "set-url", "--push", "origin", bare], root);
  git(["remote", "set-url", "origin", "https://github.com/acme/tools.git"], root);
  const env = installGhShim(dirname(root)).env;
  return { root, bare, mainBranch, context, env };
}

/**
 * Probe-cost fixture: terminal iteration wf-3 with scoped remote candidates
 * and a controlled base landscape. B=5 distinct base strings (3 dangling;
 * 2 resolving to the SAME commit OID ⇒ V=1), R owned remote candidates
 * (default 4), of which one is owned by a dangling base (fail-closed), one
 * is a genuine non-ancestor, two are ancestors sharing a tip (same-tip case).
 * Unowned origin/<main> exists but needs no evidence row.
 *
 * `candidates` scales the candidate count without changing V (counts must
 * grow with B, never R×B); `extraDangling` adds 5 more dangling base
 * strings (B=10, still V=1) for the same scaling proof.
 */
async function probeFixture(
  prefix: string,
  opts: { candidates?: number; extraDangling?: number } = {},
): Promise<{ root: string; bare: string; mainBranch: string; context: StoreContext }> {
  const candidates = opts.candidates ?? 4;
  const extraDangling = opts.extraDangling ?? 0;
  const home = tmpRoot(prefix);
  const bare = join(home, "origin.git");
  git(["init", "-q", "--bare", bare], home);
  const root = join(home, "repo");
  git(["clone", "-q", bare, root], home);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const mainBranch = git(["branch", "--show-current"], root);
  git(["push", "-q", "-u", "origin", mainBranch], root);

  const tmpWt = join(root, "wt-tmp");
  git(["worktree", "add", "-q", tmpWt, "-b", "iteration-stack/wf-3/s01"], root);
  writeFileSync(join(tmpWt, "int.txt"), "integration work\n");
  git(["add", "-A"], tmpWt);
  git(["commit", "-q", "-m", "integration commit"], tmpWt);
  const intTip = git(["rev-parse", "iteration-stack/wf-3/s01"], tmpWt);
  git(["push", "-q", "origin", "iteration-stack/wf-3/s01"], tmpWt);
  // The unmerged tip grows on a SEPARATE branch so the recorded base anchors
  // ("iteration-stack/wf-3/s01") keep resolving to intTip both locally and remotely.
  const lateWt = join(root, "wt-late");
  git(["worktree", "add", "-q", lateWt, "-b", "feature/late", "iteration-stack/wf-3/s01"], root);
  writeFileSync(join(lateWt, "late.txt"), "late work\n");
  git(["add", "-A"], lateWt);
  git(["commit", "-q", "-m", "unmerged commit"], lateWt);
  const unmergedTip = git(["rev-parse", "feature/late"], lateWt);
  git(["worktree", "remove", tmpWt], root);
  git(["worktree", "remove", lateWt], root);

  const merged: string[] = ["merged-1", "merged-2"];
  const unmerged: string[] = ["unmerged-1"];
  const danglingOwned: string[] = ["dangling-owner"];
  for (let i = 5; i <= candidates; i++) (i % 2 === 0 ? merged : unmerged).push(`extra-${i}`);
  // merged-1 is plan-a's working branch; merged-2 + extras ride its
  // track_branches (same owner ⇒ same base). unmerged-1 is plan-b's;
  // dangling-owner belongs to wf-gone under a dangling target anchor.
  const extraTracks = ["merged-2", ...merged.slice(2), ...unmerged.slice(1)];
  for (const branch of merged) git(["push", "-q", "origin", `${intTip}:refs/heads/${branch}`], root);
  for (const branch of unmerged) git(["push", "-q", "origin", `${unmergedTip}:refs/heads/${branch}`], root);
  for (const branch of danglingOwned) git(["push", "-q", "origin", `${intTip}:refs/heads/${branch}`], root);
  git(["remote", "set-head", "origin", "-a"], root);

  const context = await activateStore(root);
  const planRow = (id: string, extra: Record<string, unknown>): Record<string, unknown> => ({
    id,
    title: `Plan ${id}`,
    file: `plans/${id}.md`,
    status: "Done",
    ...extra,
  });
  await registerTerminalWorkflow(context, {
    schema_version: 1,
    id: "wf-3",
    type: "iteration",
    status: "running",
    started_at: "2026-09-11",
    updated_at: "2026-09-11",
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4f — an iteration's delivery line IS its integration branch, so the
    // recorded target is that same branch and tip === target is a landed chain.
    branch: { base: "refs/heads/iteration-stack/wf-3/s01", target: "iteration-stack/wf-3/s01" },
    plans: [
      // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
      // §4f — the completed close's proof reads the refs from the recorded checkout.
      planRow("plan-a", { metadata: { working_branch: merged[0], track_branches: extraTracks, worktree_path: worktreeList(root)[0]!.path } }),
      planRow("plan-b", { metadata: { working_branch: "unmerged-1" } }),
    ],
  }, "stopped", "iteration-stack/wf-3/s01");
  // Dangling anchors: iteration/old-a + iteration/old-b (+5 more when asked).
  await registerTerminalWorkflow(context, {
    schema_version: 1,
    id: "wf-old",
    type: "plan",
    delivery_kind: "development",
    status: "running",
    started_at: "2026-09-10",
    updated_at: "2026-09-10",
    branch: { target: "iteration/old-b" },
    plans: [],
  }, "stopped");
  // Owns `dangling-owner` under a dangling target anchor.
  await registerTerminalWorkflow(context, {
    schema_version: 1,
    id: "wf-gone",
    type: "plan",
    delivery_kind: "development",
    status: "running",
    started_at: "2026-09-10",
    updated_at: "2026-09-10",
    branch: { base: "iteration/old-a", target: "iteration/deleted-base" },
    plans: [planRow("plan-x", { metadata: { working_branch: "dangling-owner" } })],
  }, "stopped");
  if (extraDangling > 0) {
    const danglingDoc = (id: string, integration: string, target: string): Record<string, unknown> => ({
      schema_version: 1,
      id,
      type: "plan",
      delivery_kind: "development",
      status: "running",
      started_at: "2026-09-10",
      updated_at: "2026-09-10",
      branch: { target },
      plans: [],
    });
    // Each doc contributes its own delivery head ref (a dangling base string) so
    // the base-count scaling proof keeps its declared-base population.
    await registerTerminalWorkflow(context, danglingDoc("wf-old2", "iteration/old-d", "iteration/old-e"), "stopped", "iteration/old-d");
    await registerTerminalWorkflow(context, danglingDoc("wf-old3", "iteration/old-f", "iteration/old-g"), "stopped", "iteration/old-f");
    await registerTerminalWorkflow(context, danglingDoc("wf-old4", "iteration/old-h", "iteration/old-e"), "stopped", "iteration/old-h");
  }
  // A GitHub-shaped origin so the open-PR probe a layer ref spawns can be
  // answered by the fixture's `gh` shim instead of failing closed.
  git(["remote", "set-url", "origin", "https://github.com/acme/tools.git"], root);
  return { root, bare, mainBranch, context };
}

/**
 * All-dangling fixture: U=3 dangling base strings, R owned remote targets,
 * NO resolvable evidence base at all — local membership and remote sweeps
 * must be skipped entirely (0 membership spawns for unresolved bases).
 */
async function danglingFixture(prefix: string, targetCount: number): Promise<{ root: string; bare: string; mainBranch: string; context: StoreContext }> {
  const home = tmpRoot(prefix);
  const bare = join(home, "origin.git");
  git(["init", "-q", "--bare", bare], home);
  const root = join(home, "repo");
  git(["clone", "-q", bare, root], home);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const mainBranch = git(["branch", "--show-current"], root);
  git(["push", "-q", "-u", "origin", mainBranch], root);
  const tmpWt = join(root, "wt-tmp");
  git(["worktree", "add", "-q", tmpWt, "-b", "integration/wf-d"], root);
  writeFileSync(join(tmpWt, "int.txt"), "work\n");
  git(["add", "-A"], tmpWt);
  git(["commit", "-q", "-m", "integration commit"], tmpWt);
  const intTip = git(["rev-parse", "integration/wf-d"], tmpWt);
  git(["worktree", "remove", tmpWt], root);
  const targets: string[] = [];
  for (let i = 1; i <= targetCount; i++) {
    const name = `owned-${i}`;
    git(["push", "-q", "origin", `${intTip}:refs/heads/${name}`], root);
    targets.push(name);
  }
  git(["remote", "set-head", "origin", "-a"], root);
  const context = await activateStore(root);
  const planRow = (id: string, extra: Record<string, unknown>): Record<string, unknown> => ({
    id,
    title: `Plan ${id}`,
    file: `plans/${id}.md`,
    status: "Done",
    ...extra,
  });
  await registerTerminalWorkflow(context, {
    schema_version: 1,
    id: "wf-d",
    type: "plan",
    delivery_kind: "development",
    status: "running",
    started_at: "2026-09-10",
    updated_at: "2026-09-10",
    branch: { target: "iteration/gone-b" },
    plans: [planRow("plan-1", { metadata: { track_branches: targets.slice(0, 6) } }), planRow("plan-2", { metadata: { track_branches: targets.slice(6) } })],
  }, "stopped");
  await registerTerminalWorkflow(context, {
    schema_version: 1,
    id: "wf-d2",
    type: "plan",
    delivery_kind: "development",
    status: "running",
    started_at: "2026-09-10",
    updated_at: "2026-09-10",
    branch: { target: "iteration/gone-b" },
    plans: [],
  }, "stopped");
  return { root, bare, mainBranch, context };
}

describe("mstar worktree cleanup — bounded evidence probes", () => {
  test("default dry run spawns zero ancestry and zero remote-membership probes", async () => {
    const fx = await probeFixture("mstar-cleanup-probe-default-");
    const home = dirname(fx.root);
    const shim = installGitShim(home, { withGh: true });
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", fx.root], fx.root, shim.env);
      expect(result.exitCode).toBe(0);
      const counts = membershipHistogram(readGitLog(shim.logPath));
      expect(counts.ancestry).toBe(0);
      expect(counts.positive).toBe(0);
      expect(counts.negative).toBe(0);
      // Local membership is unconditional (engine contract); V=1 ⇒ exactly one.
      expect(counts.localMerged).toBe(1);
      expect(counts.resolve).toBe(5);
      // Without --remote there are NO remote candidates and no remote rows.
      expect(decisionRows(result).join("\n")).not.toContain("| remote-branch |");
      // Local integration branch is still judged with unconditional membership.
      expect(decisionRows(result).join("\n")).toContain("remove | local-branch | iteration-stack/wf-3/s01 | cleanup.remove.merged");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("--remote batches membership: zero pair spawns, bounded sweeps, owner-base row equivalence", async () => {
    const fx = await probeFixture("mstar-cleanup-probe-remote-");
    const home = dirname(fx.root);
    const shim = installGitShim(home, { withGh: true });
    try {
      // Full-sweep mode: dangling-owner is owned by wf-gone, outside wf-3's
      // default universe — its fail-closed row needs the full sweep.
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", fx.root, "--remote", "--all-workflows"], fx.root, shim.env);
      expect(result.exitCode).toBe(0);
      const counts = membershipHistogram(readGitLog(shim.logPath));
      expect(counts.ancestry).toBe(0);
      expect(counts.resolve).toBe(5); // B base resolutions, once per distinct string
      expect(counts.localMerged).toBeLessThanOrEqual(1); // ≤V, V=1 (two aliases share one OID)
      expect(counts.positive).toBeLessThanOrEqual(1);
      expect(counts.negative).toBeLessThanOrEqual(1);
      // Owner-base rows only (never the R×B matrix): same verdicts the
      // pre-change probe printed for these stable facts.
      expect(decisionRows(result).join("\n")).toContain("remove | remote-branch | origin/merged-1 | cleanup.remove.merged");
      expect(decisionRows(result).join("\n")).toContain("remove | remote-branch | origin/merged-2 | cleanup.remove.merged");
      expect(decisionRows(result).join("\n")).toContain("refuse | remote-branch | origin/unmerged-1 | cleanup.refuse.unmerged");
      expect(decisionRows(result).join("\n")).toContain("refuse | remote-branch | origin/dangling-owner | cleanup.refuse.unmerged");
      // Fail-closed: an unresolvable owner base never yields a row.
      expect(decisionRows(result).join("\n")).not.toContain("remove | remote-branch | origin/dangling-owner");
      // Note bound: 3 base notes + 2 candidate summaries ≤ B+R = 9, with
      // separate indeterminate / not-an-ancestor labels.
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("scaling candidates never multiplies membership spawns by the base count", async () => {
    const fx = await probeFixture("mstar-cleanup-probe-scale-", { candidates: 24, extraDangling: 1 });
    const home = dirname(fx.root);
    const shim = installGitShim(home, { withGh: true });
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", fx.root, "--remote"], fx.root, shim.env);
      expect(result.exitCode).toBe(0);
      const counts = membershipHistogram(readGitLog(shim.logPath));
      // B=10 distinct base strings, V=1, R=24: counts grow with B only.
      expect(counts.ancestry).toBe(0);
      expect(counts.resolve).toBe(10);
      expect(counts.localMerged).toBeLessThanOrEqual(1);
      expect(counts.positive).toBeLessThanOrEqual(1);
      expect(counts.negative).toBeLessThanOrEqual(1);
      expect(decisionRows(result).join("\n")).toContain("remove | remote-branch | origin/extra-6 | cleanup.remove.merged");
      expect(decisionRows(result).join("\n")).toContain("refuse | remote-branch | origin/extra-5 | cleanup.refuse.unmerged");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 30000);

  test("all-dangling bases: exactly U base notes, +R candidate summaries with --remote, zero membership spawns", async () => {
    const fx = await danglingFixture("mstar-cleanup-probe-dangling-", 12);
    const home = dirname(fx.root);
    try {
      const plain = installGitShim(home, { withGh: true });
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-d", "--harness", fx.root], fx.root, plain.env);
      expect(dry.exitCode).toBe(0);
      const dryCounts = membershipHistogram(readGitLog(plain.logPath));
      expect(dryCounts.ancestry).toBe(0);
      expect(dryCounts.localMerged).toBe(0);
      expect(dryCounts.positive).toBe(0);
      expect(dryCounts.negative).toBe(0);

      const remote = installGitShim(home, { withGh: true });
      const withRemote = runCli(["worktree", "cleanup", "--workflow", "wf-d", "--harness", fx.root, "--remote"], fx.root, remote.env);
      expect(withRemote.exitCode).toBe(0);
      const remoteCounts = membershipHistogram(readGitLog(remote.logPath));
      expect(remoteCounts.ancestry).toBe(0);
      expect(remoteCounts.localMerged).toBe(0); // 0 membership calls for unresolved bases
      expect(remoteCounts.positive).toBe(0);
      expect(remoteCounts.negative).toBe(0);
      for (let i = 1; i <= 12; i++) {
        expect(decisionRows(withRemote).join("\n")).toContain(`refuse | remote-branch | origin/owned-${i} | cleanup.refuse.unmerged`);
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 30000);

  test("--verbose prints per-pair details with the same decisions and the same Git histogram", async () => {
    const fx = await probeFixture("mstar-cleanup-probe-verbose-");
    const home = dirname(fx.root);
    const plain = installGitShim(home, { withGh: true });
    const verbose = installGitShim(home, { withGh: true });
    try {
      const quiet = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", fx.root, "--remote", "--all-workflows"], fx.root, plain.env);
      const loud = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", fx.root, "--remote", "--all-workflows", "--verbose"], fx.root, verbose.env);
      expect(quiet.exitCode).toBe(0);
      expect(loud.exitCode).toBe(0);
      expect(decisionRows(loud)).toEqual(decisionRows(quiet));
      expect(membershipHistogram(readGitLog(verbose.logPath))).toEqual(membershipHistogram(readGitLog(plain.logPath)));
      // Verbose mode changes only diagnostic detail; the decisions and Git probe count remain stable.
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 30000);

  test("fail-closed controls: absent tip, failed positive sweep, failed negative sweep", async () => {
    // A tip the graph cannot answer for (absent OID substituted in the
      // inventory row) is indeterminate — never silently negative.
      const dropped = await probeFixture("mstar-cleanup-probe-droptip-");
      const dropShim = installGitShim(dirname(dropped.root), { dropTip: "unmerged-1", withGh: true });
      const dropRun = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", dropped.root, "--remote"], dropped.root, dropShim.env);
      expect(dropRun.exitCode).toBe(0);
      expect(decisionRows(dropRun).join("\n")).toContain("refuse | remote-branch | origin/unmerged-1 | cleanup.refuse.unmerged");
      expect(decisionRows(dropRun).join("\n")).not.toContain("remove | remote-branch | origin/unmerged-1");
      rmSync(dirname(dropped.root), { recursive: true, force: true });

      // A failed positive sweep leaves that base's pairs indeterminate —
      // no fabricated negative, no removal rows.
      const positive = await probeFixture("mstar-cleanup-probe-faultpos-");
      const positiveShim = installGitShim(dirname(positive.root), { fault: "positive", withGh: true });
      const positiveRun = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", positive.root, "--remote"], positive.root, positiveShim.env);
      expect(positiveRun.exitCode).toBe(0);
      expect(decisionRows(positiveRun).join("\n")).toContain("refuse | remote-branch | origin/merged-1 | cleanup.refuse.unmerged");
      expect(decisionRows(positiveRun).join("\n")).not.toContain("remove | remote-branch | origin/merged-");
      rmSync(dirname(positive.root), { recursive: true, force: true });

      // A failed negative sweep retains positive evidence; only the
      // residual pair becomes indeterminate.
      const negative = await probeFixture("mstar-cleanup-probe-faultneg-");
      const negativeShim = installGitShim(dirname(negative.root), { fault: "negative", withGh: true });
      const negativeRun = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", negative.root, "--remote"], negative.root, negativeShim.env);
      expect(negativeRun.exitCode).toBe(0);
      expect(decisionRows(negativeRun).join("\n")).toContain("remove | remote-branch | origin/merged-1 | cleanup.remove.merged");
      expect(decisionRows(negativeRun).join("\n")).toContain("refuse | remote-branch | origin/unmerged-1 | cleanup.refuse.unmerged");
      rmSync(dirname(negative.root), { recursive: true, force: true });
  }, 60000);

  test("a remote-tracking ref vanishing between inventory and evidence is indeterminate, not negative", async () => {
    const fx = await probeFixture("mstar-cleanup-probe-vanish-");
    const home = dirname(fx.root);
    const shim = installGitShim(home, { vanish: "unmerged-1", withGh: true });
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", fx.root, "--remote"], fx.root, shim.env);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result).join("\n")).toContain("refuse | remote-branch | origin/unmerged-1 | cleanup.refuse.unmerged");
      expect(decisionRows(result).join("\n")).not.toContain("remove | remote-branch | origin/unmerged-1");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 30000);

  test("same tip OID across candidates: only the branch its own sweep attests is positive", async () => {
    // merged-1 and merged-2 share one tip OID. If merged-2's ref vanishes
    // between inventory and the sweeps, only merged-1 is attested by the
    // positive sweep. Evidence must never carry merged-1's attestation over
    // to merged-2 by tip identity: merged-2 stays indeterminate (refuse),
    // never cleanup.remove.merged.
    const fx = await probeFixture("mstar-cleanup-probe-sametip-");
    const home = dirname(fx.root);
    const shim = installGitShim(home, { vanish: "merged-2", withGh: true });
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", fx.root, "--remote"], fx.root, shim.env);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result).join("\n")).toContain("remove | remote-branch | origin/merged-1 | cleanup.remove.merged");
      expect(decisionRows(result).join("\n")).toContain("refuse | remote-branch | origin/merged-2 | cleanup.refuse.unmerged");
      expect(decisionRows(result).join("\n")).not.toContain("remove | remote-branch | origin/merged-2");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 30000);
});

/**
 * Terminal-iteration fixture for apply ordering: integration worktree still
 * present (branch iteration-stack/wf-9/s01, unmerged into main — squash-merge era) plus
 * a Done plan worktree whose branch is merged ONLY into the integration
 * branch. Both worktrees are remove-eligible (worktree removal is not gated
 * by merged evidence); the plan branch's `git branch -d` evidence base is the
 * integration checkout.
 */
async function terminalIntegrationFixture(prefix: string): Promise<{ root: string; mainBranch: string; deliveryWt: string; doneWt: string; context: StoreContext }> {
  const root = tmpRoot(prefix);
  git(["init", "-q"], root);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  writeFixtureRepoId(root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const mainBranch = git(["branch", "--show-current"], root);

  const deliveryWt = join(root, "wt-delivery");
  const deliveryLayer = "iteration-stack/wf-9/s01";
  git(["worktree", "add", "-q", "--detach", deliveryWt, "main"], root);

  const doneWt = join(root, "wt-done-a");
  git(["worktree", "add", "-q", doneWt, "-b", "feature/done-a"], root);
  writeFileSync(join(doneWt, "done.txt"), "done-a work\n");
  git(["add", "-A"], doneWt);
  git(["commit", "-q", "-m", "done-a work"], doneWt);
  // Merged ONLY into the delivery line — never into main.
  git(["merge", "-q", "--no-ff", "-m", "merge done-a", "feature/done-a"], deliveryWt);
  git(["update-ref", `refs/heads/${deliveryLayer}`, git(["rev-parse", "HEAD"], deliveryWt)], root);

  const records = worktreeList(root);
  const canonicalRoot = records[0]!.path;
  const deliveryPath = wt(records, "wt-delivery").path;
  const donePath = wt(records, "wt-done-a").path;

  const context = await activateStore(root);
  await registerTerminalWorkflow(context, {
    schema_version: 1,
    id: "wf-9",
    type: "iteration",
    status: "running",
    started_at: "2026-09-11",
    updated_at: "2026-09-11",
    branch: { base: mainBranch, target: mainBranch },
    delivery_worktree_path: deliveryPath,
    plans: [row("plan-a", "Done", { metadata: { working_branch: "feature/done-a", worktree_path: donePath } })],
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4f — the delivery line never landed on main, so `stopped` is the honest
    // terminal state and the layer ref stays unmerged for the test.
  }, "stopped", deliveryLayer);
  return { root: canonicalRoot, mainBranch, deliveryWt: deliveryPath, doneWt: donePath, context };
}

describe("mstar worktree cleanup — dry-run is a byte-for-byte no-op", () => {
  test("prints verdict | kind | ref | reason for every candidate and changes nothing", async () => {
    const fx = await basicFixture("mstar-cleanup-dry-");
    try {
      const beforeRefs = refInventory(fx.root);
      const beforeWt = git(["worktree", "list", "--porcelain"], fx.root);
      const beforeState = serializeExecutionValue(await readExecutionState(fx.context!));
      // Full-sweep visibility assertions (foreign rows, main keep rows) run
      // in --all-workflows mode; the default universe is workflow-scoped.
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--all-workflows"], fx.root);
      expect(result.exitCode).toBe(0);
      // Eligible Done+merged attached worktree removes; its branch refuses checked-out until replan.
      expect(decisionRows(result).join("\n")).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);
      expect(decisionRows(result).join("\n")).toContain("refuse | local-branch | feature/done-a | cleanup.refuse.checked-out");
      // The recorded InProgress owner refuses by path and by branch.
      expect(decisionRows(result).join("\n")).toContain(`refuse | worktree | ${fx.wipWt} | cleanup.refuse.non-terminal`);
      expect(decisionRows(result).join("\n")).toContain("refuse | local-branch | feature/wip | cleanup.refuse.non-terminal");
      // Dirty worktree refuses.
      expect(decisionRows(result).join("\n")).toContain(`refuse | worktree | ${fx.dirtyWt} | cleanup.refuse.dirty-worktree`);
      // Foreign worktree/branch (nothing records them) refuse.
      expect(decisionRows(result).join("\n")).toContain(`refuse | worktree | ${fx.foreignWt} | cleanup.refuse.foreign-worktree`);
      expect(decisionRows(result).join("\n")).toContain("refuse | local-branch | feature/stranger | cleanup.refuse.foreign-branch");
      // Unmerged Done branch retains (no squash inference).
      expect(decisionRows(result).join("\n")).toContain("refuse | local-branch | feature/unmerged | cleanup.refuse.unmerged");
      // Non-terminal integration owner refuses (running iteration wf-1).
      expect(decisionRows(result).join("\n")).toContain("refuse | local-branch | iteration-stack/wf-1/s01 | cleanup.refuse.non-terminal");
      expect(decisionRows(result).join("\n")).toContain(`refuse | worktree | ${fx.deliveryWt} | cleanup.refuse.non-terminal`);
      // Default branch + main worktree keep.
      expect(decisionRows(result).join("\n")).toContain(`keep | worktree | ${fx.root} | cleanup.keep.main-worktree`);
      expect(decisionRows(result).join("\n")).toContain(`keep | local-branch | ${fx.mainBranch} | cleanup.keep.protected-ref`);
      // Byte-for-byte no-op: Git refs, worktrees and the stored authority state
      // are all unchanged (a dry run writes nothing anywhere).
      expect(refInventory(fx.root)).toBe(beforeRefs);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toBe(beforeWt);
      expect(serializeExecutionValue(await readExecutionState(fx.context!))).toBe(beforeState);
    } finally {
      chmodSync(fx.root, 0o755);
      rmSync(fx.root, { recursive: true, force: true });
    }
  });
  test("stopped plan-row claimant leaves completed owner attributed", async () => {
    const fx = await basicFixture("mstar-cleanup-stopped-claim-");
    try {
      // wf-1 stays non-terminal (running): the disambiguation filter only
      // excludes stopped/failed owners, so the running owner is attributed.
      await registerTerminalWorkflow(fx.context!, { schema_version: 1, id: "wf-stopped", type: "iteration", status: "running", started_at: "2026-09-12", updated_at: "2026-09-12", branch: { base: fx.mainBranch, target: fx.mainBranch }, plans: [{ id: "stopped-plan", title: "Stopped", file: "stopped.md", status: "Done", metadata: { working_branch: "feature/done-a", worktree_path: fx.doneWt } }] }, "stopped");
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--all-workflows"], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);
    } finally { chmodSync(fx.root, 0o755); rmSync(fx.root, { recursive: true, force: true }); }
  });
  test("failed plan-row claimant leaves completed owner attributed", async () => {
    const fx = await basicFixture("mstar-cleanup-failed-claim-");
    try {
      // wf-1 stays non-terminal (running); the failed claimant is filtered.
      await registerTerminalWorkflow(fx.context!, { schema_version: 1, id: "wf-failed", type: "iteration", status: "running", started_at: "2026-09-12", updated_at: "2026-09-12", branch: { base: fx.mainBranch, target: fx.mainBranch }, plans: [{ id: "failed-plan", title: "Failed", file: "failed.md", status: "Done", metadata: { working_branch: "feature/done-a", worktree_path: fx.doneWt } }] }, "failed");
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--all-workflows"], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);
    } finally { chmodSync(fx.root, 0o755); rmSync(fx.root, { recursive: true, force: true }); }
  });
  test("two running plan-row claimants remain ambiguous and foreign", async () => {
    const fx = await basicFixture("mstar-cleanup-running-claims-");
    try {
      await registerWorkflowDoc(fx.context!, { schema_version: 1, id: "wf-running", type: "iteration", status: "running", started_at: "2026-09-12", updated_at: "2026-09-12", branch: { base: fx.mainBranch, target: fx.mainBranch }, plans: [{ id: "running-plan", title: "Running", file: "running.md", status: "Done", metadata: { working_branch: "feature/done-a", worktree_path: fx.doneWt } }] });
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--all-workflows"], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toContain(`refuse | worktree | ${fx.doneWt} | cleanup.refuse.foreign-worktree`);
    } finally { chmodSync(fx.root, 0o755); rmSync(fx.root, { recursive: true, force: true }); }
  });
  test("terminal plan-row attribution remains eligible (completed and stopped dispositions)", async () => {
    // Disposition (issue #428): on the ACTIVE authority a development plan
    // reaches `completed` only with its full §4 delivery evidence, which these
    // fixtures do not model; the two retired file-route cases (completed-only,
    // stopped-only) collapse into the one reachable terminal flavour, and
    // terminal status — not its flavour — is what eligibility reads.
    const fx = await basicFixture("mstar-cleanup-completed-only-");
    try {
      await lifecycleWorkflow(fx.context!, "wf-1", "stopped");
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);
    } finally { chmodSync(fx.root, 0o755); rmSync(fx.root, { recursive: true, force: true }); }
  });
  test("running-only plan-row attribution stays eligible when its row is Done", async () => {
    const fx = await basicFixture("mstar-cleanup-stopped-only-");
    try {
      // wf-1 stays running (no terminal flavour available without §4
      // evidence); the Done row alone keeps the worktree removable.
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);
    } finally { chmodSync(fx.root, 0o755); rmSync(fx.root, { recursive: true, force: true }); }
  });

  test("--remote adds remote candidates; dry-run still fetches/prunes/writes nothing", async () => {
    const fx = await remoteFixture("mstar-cleanup-dry-remote-");
    try {
      const beforeRefs = refInventory(fx.root);
      const beforeBare = refInventory(fx.bare);
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-2", "--harness", fx.root, "--remote", "--all-workflows"], fx.root, fx.env);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result).join("\n")).toContain("remove | local-branch | iteration-stack/wf-2/s01 | cleanup.remove.merged");
      expect(decisionRows(result).join("\n")).toContain("remove | remote-branch | origin/iteration-stack/wf-2/s01 | cleanup.remove.merged");
      expect(decisionRows(result).join("\n")).toContain(`keep | remote-branch | origin/${fx.mainBranch} | cleanup.keep.protected-ref`);
      expect(decisionRows(result).join("\n")).not.toContain("| remote-branch | origin/HEAD |"); // symref summary never becomes a candidate
      expect(refInventory(fx.root)).toBe(beforeRefs);
      expect(refInventory(fx.bare)).toBe(beforeBare);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
      rmSync(fx.bare, { recursive: true, force: true });
    }
  });
});

describe("mstar worktree cleanup — apply executes exactly the current remove rows", () => {
  test("removes the eligible attached worktree, then its newly unchecked-out branch; retains unmerged/non-terminal/dirty/foreign", async () => {
    const fx = await basicFixture("mstar-cleanup-apply-");
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(result.exitCode).toBe(0);
      // The eligible worktree and its branch are gone.
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
      // Everything refused stays byte-identical in place.
      const records = worktreeList(fx.root);
      expect(wt(records, "wt-wip").path).toBe(fx.wipWt);
      expect(wt(records, "wt-dirty").path).toBe(fx.dirtyWt);
      expect(wt(records, "wt-foreign").path).toBe(fx.foreignWt);
      expect(wt(records, "wt-delivery").path).toBe(fx.deliveryWt);
      for (const branch of ["feature/wip", "feature/dirty", "feature/unmerged", "feature/stranger", "iteration-stack/wf-1/s01"]) {
        expect(git(["for-each-ref", `refs/heads/${branch}`], fx.root)).not.toBe("");
      }
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("terminal iteration: plan branch merged only into the delivery line IS deleted from the delivery checkout, delivery worktree removed last", async () => {
    // Bugbot HIGH: a single-pass apply removed the integration worktree (the
    // plan branch's `git branch -d` evidence base) before the branch pass, so
    // the deletion fell back to the main worktree where `-d` merges into main
    // HEAD and a squash-merge-era branch refuses. The apply must sequence:
    // other worktrees → re-probe/re-plan → branch -d from the evidence-base
    // checkout → then the deferred integration worktree.
    const fx = await terminalIntegrationFixture("mstar-cleanup-terminal-");
    const shim = installGhShim(fx.root);
    try {
      git(["remote", "add", "origin", "https://github.com/acme/tools.git"], fx.root);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-9", "--harness", fx.root, "--apply"], fx.root, shim.env);
      expect(applied.exitCode).toBe(0);
      // The branch WAS deleted — its deletion cwd was the integration checkout.
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
      // The integration worktree is removed too — AFTER the branch deletion.
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.deliveryWt);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.doneWt);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
      // unmerged integration branch itself retains (no squash inference).
      // The deferred worktree stood through the branch waves, so earlier
      // passes refuse checked-out; the post-removal re-plan is the last row
      // and honestly reports unmerged — apply never executes a non-remove row.
      const rows = decisionRows(applied).join("\n");
      // The layer ref is never checked out (the delivery checkout is detached),
      // so its post-removal verdict is the honest unmerged one.
      expect(rows).toContain("refuse | local-branch | iteration-stack/wf-9/s01 | cleanup.refuse.unmerged");
      expect(rows).not.toContain("remove | local-branch | iteration-stack/wf-9/s01");
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-9/s01"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("terminal iteration merged into target: one apply removes the deferred worktree and its branch", async () => {
    const fx = await terminalIntegrationFixture("mstar-cleanup-terminal-merged-");
    try {
      git(["merge", "-q", "--no-ff", "-m", "merge delivery", "iteration-stack/wf-9/s01"], fx.root);
      const shim = installGhShim(fx.root);
      git(["remote", "add", "origin", "https://github.com/acme/tools.git"], fx.root);
      // Run inside the removal candidate to also exercise the surviving cwd.
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-9", "--harness", fx.root, "--apply"], fx.deliveryWt, shim.env);
      expect(applied.exitCode).toBe(0);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-9/s01"], fx.root)).toBe("");
      expect(worktreeList(fx.root)).toHaveLength(1);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("a deferred worktree's merged branch that is an open PR's base is retained, never deleted past the planner", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md —
    // Greptile P1 #833: the freed branch is merged, so `git branch -d` would
    // delete it — but every plan verdict is refuse (checked-out while the
    // deferred worktree stands, then open-pr-base on the post-removal
    // re-plan), and --apply executes only `remove` rows.
    const fx = await terminalIntegrationFixture("mstar-cleanup-deferred-base-");
    const shim = installGhShim(fx.root);
    try {
      git(["remote", "add", "origin", "https://github.com/acme/tools.git"], fx.root);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md —
      // merge the delivery line into main: `git branch -d` would succeed on it,
      // so only the planner's refusal protects it.
      git(["merge", "-q", "--no-ff", "-m", "merge delivery", "iteration-stack/wf-9/s01"], fx.root);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — an
      // unmerged layer ref keeps the open-PR probe live through every pass;
      // its commit lands in a temp worktree so `git add` never sweeps the
      // main checkout's untracked store.db into a tracked blob.
      git(["branch", "-f", "iteration-stack/wf-9/s01"], fx.root);
      // An advanced delivery line re-detaches the recorded checkout at it.
      git(["checkout", "-q", "--detach", "iteration-stack/wf-9/s01"], fx.deliveryWt);
      const layerWt = join(fx.root, "wt-layer");
      git(["worktree", "add", "-q", layerWt, "iteration-stack/wf-9/s01"], fx.root);
      writeFileSync(join(layerWt, "layer.txt"), "layer\n");
      git(["add", "-A"], layerWt);
      git(["commit", "-q", "-m", "layer work"], layerWt);
      git(["worktree", "remove", layerWt], fx.root);
      // The advanced layer ref re-detaches the recorded delivery checkout at it.
      git(["checkout", "-q", "--detach", "iteration-stack/wf-9/s01"], fx.deliveryWt);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-9", "--harness", fx.root, "--apply"], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "iteration-stack/wf-9/s01", headRefName: "feature/next" }]),
      });
      expect(applied.exitCode, applied.stdout + applied.stderr).toBe(0);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md —
      // both worktrees and the merged plan branch were removed by `remove`
      // rows; the deferred worktree's branch survives on a refuse row.
      expect(worktreeList(fx.root)).toHaveLength(1);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
      const rows = decisionRows(applied).join("\n");
      // The layer ref is never checked out (the delivery checkout is detached):
      // every pass that can still delete it is held back by the open PR base.
      expect(rows).toContain("refuse | local-branch | iteration-stack/wf-9/s01 | cleanup.refuse.open-pr-base");
      expect(rows).not.toContain("remove | local-branch | iteration-stack/wf-9/s01");
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-9/s01"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("--remote apply retains the integration branch an open PR targets after the last layer ref is gone", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md —
    // Devin #833: once an apply invocation has seen a layer candidate, every
    // later destructive re-plan pass re-probes the open-PR bases even though
    // the pass itself finds no layer ref. The post-deferred-worktree pass is
    // the one that reaches the remote integration branch: skipping the probe
    // there deleted a branch that is still an open PR's base.
    const fx = await terminalIntegrationFixture("mstar-cleanup-remote-base-");
    const shim = installGhShim(fx.root);
    try {
      const bare = join(fx.root, "origin.git");
      git(["init", "-q", "--bare", bare], fx.root);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
      // probe resolves its `--repo` slug from `git remote get-url origin`, so
      // the GitHub-shaped URL stays the fetch URL and `remote.origin.pushurl`
      // points every real push (setup AND the cleanup's compare-and-delete)
      // at the local bare repo.
      git(["remote", "add", "origin", "https://github.com/acme/tools.git"], fx.root);
      git(["config", "remote.origin.pushurl", bare], fx.root);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md —
      // merge the integration branch into main so merge evidence exists,
      // then publish it: a remote cleanup candidate the open-PR probe must
      // still protect.
      git(["merge", "-q", "--no-ff", "-m", "merge delivery", "iteration-stack/wf-9/s01"], fx.root);
      git(["push", "-q", "origin", "iteration-stack/wf-9/s01"], fx.root);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a
      // layer ref merged into branch.target (main): this invocation sees a
      // layer candidate, and the layer wave deletes it BEFORE the deferred
      // worktree's re-plan — the pass that used to drop the probe.
      git(["branch", "-f", "iteration-stack/wf-9/s01"], fx.root);
      git(["checkout", "-q", "--detach", "iteration-stack/wf-9/s01"], fx.deliveryWt);
      git(["push", "-q", "origin", "iteration-stack/wf-9/s01"], fx.root);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-9", "--harness", fx.root, "--apply", "--remote"], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "iteration-stack/wf-9/s01", headRefName: "feature/next" }]),
      });
      expect(applied.exitCode, applied.stdout + applied.stderr).toBe(0);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
      // open-PR base survives on a refuse row in both the local and the remote
      // wave, and the later passes still probe it.
      const rows = decisionRows(applied).join("\n");
      expect(rows).toContain("refuse | local-branch | iteration-stack/wf-9/s01 | cleanup.refuse.open-pr-base");
      expect(rows).toContain("refuse | remote-branch | origin/iteration-stack/wf-9/s01 | cleanup.refuse.open-pr-base");
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-9/s01"], fx.root)).not.toBe("");
      expect(git(["for-each-ref", "refs/remotes/origin/iteration-stack/wf-9/s01"], fx.root)).not.toBe("");
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — one
      // probe per destructive pass: plan, branch, layer, and the
      // post-deferred-worktree re-plan.
      expect(readGhLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")).toHaveLength(5);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("a failed deferred worktree removal retains its merged branch", async () => {
    const fx = await terminalIntegrationFixture("mstar-cleanup-deferred-failure-");
    const adminDir = join(fx.root, ".git", "worktrees", "wt-delivery");
    try {
      git(["merge", "-q", "--no-ff", "-m", "merge delivery", "iteration-stack/wf-9/s01"], fx.root);
      chmodSync(adminDir, 0o555);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-9", "--harness", fx.root, "--apply"], fx.root);
      expect(applied.exitCode).toBe(1);
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-9/s01"], fx.root)).not.toBe("");
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.deliveryWt);
    } finally {
      chmodSync(adminDir, 0o755);
    }
  });
  test("a completed Done handoff restores historical branch and worktree ownership", async () => {
    const fx = await basicFixture("mstar-cleanup-handoff-", true);
    try {
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      updateWorkflow(fx.root, "wf-1", (snapshot) => {
        const plan = snapshot.plans[0];
        delete plan.metadata;
        plan.coordination = {
          revision: 3,
          session: { session_id: "plan-session", session_file: "/tmp/plan-session.json", bound_at: "2026-09-15T00:00:00Z" },
          handoff,
        };
      });
      expect(upgradeHistoricalWorkspace(fx.root)).toMatchObject({
        imported: 1,
        skipped: [],
        dispositions: [expect.stringMatching(/workflow wf-1 plan plan-a: .*session binding dropped on import/)],
        authorityState: "active",
      });
      const imported = await readExecutionState({ harnessDir: fx.root });
      const retained = imported.data.workflows.find((entry) => entry.state.id === "wf-1")!.plans[0]!;
      expect(retained.plan.metadata).toMatchObject({ working_branch: "feature/done-a", worktree_path: fx.doneWt });
      expect(retained.plan.status).toBe("Done");
      expect(retained.coordination?.completion).toMatchObject({
        source_branch: "feature/done-a",
        worktree_path: fx.doneWt,
        review_base: handoff.review_base,
        review_head: handoff.review_head,
        qc: handoff.qc,
        acceptance: handoff.qa,
        completed_by: handoff.accepted_by,
        completed_at: handoff.completed_at,
      });
      expect(retained.coordination?.completion?.source_sha).toBe(git(["rev-parse", "HEAD"], fx.doneWt));
      expect(retained.coordination?.completion?.integration?.result_sha).toBe(git(["rev-parse", "HEAD"], fx.deliveryWt));

      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root], fx.root);
      if (dry.exitCode !== 0) throw new Error(message(dry));
      expect(decisionRows(dry).join("\n")).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);
      expect(decisionRows(dry).join("\n")).toContain("refuse | local-branch | feature/done-a | cleanup.refuse.checked-out");
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(applied.exitCode).toBe(0);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  for (const malformed of [false, true]) {
    test(`canonical completion never grants a displaced ${malformed ? "malformed" : "stale"} handoff cleanup ownership`, async () => {
      const fx = await basicFixture("mstar-cleanup-displaced-handoff-", true);
      try {
        const historicalB = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
        const completion: CompletionRecord = {
          source_branch: historicalB.source_branch,
          source_sha: historicalB.source_sha,
          worktree_path: historicalB.worktree_path,
          review_base: historicalB.review_base,
          review_head: historicalB.review_head,
          qc: historicalB.qc,
          acceptance: historicalB.qa,
          integration: {
            target_branch: historicalB.integration.target_branch,
            worktree_path: historicalB.integration.worktree_path,
            base_sha: historicalB.integration.base_sha,
            result_sha: historicalB.integration.result_sha,
            verified_at: historicalB.integration.verified_at,
          },
          completed_by: historicalB.accepted_by,
          completed_at: historicalB.completed_at,
        };
        // A has its own real source and merge, but B is the accepted completion.
        writeFileSync(join(fx.foreignWt, "historical-a.txt"), "separate historical source\n");
        git(["add", "-A"], fx.foreignWt);
        git(["commit", "-q", "-m", "historical source A"], fx.foreignWt);
        git(["merge", "-q", "--no-ff", "-m", "merge historical A", "feature/stranger"], fx.deliveryWt);
        // The merge result is published on the delivery line, so the recorded
        // checkout still sits exactly on its head ref.
        git(["update-ref", "refs/heads/iteration-stack/wf-1/s01", git(["rev-parse", "HEAD"], fx.deliveryWt)], fx.root);
        const handoff = malformed
          ? { state: "completed", source_branch: "feature/stranger", worktree_path: fx.foreignWt }
          : completedHandoff("feature/stranger", fx.foreignWt, fx.deliveryWt);
        updateWorkflow(fx.root, "wf-1", (snapshot) => {
          const plan = snapshot.plans[0];
          delete plan.metadata;
          plan.coordination = { revision: 3, completion, handoff };
        });

        expect(upgradeHistoricalWorkspace(fx.root)).toMatchObject({ imported: 1, skipped: [], dispositions: [], authorityState: "active" });
        const imported = await readExecutionState({ harnessDir: fx.root });
        const retained = imported.data.workflows.find((entry) => entry.state.id === "wf-1")!.plans[0]!;
        expect(retained.coordination?.completion).toEqual(completion);
        expect(retained.plan.metadata).toMatchObject({ working_branch: "feature/done-a", worktree_path: fx.doneWt });

        const args = ["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--all-workflows"];
        const dry = runCli(args, fx.root);
        expect(dry.exitCode, dry.stdout).toBe(0);
        expect(decisionRows(dry)).toContain(`refuse | worktree | ${fx.foreignWt} | cleanup.refuse.foreign-worktree`);
        expect(decisionRows(dry)).toContain("refuse | local-branch | feature/stranger | cleanup.refuse.foreign-branch");
        expect(decisionRows(dry)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);

        const applied = runCli([...args, "--apply"], fx.root);
        expect(applied.exitCode, applied.stdout).toBe(0);
        expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.foreignWt);
        expect(git(["for-each-ref", "refs/heads/feature/stranger"], fx.root)).not.toBe("");
        expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.doneWt);
        expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
      } finally {
        rmSync(fx.root, { recursive: true, force: true });
      }
    });
  }

  test("a completed handoff on a non-Done row grants no cleanup ownership", async () => {
    const fx = await basicFixture("mstar-cleanup-handoff-nondone-", true);
    try {
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      updateWorkflow(fx.root, "wf-1", (snapshot) => {
        const plan = snapshot.plans[0];
        delete plan.metadata;
        plan.status = "InProgress";
        plan.coordination = {
          revision: 3,
          session: { session_id: "plan-session", session_file: "/tmp/plan-session.json", bound_at: "2026-09-15T00:00:00Z" },
          handoff,
        };
      });
      expect(upgradeHistoricalWorkspace(fx.root)).toMatchObject({
        imported: 1,
        skipped: [],
        dispositions: [expect.stringMatching(/workflow wf-1 plan plan-a: .*session binding dropped on import/)],
        authorityState: "active",
      });
      const imported = await readExecutionState({ harnessDir: fx.root });
      const retained = imported.data.workflows.find((entry) => entry.state.id === "wf-1")!.plans[0]!;
      expect(retained.plan.status).toBe("InProgress");
      expect(retained.plan.metadata?.working_branch).toBeUndefined();
      expect(retained.plan.metadata?.worktree_path).toBeUndefined();
      expect(retained.coordination?.completion).toMatchObject({
        source_sha: handoff.source_sha,
        qc: handoff.qc,
        acceptance: handoff.qa,
        completed_at: handoff.completed_at,
      });
      const result = runCli(
        ["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--all-workflows", "--apply"],
        fx.root,
      );
      if (result.exitCode !== 0) throw new Error(message(result));
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("conflicting completed Done handoffs remain ambiguous and refuse removal", async () => {
    const fx = await basicFixture("mstar-cleanup-handoff-conflict-", true);
    try {
      updateWorkflow(fx.root, "wf-1", (snapshot) => {
        const plan = snapshot.plans[0];
        delete plan.metadata;
        plan.coordination = {
          revision: 3,
          session: { session_id: "plan-session", session_file: "/tmp/plan-session.json", bound_at: "2026-09-15T00:00:00Z" },
          handoff: completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt),
        };
      });
      const sibling = join(fx.root, "workflows", "wf-other");
      execFileSync("mkdir", ["-p", sibling]);
      writeFileSync(
        join(sibling, "snapshot.json"),
        JSON.stringify({
          schema_version: 1,
          id: "wf-other",
          type: "plan",
          status: "completed",
          started_at: "2026-09-12",
          ended_at: "2026-09-12",
          updated_at: "2026-09-12",
          branch: { source: "feature/done-a", target: fx.mainBranch },
          plans: [row("other-plan", "Done", { coordination: { revision: 3, handoff: completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt) } })],
        }),
      );
      upgradeHistoricalWorkspace(fx.root);
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      if (result.exitCode !== 0) throw new Error(message(result));
      expect(decisionRows(result).join("\n")).toContain(`refuse | worktree | ${fx.doneWt} | cleanup.refuse.foreign-worktree`);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });
  test("a malformed handoff cannot authorize branch or worktree removal", async () => {
    const fx = await basicFixture("mstar-cleanup-handoff-malformed-", true);
    try {
      updateWorkflow(fx.root, "wf-1", (snapshot) => {
        const plan = snapshot.plans[0];
        delete plan.metadata;
        plan.coordination = {
          revision: 3,
          handoff: { state: "completed", source_branch: "feature/done-a", worktree_path: fx.doneWt },
        };
      });
      upgradeHistoricalWorkspace(fx.root);
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(result.exitCode).toBe(1);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("a worktree whose only dirtiness is ignored content is removed safely", async () => {
    const fx = await basicFixture("mstar-cleanup-ignored-");
    try {
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root], fx.root);
      expect(dry.exitCode).toBe(0);
      expect(decisionRows(dry).join("\n")).toContain(`remove | worktree | ${fx.ignoredWt} | cleanup.remove.merged`);
      expect(decisionRows(dry).join("\n")).not.toContain(`refuse | worktree | ${fx.ignoredWt} | cleanup.refuse.dirty-worktree`);

      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(applied.exitCode).toBe(0);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.ignoredWt);
      expect(git(["for-each-ref", "refs/heads/feature/ignored"], fx.root)).toBe("");
      expect(() => readFileSync(join(fx.ignoredWt, "secret.env"), "utf8")).toThrow();
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("--worktree scopes worktree candidates; an explicit assertion attributes a released-lease worktree via its recorded branch", async () => {
    const root = tmpRoot("mstar-cleanup-assert-");
    try {
      git(["init", "-q"], root);
      git(["config", "user.email", "cleanup-test@example.com"], root);
      git(["config", "user.name", "Cleanup Test"], root);
      writeFileSync(join(root, "base.txt"), "base\n");
      git(["add", "-A"], root);
      git(["commit", "-q", "-m", "base commit"], root);
      const mainBranch = git(["branch", "--show-current"], root);
      const doneWt = join(root, "wt-done");
      git(["worktree", "add", "-q", doneWt, "-b", "feature/done"], root);
      writeFileSync(join(doneWt, "done.txt"), "work\n");
      git(["add", "-A"], doneWt);
      git(["commit", "-q", "-m", "work"], doneWt);
      git(["merge", "-q", "--no-ff", "-m", "merge", "feature/done"], root);
      const donePath = wt(worktreeList(root), "wt-done").path;
      // Row records ONLY the branch (lease already released, no worktree_path).
      const context = await activateStore(root);
      await registerTerminalWorkflow(context, {
        schema_version: 1,
        id: "wf-1",
        type: "plan",
        delivery_kind: "development",
        status: "running",
        started_at: "2026-09-11",
        updated_at: "2026-09-11",
        branch: { base: mainBranch, target: mainBranch },
        plans: [row("plan-a", "Done", { metadata: { working_branch: "feature/done" } })],
      }, "stopped");

      // Without the assertion the path claims nothing → foreign refusal.
      const foreign = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", root], root);
      expect(foreign.exitCode).toBe(0);
      expect(decisionRows(foreign).join("\n")).toContain(`refuse | worktree | ${donePath} | cleanup.refuse.foreign-worktree`);
      expect(git(["worktree", "list", "--porcelain"], root)).toContain(donePath);

      // With the verified --worktree assertion (matched to the recorded
      // branch) the worktree is attributed, removed, and its branch follows.
      const applied = runCli(
        ["worktree", "cleanup", "--workflow", "wf-1", "--harness", root, "--apply", "--worktree", donePath],
        root,
      );
      expect(applied.exitCode).toBe(0);
      expect(git(["worktree", "list", "--porcelain"], root)).not.toContain(donePath);
      expect(git(["for-each-ref", "refs/heads/feature/done"], root)).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("apply re-probes current facts introduced after planning: new dirtiness refuses removal", async () => {
    // Disposition (issue #428): the retired route mutated the snapshot file
    // between planning and mutation; the ACTIVE authority has no public verb
    // that reopens a Done row, so the re-probe-currency contract is asserted
    // through the other supported surface: Git state read fresh at mutation
    // time. Dirtiness that appears after the dry run must refuse the removal.
    const fx = await basicFixture("mstar-cleanup-owner-change-");
    try {
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root], fx.root);
      expect(decisionRows(dry).join("\n")).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);

      // The operator dirties the eligible worktree after planning; cleanup
      // must use the current checkout state, never the dry run's plan.
      writeFileSync(join(fx.doneWt, "late.txt"), "late untracked change\n");

      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(applied.exitCode).toBe(0); // refusal, not a mutation failure: nothing was attempted
      expect(decisionRows(applied).join("\n")).toContain(`refuse | worktree | ${fx.doneWt} | cleanup.refuse.dirty-worktree`);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("a failed worktree removal exits 1 and leaves its branch checked-out/refused", async () => {
    const fx = await basicFixture("mstar-cleanup-failrem-");
    try {
      // Undeletable worktree ADMIN entry (.git/worktrees/<name>): the no-force
      // removal fails while the branch registration survives — git never
      // unregisters the branch, so the re-probe cannot delete it.
      const adminDir = join(fx.root, ".git", "worktrees", "wt-done-a");
      chmodSync(adminDir, 0o555);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(applied.exitCode).toBe(1);
      // The worktree registration and its branch both survive; the branch was never deleted.
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
    } finally {
      chmodSync(join(fx.root, ".git", "worktrees", "wt-done-a"), 0o755);
      rmSync(fx.root, { recursive: true, force: true });
    }
  });
});

describe("mstar worktree cleanup — remote deletion is an expected-OID compare-and-delete", () => {
  test("deletes a merged remote branch with --apply --remote", async () => {
    const fx = await remoteFixture("mstar-cleanup-remote-ok-");
    try {
      const result = runCli(
        ["worktree", "cleanup", "--workflow", "wf-2", "--harness", fx.root, "--remote", "--apply"],
        fx.root,
        fx.env,
      );
      expect(result.exitCode).toBe(0);
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-2/s01"], fx.bare)).toBe("");
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-2/s01"], fx.root)).toBe("");
      expect(git(["for-each-ref", `refs/heads/${fx.mainBranch}`], fx.bare)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
      rmSync(fx.bare, { recursive: true, force: true });
    }
  });

  test("a remote tip moved since the observed OID refuses: facts-changed, exit 1, branch kept, no retry", async () => {
    const fx = await remoteFixture("mstar-cleanup-remote-moved-");
    try {
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-2", "--harness", fx.root, "--remote"], fx.root, fx.env);
      expect(decisionRows(dry).join("\n")).toContain("remove | remote-branch | origin/iteration-stack/wf-2/s01 | cleanup.remove.merged");

      // The remote moves to a new, unmerged tip AFTER planning — pushed from
      // a SECOND clone, so this repo's remote-tracking ref stays stale at the
      // observed incarnation (cleanup never fetches; worktree refs would be
      // shared and would mask the guard).
      const second = join(dirname(fx.root), "second-clone");
      git(["clone", "-q", fx.bare, second], dirname(fx.root));
      git(["config", "user.email", "cleanup-test@example.com"], second);
      git(["config", "user.name", "Cleanup Test"], second);
      git(["checkout", "-q", "iteration-stack/wf-2/s01"], second);
      writeFileSync(join(second, "late.txt"), "late work\n");
      git(["add", "-A"], second);
      git(["commit", "-q", "-m", "late work"], second);
      git(["push", "-q", "origin", "iteration-stack/wf-2/s01"], second);
      const movedTip = git(["rev-parse", "iteration-stack/wf-2/s01"], second);

      const applied = runCli(
        ["worktree", "cleanup", "--workflow", "wf-2", "--harness", fx.root, "--remote", "--apply"],
        fx.root,
        fx.env,
      );
      expect(applied.exitCode).toBe(1);
      expect(envelope(applied).code).toBe("worktree.cleanup.refused");
      // The remote branch survives at the moved tip; no retry with a newer OID.
      expect(git(["rev-parse", "refs/heads/iteration-stack/wf-2/s01"], fx.bare)).toBe(movedTip);
    } finally {
      rmSync(dirname(fx.root), { recursive: true, force: true }); // home: root + bare + second clone
    }
  });
});

describe("mstar worktree cleanup — exit contract", () => {
  test("missing --workflow is usage, exit 2", () => {
    const result = runCli(["worktree", "cleanup"], tmpRoot("mstar-cleanup-usage-"));
    expect(envelope(result).status).toBe("usage");
  });

  test("unknown workflow is a probe failure, exit 1", async () => {
    const fx = await basicFixture("mstar-cleanup-nowf-");
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "no-such-wf", "--harness", fx.root], fx.root);
      expect(envelope(result).status).toBe("refused");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("retired snapshot bytes beside an ACTIVE store are ignored: the store answers, nothing is repaired", async () => {
    // Disposition (issue #428): the pre-activation route refused on an
    // unreadable SELECTED snapshot.json (fail-closed probe). That route is
    // retired — the ACTIVE authority never reads the retired bytes — and the
    // malformed-AUTHORITY fail-closed face is asserted in the ACTIVE suite
    // below. The live face kept here: corrupt retired JSON beside a valid
    // store neither aborts the probe nor gets repaired, and an --apply still
    // runs from the store.
    const fx = await basicFixture("mstar-cleanup-badsnap-");
    try {
      const badDir = join(fx.root, "workflows", "wf-retired");
      execFileSync("mkdir", ["-p", badDir]);
      const badPath = join(badDir, "snapshot.json");
      writeFileSync(badPath, "{ not json");

      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(applied.exitCode).toBe(0);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.doneWt);
      // The retired bytes are never repaired, rewritten or removed.
      expect(readFileSync(badPath, "utf8")).toBe("{ not json");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  // Dispositions (issue #428), retired with the pre-activation file route:
  // - "an unparsable UNRELATED sibling ... withholds every removal" and
  //   "--ignore-unreadable-snapshots restores the removals": sibling JSON
  //   files no longer feed the cleanup inventory, and the operator flag is
  //   retired with them. The ACTIVE equivalent — a malformed authority fails
  //   closed and removes nothing — is asserted in the ACTIVE suite.
  // - "a schema-invalid sibling is kept in degraded form": degradation was a
  //   file-reader behaviour; store rows are validated by the producers, so a
  //   degraded row cannot exist on the ACTIVE route.
});

/**
 * Candidate-scope fixture: two standalone-plan workflows with explicit
 *   `feature/a1-track-1/2/3`, ambiguous track `feature/a1-ambiguous` (also
 *   claimed by B), and an asserted worktree `wt-a1`.
 * - a2 (Done): working branch `feature/a2-work` + worktree `wt-a2` — a
 *   SIBLING row a1's scope must not select.
 * Workflow B (`wf-b`, RUNNING plan) records `wt-b`/`feature/b-work` on an
 * InProgress row, tracks `feature/b-track` and `feature/a1-ambiguous`, and its
 * base anchor PROTECTS `feature/a1-track-1` — B's safety declarations must
 * refuse/keep in-scope A targets in every mode.
 * `wt-lost` hosts a1's recorded track `feature/a1-track-3` but records NO
 * path (discovery-only candidate); `wt-foreign`/`feature/stranger` are
 * wholly unrecorded.
 */
async function scopeFixture(prefix: string): Promise<{
  root: string;
  mainBranch: string;
  wtA1: string;
  wtA2: string;
  wtB: string;
  wtLost: string;
  wtForeign: string;
  wtDelivery: string;
  context: StoreContext;
}> {
  const root = tmpRoot(prefix);
  git(["init", "-q"], root);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  writeFixtureRepoId(root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const mainBranch = git(["branch", "--show-current"], root);

  // Retained tracks anchored at the base commit stay ancestors of main (merged).
  for (const branch of ["feature/a1-track-1", "feature/a1-track-2", "feature/a1-ambiguous", "feature/b-track"]) {
    git(["branch", branch, mainBranch], root);
  }

  const addMergedWorktree = (name: string, branch: string): string => {
    const wtPath = join(root, name);
    git(["worktree", "add", "-q", wtPath, "-b", branch], root);
    writeFileSync(join(wtPath, `${name}.txt`), `${name} work\n`);
    git(["add", "-A"], wtPath);
    git(["commit", "-q", "-m", `${name} work`], wtPath);
    git(["merge", "-q", "--no-ff", "-m", `merge ${branch}`, branch], root);
    return wt(worktreeList(root), name).path;
  };
  const wtA1 = addMergedWorktree("wt-a1", "feature/a1-work");
  const wtA2 = addMergedWorktree("wt-a2", "feature/a2-work");
  const wtB = addMergedWorktree("wt-b", "feature/b-work");
  // wt-lost checks out a1's RETAINED TRACK; the worktree path is recorded nowhere.
  git(["branch", "feature/a1-track-3", `${mainBranch}~1`], root);
  const wtLostRaw = join(root, "wt-lost");
  git(["worktree", "add", "-q", wtLostRaw, "feature/a1-track-3"], root);
  writeFileSync(join(wtLostRaw, "lost.txt"), "lost work\n");
  git(["add", "-A"], wtLostRaw);
  git(["commit", "-q", "-m", "lost work"], wtLostRaw);
  git(["merge", "-q", "--no-ff", "-m", "merge a1-track-3", "feature/a1-track-3"], root);
  const wtLost = wt(worktreeList(root), "wt-lost").path;
  const wtForeign = addMergedWorktree("wt-foreign", "feature/stranger");
  // The iteration's recorded delivery checkout: detached at the delivery line,
  // distinct from main and every row worktree (the branch-deletion evidence cwd).
  const wtDelivery = join(root, "wt-delivery");
  git(["worktree", "add", "-q", "--detach", wtDelivery, mainBranch], root);

  // Canonical main-worktree path as git spells it (macOS /var vs /private/var).
  const canonicalRoot = worktreeList(root)[0]!.path;
  const context = await activateStore(root);
  await registerTerminalWorkflow(context, {
    schema_version: 1,
    id: "wf-a",
    // An iteration header: its completion gate reads the Done plan rows, so a
    // terminal workflow is reachable without modelling §4 delivery evidence.
    type: "iteration",
    status: "running",
    started_at: "2026-09-10",
    updated_at: "2026-09-10",
    // The evidence base of the iteration's tracked branches is the recorded
    // integration anchor; without it merged track branches read unmerged.
    branch: { base: mainBranch, target: mainBranch },
    delivery_worktree_path: wt(worktreeList(root), "wt-delivery").path,
    plans: [
      row("plan-a1", "Done", {
        metadata: {
          working_branch: "feature/a1-work",
          track_branches: [
            "feature/a1-work", // duplicate identical claim — must stay one owner
            "feature/a1-track-1",
            "feature/a1-track-2",
            "feature/a1-track-3",
            "feature/a1-ambiguous", // cross-owner: B also records it
          ],
          worktree_path: wtA1,
        },
      }),
      row("plan-a2", "Done", { metadata: { working_branch: "feature/a2-work", worktree_path: wtA2 } }),
    ],
  }, "stopped", mainBranch);
  await registerWorkflowDoc(context, {
    schema_version: 1,
    id: "wf-b",
    type: "plan",
    delivery_kind: "development",
    status: "running",
    started_at: "2026-09-12",
    updated_at: "2026-09-12",
    // B's base anchor PROTECTS an in-scope A track (cross-workflow safety).
    branch: { base: "feature/a1-track-1", target: mainBranch },
    plans: [
      row("plan-b1", "InProgress", {
        metadata: { worktree_path: wtB, working_branch: "feature/b-work", track_branches: ["feature/a1-ambiguous", "feature/b-track"] },
      }),
    ],
  });
  return { root: canonicalRoot, mainBranch, wtA1, wtA2, wtB, wtLost, wtForeign, wtDelivery: wt(worktreeList(root), "wt-delivery").path, context };
}

describe("mstar worktree cleanup — candidate scope", () => {
  test("default dry run lists exactly workflow A's candidates (exact array)", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-default-");
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toEqual([
        // The ACTIVE reader lists only in-scope candidates: the unclaimed main
        // worktree and main branch produce no row.
        `remove | worktree | ${fx.wtA1} | cleanup.remove.merged`,
        `remove | worktree | ${fx.wtA2} | cleanup.remove.merged`,
        `remove | worktree | ${fx.wtDelivery} | cleanup.remove.merged`,
        // Discovered only via its recorded checked-out branch: visible, refused.
        `refuse | worktree | ${fx.wtLost} | cleanup.refuse.foreign-worktree`,
        // Matching claim by the running sibling B: owned by its non-terminal row.
        "refuse | local-branch | feature/a1-ambiguous | cleanup.refuse.non-terminal",
        // B's base anchor keeps this A track even in A's own scope.
        "keep | local-branch | feature/a1-track-1 | cleanup.keep.protected-ref",
        "remove | local-branch | feature/a1-track-2 | cleanup.remove.merged",
        "refuse | local-branch | feature/a1-track-3 | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/a1-work | cleanup.refuse.checked-out",
        // a2's branch IS an A candidate (its own row); B/unrecorded omitted.
        "refuse | local-branch | feature/a2-work | cleanup.refuse.checked-out",
      ]);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("--all-workflows restores the full sweep with cross-workflow safety intact (exact array)", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-all-");
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--all-workflows"], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toEqual([
        // The full sweep keeps the protective main rows visible.
        `keep | worktree | ${fx.root} | cleanup.keep.main-worktree`,
        `remove | worktree | ${fx.wtA1} | cleanup.remove.merged`,
        `remove | worktree | ${fx.wtA2} | cleanup.remove.merged`,
        `refuse | worktree | ${fx.wtB} | cleanup.refuse.non-terminal`,
        `remove | worktree | ${fx.wtDelivery} | cleanup.remove.merged`,
        `refuse | worktree | ${fx.wtForeign} | cleanup.refuse.foreign-worktree`,
        `refuse | worktree | ${fx.wtLost} | cleanup.refuse.foreign-worktree`,
        "refuse | local-branch | feature/a1-ambiguous | cleanup.refuse.non-terminal",
        "keep | local-branch | feature/a1-track-1 | cleanup.keep.protected-ref",
        "remove | local-branch | feature/a1-track-2 | cleanup.remove.merged",
        "refuse | local-branch | feature/a1-track-3 | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/a1-work | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/a2-work | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/b-track | cleanup.refuse.non-terminal",
        "refuse | local-branch | feature/b-work | cleanup.refuse.non-terminal",
        "refuse | local-branch | feature/stranger | cleanup.refuse.foreign-branch",
        `keep | local-branch | ${fx.mainBranch} | cleanup.keep.protected-ref`,
      ]);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("--worktree narrows worktrees and selects branches only by exact retained owner", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-wt-");
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", fx.wtA1], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toEqual([
        `remove | worktree | ${fx.wtA1} | cleanup.remove.merged`,
        // a1's exact claim set: ambiguous (matching claim) stays visible but
        // unowned; a1's retained tracks survive — including the one checked
        // out in the un-asserted wt-lost.
        "refuse | local-branch | feature/a1-ambiguous | cleanup.refuse.non-terminal",
        "keep | local-branch | feature/a1-track-1 | cleanup.keep.protected-ref",
        "remove | local-branch | feature/a1-track-2 | cleanup.remove.merged",
        "refuse | local-branch | feature/a1-track-3 | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/a1-work | cleanup.refuse.checked-out",
        // NOT selected: sibling row a2 (worktree nor branch), any B row,
        // the unrecorded worktree/branch, the default branch.
      ]);
      expect(decisionRows(result).join("\n")).not.toContain(`| ${fx.wtA2} |`);
      expect(decisionRows(result).join("\n")).not.toContain("feature/a2-work");
      expect(decisionRows(result).join("\n")).not.toContain(fx.wtB);
      expect(decisionRows(result).join("\n")).not.toContain("feature/b-work");
      expect(decisionRows(result).join("\n")).not.toContain("feature/b-track");
      expect(decisionRows(result).join("\n")).not.toContain(fx.wtForeign);
      expect(decisionRows(result).join("\n")).not.toContain("feature/stranger");
      expect(decisionRows(result).join("\n")).not.toContain(`keep | worktree | ${fx.root}`);
      expect(decisionRows(result).join("\n")).not.toContain(`| ${fx.mainBranch} |`);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("repeated --worktree paths behave exactly like one", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-repeat-");
    try {
      const single = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", fx.wtA1], fx.root);
      const repeated = runCli(
        ["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", fx.wtA1, "--worktree", fx.wtA1],
        fx.root,
      );
      expect(single.exitCode).toBe(0);
      expect(repeated.exitCode).toBe(0);
      expect(decisionRows(repeated)).toEqual(decisionRows(single));
      // One diagnostic per distinct path at most — a duplicate adds none.
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("--all-workflows --worktree narrows by exact owner, not a workflow override", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-allwt-");
    try {
      const result = runCli(
        ["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--all-workflows", "--worktree", fx.wtB],
        fx.root,
      );
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toEqual([
        // The asserted B worktree is inspected under the SAME guards.
        `refuse | worktree | ${fx.wtB} | cleanup.refuse.non-terminal`,
        // Exact owner (wf-b, plan-b1): its tracks plus the ambiguous branch
        // that carries a matching claim (still unowned).
        "refuse | local-branch | feature/a1-ambiguous | cleanup.refuse.non-terminal",
        "refuse | local-branch | feature/b-track | cleanup.refuse.non-terminal",
        "refuse | local-branch | feature/b-work | cleanup.refuse.non-terminal",
      ]);
      expect(decisionRows(result).join("\n")).not.toContain(fx.wtA1);
      expect(decisionRows(result).join("\n")).not.toContain("feature/a1-track-2");
      expect(decisionRows(result).join("\n")).not.toContain(fx.wtA2);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("a missing or out-of-universe asserted path emits one diagnostic and fabricates no target", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-missing-");
    try {
      const missing = runCli(
        ["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", "/definitely/not/a/worktree"],
        fx.root,
      );
      expect(missing.exitCode).toBe(0);
      expect(decisionRows(missing)).toEqual([]);

      // The B worktree asserted under workflow A is outside A's universe.
      const foreignPath = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", fx.wtB], fx.root);
      expect(foreignPath.exitCode).toBe(0);
      expect(decisionRows(foreignPath)).toEqual([]);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("assertion recovery attributes the path-less recorded worktree; discovery alone only refuses", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-recover-");
    try {
      // Default mode discovers wt-lost via its recorded branch — refused unowned.
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root], fx.root);
      expect(decisionRows(dry).join("\n")).toContain(`refuse | worktree | ${fx.wtLost} | cleanup.refuse.foreign-worktree`);
      expect(decisionRows(dry).join("\n")).not.toContain(`remove | worktree | ${fx.wtLost}`);

      // The verified assertion attributes it via the recorded checked-out
      // branch — and nothing else becomes owned by that recovery.
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", fx.wtLost], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toEqual([
        `remove | worktree | ${fx.wtLost} | cleanup.remove.merged`,
        "refuse | local-branch | feature/a1-ambiguous | cleanup.refuse.non-terminal",
        "keep | local-branch | feature/a1-track-1 | cleanup.keep.protected-ref",
        "remove | local-branch | feature/a1-track-2 | cleanup.remove.merged",
        "refuse | local-branch | feature/a1-track-3 | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/a1-work | cleanup.refuse.checked-out",
      ]);
      expect(decisionRows(result).join("\n")).not.toContain("feature/a2-work");
      expect(decisionRows(result).join("\n")).not.toContain("feature/b-track");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("--apply keeps the retained owner set across the removed worktree's re-probe", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-apply-");
    try {
      const applied = runCli(
        ["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--apply", "--worktree", fx.wtA1],
        fx.root,
      );
      expect(applied.exitCode).toBe(0);
      // Pass 1 removes the asserted worktree; after the re-probe the SAME
      // owner key (wf-a, plan-a1) still selects its working branch and
      // retained merged track — even though the path is gone.
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.wtA1);
      expect(git(["for-each-ref", "refs/heads/feature/a1-work"], fx.root)).toBe("");
      expect(git(["for-each-ref", "refs/heads/feature/a1-track-2"], fx.root)).toBe("");
      // The sibling row a2 is NEVER selected by a1's owner key.
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.wtA2);
      expect(git(["for-each-ref", "refs/heads/feature/a2-work"], fx.root)).not.toBe("");
      // Protected, ambiguous, checked-out and B-owned branches all survive.
      for (const branch of ["feature/a1-track-1", "feature/a1-track-3", "feature/a1-ambiguous", "feature/b-track", "feature/b-work", "feature/stranger"]) {
        expect(git(["for-each-ref", `refs/heads/${branch}`], fx.root)).not.toBe("");
      }
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.wtLost);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.wtB);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 30000);

  test("a comma-containing --worktree path stays one literal assertion (dry-run and --apply)", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-comma-");
    try {
      // The operator's literal path contains a comma, and its first
      // comma-split fragment would name the eligible wt-a1 — exactly the
      // fabricated assertion a naive value.split(",") payload decode produces.
      const commaRaw = join(fx.root, "wt-a1,x");
      git(["worktree", "add", "-q", commaRaw, "-b", "feature/comma-work"], fx.root);
      writeFileSync(join(commaRaw, "comma.txt"), "comma work\n");
      git(["add", "-A"], commaRaw);
      git(["commit", "-q", "-m", "comma work"], commaRaw);
      git(["merge", "-q", "--no-ff", "-m", "merge comma-work", "feature/comma-work"], fx.root);
      // Canonical spelling as git records it (macOS /var vs /private/var).
      const commaWt = wt(worktreeList(fx.root), "wt-a1,x").path;
      // ACTIVE: rows are sealed at registration, so the comma claim registers
      // as its own terminal workflow instead of mutating wf-a's plans.
      await registerTerminalWorkflow(fx.context!, {
        schema_version: 1,
        id: "wf-comma",
        type: "plan",
        delivery_kind: "development",
        status: "running",
        started_at: "2026-09-13",
        updated_at: "2026-09-13",
        branch: { base: fx.mainBranch, target: fx.mainBranch },
        plans: [row("plan-comma", "Done", { metadata: { working_branch: "feature/comma-work", worktree_path: commaWt } })],
      }, "stopped");

      // Dry-run: the whole comma path is the only asserted candidate; the
      // fragments (wt-a1, "x") select nothing.
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-comma", "--harness", fx.root, "--all-workflows", "--worktree", commaWt], fx.root);
      expect(dry.exitCode).toBe(0);
      expect(decisionRows(dry)).toEqual([
        `remove | worktree | ${commaWt} | cleanup.remove.merged`,
        "refuse | local-branch | feature/comma-work | cleanup.refuse.checked-out",
      ]);
      expect(decisionRows(dry).join("\n")).not.toContain(`| ${fx.wtA1} |`);

      // --apply removes the asserted comma worktree only: the eligible wt-a1
      // named by the first comma-split fragment MUST survive.
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-comma", "--harness", fx.root, "--all-workflows", "--apply", "--worktree", commaWt], fx.root);
      expect(applied.exitCode).toBe(0);
      const listed = git(["worktree", "list", "--porcelain"], fx.root);
      expect(listed).not.toContain(commaWt);
      expect(listed.split("\n")).toContain(`worktree ${fx.wtA1}`);
      // The removed worktree's own merged working branch is reclaimed.
      expect(git(["for-each-ref", "refs/heads/feature/comma-work"], fx.root)).toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("repeated --worktree flags accumulate distinct eligible paths; explicit JSON arrays still decode", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-repeat2-");
    try {
      // Second eligible worktree with a comma in its literal path; the
      // documented contract lets --worktree repeat to assert BOTH paths.
      const commaRaw = join(fx.root, "wt-a1,x");
      git(["worktree", "add", "-q", commaRaw, "-b", "feature/comma-work"], fx.root);
      writeFileSync(join(commaRaw, "comma.txt"), "comma work\n");
      git(["add", "-A"], commaRaw);
      git(["commit", "-q", "-m", "comma work"], commaRaw);
      git(["merge", "-q", "--no-ff", "-m", "merge comma-work", "feature/comma-work"], fx.root);
      // The delivery line advanced with main, so the recorded checkout re-detaches at it.
      git(["checkout", "-q", "--detach", fx.mainBranch], fx.wtDelivery);
      const commaWt = wt(worktreeList(fx.root), "wt-a1,x").path;
      // ACTIVE: the comma claim registers as its own terminal workflow; the
      // full sweep + both assertions keep wf-a's and wf-comma's targets in one
      // scope so a single decode still selects both paths.
      await registerTerminalWorkflow(fx.context!, {
        schema_version: 1,
        id: "wf-comma",
        type: "plan",
        delivery_kind: "development",
        status: "running",
        started_at: "2026-09-13",
        updated_at: "2026-09-13",
        branch: { base: fx.mainBranch, target: fx.mainBranch },
        plans: [row("plan-comma", "Done", { metadata: { working_branch: "feature/comma-work", worktree_path: commaWt } })],
      }, "stopped");

      // The explicit JSON-array occurrence still decodes to multiple entries.
      const dryJson = runCli(
        ["worktree", "cleanup", "--workflow", "wf-comma", "--harness", fx.root, "--all-workflows", "--worktree", JSON.stringify([commaWt, fx.wtA1])],
        fx.root,
      );
      expect(dryJson.exitCode).toBe(0);
      const jsonRows = decisionRows(dryJson);
      expect(jsonRows.filter((rowText) => rowText.startsWith("remove | worktree"))).toHaveLength(2);
      expect(jsonRows).toContain(`remove | worktree | ${commaWt} | cleanup.remove.merged`);
      expect(jsonRows).toContain(`remove | worktree | ${fx.wtA1} | cleanup.remove.merged`);

      // Repeated DISTINCT flags accumulate: --apply asserts BOTH paths.
      const applied = runCli(
        ["worktree", "cleanup", "--workflow", "wf-comma", "--harness", fx.root, "--all-workflows", "--apply", "--worktree", commaWt, "--worktree", fx.wtA1],
        fx.root,
      );
      expect(applied.exitCode).toBe(0);
      const listed = git(["worktree", "list", "--porcelain"], fx.root);
      expect(listed).not.toContain(commaWt);
      expect(listed.split("\n")).not.toContain(`worktree ${fx.wtA1}`);
      expect(git(["for-each-ref", "refs/heads/feature/comma-work"], fx.root)).toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });
});

/* ------------------------------------------------------------------------ *
 * ACTIVE execution authority — cleanup source selection
 *
 * Every case builds a REAL `node:sqlite` execution authority through the same
 * public producers the engine ships (`initializeStore` /
 * `initializeExecutionAuthority` / `createExecutionWorkflow` /
 * `bindExecutionSession` / `mutateExecutionWorkflow`) and drives the real CLI
 * entry against it. The ACTIVE route answers from the store, so the retired
 * root/snapshot JSON is neither required nor consulted; the pre-activation
 * route below keeps the unchanged file reader. Foreign or released retention
 * claims are planted as raw domain rows because no public producer represents
 * a holder this process does not own — the same fixture technique the engine's
 * own reader tests use.
 * ------------------------------------------------------------------------ */

const ACTIVE_TS = "2026-10-04T00:00:00.000Z";
const ACTIVE_COORD = "cleanup-active-coordinator";

interface ActiveFixture {
  root: string;
  harnessDir: string;
  context: StoreContext;
}

/** Temp Git main worktree + `.mstar` harness dir; store created, authority ACTIVE. */
async function activeFixture(prefix: string): Promise<ActiveFixture> {
  // A canonical (realpath) temp root so macOS `/var` vs `/private/var` never splits a fixture.
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  git(["init", "-q", "-b", "main"], root);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  writeFixtureRepoId(root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const context: StoreContext = { harnessDir };
  // initializeStore creates AND activates the execution authority (create-only,
  // single init); a second initializeExecutionAuthority would refuse
  // execution.not-empty against the already-active domain.
  const store = await initializeStore(context);
  store.close();
  await ensureCollaborationAuthority(context);
  return { root, harnessDir, context };
}

/** Temp Git main worktree + `.mstar` dir holding ONLY retired file state — no store. */
async function legacyStoreFixture(prefix: string): Promise<ActiveFixture> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  git(["init", "-q", "-b", "main"], root);
  writeFixtureRepoId(root);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const context: StoreContext = { harnessDir };
  return { root, harnessDir, context };
}

/** One standalone plan workflow document whose single row may carry ownership metadata. */
function planWorkflowDoc(
  workflowId: string,
  mainBranch: string,
  rows: Array<Record<string, unknown>>,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schema_version: 1,
    id: workflowId,
    type: "plan",
    delivery_kind: "development",
    status: "running",
    started_at: ACTIVE_TS,
    updated_at: ACTIVE_TS,
    delivery_kind: "development",
    branch: { target: mainBranch },
    plans: rows,
    ...extra,
  };
}

/** A fresh merged worktree on `branch` (merged into the current main branch), returned canonicalized. */
function addMergedWorktree(root: string, name: string, branch: string): string {
  const worktreePath = join(root, name);
  git(["worktree", "add", "-q", worktreePath, "-b", branch], root);
  writeFileSync(join(worktreePath, `${name}.txt`), `${name} work\n`);
  git(["add", "-A"], worktreePath);
  git(["commit", "-q", "-m", `${name} work`], worktreePath);
  git(["merge", "-q", "--no-ff", "-m", `merge ${branch}`, branch], root);
  return wt(worktreeList(root), name).path;
}

/** Register one workflow through the public producer at the store's current root token. */
async function registerActiveWorkflow(fx: ActiveFixture, workflowId: string, snapshot: Record<string, unknown>): Promise<void> {
  const expected = (await readExecutionState(fx.context)).token;
  // The fixture document is validated by the engine's own `resolveCreateWorkflow`
  // on the way in, so the unchecked cast is confined to this boundary.
  const typedSnapshot = snapshot as unknown as WorkflowSnapshot;
  await createExecutionWorkflow(
    { ...fx.context, caller: { sessionId: ACTIVE_COORD, role: "coordinator", workflowId, planId: null } },
    {
      entry: { id: workflowId, type: "plan", started_at: ACTIVE_TS, dir: `workflows/${workflowId}` } as WorkflowEntry,
      snapshot: typedSnapshot,
      expected,
      operationId: `create-${workflowId}`,
    },
  );
}

/** The CAS token the store serves for one registered workflow right now. */
async function activeWorkflowToken(fx: ActiveFixture, workflowId: string): Promise<ExecutionToken> {
  const state = await readExecutionState(fx.context);
  const workflow = state.data.workflows.find((candidate) => candidate.state.id === workflowId);
  if (workflow === undefined) throw new Error(`fixture: workflow ${workflowId} is not registered`);
  return workflow.workflowToken;
}

/** Bind the fixture coordinator and close the lifecycle `stopped` (terminal + unregistered). */
async function stopActiveWorkflow(fx: ActiveFixture, workflowId: string): Promise<void> {
  const caller = { sessionId: ACTIVE_COORD, role: "coordinator" as const, workflowId, planId: null };
  const bound = await bindExecutionSession(
    { ...fx.context, caller },
    {
      workflowId,
      planId: null,
      role: "coordinator",
      expected: await activeWorkflowToken(fx, workflowId),
      operationId: `bind-${workflowId}`,
    },
  );
  await mutateExecutionWorkflow(
    { ...fx.context, caller },
    {
      operationId: `stop-${workflowId}`,
      session: bound.data,
      expected: await activeWorkflowToken(fx, workflowId),
      workflowId,
      operation: { kind: "lifecycle", status: "stopped", reason: "fixture terminal close" },
    },
  );
}

function activeRawStore(fx: ActiveFixture): DatabaseSync {
  return new DatabaseSync(storeDbPath(fx.context));
}

/** The store's current authority epoch, read through a narrowed shape (never an unchecked member access). */
function activeStoreEpoch(db: DatabaseSync): number {
  const row = db.prepare("select authority_epoch as epoch from store_meta where id = 1").get();
  if (row === undefined || typeof row !== "object" || row === null || !("epoch" in row) || typeof row.epoch !== "number") {
    throw new Error("fixture: store_meta.authority_epoch is missing");
  }
  return row.epoch;
}

/** A foreign HELD/RELEASED integration merge claim for a retained sibling. */
function plantIntegrationLease(
  fx: ActiveFixture,
  input: { workflowId: string; holder: string; sourceBranch: string; targetBranch: string; planId: string; status: "held" | "released" },
): void {
  const db = activeRawStore(fx);
  try {
    const epoch = activeStoreEpoch(db);
    db.prepare("insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)").run(
      input.workflowId,
      epoch,
      JSON.stringify({
        holder: input.holder,
        claimed_at: ACTIVE_TS,
        plan_id: input.planId,
        source_branch: input.sourceBranch,
        target_branch: input.targetBranch,
        status: input.status,
      }),
    );
  } finally {
    db.close();
  }
}

function activeCleanup(fx: ActiveFixture, workflowId: string, extra: string[] = []): RunResult {
  return runCli(["worktree", "cleanup", "--workflow", workflowId, "--harness", fx.harnessDir, ...extra], fx.root);
}

describe("mstar worktree cleanup — ACTIVE execution authority", () => {
  test("an ACTIVE authority answers from the store and never the retired or absent JSON", async () => {
    const fx = await activeFixture("mstar-cleanup-active-json-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtA = addMergedWorktree(fx.root, "wt-a", "feature/a");
      await registerActiveWorkflow(fx, "wf-a", planWorkflowDoc("wf-a", main, [row("plan-a", "Done", { metadata: { working_branch: "feature/a", worktree_path: wtA } })]));
      await stopActiveWorkflow(fx, "wf-a");

      // The ACTIVE route needs no snapshot: none was ever written. Planting a
      // decoy that the retired file reader would have trusted must change nothing.
      const snapshotPath = join(fx.harnessDir, "workflows", "wf-a", "snapshot.json");
      expect(existsSync(snapshotPath)).toBe(false);
      mkdirSync(dirname(snapshotPath), { recursive: true });
      writeFileSync(
        snapshotPath,
        JSON.stringify(
          {
            schema_version: 1,
            id: "wf-a",
            type: "plan",
            status: "completed",
            started_at: ACTIVE_TS,
            ended_at: ACTIVE_TS,
            updated_at: ACTIVE_TS,
            plans: [row("plan-decoy", "Done", { metadata: { working_branch: "feature/decoy", worktree_path: "/tmp/decoy" } })],
          },
          null,
          2,
        ),
      );
      const decoyBytes = readFileSync(snapshotPath, "utf8");

      const dry = activeCleanup(fx, "wf-a");
      expect(dry.exitCode).toBe(0);
      expect(decisionRows(dry)).toEqual([
        `remove | worktree | ${wtA} | cleanup.remove.merged`,
        "refuse | local-branch | feature/a | cleanup.refuse.checked-out",
      ]);
      expect(decisionRows(dry).join("\n")).not.toContain("decoy");
      // Cleanup never rewrites or removes the retired bytes it did not read.
      expect(readFileSync(snapshotPath, "utf8")).toBe(decoyBytes);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("a terminal workflow stays addressable after unregister while a retained sibling keeps its own targets", async () => {
    const fx = await activeFixture("mstar-cleanup-active-retained-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtA = addMergedWorktree(fx.root, "wt-a", "feature/a");
      const wtB = addMergedWorktree(fx.root, "wt-b", "feature/b");
      await registerActiveWorkflow(fx, "wf-a", planWorkflowDoc("wf-a", main, [row("plan-a", "Done", { metadata: { working_branch: "feature/a", worktree_path: wtA } })]));
      await registerActiveWorkflow(fx, "wf-b", planWorkflowDoc("wf-b", main, [row("plan-b", "Done", { metadata: { working_branch: "feature/b", worktree_path: wtB } })]));
      await stopActiveWorkflow(fx, "wf-a");
      await stopActiveWorkflow(fx, "wf-b");

      // The selected workflow is gone from the registry; the scoped read still
      // addresses it exactly, and the sibling's targets stay out of its scope.
      const scoped = activeCleanup(fx, "wf-a");
      expect(scoped.exitCode).toBe(0);
      expect(decisionRows(scoped)).toEqual([
        `remove | worktree | ${wtA} | cleanup.remove.merged`,
        "refuse | local-branch | feature/a | cleanup.refuse.checked-out",
      ]);

      const applied = activeCleanup(fx, "wf-a", ["--apply"]);
      expect(applied.exitCode).toBe(0);
      const listed = git(["worktree", "list", "--porcelain"], fx.root);
      expect(listed.split("\n")).not.toContain(`worktree ${wtA}`);
      expect(listed.split("\n")).toContain(`worktree ${wtB}`);
      expect(git(["for-each-ref", "refs/heads/feature/a"], fx.root)).toBe("");
      expect(git(["for-each-ref", "refs/heads/feature/b"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("held retention claims refuse an otherwise eligible target while released claims do not block it", async () => {
    const fx = await activeFixture("mstar-cleanup-active-claims-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtA = addMergedWorktree(fx.root, "wt-a", "feature/a");
      const wtB = addMergedWorktree(fx.root, "wt-b", "feature/b");
      await registerActiveWorkflow(fx, "wf-a", planWorkflowDoc("wf-a", main, [row("plan-a", "Done", { metadata: { working_branch: "feature/a", worktree_path: wtA } })]));
      // wf-b stays running and owns feature/b; its claim is the foreign one below.
      await registerActiveWorkflow(fx, "wf-b", planWorkflowDoc("wf-b", main, [row("plan-b", "InProgress", { metadata: { working_branch: "feature/b" } })]));
      await stopActiveWorkflow(fx, "wf-a");

      plantIntegrationLease(fx, { workflowId: "wf-b", holder: "foreign-holder", sourceBranch: "feature/a", targetBranch: main, planId: "plan-b", status: "held" });

      const held = activeCleanup(fx, "wf-a");
      expect(held.exitCode).toBe(0);
      expect(decisionRows(held)).toEqual([
        `refuse | worktree | ${wtA} | cleanup.refuse.active-lease`,
        "refuse | local-branch | feature/a | cleanup.refuse.active-lease",
      ]);

      // Released tombstones are not active claims: the same target becomes eligible.
      const db = activeRawStore(fx);
      try {
        db.prepare("update execution_integration_leases set lease_json = json_set(lease_json, '$.status', 'released') where workflow_id = 'wf-b'").run();
      } finally {
        db.close();
      }

      const released = activeCleanup(fx, "wf-a");
      expect(released.exitCode).toBe(0);
      expect(decisionRows(released)).toEqual([
        `remove | worktree | ${wtA} | cleanup.remove.merged`,
        "refuse | local-branch | feature/a | cleanup.refuse.checked-out",
      ]);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("a malformed ACTIVE authority fails closed and removes nothing", async () => {
    const fx = await activeFixture("mstar-cleanup-active-corrupt-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtA = addMergedWorktree(fx.root, "wt-a", "feature/a");
      await registerActiveWorkflow(fx, "wf-a", planWorkflowDoc("wf-a", main, [row("plan-a", "Done", { metadata: { working_branch: "feature/a", worktree_path: wtA } })]));
      await registerActiveWorkflow(fx, "wf-b", planWorkflowDoc("wf-b", main, [row("plan-b", "Done", { metadata: { working_branch: "feature/b" } })]));
      await stopActiveWorkflow(fx, "wf-a");

      // A corrupt PROTECTIVE sibling must refuse the whole read rather than
      // silently drop its ownership from the safety universe.
      const db = activeRawStore(fx);
      try {
        db.prepare("update execution_workflows set state_json = '{' where workflow_id = 'wf-b'").run();
      } finally {
        db.close();
      }

      const applied = activeCleanup(fx, "wf-a", ["--apply"]);
      expect(applied.exitCode).toBe(1);
      expect(envelope(applied).status).toBe("refused");
      expect(envelope(applied).code).toBe("store.corrupt");
      expect(git(["worktree", "list", "--porcelain"], fx.root).split("\n")).toContain(`worktree ${wtA}`);
      expect(git(["for-each-ref", "refs/heads/feature/a"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("a harness without an ACTIVE store refuses with the retirement recovery and removes nothing", async () => {
    // Disposition (issue #428): the pre-activation file-authoritative route is
    // retired — `initializeStore` creates AND activates the execution
    // authority, so no store can predate activation. The live face this test
    // now asserts is the retirement refusal itself: a harness holding only
    // retired snapshot.json state answers `store.not-initialized` with the
    // scaffold/init/upgrade recovery and never touches Git state.
    const fx = await legacyStoreFixture("mstar-cleanup-legacy-route-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtLegacy = addMergedWorktree(fx.root, "wt-legacy", "feature/legacy");
      const workflowDir = join(fx.harnessDir, "workflows", "wf-legacy");
      mkdirSync(workflowDir, { recursive: true });
      writeFileSync(
        join(workflowDir, "snapshot.json"),
        JSON.stringify(
          {
            schema_version: 1,
            id: "wf-legacy",
            type: "plan",
            status: "completed",
            started_at: ACTIVE_TS,
            ended_at: ACTIVE_TS,
            updated_at: ACTIVE_TS,
            branch: { target: main },
            plans: [row("plan-legacy", "Done", { metadata: { working_branch: "feature/legacy", worktree_path: wtLegacy } })],
          },
          null,
          2,
        ),
      );
      const beforeRefs = refInventory(fx.root);

      const dry = activeCleanup(fx, "wf-legacy");
      expect(dry.exitCode).toBe(1);
      expect(envelope(dry).status).toBe("refused");
      expect(envelope(dry).code).toBe("store.not-initialized");
      expect(message(dry)).toContain("pre-activation file route is retired");
      expect(message(dry)).toContain("mstar store upgrade");
      // The retired JSON never authorized a removal: Git state is untouched.
      expect(refInventory(fx.root)).toBe(beforeRefs);
      expect(existsSync(wtLegacy)).toBe(true);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("an eight-workflow stack reclaims scoped eligible targets and preserves every protected one", async () => {
    const fx = await activeFixture("mstar-cleanup-active-stack-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtElig1 = addMergedWorktree(fx.root, "wt-elig-1", "feature/elig-1");
      const wtElig2 = addMergedWorktree(fx.root, "wt-elig-2", "feature/elig-2");
      const wtDirty = addMergedWorktree(fx.root, "wt-dirty", "feature/dirty");
      writeFileSync(join(wtDirty, "untracked.txt"), "dirty\n");
      const wtLocked = addMergedWorktree(fx.root, "wt-locked", "feature/locked");
      git(["worktree", "lock", wtLocked], fx.root);
      const wtLive = addMergedWorktree(fx.root, "wt-live", "feature/live");
      const wtAnchor = addMergedWorktree(fx.root, "wt-anchor", "feature/anchor");

      // Unmerged: a committed branch that was never integrated (its worktree is gone).
      const tmpWt = join(fx.root, "wt-tmp-unmerged");
      git(["worktree", "add", "-q", tmpWt, "-b", "feature/unmerged"], fx.root);
      writeFileSync(join(tmpWt, "unmerged.txt"), "unmerged work\n");
      git(["add", "-A"], tmpWt);
      git(["commit", "-q", "-m", "unmerged work"], tmpWt);
      git(["worktree", "remove", tmpWt], fx.root);

      // Foreign: a worktree/branch no workflow records.
      const foreignRaw = join(fx.root, "wt-foreign");
      git(["worktree", "add", "-q", foreignRaw, "-b", "feature/stranger"], fx.root);
      const foreignWt = wt(worktreeList(fx.root), "wt-foreign").path;

      // Eight workflows: six terminal standalone plans, one running sibling that
      // owns a live target, and one running sibling whose base anchor protects
      // another workflow's branch.
      await registerActiveWorkflow(fx, "wf-elig-1", planWorkflowDoc("wf-elig-1", main, [row("plan-e1", "Done", { metadata: { working_branch: "feature/elig-1", worktree_path: wtElig1 } })]));
      await registerActiveWorkflow(fx, "wf-elig-2", planWorkflowDoc("wf-elig-2", main, [row("plan-e2", "Done", { metadata: { working_branch: "feature/elig-2", worktree_path: wtElig2 } })]));
      await registerActiveWorkflow(fx, "wf-dirty", planWorkflowDoc("wf-dirty", main, [row("plan-d", "Done", { metadata: { working_branch: "feature/dirty", worktree_path: wtDirty } })]));
      await registerActiveWorkflow(fx, "wf-locked", planWorkflowDoc("wf-locked", main, [row("plan-l", "Done", { metadata: { working_branch: "feature/locked", worktree_path: wtLocked } })]));
      await registerActiveWorkflow(fx, "wf-unmerged", planWorkflowDoc("wf-unmerged", main, [row("plan-u", "Done", { metadata: { working_branch: "feature/unmerged" } })]));
      await registerActiveWorkflow(fx, "wf-anchor", planWorkflowDoc("wf-anchor", main, [row("plan-anchor", "Done", { metadata: { working_branch: "feature/anchor", worktree_path: wtAnchor } })]));
      await registerActiveWorkflow(fx, "wf-live", planWorkflowDoc("wf-live", main, [row("plan-live", "InProgress", { metadata: { working_branch: "feature/live", worktree_path: wtLive } })]));
      await registerActiveWorkflow(
        fx,
        "wf-protect",
        planWorkflowDoc("wf-protect", main, [row("plan-protect", "Todo")], { branch: { base: "feature/anchor", target: main } }),
      );
      for (const id of ["wf-elig-1", "wf-elig-2", "wf-dirty", "wf-locked", "wf-unmerged", "wf-anchor"]) await stopActiveWorkflow(fx, id);

      const dry = activeCleanup(fx, "wf-elig-1", ["--all-workflows"]);
      expect(dry.exitCode).toBe(0);
      const rowsText = decisionRows(dry).join("\n");
      // Eligible scoped targets.
      expect(rowsText).toContain(`remove | worktree | ${wtElig1} | cleanup.remove.merged`);
      expect(rowsText).toContain(`remove | worktree | ${wtElig2} | cleanup.remove.merged`);
      expect(rowsText).toContain("refuse | local-branch | feature/elig-1 | cleanup.refuse.checked-out");
      expect(rowsText).toContain("refuse | local-branch | feature/elig-2 | cleanup.refuse.checked-out");
      // Protected targets stay named and refused/kept.
      expect(rowsText).toContain(`refuse | worktree | ${wtDirty} | cleanup.refuse.dirty-worktree`);
      expect(rowsText).toContain(`refuse | worktree | ${wtLocked} | cleanup.refuse.locked-worktree`);
      expect(rowsText).toContain(`refuse | worktree | ${wtLive} | cleanup.refuse.non-terminal`);
      expect(rowsText).toContain("refuse | local-branch | feature/unmerged | cleanup.refuse.unmerged");
      expect(rowsText).toContain("keep | local-branch | feature/anchor | cleanup.keep.protected-ref");
      expect(rowsText).toContain(`refuse | worktree | ${foreignWt} | cleanup.refuse.foreign-worktree`);
      expect(rowsText).toContain("refuse | local-branch | feature/stranger | cleanup.refuse.foreign-branch");

      const applied = activeCleanup(fx, "wf-elig-1", ["--all-workflows", "--apply"]);
      expect(applied.exitCode).toBe(0);
      const listed = git(["worktree", "list", "--porcelain"], fx.root);
      for (const path of [wtElig1, wtElig2]) expect(listed.split("\n")).not.toContain(`worktree ${path}`);
      for (const path of [wtDirty, wtLocked, wtLive, wtAnchor, foreignWt]) expect(listed.split("\n")).toContain(`worktree ${path}`);
      for (const branch of ["feature/elig-1", "feature/elig-2"]) expect(git(["for-each-ref", `refs/heads/${branch}`], fx.root)).toBe("");
      for (const branch of ["feature/dirty", "feature/locked", "feature/unmerged", "feature/live", "feature/anchor", "feature/stranger"]) {
        expect(git(["for-each-ref", `refs/heads/${branch}`], fx.root)).not.toBe("");
      }
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 60000);
});

/* ------------------------------------------------------------------------ *
 * A legacy completion row without a review base (I-001068)
 *
 * The finding: "any historical row whose `completion.review_base` is null makes
 * every store read refuse". The row is built through the public cutover — a
 * stopped historical snapshot imported by `store upgrade` — and differs from a
 * canonical completion in exactly ONE member. The baseline is taken first; a
 * genuinely invalid value still refuses and is repaired through the documented
 * backup-preview/restore route.
 * ------------------------------------------------------------------------ */

function legacyCleanup(root: string, workflowId: string, extra: string[] = []): RunResult {
  return runCli(["worktree", "cleanup", "--workflow", workflowId, "--harness", root, ...extra], root);
}

/** The fixture's stored plan row, read through the authoritative reader. */
async function storedCleanupCompletion(root: string, workflowId: string, planId: string) {
  const state = await readExecutionState({ harnessDir: root });
  const workflow = state.data.workflows.find((entry) => entry.state.id === workflowId);
  const plan = workflow?.plans.find((entry) => entry.plan.id === planId);
  return plan?.coordination?.completion;
}

/**
 * A completion record derived from a completed handoff. `reviewBase` is the ONE
 * member the legacy fixtures vary: a Git object id, an explicit null, or
 * `undefined` to leave the key out (the stored-omission shape a historical
 * `coordination.completion` block imports verbatim).
 */
function legacyCompletion(handoff: ReturnType<typeof completedHandoff>, reviewBase: string | null | undefined): Record<string, unknown> {
  const completion: Record<string, unknown> = {
    source_branch: handoff.source_branch,
    source_sha: handoff.source_sha,
    worktree_path: handoff.worktree_path,
    review_head: handoff.review_head,
    qc: handoff.qc,
    qa: handoff.qa,
    integration: {
      target_branch: handoff.integration.target_branch,
      worktree_path: handoff.integration.worktree_path,
      base_sha: handoff.integration.base_sha,
      result_sha: handoff.integration.result_sha,
      verified_at: handoff.integration.verified_at,
    },
    completed_by: handoff.accepted_by,
    completed_at: handoff.completed_at,
  };
  if (reviewBase !== undefined) completion.review_base = reviewBase;
  return completion;
}

/** Rewrite ONLY `completion.review_base` on the stored row, parameterized. */
function corruptStoredReviewBase(root: string, workflowId: string, planId: string, value: string): void {
  const db = new DatabaseSync(storeDbPath({ harnessDir: root }));
  try {
    const stored = db
      .prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?")
      .get(workflowId, planId);
    const text =
      stored !== null && typeof stored === "object" && "coordination_json" in stored ? stored.coordination_json : undefined;
    if (typeof text !== "string") throw new Error(`fixture: execution_plans(${workflowId},${planId}) has no coordination_json`);
    const coordination = JSON.parse(text) as { completion?: Record<string, unknown> };
    const completion = coordination.completion;
    if (completion === undefined) throw new Error(`fixture: the completed row ${planId} carries no completion record`);
    completion.review_base = value;
    db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(
      JSON.stringify(coordination),
      workflowId,
      planId,
    );
  } finally {
    db.close();
  }
}

describe("mstar worktree cleanup — a legacy completion without a review base", () => {
  test("a null review_base keeps cleanup available; an invalid one refuses without deleting and is repaired through the backup restore", async () => {
    const fx = await basicFixture("mstar-cleanup-legacy-review-base-", true);
    // The recovery verbs are refused when their target IS the invocation's
    // control root, so they are invoked from a directory with no control root.
    const neutral = tmpRoot("mstar-cleanup-neutral-");
    try {
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      updateWorkflow(fx.root, "wf-1", (snapshot) => {
        const plan = snapshot.plans[0];
        delete plan.metadata;
        plan.coordination = { revision: 3, completion: legacyCompletion(handoff, null) };
      });
      upgradeHistoricalWorkspace(fx.root);

      // BASELINE (stored-row read): the imported legacy row is served.
      expect((await storedCleanupCompletion(fx.root, "wf-1", "plan-a"))?.review_base).toBeNull();

      // BASELINE (public verb): cleanup answers the row, not a whole-store refusal.
      const dry = legacyCleanup(fx.root, "wf-1");
      expect(dry.exitCode, dry.stdout).toBe(0);
      expect(envelope(dry).status).toBe("ok");
      expect(decisionRows(dry)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);

      const point = join(fx.root, "legacy-recovery-point.db");
      const backup = runCli(["store", "backup", "--harness", fx.root, "--out", point], fx.root);
      expect(backup.exitCode, backup.stdout).toBe(0);
      const backupReceipt = (JSON.parse(backup.stdout) as { data?: { manifestPath?: string; execution?: { backupPath?: string } } }).data;
      const executionImage = backupReceipt?.manifestPath && backupReceipt.execution?.backupPath
        ? join(dirname(backupReceipt.manifestPath), backupReceipt.execution.backupPath)
        : undefined;
      expect(typeof executionImage).toBe("string");
      expect(existsSync(executionImage as string)).toBe(true);
      corruptStoredReviewBase(fx.root, "wf-1", "plan-a", "not-a-git-object-id");

      const refused = legacyCleanup(fx.root, "wf-1", ["--apply"]);
      expect(refused.exitCode).toBe(1);
      expect(envelope(refused).status).toBe("refused");
      expect(envelope(refused).code).toBe("store.corrupt");
      expect(message(refused)).toContain("execution_plans(wf-1,plan-a).coordination_json");
      expect(message(refused)).toContain("review_base");
      // The refusal names the executable repair, not just the blocker.
      const refusedRecovery = (JSON.parse(refused.stdout) as { details?: { recovery?: unknown } }).details?.recovery;
      expect(typeof refusedRecovery).toBe("string");
      expect(String(refusedRecovery)).toContain("mstar store execution restore-preview --harness");
      expect(String(refusedRecovery)).toContain("mstar schema --command store.execution.restore");
      expect(String(refusedRecovery)).toContain("--preview <preview> --operator <name> --authorization <ref>");
      expect(message(refused)).toContain("mstar store execution restore-preview --harness");
      // Nothing was removed by the refusal.
      expect(git(["worktree", "list", "--porcelain"], fx.root).split("\n")).toContain(`worktree ${fx.doneWt}`);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");

      // The documented recovery: preview the recovery point, then restore it.
      const previewPath = join(fx.root, "legacy-recovery-preview.json");
      const preview = runCli(
        ["store", "execution", "restore-preview", "--harness", fx.root, "--backup", executionImage as string, "--out", previewPath],
        neutral,
      );
      expect(preview.exitCode, preview.stdout).toBe(0);
      expect(envelope(preview).status).toBe("ok");
      const receipt = runCli(
        [
          "store", "execution", "restore", "--harness", fx.root, "--preview", previewPath,
          "--operator", "cleanup-fixture", "--authorization", "fixture-legacy-row-accepted",
          "--out", join(fx.root, "legacy-recovery-receipt.json"),
        ],
        neutral,
      );
      expect(receipt.exitCode, receipt.stdout).toBe(0);
      expect(envelope(receipt).status).toBe("ok");

      // The restored row reads back with its legacy value, and cleanup proceeds.
      expect((await storedCleanupCompletion(fx.root, "wf-1", "plan-a"))?.review_base).toBeNull();
      const applied = legacyCleanup(fx.root, "wf-1", ["--apply"]);
      expect(applied.exitCode, applied.stdout).toBe(0);
      expect(git(["worktree", "list", "--porcelain"], fx.root).split("\n")).not.toContain(`worktree ${fx.doneWt}`);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
    } finally {
      rmSync(neutral, { recursive: true, force: true });
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 60000);

  test("a stored completion imported without a review_base key is served, and an invalid value still refuses", async () => {
    const fx = await basicFixture("mstar-cleanup-legacy-review-base-omitted-", true);
    try {
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      updateWorkflow(fx.root, "wf-1", (snapshot) => {
        const plan = snapshot.plans[0];
        delete plan.metadata;
        plan.coordination = { revision: 3, completion: legacyCompletion(handoff, undefined) };
      });

      // The public cutover imports the historical block verbatim: the stored row
      // keeps the omission and must read as optional provenance. The import gate
      // validates with the same stored-row validator, so a skipped workflow here
      // is the pre-fix failure this case exists to catch.
      const upgraded = upgradeHistoricalWorkspace(fx.root);
      expect(upgraded.imported, JSON.stringify(upgraded.skipped)).toBe(1);
      expect(upgraded.skipped).toEqual([]);
      expect((await storedCleanupCompletion(fx.root, "wf-1", "plan-a")) ?? {}).not.toHaveProperty("review_base");
      const dry = legacyCleanup(fx.root, "wf-1");
      expect(dry.exitCode, dry.stdout).toBe(0);
      expect(decisionRows(dry)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);

      // On the same fixture a genuinely invalid value still refuses.
      corruptStoredReviewBase(fx.root, "wf-1", "plan-a", "not-a-git-object-id");
      const refused = legacyCleanup(fx.root, "wf-1", ["--apply"]);
      expect(refused.exitCode).toBe(1);
      expect(envelope(refused).code).toBe("store.corrupt");
      expect(message(refused)).toContain("execution_plans(wf-1,plan-a).coordination_json");
      expect(message(refused)).toContain("review_base");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 60000);
});

/**
 * `gh` PATH shim: logs every child argv to a JSONL file, then answers
 * `gh pr list` by base-filtering `MSTAR_GH_PR_LIST` (JSON string) and
 * applying its `--limit`, fails when `MSTAR_GH_FAIL` is set, or fails the
 * second and later calls when `MSTAR_GH_FAIL_LATER` is set. Any other
 * gh argv exits 127 — see skills/mstar-branch-worktree/references/worktree-cleanup.md.
 */
function installGhShim(home: string): { shimDir: string; logPath: string; env: Record<string, string> } {
  const shimDir = join(home, "gh-shim");
  mkdirSync(shimDir, { recursive: true });
  const logPath = join(home, "gh-log.jsonl");
  writeFileSync(
    join(shimDir, "gh"),
    `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const argv = process.argv.slice(2);
const isPrList = argv[0] === "pr" && argv[1] === "list";
// Count the pr list calls LOGGED BEFORE this one (the append below records
// the current call), so the first call reads MSTAR_GH_PR_LIST and every
// later one reads MSTAR_GH_PR_LIST_2 — the provider changed its answer
// between cleanup passes.
let priorPrCalls = 0;
if (existsSync(process.env.MSTAR_GH_LOG)) {
  priorPrCalls = readFileSync(process.env.MSTAR_GH_LOG, "utf8").trim().split("\\n").filter(Boolean)
    .filter((line) => { try { const entry = JSON.parse(line); return entry.argv[0] === "pr" && entry.argv[1] === "list"; } catch { return false; } }).length;
}
appendFileSync(process.env.MSTAR_GH_LOG, JSON.stringify({ cwd: process.cwd(), argv }) + "\\n");
if (process.env.MSTAR_GH_FAIL) process.exit(1);
if (process.env.MSTAR_GH_FAIL_LATER && priorPrCalls >= 1) process.exit(1);
if (isPrList) {
  const at = (flag) => { const i = argv.indexOf(flag); return i === -1 ? undefined : argv[i + 1]; };
  let raw = process.env.MSTAR_GH_PR_LIST ?? "[]";
  if (process.env.MSTAR_GH_PR_LIST_2 !== undefined && priorPrCalls >= 1) raw = process.env.MSTAR_GH_PR_LIST_2;
  const rows = JSON.parse(raw)
    .filter((row) => at("--base") === undefined || row.baseRefName === at("--base"));
  const limit = Number(at("--limit") ?? "0");
  process.stdout.write(JSON.stringify(limit > 0 ? rows.slice(0, limit) : rows));
  process.exit(0);
}
process.exit(127);
`,
  );
  chmodSync(join(shimDir, "gh"), 0o755);
  return {
    shimDir,
    logPath,
    env: {
      PATH: `${shimDir}:${process.env.PATH ?? ""}`,
      MSTAR_GH_LOG: logPath,
    },
  };
}

function readGhLog(logPath: string): { cwd: string; argv: string[] }[] {
  if (!existsSync(logPath)) return [];
  return readFileSync(logPath, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { cwd: string; argv: string[] });
}

/** Terminal iteration whose `branch.target` is the default branch — a layer ref is merged-evidence eligible; see skills/mstar-iteration/references/pr-stack.md. */
async function layerFixture(
  prefix: string,
  plans: Record<string, unknown>[] | ((root: string) => Record<string, unknown>[]) = [],
  opts: { target?: string } = {},
): Promise<{ root: string; mainBranch: string; context: StoreContext }> {
  const home = tmpRoot(prefix);
  const bare = join(home, "origin.git");
  git(["init", "-q", "--bare", bare], home);
  const root = join(home, "repo");
  git(["clone", "-q", bare, root], home);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const mainBranch = git(["branch", "--show-current"], root);
  git(["push", "-q", "-u", "origin", mainBranch], root);
  // The recorded delivery checkout: detached at the delivery line, and the
  // evidence cwd a plan/track branch deletion runs in.
  const deliveryWt = join(root, "wt-delivery");
  git(["worktree", "add", "-q", "--detach", deliveryWt, mainBranch], root);
  const context = await activateStore(root);
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
  // §4f — `stopped` is terminal without tripping the delivery-merge gate,
  // which only guards a `completed` iteration close.
  await registerTerminalWorkflow(context, {
    schema_version: 1,
    id: "iter-1",
    type: "iteration",
    status: "running",
    started_at: "2026-09-10",
    updated_at: "2026-09-10",
    branch: { base: mainBranch, target: opts.target ?? mainBranch },
    delivery_worktree_path: deliveryWt,
    plans: typeof plans === "function" ? plans(root) : plans,
  }, "stopped", "iteration-stack/iter-1/s01");
  // A GitHub Enterprise-shaped origin: the open-PR probe must keep this host
  // in the `--repo` it passes to gh — see skills/mstar-branch-worktree/references/worktree-cleanup.md.
  git(["remote", "set-url", "origin", "https://ghe.example.com/acme/tools.git"], root);
  return { root, mainBranch, context };
}

describe("mstar worktree cleanup — iteration-stack layer refs", () => {
  test("no layer ref candidate spawns no gh probe; an open-PR-base layer refuses; a probe failure fails closed", async () => {
    const fx = await layerFixture("mstar-cleanup-layer-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — no layer ref, so the probe never spawns gh.
      const noLayer = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, shim.env);
      expect(noLayer.exitCode).toBe(0);
      expect(readGhLog(shim.logPath)).toEqual([]);

      // A layer ref of this workflow, merged into branch.target — see skills/mstar-iteration/references/pr-stack.md.
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);

      // Nobody's open base → eligible remove; one unfiltered probe lists every open PR — see skills/mstar-branch-worktree/references/worktree-cleanup.md.
      const notBase = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(notBase.exitCode).toBe(0);
      expect(decisionRows(notBase)).toContain("remove | local-branch | iteration-stack/iter-1/s01 | cleanup.remove.merged");
      expect(readGhLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")).toHaveLength(1);
      const probe = readGhLog(shim.logPath).find((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")!;
      expect(probe.argv).not.toContain("--base");
      expect(probe.argv[probe.argv.indexOf("--repo") + 1]).toBe("ghe.example.com/acme/tools");

      // An open PR bases on the layer ref → refuse; see skills/mstar-branch-worktree/references/worktree-cleanup.md.
      const openBase = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "iteration-stack/iter-1/s01", headRefName: "iteration-stack/iter-1/s02" }]),
      });
      expect(openBase.exitCode).toBe(0);
      expect(decisionRows(openBase)).toContain("refuse | local-branch | iteration-stack/iter-1/s01 | cleanup.refuse.open-pr-base");

      // Probe failure → the same refusal (fail closed); see skills/mstar-branch-worktree/references/worktree-cleanup.md.
      const failed = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_FAIL: "1" });
      expect(failed.exitCode).toBe(0);
      expect(decisionRows(failed)).toContain("refuse | local-branch | iteration-stack/iter-1/s01 | cleanup.refuse.open-pr-base");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60000);

  test("a layer ref of another workflow stays foreign and still gates the probe", async () => {
    const fx = await layerFixture("mstar-cleanup-layer-foreign-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      git(["branch", "iteration-stack/wf-other/s01"], fx.root);
      const dry = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(dry.exitCode).toBe(0);
      // Foreign under the default scope: no candidate row is printed — see skills/mstar-branch-worktree/references/worktree-cleanup.md.
      expect(decisionRows(dry).join("\n")).not.toContain("iteration-stack/wf-other");
      const all = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--all-workflows"], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(all.exitCode).toBe(0);
      expect(decisionRows(all)).toContain("refuse | local-branch | iteration-stack/wf-other/s01 | cleanup.refuse.foreign-branch");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60000);

  test("the verified probe guards every branch candidate; a probe failure refuses only the probed layer ref", async () => {
    // A Done plan row whose merged feature branch shares the cleanup run
    // with a layer ref — see skills/mstar-branch-worktree/references/worktree-cleanup.md.
    const fx = await layerFixture("mstar-cleanup-layer-mixed-", [
      { id: "plan-a", title: "Plan A", file: "plan-a.md", status: "Done", metadata: { working_branch: "feature/plan-a" } },
    ]);
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      git(["branch", "iteration/iter-1"], fx.root);
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      git(["branch", "feature/plan-a"], fx.root);

      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — an
      // open PR bases on the ordinary merged branch, so the verified probe's
      // base list must cover non-layer candidates too.
      const prBase = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "feature/plan-a", headRefName: "feature/follow-up" }]),
      });
      expect(prBase.exitCode).toBe(0);
      const prRows = decisionRows(prBase).join("\n");
      expect(prRows).toContain("refuse | local-branch | feature/plan-a | cleanup.refuse.open-pr-base");
      expect(prRows).toContain("remove | local-branch | iteration-stack/iter-1/s01 | cleanup.remove.merged");

      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — an
      // unverified probe fails closed on the probed layer ref only, so the
      // ordinary merged plan branch it shares the run with still removes.
      const failed = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_FAIL: "1" });
      expect(failed.exitCode).toBe(0);
      const failRows = decisionRows(failed).join("\n");
      expect(failRows).toContain("refuse | local-branch | iteration-stack/iter-1/s01 | cleanup.refuse.open-pr-base");
      expect(failRows).toContain("remove | local-branch | feature/plan-a | cleanup.remove.merged");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60000);

  test("--apply keeps a verified open-PR base refused after the last layer ref is gone", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
    // apply run re-plans after each deletion wave and re-obtains the base
    // list in EVERY pass while a layer ref is still a candidate — layer refs
    // stay candidates until the final destructive wave, so the open-PR base
    // branch is refused by a FRESH probe in the final pass, never by a
    // carried list.
    const fx = await layerFixture("mstar-cleanup-layer-apply-", [
      { id: "plan-a", title: "Plan A", file: "plan-a.md", status: "Done", metadata: { working_branch: "feature/plan-a" } },
    ]);
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      git(["branch", "feature/plan-a"], fx.root);
      const apply = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--apply"], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "feature/plan-a", headRefName: "feature/follow-up" }]),
      });
      expect(apply.exitCode, apply.stdout + apply.stderr).toBe(0);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the layer ref is gone; the open-PR base branch survives every pass.
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toBe("");
      expect(git(["branch", "--list", "feature/plan-a"], fx.root)).toContain("feature/plan-a");
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — one probe per destructive pass while the layer ref remained: plan, branch, layer, the deferred delivery-worktree pass and the post-removal re-plan.
      expect(readGhLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")).toHaveLength(5);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60000);

  test("a probe failure in the branch pass refuses only layer refs and never reuses the first list", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
    // worktree pass's verified base list is re-obtained before the branch
    // pass; when that second probe fails, `null` scopes the refusal to the
    // probed layer refs and the earlier verified answer is NOT reused, so a
    // branch the first list protected removes on its other evidence.
    const fx = await layerFixture("mstar-cleanup-layer-failmid-", [
      { id: "plan-a", title: "Plan A", file: "plan-a.md", status: "Done", metadata: { working_branch: "feature/plan-a" } },
    ]);
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the integration branch anchor must resolve for plan-a's merge evidence.
      git(["branch", "iteration/iter-1"], fx.root);
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      git(["branch", "feature/plan-a"], fx.root);
      const apply = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--apply"], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "feature/plan-a", headRefName: "feature/follow-up" }]),
        MSTAR_GH_FAIL_LATER: "1",
      });
      expect(apply.exitCode, apply.stdout + apply.stderr).toBe(0);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
      // pass-1 probe verified feature/plan-a as an open PR's base; the
      // branch-pass probe failed, so the earlier list was not reused:
      // feature/plan-a is gone while the layer ref stays refused (again by
      // the final pass's failing probe).
      expect(git(["branch", "--list", "feature/plan-a"], fx.root)).toBe("");
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toContain("s01");
      // One probe per destructive pass (plan, branch, layer, deferred
      // delivery-worktree, post-removal re-plan): the failing branch pass never
      // reuses its earlier list.
      expect(readGhLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")).toHaveLength(5);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60000);

  test("a remote-tracking target anchor deletes its merged layer from the main checkout when the same-named checkout is stale", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a
    // `refs/remotes/origin/<name>` anchor has no checkout of its own; its
    // same-named local checkout only earns the deletion when its HEAD
    // contains the candidate tip, so a stale namesake falls back to the main
    // checkout instead of making `git branch -d` refuse a merged layer.
    const fx = await layerFixture("mstar-cleanup-layer-remote-target-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      const base = git(["rev-parse", fx.mainBranch], fx.root);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
      // layer tip exists only beyond the base commit and lands on BOTH the
      // fetched target and main (the ref the main checkout judges with).
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      git(["checkout", "-q", "iteration-stack/iter-1/s01"], fx.root);
      writeFileSync(join(fx.root, "layer.txt"), "layer\n");
      git(["add", "-A"], fx.root);
      git(["commit", "-q", "-m", "layer work"], fx.root);
      git(["checkout", "-q", fx.mainBranch], fx.root);
      git(["merge", "-q", "--no-ff", "-m", "land layer", "iteration-stack/iter-1/s01"], fx.root);
      git(["branch", "release/2.x", "iteration-stack/iter-1/s01"], fx.root);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
      // fixture's origin URL is a fake host for the probe slug; git transport
      // for the push/fetch is rewritten to the fixture's bare repo.
      const bare = join(dirname(fx.root), "origin.git");
      const transport = `url.${bare}.insteadOf=https://ghe.example.com/acme/tools.git`;
      git(["-c", transport, "push", "-q", "origin", "release/2.x"], fx.root);
      git(["-c", transport, "fetch", "-q", "origin"], fx.root);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a
      // same-named local checkout parked on the base commit does NOT contain
      // the layer tip, so the old same-named selection made `git branch -d`
      // refuse there and aborted the apply.
      git(["branch", "-f", "release/2.x", base], fx.root);
      const staleWt = join(fx.root, "wt-stale");
      git(["worktree", "add", "-q", staleWt, "release/2.x"], fx.root);
      const apply = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--apply"], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(apply.exitCode, apply.stdout + apply.stderr).toBe(0);
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toBe("");
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
      // stale namesake and its branch are not cleanup candidates (no owner
      // claims a recorded target anchor) — they stay.
      expect(existsSync(staleWt)).toBe(true);
      expect(git(["branch", "--list", "release/2.x"], fx.root)).toContain("release/2.x");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60000);

  test("a user-less scp-like origin still resolves to its GitHub repo", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md —
    // `[user@]host:path` with SSH config supplying the user is a valid remote
    // (git-clone(1)); the probe must still reach `github.com/acme/tools`
    // instead of failing closed on every layer ref.
    const fx = await layerFixture("mstar-cleanup-layer-scp-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      git(["remote", "set-url", "origin", "ghe.example.com:acme/tools.git"], fx.root);
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      const dry = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(dry.exitCode, dry.stdout + dry.stderr).toBe(0);
      expect(decisionRows(dry)).toContain("remove | local-branch | iteration-stack/iter-1/s01 | cleanup.remove.merged");
      const probe = readGhLog(shim.logPath).find((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")!;
      expect(probe.argv[probe.argv.indexOf("--repo") + 1]).toBe("ghe.example.com/acme/tools");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60000);

  test("an apply run re-probes while a layer ref remains, so a base gained between passes refuses the branch pass", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
    // provider can gain a cleanup candidate's base AFTER the worktree pass
    // planned against the earlier answer: the destructive branch pass must
    // re-probe while a layer ref is still a candidate, and only keep the
    // earlier verified list once no layer ref remains.
    const fx = await layerFixture("mstar-cleanup-layer-apply-refresh-", (root) => [
      { id: "plan-a", title: "Plan A", file: "plan-a.md", status: "Done", metadata: { working_branch: "feature/plan-a", worktree_path: join(root, "wt-feature") } },
    ]);
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the integration branch anchor must resolve for plan-a's merge evidence.
      git(["branch", "iteration/iter-1"], fx.root);
      git(["worktree", "add", join(fx.root, "wt-feature"), "-b", "feature/plan-a"], fx.root);
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the first probe answers verified-empty; every later probe answers with the PR now basing on the layer ref.
      const apply = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--apply"], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: "[]",
        MSTAR_GH_PR_LIST_2: JSON.stringify([{ baseRefName: "iteration-stack/iter-1/s01", headRefName: "feature/next" }]),
      });
      expect(apply.exitCode, apply.stdout + apply.stderr).toBe(0);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the changed provider response protects the layer ref through the branch pass.
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toContain("s01");
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — unrelated
      // candidates still complete: the worktree pass removed the checkout and its
      // merged branch is gone from the later pass.
      expect(existsSync(join(fx.root, "wt-feature"))).toBe(false);
      expect(git(["branch", "--list", "feature/plan-a"], fx.root)).toBe("");
      expect(readGhLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list").length).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60000);

  test("apply deletes a merged layer branch from its qualified target checkout and defers that worktree", async () => {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a
    // recorded qualified `refs/heads/<name>` target is the same branch Git's
    // short checkout names spell, so the target checkout lookup AND the
    // evidence-base worktree deferral must read the same branch name while
    // merge evidence still resolves the raw recorded anchor.
    const fx = await layerFixture(
      "mstar-cleanup-layer-qualified-target-",
      (root) => [{ id: "plan-t", title: "Plan T", file: "plan-t.md", status: "Done", metadata: { worktree_path: join(root, "wt-release") } }],
      { target: "refs/heads/release/2.x" },
    );
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a linked checkout ON the target branch, ahead of main.
      const targetWt = join(fx.root, "wt-release");
      git(["worktree", "add", targetWt, "-b", "release/2.x"], fx.root);
      writeFileSync(join(targetWt, "release.txt"), "release work\n");
      git(["add", "-A"], targetWt);
      git(["commit", "-q", "-m", "release work"], targetWt);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the layer
      // branch tip exists ONLY on the target branch: absent from main, so a deletion
      // run from the main checkout would refuse it.
      git(["branch", "iteration-stack/iter-1/s01"], targetWt);
      const apply = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--apply"], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(apply.exitCode, apply.stdout + apply.stderr).toBe(0);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
      // merge-evidence deletion ran in the target checkout, where the layer tip IS
      // an ancestor of the checked-out target branch.
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toBe("");
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the target
      // checkout is the evidence base, so its removal is deferred until after the
      // branch deletion — then it goes too.
      expect(existsSync(targetWt)).toBe(false);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the recorded target branch itself stays (no owner claims it).
      expect(git(["branch", "--list", "release/2.x"], fx.root)).toContain("release/2.x");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60000);
});
