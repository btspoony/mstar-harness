/**
 * see packages/engine/src/domains/workflow/cleanup.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { cliEnv as cliEnvBase, runCli as runCliBase, writeFixtureRepoId, type RunResult } from "./harness";
import { bindExecutionSession, createExecutionWorkflow, readExecutionState } from "@mstar-harness/engine/workflow";
import { ensureCollaborationAuthority, mutateExecutionWorkflow } from "@mstar-harness/engine/application";
import {
  initializeStore,
  readCollaborationAuthority,
  serializeExecutionValue,
  storeDbPath,
  type ExecutionToken,
  type StoreContext,
  type WorkflowEntry,
  type WorkflowSnapshot,
} from "@mstar-harness/engine/kernel";

const GIT_FIXTURE_ENV = {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "commit.gpgsign",
  GIT_CONFIG_VALUE_0: "false",
};

const FIXTURE_COORD = "cleanup-fixture-coordinator";
const ACTIVE_TS = "2026-10-04T00:00:00.000Z";
const ACTIVE_COORD = "cleanup-active-coordinator";

function cliEnv(extra: Record<string, string> = {}): Record<string, string> {
  return cliEnvBase({ ...GIT_FIXTURE_ENV, ...extra });
}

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

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: cliEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function refInventory(cwd: string): string {
  return git(["for-each-ref", "--format=%(refname)%09%(objectname)"], cwd);
}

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
    } else if (line.startsWith("branch ") && current !== null) {
      current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    } else if (line.startsWith("locked") && current !== null) {
      current.locked = true;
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

function decisionRows(result: RunResult): string[] {
  const decisions = (JSON.parse(result.stdout) as { data?: { decisions?: unknown } }).data?.decisions;
  if (!Array.isArray(decisions)) throw new Error("expected worktree cleanup decisions");
  return decisions.map((decision) => {
    if (!decision || typeof decision !== "object") throw new Error("invalid worktree cleanup decision");
    const row = decision as { verdict: string; kind: string; ref: string; reason: string };
    return `${row.verdict} | ${row.kind} | ${row.ref} | ${row.reason}`;
  });
}

function initMainRepo(root: string, opts: { branch?: string; repoId?: boolean; gitignore?: string } = {}): string {
  git(opts.branch ? ["init", "-q", "-b", opts.branch] : ["init", "-q"], root);
  git(["config", "user.email", "cleanup-test@example.com"], root);
  git(["config", "user.name", "Cleanup Test"], root);
  if (opts.repoId) writeFixtureRepoId(root);
  writeFileSync(join(root, "base.txt"), "base\n");
  if (opts.gitignore !== undefined) writeFileSync(join(root, ".gitignore"), opts.gitignore);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  return git(["branch", "--show-current"], root);
}

function initBareClone(prefix: string): { home: string; bare: string; root: string; mainBranch: string } {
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
  return { home, bare, root, mainBranch };
}

function addCommittedWorktree(
  root: string,
  name: string,
  branch: string,
  opts: { mergeInto?: string; from?: string; file?: string; content?: string } = {},
): string {
  const wtPath = join(root, name);
  git(
    opts.from !== undefined
      ? ["worktree", "add", "-q", wtPath, "-b", branch, opts.from]
      : ["worktree", "add", "-q", wtPath, "-b", branch],
    root,
  );
  writeFileSync(join(wtPath, opts.file ?? `${name}.txt`), opts.content ?? `${name} work\n`);
  git(["add", "-A"], wtPath);
  git(["commit", "-q", "-m", `${name} work`], wtPath);
  if (opts.mergeInto !== undefined) {
    git(["merge", "-q", "--no-ff", "-m", `merge ${branch}`, branch], opts.mergeInto);
  }
  return wt(worktreeList(root), name).path;
}

const row = (id: string, status: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  title: `Plan ${id}`,
  file: `plans/${id}.md`,
  status,
  ...extra,
});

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
    branch: { target: mainBranch },
    plans: rows,
    ...extra,
  };
}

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

function readJsonLog(logPath: string): { cwd: string; argv: string[] }[] {
  if (!existsSync(logPath)) return [];
  return readFileSync(logPath, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { cwd: string; argv: string[] });
}

function installGitShim(
  home: string,
  mode: { fault?: "positive" | "negative"; vanish?: string; dropTip?: string; withGh?: boolean; tag?: string } = {},
): { shimDir: string; logPath: string; env: Record<string, string> } {
  const suffix = mode.tag ? `-${mode.tag}` : "";
  const shimDir = join(home, `git-shim${suffix}`);
  mkdirSync(shimDir, { recursive: true });
  const logPath = join(home, `git-log${suffix}.jsonl`);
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
  const gh = mode.withGh === true ? installGhShim(home, mode.tag) : undefined;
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

function installGhShim(home: string, tag?: string): { shimDir: string; logPath: string; env: Record<string, string> } {
  const suffix = tag ? `-${tag}` : "";
  const shimDir = join(home, `gh-shim${suffix}`);
  mkdirSync(shimDir, { recursive: true });
  const logPath = join(home, `gh-log${suffix}.jsonl`);
  writeFileSync(
    join(shimDir, "gh"),
    `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const argv = process.argv.slice(2);
const at = (flag) => { const i = argv.indexOf(flag); return i === -1 ? undefined : argv[i + 1]; };
const isPrList = argv[0] === "pr" && argv[1] === "list";
const prState = at("--state");
let priorPrCalls = 0;
if (existsSync(process.env.MSTAR_GH_LOG)) {
  priorPrCalls = readFileSync(process.env.MSTAR_GH_LOG, "utf8").trim().split("\\n").filter(Boolean)
    .filter((line) => { try {
      const entry = JSON.parse(line);
      const stateIndex = entry.argv.indexOf("--state");
      return entry.argv[0] === "pr" && entry.argv[1] === "list" && entry.argv[stateIndex + 1] !== "merged";
    } catch { return false; } }).length;
}
appendFileSync(process.env.MSTAR_GH_LOG, JSON.stringify({ cwd: process.cwd(), argv }) + "\\n");
if (process.env.MSTAR_GH_FAIL) process.exit(1);
if (process.env.MSTAR_GH_FAIL_LATER && priorPrCalls >= 1) process.exit(1);
if (isPrList) {
  let raw = prState === "merged"
    ? process.env.MSTAR_GH_MERGED_PR_LIST ?? "[]"
    : process.env.MSTAR_GH_PR_LIST ?? "[]";
  if (prState !== "merged" && process.env.MSTAR_GH_PR_LIST_2 !== undefined && priorPrCalls >= 1) raw = process.env.MSTAR_GH_PR_LIST_2;
  const rows = JSON.parse(raw);
  if (prState === "merged") {
    const count = Number(process.env.MSTAR_GH_MERGED_PR_COUNT ?? "0");
    const base = at("--base") ?? "";
    for (let index = 0; index < count; index++) {
      rows.push({ headRefName: \`feature/unrelated-\${index}\`, headRefOid: String(index).padStart(40, "0"), baseRefName: base, mergedAt: "2026-11-01T00:00:00Z" });
    }
    if (process.env.MSTAR_GH_MERGED_PR_EXACT) rows.push(JSON.parse(process.env.MSTAR_GH_MERGED_PR_EXACT));
  }
  const filtered = rows
    .filter((row) => at("--base") === undefined || row.baseRefName === at("--base"))
    .filter((row) => at("--head") === undefined || row.headRefName === at("--head"));
  const limit = Number(at("--limit") ?? "0");
  process.stdout.write(JSON.stringify(limit > 0 ? filtered.slice(0, limit) : filtered));
  process.exit(0);
}
process.exit(127);
`,
  );
  chmodSync(join(shimDir, "gh"), 0o755);
  return { shimDir, logPath, env: { PATH: `${shimDir}:${process.env.PATH ?? ""}`, MSTAR_GH_LOG: logPath } };
}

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
    delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: "iteration-stack/wf-1/s01" },
    completed_at: "2026-09-15T02:00:00Z",
  };
}

function storedCompletion(handoff: ReturnType<typeof completedHandoff>, reviewBase: string | null = handoff.review_base): Record<string, unknown> {
  return {
    source_branch: handoff.source_branch,
    source_sha: handoff.source_sha,
    worktree_path: handoff.worktree_path,
    review_base: reviewBase,
    review_head: handoff.review_head,
    qc: handoff.qc,
    acceptance: handoff.qa,
    delivery: handoff.delivery,
    completed_by: handoff.accepted_by,
    completed_at: handoff.completed_at,
  };
}

function legacyCompletion(handoff: ReturnType<typeof completedHandoff>, reviewBase: string | null | undefined): Record<string, unknown> {
  const completion: Record<string, unknown> = {
    source_branch: handoff.source_branch,
    source_sha: handoff.source_sha,
    worktree_path: handoff.worktree_path,
    review_head: handoff.review_head,
    qc: handoff.qc,
    qa: handoff.qa,
    delivery: handoff.delivery,
    completed_by: handoff.accepted_by,
    completed_at: handoff.completed_at,
  };
  if (reviewBase !== undefined) completion.review_base = reviewBase;
  return completion;
}

async function activateStore(harnessDir: string): Promise<StoreContext> {
  const context: StoreContext = { harnessDir };
  (await initializeStore(context)).close();
  return context;
}

async function workflowToken(context: StoreContext, workflowId: string): Promise<ExecutionToken> {
  const state = await readExecutionState(context);
  const found = state.data.workflows.find((candidate) => candidate.state.id === workflowId);
  if (found === undefined) throw new Error(`fixture: workflow ${workflowId} is not registered`);
  return found.workflowToken;
}

async function registerWorkflowDoc(context: StoreContext, doc: Record<string, unknown>, coord = FIXTURE_COORD): Promise<void> {
  const workflowId = String(doc.id);
  const caller = { sessionId: coord, role: "coordinator" as const, workflowId, planId: null };
  const expected = (await readExecutionState(context)).token;
  await createExecutionWorkflow(
    { ...context, caller },
    {
      entry: { id: workflowId, type: doc.type as "plan" | "iteration", started_at: String(doc.started_at), dir: `workflows/${workflowId}` } as WorkflowEntry,
      snapshot: doc as unknown as WorkflowSnapshot,
      expected,
      operationId: `create-${workflowId}`,
    },
  );
}

async function lifecycleWorkflow(context: StoreContext, workflowId: string, status: "completed" | "stopped" | "failed", coord = FIXTURE_COORD): Promise<void> {
  const caller = { sessionId: coord, role: "coordinator" as const, workflowId, planId: null };
  const expected = await workflowToken(context, workflowId);
  const bound = await bindExecutionSession({ ...context, caller }, { workflowId, planId: null, role: "coordinator", expected, operationId: `bind-${workflowId}` });
  await mutateExecutionWorkflow(
    { ...context, caller },
    { operationId: `${status}-${workflowId}`, session: bound.data, expected, workflowId, operation: { kind: "lifecycle", status, reason: "fixture terminal close" } },
  );
}

function recordDeliveryHead(context: StoreContext, workflowId: string, headRef: string): void {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    const result = db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery.head_ref', ?) where workflow_id = ?").run(headRef, workflowId);
    if (result.changes !== 1) throw new Error(`fixture: workflow ${workflowId} did not accept the delivery head ref`);
  } finally {
    db.close();
  }
}

async function registerTerminalWorkflow(context: StoreContext, doc: Record<string, unknown>, status: "completed" | "stopped" | "failed", deliveryHeadRef?: string): Promise<void> {
  await registerWorkflowDoc(context, doc);
  if (deliveryHeadRef !== undefined) recordDeliveryHead(context, String(doc.id), deliveryHeadRef);
  await lifecycleWorkflow(context, String(doc.id), status);
}

function patchStoredPlan(root: string, workflowId: string, planId: string, patch: { status?: string; completion?: Record<string, unknown> }): void {
  const db = new DatabaseSync(storeDbPath({ harnessDir: root }));
  try {
    const stored = db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(workflowId, planId) as { state_json?: unknown } | undefined;
    if (stored === undefined || typeof stored.state_json !== "string") throw new Error(`fixture: no stored plan row ${workflowId}/${planId}`);
    const state = JSON.parse(stored.state_json) as Record<string, unknown>;
    if (patch.status !== undefined) state.status = patch.status;
    db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(state), workflowId, planId);
    if (patch.completion !== undefined) {
      db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify({ completion: patch.completion }), workflowId, planId);
    }
  } finally {
    db.close();
  }
}

function corruptStoredReviewBase(root: string, workflowId: string, planId: string, value: string): void {
  const db = new DatabaseSync(storeDbPath({ harnessDir: root }));
  try {
    const stored = db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?").get(workflowId, planId);
    const text = stored !== null && typeof stored === "object" && "coordination_json" in stored ? stored.coordination_json : undefined;
    if (typeof text !== "string") throw new Error(`fixture: execution_plans(${workflowId},${planId}) has no coordination_json`);
    const coordination = JSON.parse(text) as { completion?: Record<string, unknown> };
    if (coordination.completion === undefined) throw new Error(`fixture: the completed row ${planId} carries no completion record`);
    coordination.completion.review_base = value;
    db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(coordination), workflowId, planId);
  } finally {
    db.close();
  }
}

interface BasicFixture {
  root: string;
  mainBranch: string;
  deliveryWt: string;
  doneWt: string;
  wipWt: string;
  dirtyWt: string;
  ignoredWt: string;
  foreignWt: string;
  context: StoreContext;
}

async function basicFixture(prefix: string): Promise<BasicFixture> {
  const root = tmpRoot(prefix);
  const mainBranch = initMainRepo(root, { repoId: true, gitignore: "secret.env\n" });
  const deliveryWt = join(root, "wt-delivery");
  const deliveryLayer = "iteration-stack/wf-1/s01";
  git(["worktree", "add", "-q", "--detach", deliveryWt, mainBranch], root);

  const donePath = addCommittedWorktree(root, "wt-done-a", "feature/done-a", { mergeInto: deliveryWt, file: "done.txt" });
  const wipPath = addCommittedWorktree(root, "wt-wip", "feature/wip", { file: "wip.txt" });
  const dirtyPath = addCommittedWorktree(root, "wt-dirty", "feature/dirty", { file: "dirty.txt" });
  writeFileSync(join(dirtyPath, "untracked.txt"), "untracked\n");

  const ignoredWt = join(root, "wt-ignored");
  git(["worktree", "add", "-q", ignoredWt, "-b", "feature/ignored"], root);
  writeFileSync(join(ignoredWt, "secret.env"), "ignored secret\n");
  git(["merge", "-q", "--no-ff", "-m", "merge ignored", "feature/ignored"], deliveryWt);
  git(["update-ref", `refs/heads/${deliveryLayer}`, git(["rev-parse", "HEAD"], deliveryWt)], root);

  const tmpWt = addCommittedWorktree(root, "wt-tmp-unmerged", "feature/unmerged", { file: "unmerged.txt" });
  git(["worktree", "remove", tmpWt], root);

  const foreignWt = join(root, "wt-foreign");
  git(["worktree", "add", "-q", foreignWt, "-b", "feature/stranger"], root);

  const records = worktreeList(root);
  const canonicalRoot = records[0]!.path;
  const deliveryPath = wt(records, "wt-delivery").path;
  const ignoredPath = wt(records, "wt-ignored").path;

  const context = await activateStore(root);
  await ensureCollaborationAuthority(context);
  await registerWorkflowDoc(context, {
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
  });
  recordDeliveryHead(context, "wf-1", deliveryLayer);
  return { root: canonicalRoot, mainBranch, deliveryWt: deliveryPath, doneWt: donePath, wipWt: wipPath, dirtyWt: dirtyPath, ignoredWt: ignoredPath, foreignWt: wt(records, "wt-foreign").path, context };
}

async function remoteFixture(prefix: string): Promise<{ root: string; bare: string; mainBranch: string; context: StoreContext; env: Record<string, string> }> {
  const { bare, root, mainBranch } = initBareClone(prefix);
  const tmpWt = addCommittedWorktree(root, "wt-iter", "iteration-stack/wf-2/s01", { file: "iter.txt" });
  git(["push", "-q", "origin", "iteration-stack/wf-2/s01"], tmpWt);
  git(["merge", "-q", "--no-ff", "-m", "integrate wf-2", "iteration-stack/wf-2/s01"], root);
  git(["push", "-q", "origin", mainBranch], root);
  git(["worktree", "remove", tmpWt], root);
  git(["remote", "set-head", "origin", "-a"], root);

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
  git(["remote", "set-url", "--push", "origin", bare], root);
  git(["remote", "set-url", "origin", "https://github.com/acme/tools.git"], root);
  return { root, bare, mainBranch, context, env: installGhShim(dirname(root)).env };
}

async function probeFixture(prefix: string, opts: { candidates?: number; extraDangling?: number } = {}) {
  const candidates = opts.candidates ?? 4;
  const extraDangling = opts.extraDangling ?? 0;
  const { bare, root, mainBranch } = initBareClone(prefix);
  const tmpWt = addCommittedWorktree(root, "wt-tmp", "iteration-stack/wf-3/s01", { file: "int.txt" });
  const intTip = git(["rev-parse", "iteration-stack/wf-3/s01"], tmpWt);
  git(["push", "-q", "origin", "iteration-stack/wf-3/s01"], tmpWt);
  const lateWt = addCommittedWorktree(root, "wt-late", "feature/late", { from: "iteration-stack/wf-3/s01", file: "late.txt" });
  const unmergedTip = git(["rev-parse", "feature/late"], lateWt);
  git(["worktree", "remove", tmpWt], root);
  git(["worktree", "remove", lateWt], root);

  const merged: string[] = ["merged-1", "merged-2"];
  const unmerged: string[] = ["unmerged-1"];
  for (let i = 5; i <= candidates; i++) (i % 2 === 0 ? merged : unmerged).push(`extra-${i}`);
  const extraTracks = ["merged-2", ...merged.slice(2), ...unmerged.slice(1)];
  for (const branch of merged) git(["push", "-q", "origin", `${intTip}:refs/heads/${branch}`], root);
  for (const branch of unmerged) git(["push", "-q", "origin", `${unmergedTip}:refs/heads/${branch}`], root);
  git(["push", "-q", "origin", `${intTip}:refs/heads/dangling-owner`], root);
  git(["remote", "set-head", "origin", "-a"], root);

  const context = await activateStore(root);
  await registerTerminalWorkflow(context, {
    schema_version: 1,
    id: "wf-3",
    type: "iteration",
    status: "running",
    started_at: "2026-09-11",
    updated_at: "2026-09-11",
    branch: { base: "refs/heads/iteration-stack/wf-3/s01", target: "iteration-stack/wf-3/s01" },
    plans: [
      row("plan-a", "Done", { metadata: { working_branch: merged[0], track_branches: extraTracks, worktree_path: worktreeList(root)[0]!.path } }),
      row("plan-b", "Done", { metadata: { working_branch: "unmerged-1" } }),
    ],
  }, "stopped", "iteration-stack/wf-3/s01");
  await registerTerminalWorkflow(context, {
    schema_version: 1, id: "wf-old", type: "plan", delivery_kind: "development", status: "running",
    started_at: "2026-09-10", updated_at: "2026-09-10", branch: { target: "iteration/old-b" }, plans: [],
  }, "stopped");
  await registerTerminalWorkflow(context, {
    schema_version: 1, id: "wf-gone", type: "plan", delivery_kind: "development", status: "running",
    started_at: "2026-09-10", updated_at: "2026-09-10", branch: { base: "iteration/old-a", target: "iteration/deleted-base" },
    plans: [row("plan-x", "Done", { metadata: { working_branch: "dangling-owner" } })],
  }, "stopped");
  if (extraDangling > 0) {
    for (const [id, intRef, target] of [
      ["wf-old2", "iteration/old-d", "iteration/old-e"],
      ["wf-old3", "iteration/old-f", "iteration/old-g"],
      ["wf-old4", "iteration/old-h", "iteration/old-e"],
    ] as const) {
      await registerTerminalWorkflow(context, {
        schema_version: 1, id, type: "plan", delivery_kind: "development", status: "running",
        started_at: "2026-09-10", updated_at: "2026-09-10", branch: { target }, plans: [],
      }, "stopped", intRef);
    }
  }
  git(["remote", "set-url", "origin", "https://github.com/acme/tools.git"], root);
  return { root, bare, mainBranch, context };
}

async function danglingFixture(prefix: string, targetCount: number) {
  const { bare, root, mainBranch } = initBareClone(prefix);
  const tmpWt = addCommittedWorktree(root, "wt-tmp", "integration/wf-d", { file: "int.txt" });
  const intTip = git(["rev-parse", "integration/wf-d"], tmpWt);
  git(["worktree", "remove", tmpWt], root);
  const targets = Array.from({ length: targetCount }, (_, i) => {
    const name = `owned-${i + 1}`;
    git(["push", "-q", "origin", `${intTip}:refs/heads/${name}`], root);
    return name;
  });
  git(["remote", "set-head", "origin", "-a"], root);
  const context = await activateStore(root);
  await registerTerminalWorkflow(context, {
    schema_version: 1, id: "wf-d", type: "plan", delivery_kind: "development", status: "running",
    started_at: "2026-09-10", updated_at: "2026-09-10", branch: { target: "iteration/gone-b" },
    plans: [row("plan-1", "Done", { metadata: { track_branches: targets.slice(0, 6) } }), row("plan-2", "Done", { metadata: { track_branches: targets.slice(6) } })],
  }, "stopped");
  await registerTerminalWorkflow(context, {
    schema_version: 1, id: "wf-d2", type: "plan", delivery_kind: "development", status: "running",
    started_at: "2026-09-10", updated_at: "2026-09-10", branch: { target: "iteration/gone-b" }, plans: [],
  }, "stopped");
  return { root, bare, mainBranch, context };
}

async function terminalIntegrationFixture(prefix: string) {
  const root = tmpRoot(prefix);
  const mainBranch = initMainRepo(root, { repoId: true });
  const deliveryWt = join(root, "wt-delivery");
  const deliveryLayer = "iteration-stack/wf-9/s01";
  git(["worktree", "add", "-q", "--detach", deliveryWt, mainBranch], root);
  const donePath = addCommittedWorktree(root, "wt-done-a", "feature/done-a", { mergeInto: deliveryWt, file: "done.txt" });
  git(["update-ref", `refs/heads/${deliveryLayer}`, git(["rev-parse", "HEAD"], deliveryWt)], root);
  const records = worktreeList(root);
  const canonicalRoot = records[0]!.path;
  const deliveryPath = wt(records, "wt-delivery").path;
  const context = await activateStore(root);
  await registerTerminalWorkflow(context, {
    schema_version: 1, id: "wf-9", type: "iteration", status: "running",
    started_at: "2026-09-11", updated_at: "2026-09-11",
    branch: { base: mainBranch, target: mainBranch },
    delivery_worktree_path: deliveryPath,
    plans: [row("plan-a", "Done", { metadata: { working_branch: "feature/done-a", worktree_path: donePath } })],
  }, "stopped", deliveryLayer);
  return { root: canonicalRoot, mainBranch, deliveryWt: deliveryPath, doneWt: donePath, context };
}

interface ScopeFixture {
  root: string;
  mainBranch: string;
  wtA1: string;
  wtA2: string;
  wtB: string;
  wtLost: string;
  wtForeign: string;
  wtDelivery: string;
  context: StoreContext;
}

async function scopeFixture(prefix: string): Promise<ScopeFixture> {
  const root = tmpRoot(prefix);
  const mainBranch = initMainRepo(root, { repoId: true });
  for (const branch of ["feature/a1-track-1", "feature/a1-track-2", "feature/a1-ambiguous", "feature/b-track"]) {
    git(["branch", branch, mainBranch], root);
  }
  const wtA1 = addCommittedWorktree(root, "wt-a1", "feature/a1-work", { mergeInto: root });
  const wtA2 = addCommittedWorktree(root, "wt-a2", "feature/a2-work", { mergeInto: root });
  const wtB = addCommittedWorktree(root, "wt-b", "feature/b-work", { mergeInto: root });
  git(["branch", "feature/a1-track-3", `${mainBranch}~1`], root);
  const wtLostRaw = join(root, "wt-lost");
  git(["worktree", "add", "-q", wtLostRaw, "feature/a1-track-3"], root);
  writeFileSync(join(wtLostRaw, "lost.txt"), "lost work\n");
  git(["add", "-A"], wtLostRaw);
  git(["commit", "-q", "-m", "lost work"], wtLostRaw);
  git(["merge", "-q", "--no-ff", "-m", "merge a1-track-3", "feature/a1-track-3"], root);
  const wtLost = wt(worktreeList(root), "wt-lost").path;
  const wtForeign = addCommittedWorktree(root, "wt-foreign", "feature/stranger", { mergeInto: root });
  const wtDelivery = join(root, "wt-delivery");
  git(["worktree", "add", "-q", "--detach", wtDelivery, mainBranch], root);

  const records = worktreeList(root);
  const canonicalRoot = records[0]!.path;
  const deliveryPath = wt(records, "wt-delivery").path;
  const context = await activateStore(root);
  await registerTerminalWorkflow(context, {
    schema_version: 1, id: "wf-a", type: "iteration", status: "running",
    started_at: "2026-09-10", updated_at: "2026-09-10",
    branch: { base: mainBranch, target: mainBranch },
    delivery_worktree_path: deliveryPath,
    plans: [
      row("plan-a1", "Done", {
        metadata: {
          working_branch: "feature/a1-work",
          track_branches: ["feature/a1-work", "feature/a1-track-1", "feature/a1-track-2", "feature/a1-track-3", "feature/a1-ambiguous"],
          worktree_path: wtA1,
        },
      }),
      row("plan-a2", "Done", { metadata: { working_branch: "feature/a2-work", worktree_path: wtA2 } }),
    ],
  }, "stopped", mainBranch);
  await registerWorkflowDoc(context, {
    schema_version: 1, id: "wf-b", type: "plan", delivery_kind: "development", status: "running",
    started_at: "2026-09-12", updated_at: "2026-09-12",
    branch: { base: "feature/a1-track-1", target: mainBranch },
    plans: [row("plan-b1", "InProgress", { metadata: { worktree_path: wtB, working_branch: "feature/b-work", track_branches: ["feature/a1-ambiguous", "feature/b-track"] } })],
  });
  return { root: canonicalRoot, mainBranch, wtA1, wtA2, wtB, wtLost, wtForeign, wtDelivery: deliveryPath, context };
}

interface ActiveFixture {
  root: string;
  harnessDir: string;
  context: StoreContext;
}

async function activeFixture(prefix: string, withStore = true): Promise<ActiveFixture> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  initMainRepo(root, { branch: "main", repoId: true });
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const context: StoreContext = { harnessDir };
  if (withStore) {
    (await initializeStore(context)).close();
    await ensureCollaborationAuthority(context);
  }
  return { root, harnessDir, context };
}

const registerActiveWorkflow = (fx: ActiveFixture, workflowId: string, snapshot: Record<string, unknown>) =>
  registerWorkflowDoc(fx.context, snapshot, ACTIVE_COORD);

const stopActiveWorkflow = (fx: ActiveFixture, workflowId: string) =>
  lifecycleWorkflow(fx.context, workflowId, "stopped", ACTIVE_COORD);

function activeRawStore(fx: ActiveFixture): DatabaseSync {
  return new DatabaseSync(storeDbPath(fx.context));
}

function activeStoreEpoch(db: DatabaseSync): number {
  const meta = db.prepare("select authority_epoch as epoch from store_meta where id = 1").get();
  if (meta === undefined || typeof meta !== "object" || meta === null || !("epoch" in meta) || typeof meta.epoch !== "number") {
    throw new Error("fixture: store_meta.authority_epoch is missing");
  }
  return meta.epoch;
}

function plantIntegrationLease(
  fx: ActiveFixture,
  input: { workflowId: string; holder: string; sourceBranch: string; targetBranch: string; planId: string; status: "held" | "released" },
): void {
  const db = activeRawStore(fx);
  try {
    db.prepare("insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)").run(
      input.workflowId,
      activeStoreEpoch(db),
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

function legacyCleanup(root: string, workflowId: string, extra: string[] = []): RunResult {
  return runCli(["worktree", "cleanup", "--workflow", workflowId, "--harness", root, ...extra], root);
}

async function storedCleanupCompletion(root: string, workflowId: string, planId: string) {
  const state = await readExecutionState({ harnessDir: root });
  return state.data.workflows.find((entry) => entry.state.id === workflowId)?.plans.find((entry) => entry.plan.id === planId)?.coordination?.completion;
}

async function layerFixture(
  prefix: string,
  plans: Record<string, unknown>[] | ((root: string) => Record<string, unknown>[]) = [],
  opts: { target?: string } = {},
) {
  const { root, mainBranch } = initBareClone(prefix);
  const deliveryWt = join(root, "wt-delivery");
  git(["worktree", "add", "-q", "--detach", deliveryWt, mainBranch], root);
  const context = await activateStore(root);
  await registerTerminalWorkflow(context, {
    schema_version: 1, id: "iter-1", type: "iteration", status: "running",
    started_at: "2026-09-10", updated_at: "2026-09-10",
    branch: { base: mainBranch, target: opts.target ?? mainBranch },
    delivery_worktree_path: deliveryWt,
    plans: typeof plans === "function" ? plans(root) : plans,
  }, "stopped", "iteration-stack/iter-1/s01");
  git(["remote", "set-url", "origin", "https://ghe.example.com/acme/tools.git"], root);
  return { root, mainBranch, context };
}

describe("mstar worktree cleanup — bounded evidence probes", () => {
  let sharedFx: Awaited<ReturnType<typeof probeFixture>>;
  let sharedHome: string;

  beforeAll(async () => {
    sharedFx = await probeFixture("mstar-cleanup-probe-shared-");
    sharedHome = dirname(sharedFx.root);
  });

  afterAll(() => {
    rmSync(sharedHome, { recursive: true, force: true });
  });

  test("default dry run spawns zero ancestry and zero remote-membership probes", () => {
    const shim = installGitShim(sharedHome, { withGh: true, tag: "default" });
    const result = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", sharedFx.root], sharedFx.root, shim.env);
    expect(result.exitCode).toBe(0);
    const counts = membershipHistogram(readJsonLog(shim.logPath));
    expect(counts).toMatchObject({ ancestry: 0, positive: 0, negative: 0, localMerged: 1, resolve: 5 });
    expect(decisionRows(result).join("\n")).not.toContain("| remote-branch |");
    expect(decisionRows(result).join("\n")).toContain("remove | local-branch | iteration-stack/wf-3/s01 | cleanup.remove.merged");
  });

  test("--remote batches membership: zero pair spawns, bounded sweeps, owner-base row equivalence", () => {
    const shim = installGitShim(sharedHome, { withGh: true, tag: "remote" });
    const result = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", sharedFx.root, "--remote", "--all-workflows"], sharedFx.root, shim.env);
    expect(result.exitCode).toBe(0);
    const counts = membershipHistogram(readJsonLog(shim.logPath));
    expect(counts.ancestry).toBe(0);
    expect(counts.resolve).toBe(5);
    expect(counts.localMerged).toBeLessThanOrEqual(1);
    expect(counts.positive).toBeLessThanOrEqual(1);
    expect(counts.negative).toBeLessThanOrEqual(1);
    const rows = decisionRows(result).join("\n");
    expect(rows).toContain("remove | remote-branch | origin/merged-1 | cleanup.remove.merged");
    expect(rows).toContain("remove | remote-branch | origin/merged-2 | cleanup.remove.merged");
    expect(rows).toContain("refuse | remote-branch | origin/unmerged-1 | cleanup.refuse.unmerged");
    expect(rows).toContain("refuse | remote-branch | origin/dangling-owner | cleanup.refuse.unmerged");
    expect(rows).not.toContain("remove | remote-branch | origin/dangling-owner");
  }, { timeout: 30_000 });

  test("--verbose prints per-pair details with the same decisions and the same Git histogram", () => {
    const plain = installGitShim(sharedHome, { withGh: true, tag: "quiet" });
    const verbose = installGitShim(sharedHome, { withGh: true, tag: "loud" });
    const quiet = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", sharedFx.root, "--remote", "--all-workflows"], sharedFx.root, plain.env);
    const loud = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", sharedFx.root, "--remote", "--all-workflows", "--verbose"], sharedFx.root, verbose.env);
    expect(quiet.exitCode).toBe(0);
    expect(loud.exitCode).toBe(0);
    expect(decisionRows(loud)).toEqual(decisionRows(quiet));
    expect(membershipHistogram(readJsonLog(verbose.logPath))).toEqual(membershipHistogram(readJsonLog(plain.logPath)));
  }, 30_000);

  test.each([
    {
      name: "absent tip",
      mode: { dropTip: "unmerged-1", withGh: true, tag: "droptip" },
      expectContains: ["refuse | remote-branch | origin/unmerged-1 | cleanup.refuse.unmerged"],
      expectAbsent: ["remove | remote-branch | origin/unmerged-1"],
    },
    {
      name: "failed positive sweep",
      mode: { fault: "positive" as const, withGh: true, tag: "faultpos" },
      expectContains: ["refuse | remote-branch | origin/merged-1 | cleanup.refuse.unmerged"],
      expectAbsent: ["remove | remote-branch | origin/merged-"],
    },
    {
      name: "failed negative sweep",
      mode: { fault: "negative" as const, withGh: true, tag: "faultneg" },
      expectContains: [
        "remove | remote-branch | origin/merged-1 | cleanup.remove.merged",
        "refuse | remote-branch | origin/unmerged-1 | cleanup.refuse.unmerged",
      ],
      expectAbsent: [],
    },
  ])("fail-closed control: $name", ({ mode, expectContains, expectAbsent }) => {
    const shim = installGitShim(sharedHome, mode);
    const run = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", sharedFx.root, "--remote"], sharedFx.root, shim.env);
    expect(run.exitCode).toBe(0);
    const rows = decisionRows(run).join("\n");
    for (const token of expectContains) expect(rows).toContain(token);
    for (const token of expectAbsent) expect(rows).not.toContain(token);
  }, 30_000);

  test("scaling candidates never multiplies membership spawns by the base count", async () => {
    const fx = await probeFixture("mstar-cleanup-probe-scale-", { candidates: 24, extraDangling: 1 });
    const home = dirname(fx.root);
    const shim = installGitShim(home, { withGh: true });
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", fx.root, "--remote"], fx.root, shim.env);
      expect(result.exitCode).toBe(0);
      const counts = membershipHistogram(readJsonLog(shim.logPath));
      expect(counts.ancestry).toBe(0);
      expect(counts.resolve).toBe(10);
      expect(counts.localMerged).toBeLessThanOrEqual(1);
      expect(counts.positive).toBeLessThanOrEqual(1);
      expect(counts.negative).toBeLessThanOrEqual(1);
      const rows = decisionRows(result).join("\n");
      expect(rows).toContain("remove | remote-branch | origin/extra-6 | cleanup.remove.merged");
      expect(rows).toContain("refuse | remote-branch | origin/extra-5 | cleanup.refuse.unmerged");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 30_000);

  test("all-dangling bases: exactly U base notes, +R candidate summaries with --remote, zero membership spawns", async () => {
    const fx = await danglingFixture("mstar-cleanup-probe-dangling-", 12);
    const home = dirname(fx.root);
    try {
      const plain = installGitShim(home, { withGh: true, tag: "dangling-plain" });
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-d", "--harness", fx.root], fx.root, plain.env);
      expect(dry.exitCode).toBe(0);
      expect(membershipHistogram(readJsonLog(plain.logPath))).toMatchObject({ ancestry: 0, localMerged: 0, positive: 0, negative: 0 });

      const remote = installGitShim(home, { withGh: true, tag: "dangling-remote" });
      const withRemote = runCli(["worktree", "cleanup", "--workflow", "wf-d", "--harness", fx.root, "--remote"], fx.root, remote.env);
      expect(withRemote.exitCode).toBe(0);
      expect(membershipHistogram(readJsonLog(remote.logPath))).toMatchObject({ ancestry: 0, localMerged: 0, positive: 0, negative: 0 });
      const rows = decisionRows(withRemote).join("\n");
      for (let i = 1; i <= 12; i++) {
        expect(rows).toContain(`refuse | remote-branch | origin/owned-${i} | cleanup.refuse.unmerged`);
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 30_000);

  test.each([
    {
      name: "a remote-tracking ref vanishing between inventory and evidence is indeterminate, not negative",
      vanish: "unmerged-1",
      expectContains: ["refuse | remote-branch | origin/unmerged-1 | cleanup.refuse.unmerged"],
      expectAbsent: ["remove | remote-branch | origin/unmerged-1"],
    },
    {
      name: "same tip OID across candidates: only the branch its own sweep attests is positive",
      vanish: "merged-2",
      expectContains: [
        "remove | remote-branch | origin/merged-1 | cleanup.remove.merged",
        "refuse | remote-branch | origin/merged-2 | cleanup.refuse.unmerged",
      ],
      expectAbsent: ["remove | remote-branch | origin/merged-2"],
    },
  ])("$name", async ({ vanish, expectContains, expectAbsent }) => {
    const fx = await probeFixture(`mstar-cleanup-probe-${vanish}-`);
    const home = dirname(fx.root);
    const shim = installGitShim(home, { vanish, withGh: true });
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-3", "--harness", fx.root, "--remote"], fx.root, shim.env);
      expect(result.exitCode).toBe(0);
      const rows = decisionRows(result).join("\n");
      for (const token of expectContains) expect(rows).toContain(token);
      for (const token of expectAbsent) expect(rows).not.toContain(token);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("mstar worktree cleanup — dry-run is a byte-for-byte no-op", () => {
  let sharedBasic: BasicFixture;

  beforeAll(async () => {
    sharedBasic = await basicFixture("mstar-cleanup-dry-shared-");
  });

  afterAll(() => {
    chmodSync(sharedBasic.root, 0o755);
    rmSync(sharedBasic.root, { recursive: true, force: true });
  });

  test("prints verdict | kind | ref | reason for every candidate and changes nothing", async () => {
    const fx = sharedBasic;
    const beforeRefs = refInventory(fx.root);
    const beforeWt = git(["worktree", "list", "--porcelain"], fx.root);
    const beforeState = serializeExecutionValue(await readExecutionState(fx.context));
    const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--all-workflows"], fx.root);
    expect(result.exitCode).toBe(0);
    const rows = decisionRows(result).join("\n");
    for (const expected of [
      `remove | worktree | ${fx.doneWt} | cleanup.remove.merged`,
      "refuse | local-branch | feature/done-a | cleanup.refuse.checked-out",
      `refuse | worktree | ${fx.wipWt} | cleanup.refuse.non-terminal`,
      "refuse | local-branch | feature/wip | cleanup.refuse.non-terminal",
      `refuse | worktree | ${fx.dirtyWt} | cleanup.refuse.dirty-worktree`,
      `refuse | worktree | ${fx.foreignWt} | cleanup.refuse.foreign-worktree`,
      "refuse | local-branch | feature/stranger | cleanup.refuse.foreign-branch",
      "refuse | local-branch | feature/unmerged | cleanup.refuse.unmerged",
      "refuse | local-branch | iteration-stack/wf-1/s01 | cleanup.refuse.non-terminal",
      `refuse | worktree | ${fx.deliveryWt} | cleanup.refuse.non-terminal`,
      `keep | worktree | ${fx.root} | cleanup.keep.main-worktree`,
      `keep | local-branch | ${fx.mainBranch} | cleanup.keep.protected-ref`,
    ]) {
      expect(rows).toContain(expected);
    }
    expect(refInventory(fx.root)).toBe(beforeRefs);
    expect(git(["worktree", "list", "--porcelain"], fx.root)).toBe(beforeWt);
    expect(serializeExecutionValue(await readExecutionState(fx.context))).toBe(beforeState);
  });

  test("running-only plan-row attribution stays eligible when its row is Done", () => {
    const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", sharedBasic.root], sharedBasic.root);
    expect(result.exitCode).toBe(0);
    expect(decisionRows(result)).toContain(`remove | worktree | ${sharedBasic.doneWt} | cleanup.remove.merged`);
  });

  test.each([
    { name: "stopped plan-row claimant leaves completed owner attributed", status: "stopped" as const, verdict: "remove | worktree | ", reason: " | cleanup.remove.merged" },
    { name: "failed plan-row claimant leaves completed owner attributed", status: "failed" as const, verdict: "remove | worktree | ", reason: " | cleanup.remove.merged" },
    { name: "two running plan-row claimants remain ambiguous and foreign", status: "running" as const, verdict: "refuse | worktree | ", reason: " | cleanup.refuse.foreign-worktree" },
  ])("$name", async ({ status, verdict, reason }) => {
    const fx = await basicFixture(`mstar-cleanup-${status}-claim-`);
    try {
      const doc = {
        schema_version: 1,
        id: `wf-${status}`,
        type: "iteration",
        status: "running",
        started_at: "2026-09-12",
        updated_at: "2026-09-12",
        branch: { base: fx.mainBranch, target: fx.mainBranch },
        plans: [{ id: `${status}-plan`, title: status, file: `${status}.md`, status: "Done", metadata: { working_branch: "feature/done-a", worktree_path: fx.doneWt } }],
      };
      if (status === "running") await registerWorkflowDoc(fx.context, doc);
      else await registerTerminalWorkflow(fx.context, doc, status);
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--all-workflows"], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toContain(`${verdict}${fx.doneWt}${reason}`);
    } finally {
      chmodSync(fx.root, 0o755);
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("terminal plan-row attribution remains eligible (completed and stopped dispositions)", async () => {
    const fx = await basicFixture("mstar-cleanup-terminal-only-");
    try {
      await lifecycleWorkflow(fx.context, "wf-1", "stopped");
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);
    } finally {
      chmodSync(fx.root, 0o755);
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("--remote adds remote candidates; dry-run still fetches/prunes/writes nothing", async () => {
    const fx = await remoteFixture("mstar-cleanup-dry-remote-");
    try {
      const beforeRefs = refInventory(fx.root);
      const beforeBare = refInventory(fx.bare);
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-2", "--harness", fx.root, "--remote", "--all-workflows"], fx.root, fx.env);
      expect(result.exitCode).toBe(0);
      const rows = decisionRows(result).join("\n");
      expect(rows).toContain("remove | local-branch | iteration-stack/wf-2/s01 | cleanup.remove.merged");
      expect(rows).toContain("remove | remote-branch | origin/iteration-stack/wf-2/s01 | cleanup.remove.merged");
      expect(rows).toContain(`keep | remote-branch | origin/${fx.mainBranch} | cleanup.keep.protected-ref`);
      expect(rows).not.toContain("| remote-branch | origin/HEAD |");
      expect(refInventory(fx.root)).toBe(beforeRefs);
      expect(refInventory(fx.bare)).toBe(beforeBare);
    } finally {
      rmSync(dirname(fx.root), { recursive: true, force: true });
    }
  }, { timeout: 30_000 });
});

describe("mstar worktree cleanup — apply executes exactly the current remove rows", () => {
  test("removes the eligible attached worktree, then its newly unchecked-out branch; retains unmerged/non-terminal/dirty/foreign", async () => {
    const fx = await basicFixture("mstar-cleanup-apply-");
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(result.exitCode).toBe(0);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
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
  }, 30_000);

  test("terminal iteration: plan branch merged only into the delivery line IS deleted from the delivery checkout, delivery worktree removed last", async () => {
    const fx = await terminalIntegrationFixture("mstar-cleanup-terminal-");
    const shim = installGhShim(fx.root);
    try {
      git(["remote", "add", "origin", "https://github.com/acme/tools.git"], fx.root);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-9", "--harness", fx.root, "--apply"], fx.root, shim.env);
      expect(applied.exitCode).toBe(0);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.deliveryWt);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.doneWt);
      const rows = decisionRows(applied).join("\n");
      expect(rows).toContain("refuse | local-branch | iteration-stack/wf-9/s01 | cleanup.refuse.unmerged");
      expect(rows).not.toContain("remove | local-branch | iteration-stack/wf-9/s01");
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-9/s01"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 30_000);

  test("terminal iteration merged into target: one apply removes the deferred worktree and its branch", async () => {
    const fx = await terminalIntegrationFixture("mstar-cleanup-terminal-merged-");
    try {
      git(["merge", "-q", "--no-ff", "-m", "merge delivery", "iteration-stack/wf-9/s01"], fx.root);
      const shim = installGhShim(fx.root);
      git(["remote", "add", "origin", "https://github.com/acme/tools.git"], fx.root);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-9", "--harness", fx.root, "--apply"], fx.deliveryWt, shim.env);
      expect(applied.exitCode).toBe(0);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-9/s01"], fx.root)).toBe("");
      expect(worktreeList(fx.root)).toHaveLength(1);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 30_000);

  test("a deferred worktree's merged branch that is an open PR's base is retained, never deleted past the planner", async () => {
    const fx = await terminalIntegrationFixture("mstar-cleanup-deferred-base-");
    const shim = installGhShim(fx.root);
    try {
      git(["remote", "add", "origin", "https://github.com/acme/tools.git"], fx.root);
      git(["merge", "-q", "--no-ff", "-m", "merge delivery", "iteration-stack/wf-9/s01"], fx.root);
      git(["branch", "-f", "iteration-stack/wf-9/s01"], fx.root);
      git(["checkout", "-q", "--detach", "iteration-stack/wf-9/s01"], fx.deliveryWt);
      const layerWt = join(fx.root, "wt-layer");
      git(["worktree", "add", "-q", layerWt, "iteration-stack/wf-9/s01"], fx.root);
      writeFileSync(join(layerWt, "layer.txt"), "layer\n");
      git(["add", "-A"], layerWt);
      git(["commit", "-q", "-m", "layer work"], layerWt);
      git(["worktree", "remove", layerWt], fx.root);
      git(["checkout", "-q", "--detach", "iteration-stack/wf-9/s01"], fx.deliveryWt);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-9", "--harness", fx.root, "--apply"], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "iteration-stack/wf-9/s01", headRefName: "feature/next" }]),
      });
      expect(applied.exitCode, applied.stdout + applied.stderr).toBe(0);
      expect(worktreeList(fx.root)).toHaveLength(1);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).toBe("");
      const rows = decisionRows(applied).join("\n");
      expect(rows).toContain("refuse | local-branch | iteration-stack/wf-9/s01 | cleanup.refuse.open-pr-base");
      expect(rows).not.toContain("remove | local-branch | iteration-stack/wf-9/s01");
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-9/s01"], fx.root)).not.toBe("");
      const mergedProbes = readJsonLog(shim.logPath).filter((entry) => {
        if (entry.argv[0] !== "pr" || entry.argv[1] !== "list") return false;
        return entry.argv[entry.argv.indexOf("--state") + 1] === "merged";
      });
      expect(mergedProbes).toHaveLength(0);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 30_000);

  test("open-PR probing survives the last layer ref: a distinct layer is deleted while the owned base branch remains", async () => {
    const fx = await terminalIntegrationFixture("mstar-cleanup-remote-base-");
    const shim = installGhShim(fx.root);
    try {
      const bare = join(fx.root, "origin.git");
      git(["init", "-q", "--bare", bare], fx.root);
      git(["remote", "add", "origin", "https://github.com/acme/tools.git"], fx.root);
      git(["config", "remote.origin.pushurl", bare], fx.root);
      git(["merge", "-q", "--no-ff", "-m", "merge delivery", "iteration-stack/wf-9/s01"], fx.root);
      git(["push", "-q", "origin", "iteration-stack/wf-9/s01"], fx.root);
      git(["push", "-q", "origin", "feature/done-a"], fx.root);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-9", "--harness", fx.root, "--apply", "--remote"], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "feature/done-a", headRefName: "feature/next" }]),
      });
      expect(applied.exitCode, applied.stdout + applied.stderr).toBe(0);
      expect(git(["for-each-ref", "refs/heads/iteration-stack"], fx.root)).toBe("");
      expect(git(["for-each-ref", "refs/remotes/origin/iteration-stack"], fx.root)).toBe("");
      const rows = decisionRows(applied).join("\n");
      expect(rows).toContain("refuse | local-branch | feature/done-a | cleanup.refuse.open-pr-base");
      expect(rows).toContain("refuse | remote-branch | origin/feature/done-a | cleanup.refuse.open-pr-base");
      expect(rows).not.toContain("remove | local-branch | feature/done-a");
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
      expect(git(["for-each-ref", "refs/remotes/origin/feature/done-a"], fx.root)).not.toBe("");
      expect(readJsonLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")).toHaveLength(6);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 30_000);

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
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("a recorded completion restores historical branch and worktree ownership", async () => {
    const fx = await basicFixture("mstar-cleanup-handoff-");
    try {
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      patchStoredPlan(fx.root, "wf-1", "plan-a", { completion: storedCompletion(handoff) });
      const retained = (await readExecutionState({ harnessDir: fx.root })).data.workflows.find((entry) => entry.state.id === "wf-1")!.plans[0]!;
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
      expect(retained.coordination?.completion?.delivery?.result_sha).toBe(git(["rev-parse", "HEAD"], fx.deliveryWt));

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
  }, 30_000);

  test("a completed foreign merge in the delivery line grants no cleanup ownership", async () => {
    const fx = await basicFixture("mstar-cleanup-displaced-handoff-");
    try {
      writeFileSync(join(fx.foreignWt, "historical-a.txt"), "separate historical source\n");
      git(["add", "-A"], fx.foreignWt);
      git(["commit", "-q", "-m", "historical source A"], fx.foreignWt);
      git(["merge", "-q", "--no-ff", "-m", "merge historical A", "feature/stranger"], fx.deliveryWt);
      git(["update-ref", "refs/heads/iteration-stack/wf-1/s01", git(["rev-parse", "HEAD"], fx.deliveryWt)], fx.root);
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      patchStoredPlan(fx.root, "wf-1", "plan-a", { completion: storedCompletion(handoff) });
      const retained = (await readExecutionState({ harnessDir: fx.root })).data.workflows.find((entry) => entry.state.id === "wf-1")!.plans[0]!;
      expect(retained.coordination?.completion).toMatchObject(storedCompletion(handoff));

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
  }, 30_000);

  test("a completion on a non-Done row grants no cleanup ownership", async () => {
    const fx = await basicFixture("mstar-cleanup-handoff-nondone-");
    try {
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      patchStoredPlan(fx.root, "wf-1", "plan-a", { status: "InProgress", completion: storedCompletion(handoff) });
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--all-workflows", "--apply"], fx.root);
      if (result.exitCode !== 0) throw new Error(message(result));
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("conflicting recorded completions remain ambiguous and refuse removal", async () => {
    const fx = await basicFixture("mstar-cleanup-handoff-conflict-");
    try {
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      patchStoredPlan(fx.root, "wf-1", "plan-a", { completion: storedCompletion(handoff) });
      await registerWorkflowDoc(fx.context, {
        schema_version: 1, id: "wf-other", type: "plan", status: "running",
        started_at: "2026-09-12", updated_at: "2026-09-12",
        branch: { work: "feature/done-a", target: fx.mainBranch },
        plans: [row("other-plan", "Todo", { metadata: { working_branch: "feature/done-a", worktree_path: fx.doneWt } })],
      });
      patchStoredPlan(fx.root, "wf-other", "other-plan", { status: "Done", completion: storedCompletion(handoff) });
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      if (result.exitCode !== 0) throw new Error(message(result));
      expect(decisionRows(result).join("\n")).toContain(`refuse | worktree | ${fx.doneWt} | cleanup.refuse.foreign-worktree`);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("a malformed stored completion cannot authorize branch or worktree removal", async () => {
    const fx = await basicFixture("mstar-cleanup-handoff-malformed-");
    try {
      patchStoredPlan(fx.root, "wf-1", "plan-a", { completion: { source_branch: "feature/done-a", worktree_path: fx.doneWt } });
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(result.exitCode).toBe(1);
      expect(envelope(result).code).toBe("store.corrupt");
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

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
  }, 30_000);

  test("--worktree scopes worktree candidates; an explicit assertion attributes a released-lease worktree via its recorded branch", async () => {
    const root = tmpRoot("mstar-cleanup-assert-");
    try {
      const mainBranch = initMainRepo(root);
      const donePath = addCommittedWorktree(root, "wt-done", "feature/done", { mergeInto: root, file: "done.txt" });
      const context = await activateStore(root);
      await registerTerminalWorkflow(context, {
        schema_version: 1, id: "wf-1", type: "plan", delivery_kind: "development", status: "running",
        started_at: "2026-09-11", updated_at: "2026-09-11",
        branch: { base: mainBranch, target: mainBranch },
        plans: [row("plan-a", "Done", { metadata: { working_branch: "feature/done" } })],
      }, "stopped");

      const foreign = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", root], root);
      expect(foreign.exitCode).toBe(0);
      expect(decisionRows(foreign).join("\n")).toContain(`refuse | worktree | ${donePath} | cleanup.refuse.foreign-worktree`);
      expect(git(["worktree", "list", "--porcelain"], root)).toContain(donePath);

      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", root, "--apply", "--worktree", donePath], root);
      expect(applied.exitCode).toBe(0);
      expect(git(["worktree", "list", "--porcelain"], root)).not.toContain(donePath);
      expect(git(["for-each-ref", "refs/heads/feature/done"], root)).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("apply re-probes current facts introduced after planning: new dirtiness refuses removal", async () => {
    const fx = await basicFixture("mstar-cleanup-owner-change-");
    try {
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root], fx.root);
      expect(decisionRows(dry).join("\n")).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);
      writeFileSync(join(fx.doneWt, "late.txt"), "late untracked change\n");
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(applied.exitCode).toBe(0);
      expect(decisionRows(applied).join("\n")).toContain(`refuse | worktree | ${fx.doneWt} | cleanup.refuse.dirty-worktree`);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 30_000);

  test("a failed worktree removal exits 1 and leaves its branch checked-out/refused", async () => {
    const fx = await basicFixture("mstar-cleanup-failrem-");
    const adminDir = join(fx.root, ".git", "worktrees", "wt-done-a");
    try {
      chmodSync(adminDir, 0o555);
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(applied.exitCode).toBe(1);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.doneWt);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
    } finally {
      chmodSync(adminDir, 0o755);
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });
});

describe("mstar worktree cleanup — remote deletion is an expected-OID compare-and-delete", () => {
  test("deletes a merged remote branch with --apply --remote", async () => {
    const fx = await remoteFixture("mstar-cleanup-remote-ok-");
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-2", "--harness", fx.root, "--remote", "--apply"], fx.root, fx.env);
      expect(result.exitCode).toBe(0);
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-2/s01"], fx.bare)).toBe("");
      expect(git(["for-each-ref", "refs/heads/iteration-stack/wf-2/s01"], fx.root)).toBe("");
      expect(git(["for-each-ref", `refs/heads/${fx.mainBranch}`], fx.bare)).not.toBe("");
    } finally {
      rmSync(dirname(fx.root), { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("a remote tip moved since the observed OID refuses: facts-changed, exit 1, branch kept, no retry", async () => {
    const fx = await remoteFixture("mstar-cleanup-remote-moved-");
    try {
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-2", "--harness", fx.root, "--remote"], fx.root, fx.env);
      expect(decisionRows(dry).join("\n")).toContain("remove | remote-branch | origin/iteration-stack/wf-2/s01 | cleanup.remove.merged");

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

      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-2", "--harness", fx.root, "--remote", "--apply"], fx.root, fx.env);
      expect(applied.exitCode).toBe(1);
      expect(envelope(applied)).toMatchObject({ status: "refused", code: "worktree.cleanup.refused" });
      expect(message(applied)).toContain("(stale info)");
      expect(git(["rev-parse", "refs/heads/iteration-stack/wf-2/s01"], fx.bare)).toBe(movedTip);
    } finally {
      rmSync(dirname(fx.root), { recursive: true, force: true });
    }
  }, { timeout: 30_000 });
});

describe("mstar worktree cleanup — exit contract", () => {
  test("missing --workflow is usage, exit 2", () => {
    const dir = tmpRoot("mstar-cleanup-usage-");
    try {
      const result = runCli(["worktree", "cleanup"], dir);
      expect(result.exitCode).toBe(2);
      expect(envelope(result).status).toBe("usage");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("unknown workflow is a probe failure, exit 1", async () => {
    const fx = await basicFixture("mstar-cleanup-nowf-");
    try {
      const result = runCli(["worktree", "cleanup", "--workflow", "no-such-wf", "--harness", fx.root], fx.root);
      expect(result.exitCode).toBe(1);
      expect(envelope(result)).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("retired snapshot bytes beside an ACTIVE store are ignored: the store answers, nothing is repaired", async () => {
    const fx = await basicFixture("mstar-cleanup-badsnap-");
    try {
      const badDir = join(fx.root, "workflows", "wf-retired");
      mkdirSync(badDir, { recursive: true });
      const badPath = join(badDir, "snapshot.json");
      writeFileSync(badPath, "{ not json");

      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-1", "--harness", fx.root, "--apply"], fx.root);
      expect(applied.exitCode).toBe(0);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.doneWt);
      expect(existsSync(badPath)).toBe(true);
      expect(() => JSON.parse(readFileSync(badPath, "utf8"))).toThrow();
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });
});

describe("mstar worktree cleanup — candidate scope", () => {
  describe("read-only scope matrix", () => {
    let fx: ScopeFixture;

    beforeAll(async () => {
      fx = await scopeFixture("mstar-cleanup-scope-shared-");
    });

    afterAll(() => {
      rmSync(fx.root, { recursive: true, force: true });
    });

    test("default dry run lists exactly workflow A's candidates (exact array)", () => {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toEqual([
        `remove | worktree | ${fx.wtA1} | cleanup.remove.merged`,
        `remove | worktree | ${fx.wtA2} | cleanup.remove.merged`,
        `remove | worktree | ${fx.wtDelivery} | cleanup.remove.merged`,
        `refuse | worktree | ${fx.wtLost} | cleanup.refuse.foreign-worktree`,
        "refuse | local-branch | feature/a1-ambiguous | cleanup.refuse.non-terminal",
        "keep | local-branch | feature/a1-track-1 | cleanup.keep.protected-ref",
        "remove | local-branch | feature/a1-track-2 | cleanup.remove.merged",
        "refuse | local-branch | feature/a1-track-3 | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/a1-work | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/a2-work | cleanup.refuse.checked-out",
      ]);
    });

    test("--all-workflows restores the full sweep with cross-workflow safety intact (exact array)", () => {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--all-workflows"], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toEqual([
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
    });

    test("--worktree narrows worktrees and selects branches only by exact retained owner", () => {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", fx.wtA1], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toEqual([
        `remove | worktree | ${fx.wtA1} | cleanup.remove.merged`,
        "refuse | local-branch | feature/a1-ambiguous | cleanup.refuse.non-terminal",
        "keep | local-branch | feature/a1-track-1 | cleanup.keep.protected-ref",
        "remove | local-branch | feature/a1-track-2 | cleanup.remove.merged",
        "refuse | local-branch | feature/a1-track-3 | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/a1-work | cleanup.refuse.checked-out",
      ]);
    });

    test("repeated --worktree paths behave exactly like one", () => {
      const single = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", fx.wtA1], fx.root);
      const repeated = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", fx.wtA1, "--worktree", fx.wtA1], fx.root);
      expect(single.exitCode).toBe(0);
      expect(repeated.exitCode).toBe(0);
      expect(decisionRows(repeated)).toEqual(decisionRows(single));
    });

    test("--all-workflows --worktree narrows by exact owner, not a workflow override", () => {
      const result = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--all-workflows", "--worktree", fx.wtB], fx.root);
      expect(result.exitCode).toBe(0);
      expect(decisionRows(result)).toEqual([
        `refuse | worktree | ${fx.wtB} | cleanup.refuse.non-terminal`,
        "refuse | local-branch | feature/a1-ambiguous | cleanup.refuse.non-terminal",
        "refuse | local-branch | feature/b-track | cleanup.refuse.non-terminal",
        "refuse | local-branch | feature/b-work | cleanup.refuse.non-terminal",
      ]);
    });

    test("a missing or out-of-universe asserted path fabricates no target", () => {
      const missing = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", "/definitely/not/a/worktree"], fx.root);
      expect(missing.exitCode).toBe(0);
      expect(decisionRows(missing)).toEqual([]);

      const foreignPath = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--worktree", fx.wtB], fx.root);
      expect(foreignPath.exitCode).toBe(0);
      expect(decisionRows(foreignPath)).toEqual([]);
    });

    test("assertion recovery attributes the path-less recorded worktree; discovery alone only refuses", () => {
      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root], fx.root);
      expect(decisionRows(dry)).toContain(`refuse | worktree | ${fx.wtLost} | cleanup.refuse.foreign-worktree`);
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
    });
  });

  test("--apply keeps the retained owner set across the removed worktree's re-probe", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-apply-");
    try {
      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-a", "--harness", fx.root, "--apply", "--worktree", fx.wtA1], fx.root);
      expect(applied.exitCode).toBe(0);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).not.toContain(fx.wtA1);
      expect(git(["for-each-ref", "refs/heads/feature/a1-work"], fx.root)).toBe("");
      expect(git(["for-each-ref", "refs/heads/feature/a1-track-2"], fx.root)).toBe("");
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.wtA2);
      expect(git(["for-each-ref", "refs/heads/feature/a2-work"], fx.root)).not.toBe("");
      for (const branch of ["feature/a1-track-1", "feature/a1-track-3", "feature/a1-ambiguous", "feature/b-track", "feature/b-work", "feature/stranger"]) {
        expect(git(["for-each-ref", `refs/heads/${branch}`], fx.root)).not.toBe("");
      }
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.wtLost);
      expect(git(["worktree", "list", "--porcelain"], fx.root)).toContain(fx.wtB);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 30_000);

  test("a comma-containing --worktree path stays one literal assertion (dry-run and --apply)", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-comma-");
    try {
      const commaWt = addCommittedWorktree(fx.root, "wt-a1,x", "feature/comma-work", { mergeInto: fx.root, file: "comma.txt" });
      await registerTerminalWorkflow(fx.context, {
        schema_version: 1, id: "wf-comma", type: "plan", delivery_kind: "development", status: "running",
        started_at: "2026-09-13", updated_at: "2026-09-13", branch: { base: fx.mainBranch, target: fx.mainBranch },
        plans: [row("plan-comma", "Done", { metadata: { working_branch: "feature/comma-work", worktree_path: commaWt } })],
      }, "stopped");

      const dry = runCli(["worktree", "cleanup", "--workflow", "wf-comma", "--harness", fx.root, "--all-workflows", "--worktree", commaWt], fx.root);
      expect(dry.exitCode).toBe(0);
      expect(decisionRows(dry)).toEqual([
        `remove | worktree | ${commaWt} | cleanup.remove.merged`,
        "refuse | local-branch | feature/comma-work | cleanup.refuse.checked-out",
      ]);

      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-comma", "--harness", fx.root, "--all-workflows", "--apply", "--worktree", commaWt], fx.root);
      expect(applied.exitCode).toBe(0);
      const listed = git(["worktree", "list", "--porcelain"], fx.root);
      expect(listed).not.toContain(commaWt);
      expect(listed.split("\n")).toContain(`worktree ${fx.wtA1}`);
      expect(git(["for-each-ref", "refs/heads/feature/comma-work"], fx.root)).toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 30_000);

  test("repeated --worktree flags accumulate distinct eligible paths; explicit JSON arrays still decode", async () => {
    const fx = await scopeFixture("mstar-cleanup-scope-repeat2-");
    try {
      const commaWt = addCommittedWorktree(fx.root, "wt-a1,x", "feature/comma-work", { mergeInto: fx.root, file: "comma.txt" });
      git(["checkout", "-q", "--detach", fx.mainBranch], fx.wtDelivery);
      await registerTerminalWorkflow(fx.context, {
        schema_version: 1, id: "wf-comma", type: "plan", delivery_kind: "development", status: "running",
        started_at: "2026-09-13", updated_at: "2026-09-13", branch: { base: fx.mainBranch, target: fx.mainBranch },
        plans: [row("plan-comma", "Done", { metadata: { working_branch: "feature/comma-work", worktree_path: commaWt } })],
      }, "stopped");

      const dryJson = runCli(["worktree", "cleanup", "--workflow", "wf-comma", "--harness", fx.root, "--all-workflows", "--worktree", JSON.stringify([commaWt, fx.wtA1])], fx.root);
      expect(dryJson.exitCode).toBe(0);
      const jsonRows = decisionRows(dryJson);
      expect(jsonRows.filter((rowText) => rowText.startsWith("remove | worktree"))).toHaveLength(2);
      expect(jsonRows).toContain(`remove | worktree | ${commaWt} | cleanup.remove.merged`);
      expect(jsonRows).toContain(`remove | worktree | ${fx.wtA1} | cleanup.remove.merged`);

      const applied = runCli(["worktree", "cleanup", "--workflow", "wf-comma", "--harness", fx.root, "--all-workflows", "--apply", "--worktree", commaWt, "--worktree", fx.wtA1], fx.root);
      expect(applied.exitCode).toBe(0);
      const listed = git(["worktree", "list", "--porcelain"], fx.root);
      expect(listed).not.toContain(commaWt);
      expect(listed.split("\n")).not.toContain(`worktree ${fx.wtA1}`);
      expect(git(["for-each-ref", "refs/heads/feature/comma-work"], fx.root)).toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("mstar worktree cleanup — ACTIVE execution authority", () => {
  test("an ACTIVE authority answers from the store and never the retired or absent JSON", async () => {
    const fx = await activeFixture("mstar-cleanup-active-json-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtA = addCommittedWorktree(fx.root, "wt-a", "feature/a", { mergeInto: fx.root });
      await registerActiveWorkflow(fx, "wf-a", planWorkflowDoc("wf-a", main, [row("plan-a", "Done", { metadata: { working_branch: "feature/a", worktree_path: wtA } })]));
      await stopActiveWorkflow(fx, "wf-a");

      const snapshotPath = join(fx.harnessDir, "workflows", "wf-a", "snapshot.json");
      expect(existsSync(snapshotPath)).toBe(false);
      mkdirSync(dirname(snapshotPath), { recursive: true });
      const decoy = JSON.stringify({
        schema_version: 1, id: "wf-a", type: "plan", status: "completed",
        started_at: ACTIVE_TS, ended_at: ACTIVE_TS, updated_at: ACTIVE_TS,
        plans: [row("plan-decoy", "Done", { metadata: { working_branch: "feature/decoy", worktree_path: "/tmp/decoy" } })],
      }, null, 2);
      writeFileSync(snapshotPath, decoy);

      const dry = activeCleanup(fx, "wf-a");
      expect(dry.exitCode).toBe(0);
      expect(decisionRows(dry)).toEqual([
        `remove | worktree | ${wtA} | cleanup.remove.merged`,
        "refuse | local-branch | feature/a | cleanup.refuse.checked-out",
      ]);
      expect(decisionRows(dry).join("\n")).not.toContain("decoy");
      expect(JSON.parse(readFileSync(snapshotPath, "utf8"))).toEqual(JSON.parse(decoy));
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("a terminal workflow stays addressable after unregister while a retained sibling keeps its own targets", async () => {
    const fx = await activeFixture("mstar-cleanup-active-retained-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtA = addCommittedWorktree(fx.root, "wt-a", "feature/a", { mergeInto: fx.root });
      const wtB = addCommittedWorktree(fx.root, "wt-b", "feature/b", { mergeInto: fx.root });
      await registerActiveWorkflow(fx, "wf-a", planWorkflowDoc("wf-a", main, [row("plan-a", "Done", { metadata: { working_branch: "feature/a", worktree_path: wtA } })]));
      await registerActiveWorkflow(fx, "wf-b", planWorkflowDoc("wf-b", main, [row("plan-b", "Done", { metadata: { working_branch: "feature/b", worktree_path: wtB } })]));
      await stopActiveWorkflow(fx, "wf-a");
      await stopActiveWorkflow(fx, "wf-b");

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
  }, { timeout: 30_000 });

  test("held retention claims refuse an otherwise eligible target while released claims do not block it", async () => {
    const fx = await activeFixture("mstar-cleanup-active-claims-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtA = addCommittedWorktree(fx.root, "wt-a", "feature/a", { mergeInto: fx.root });
      addCommittedWorktree(fx.root, "wt-b", "feature/b", { mergeInto: fx.root });
      await registerActiveWorkflow(fx, "wf-a", planWorkflowDoc("wf-a", main, [row("plan-a", "Done", { metadata: { working_branch: "feature/a", worktree_path: wtA } })]));
      await registerActiveWorkflow(fx, "wf-b", planWorkflowDoc("wf-b", main, [row("plan-b", "InProgress", { metadata: { working_branch: "feature/b" } })]));
      await stopActiveWorkflow(fx, "wf-a");

      plantIntegrationLease(fx, { workflowId: "wf-b", holder: "foreign-holder", sourceBranch: "feature/a", targetBranch: main, planId: "plan-b", status: "held" });

      const held = activeCleanup(fx, "wf-a");
      expect(held.exitCode).toBe(0);
      expect(decisionRows(held)).toEqual([
        `refuse | worktree | ${wtA} | cleanup.refuse.active-lease`,
        "refuse | local-branch | feature/a | cleanup.refuse.active-lease",
      ]);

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
  }, { timeout: 30_000 });

  test("a malformed ACTIVE authority fails closed and removes nothing", async () => {
    const fx = await activeFixture("mstar-cleanup-active-corrupt-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtA = addCommittedWorktree(fx.root, "wt-a", "feature/a", { mergeInto: fx.root });
      await registerActiveWorkflow(fx, "wf-a", planWorkflowDoc("wf-a", main, [row("plan-a", "Done", { metadata: { working_branch: "feature/a", worktree_path: wtA } })]));
      await registerActiveWorkflow(fx, "wf-b", planWorkflowDoc("wf-b", main, [row("plan-b", "Done", { metadata: { working_branch: "feature/b" } })]));
      await stopActiveWorkflow(fx, "wf-a");

      const db = activeRawStore(fx);
      try {
        db.prepare("update execution_workflows set state_json = '{' where workflow_id = 'wf-b'").run();
      } finally {
        db.close();
      }

      const applied = activeCleanup(fx, "wf-a", ["--apply"]);
      expect(applied.exitCode).toBe(1);
      expect(envelope(applied)).toMatchObject({ status: "refused", code: "store.corrupt" });
      expect(git(["worktree", "list", "--porcelain"], fx.root).split("\n")).toContain(`worktree ${wtA}`);
      expect(git(["for-each-ref", "refs/heads/feature/a"], fx.root)).not.toBe("");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("a harness without an ACTIVE store refuses with the retirement recovery and removes nothing", async () => {
    const fx = await activeFixture("mstar-cleanup-legacy-route-", false);
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtLegacy = addCommittedWorktree(fx.root, "wt-legacy", "feature/legacy", { mergeInto: fx.root });
      const workflowDir = join(fx.harnessDir, "workflows", "wf-legacy");
      mkdirSync(workflowDir, { recursive: true });
      writeFileSync(
        join(workflowDir, "snapshot.json"),
        JSON.stringify({
          schema_version: 1, id: "wf-legacy", type: "plan", status: "completed",
          started_at: ACTIVE_TS, ended_at: ACTIVE_TS, updated_at: ACTIVE_TS, branch: { target: main },
          plans: [row("plan-legacy", "Done", { metadata: { working_branch: "feature/legacy", worktree_path: wtLegacy } })],
        }, null, 2),
      );
      const beforeRefs = refInventory(fx.root);
      const dry = activeCleanup(fx, "wf-legacy");
      expect(dry.exitCode).toBe(1);
      expect(envelope(dry)).toMatchObject({ status: "refused", code: "store.not-initialized" });
      expect(message(dry)).toContain("pre-activation file route is retired");
      expect(message(dry)).toContain("docs/migration-6.0.md");
      expect(refInventory(fx.root)).toBe(beforeRefs);
      expect(existsSync(wtLegacy)).toBe(true);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, { timeout: 30_000 });

  test("an eight-workflow stack reclaims scoped eligible targets and preserves every protected one", async () => {
    const fx = await activeFixture("mstar-cleanup-active-stack-");
    try {
      const main = git(["branch", "--show-current"], fx.root);
      const wtElig1 = addCommittedWorktree(fx.root, "wt-elig-1", "feature/elig-1", { mergeInto: fx.root });
      const wtElig2 = addCommittedWorktree(fx.root, "wt-elig-2", "feature/elig-2", { mergeInto: fx.root });
      const wtDirty = addCommittedWorktree(fx.root, "wt-dirty", "feature/dirty", { mergeInto: fx.root });
      writeFileSync(join(wtDirty, "untracked.txt"), "dirty\n");
      const wtLocked = addCommittedWorktree(fx.root, "wt-locked", "feature/locked", { mergeInto: fx.root });
      git(["worktree", "lock", wtLocked], fx.root);
      const wtLive = addCommittedWorktree(fx.root, "wt-live", "feature/live", { mergeInto: fx.root });
      const wtAnchor = addCommittedWorktree(fx.root, "wt-anchor", "feature/anchor", { mergeInto: fx.root });

      const tmpWt = addCommittedWorktree(fx.root, "wt-tmp-unmerged", "feature/unmerged", { file: "unmerged.txt" });
      git(["worktree", "remove", tmpWt], fx.root);
      const foreignRaw = join(fx.root, "wt-foreign");
      git(["worktree", "add", "-q", foreignRaw, "-b", "feature/stranger"], fx.root);
      const foreignWt = wt(worktreeList(fx.root), "wt-foreign").path;

      await registerActiveWorkflow(fx, "wf-elig-1", planWorkflowDoc("wf-elig-1", main, [row("plan-e1", "Done", { metadata: { working_branch: "feature/elig-1", worktree_path: wtElig1 } })]));
      await registerActiveWorkflow(fx, "wf-elig-2", planWorkflowDoc("wf-elig-2", main, [row("plan-e2", "Done", { metadata: { working_branch: "feature/elig-2", worktree_path: wtElig2 } })]));
      await registerActiveWorkflow(fx, "wf-dirty", planWorkflowDoc("wf-dirty", main, [row("plan-d", "Done", { metadata: { working_branch: "feature/dirty", worktree_path: wtDirty } })]));
      await registerActiveWorkflow(fx, "wf-locked", planWorkflowDoc("wf-locked", main, [row("plan-l", "Done", { metadata: { working_branch: "feature/locked", worktree_path: wtLocked } })]));
      await registerActiveWorkflow(fx, "wf-unmerged", planWorkflowDoc("wf-unmerged", main, [row("plan-u", "Done", { metadata: { working_branch: "feature/unmerged" } })]));
      await registerActiveWorkflow(fx, "wf-anchor", planWorkflowDoc("wf-anchor", main, [row("plan-anchor", "Done", { metadata: { working_branch: "feature/anchor", worktree_path: wtAnchor } })]));
      await registerActiveWorkflow(fx, "wf-live", planWorkflowDoc("wf-live", main, [row("plan-live", "InProgress", { metadata: { working_branch: "feature/live", worktree_path: wtLive } })]));
      await registerActiveWorkflow(fx, "wf-protect", planWorkflowDoc("wf-protect", main, [row("plan-protect", "Todo")], { branch: { base: "feature/anchor", target: main } }));
      for (const id of ["wf-elig-1", "wf-elig-2", "wf-dirty", "wf-locked", "wf-unmerged", "wf-anchor"]) await stopActiveWorkflow(fx, id);

      const dry = activeCleanup(fx, "wf-elig-1", ["--all-workflows"]);
      expect(dry.exitCode).toBe(0);
      const rowsText = decisionRows(dry).join("\n");
      for (const token of [
        `remove | worktree | ${wtElig1} | cleanup.remove.merged`,
        `remove | worktree | ${wtElig2} | cleanup.remove.merged`,
        "refuse | local-branch | feature/elig-1 | cleanup.refuse.checked-out",
        "refuse | local-branch | feature/elig-2 | cleanup.refuse.checked-out",
        `refuse | worktree | ${wtDirty} | cleanup.refuse.dirty-worktree`,
        `refuse | worktree | ${wtLocked} | cleanup.refuse.locked-worktree`,
        `refuse | worktree | ${wtLive} | cleanup.refuse.non-terminal`,
        "refuse | local-branch | feature/unmerged | cleanup.refuse.unmerged",
        "keep | local-branch | feature/anchor | cleanup.keep.protected-ref",
        `refuse | worktree | ${foreignWt} | cleanup.refuse.foreign-worktree`,
        "refuse | local-branch | feature/stranger | cleanup.refuse.foreign-branch",
      ]) {
        expect(rowsText).toContain(token);
      }

      const applied = activeCleanup(fx, "wf-elig-1", ["--all-workflows", "--apply"]);
      expect(applied.exitCode).toBe(0);
      const listed = git(["worktree", "list", "--porcelain"], fx.root);
      for (const p of [wtElig1, wtElig2]) expect(listed.split("\n")).not.toContain(`worktree ${p}`);
      for (const p of [wtDirty, wtLocked, wtLive, wtAnchor, foreignWt]) expect(listed.split("\n")).toContain(`worktree ${p}`);
      for (const b of ["feature/elig-1", "feature/elig-2"]) expect(git(["for-each-ref", `refs/heads/${b}`], fx.root)).toBe("");
      for (const b of ["feature/dirty", "feature/locked", "feature/unmerged", "feature/live", "feature/anchor", "feature/stranger"]) {
        expect(git(["for-each-ref", `refs/heads/${b}`], fx.root)).not.toBe("");
      }
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("mstar worktree cleanup — a legacy completion without a review base", () => {
  test("a null review_base keeps cleanup available; an invalid one refuses without deleting and is repaired by a fresh execution store", async () => {
    const fx = await basicFixture("mstar-cleanup-legacy-review-base-");
    try {
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      patchStoredPlan(fx.root, "wf-1", "plan-a", { completion: legacyCompletion(handoff, null) });
      expect((await storedCleanupCompletion(fx.root, "wf-1", "plan-a"))?.review_base).toBeNull();

      const dry = legacyCleanup(fx.root, "wf-1");
      expect(dry.exitCode, dry.stdout).toBe(0);
      expect(envelope(dry).status).toBe("ok");
      expect(decisionRows(dry)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);

      const storePath = storeDbPath({ harnessDir: fx.root });
      const originalAuthority = await readCollaborationAuthority({ harnessDir: fx.root });
      corruptStoredReviewBase(fx.root, "wf-1", "plan-a", "not-a-git-object-id");

      const refused = legacyCleanup(fx.root, "wf-1", ["--apply"]);
      expect(refused.exitCode).toBe(1);
      expect(envelope(refused)).toMatchObject({ status: "refused", code: "store.corrupt" });
      expect(message(refused)).toContain("execution_plans(wf-1,plan-a).coordination_json");
      expect(message(refused)).toContain("review_base");
      const refusedRecovery = String((JSON.parse(refused.stdout) as { details?: { recovery?: unknown } }).details?.recovery);
      for (const token of [
        "Preserve the store.db exactly where it is",
        "mstar harness init",
        "mstar store collaboration adopt",
        "mstar store init",
        "mstar workflow cleanup --workflow <id> --reason <text>",
        "after its promotion is proven",
      ]) {
        expect(refusedRecovery).toContain(token);
      }
      expect(refusedRecovery.indexOf("store collaboration adopt")).toBeLessThan(refusedRecovery.indexOf("mstar store init"));
      expect(refusedRecovery).not.toContain("store execution");
      expect(message(refused)).not.toContain("store execution");
      expect(existsSync(storePath)).toBe(true);
      expect(git(["worktree", "list", "--porcelain"], fx.root).split("\n")).toContain(`worktree ${fx.doneWt}`);
      expect(git(["for-each-ref", "refs/heads/feature/done-a"], fx.root)).not.toBe("");
      expect(envelope(legacyCleanup(fx.root, "wf-1", ["--apply"]))).toMatchObject({ exitCode: 1, code: "store.corrupt" });

      const cloneHome = tmpRoot("mstar-cleanup-fresh-clone-");
      try {
        const clone = join(cloneHome, "repo");
        git(["clone", "-q", fx.root, clone], cloneHome);
        expect(git(["rev-parse", "HEAD"], clone)).toBe(git(["rev-parse", "HEAD"], fx.root));
        git(["remote", "remove", "origin"], clone);
        mkdirSync(join(clone, ".mstar"), { recursive: true });
        const adopted = runCli(["store", "collaboration", "adopt", "--harness", join(clone, ".mstar"), "--expect-store", originalAuthority.storeId], clone);
        expect(adopted.exitCode, adopted.stdout).toBe(0);
        expect((JSON.parse(adopted.stdout) as { data?: { authority?: { storeId?: string } } }).data?.authority?.storeId).toBe(originalAuthority.storeId);
        expect(runCli(["harness", "init", clone], clone).exitCode).toBe(0);
        const fresh = runCli(["store", "init", "--harness", join(clone, ".mstar")], clone);
        expect(fresh.exitCode, fresh.stdout).toBe(0);
        expect((JSON.parse(fresh.stdout) as { data?: { authorityState?: string; collaboration?: { storeId?: string } } }).data).toMatchObject({
          authorityState: "active",
          collaboration: { storeId: originalAuthority.storeId },
        });
      } finally {
        rmSync(cloneHome, { recursive: true, force: true });
      }
      expect(existsSync(storePath)).toBe(true);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 60_000);

  test("a stored completion imported without a review_base key is served, and an invalid value still refuses", async () => {
    const fx = await basicFixture("mstar-cleanup-legacy-review-base-omitted-");
    try {
      const handoff = completedHandoff("feature/done-a", fx.doneWt, fx.deliveryWt);
      patchStoredPlan(fx.root, "wf-1", "plan-a", { completion: legacyCompletion(handoff, undefined) });
      expect((await storedCleanupCompletion(fx.root, "wf-1", "plan-a")) ?? {}).not.toHaveProperty("review_base");
      const dry = legacyCleanup(fx.root, "wf-1");
      expect(dry.exitCode, dry.stdout).toBe(0);
      expect(decisionRows(dry)).toContain(`remove | worktree | ${fx.doneWt} | cleanup.remove.merged`);

      corruptStoredReviewBase(fx.root, "wf-1", "plan-a", "not-a-git-object-id");
      const refused = legacyCleanup(fx.root, "wf-1", ["--apply"]);
      expect(refused.exitCode).toBe(1);
      expect(envelope(refused).code).toBe("store.corrupt");
      expect(message(refused)).toContain("execution_plans(wf-1,plan-a).coordination_json");
      expect(message(refused)).toContain("review_base");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("mstar worktree cleanup — iteration-stack layer refs", () => {
  test("no layer ref candidate spawns no gh probe; an open-PR-base layer refuses; a probe failure fails closed", async () => {
    const fx = await layerFixture("mstar-cleanup-layer-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      const noLayer = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, shim.env);
      expect(noLayer.exitCode).toBe(0);
      expect(readJsonLog(shim.logPath)).toEqual([]);

      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      const notBase = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(notBase.exitCode).toBe(0);
      expect(decisionRows(notBase)).toContain("remove | local-branch | iteration-stack/iter-1/s01 | cleanup.remove.merged");
      const probes = readJsonLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list");
      expect(probes).toHaveLength(1);
      expect(probes[0]!.argv).not.toContain("--base");
      expect(probes[0]!.argv[probes[0]!.argv.indexOf("--repo") + 1]).toBe("ghe.example.com/acme/tools");

      const openBase = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "iteration-stack/iter-1/s01", headRefName: "iteration-stack/iter-1/s02" }]),
      });
      expect(openBase.exitCode).toBe(0);
      expect(decisionRows(openBase)).toContain("refuse | local-branch | iteration-stack/iter-1/s01 | cleanup.refuse.open-pr-base");

      const failed = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_FAIL: "1" });
      expect(failed.exitCode).toBe(0);
      expect(decisionRows(failed)).toContain("refuse | local-branch | iteration-stack/iter-1/s01 | cleanup.refuse.open-pr-base");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("a local layer branch removes only with exact squash-merged PR incarnation evidence", async () => {
    const fx = await layerFixture("mstar-cleanup-squash-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      const layer = "iteration-stack/iter-1/s01";
      git(["branch", layer], fx.root);
      const tmp = join(fx.root, "wt-squash");
      git(["worktree", "add", "-q", tmp, layer], fx.root);
      writeFileSync(join(tmp, "squash.txt"), "squash\n");
      git(["add", "-A"], tmp);
      git(["commit", "-q", "-m", "squash work"], tmp);
      const tip = git(["rev-parse", "HEAD"], tmp);
      git(["worktree", "remove", tmp], fx.root);
      const run = (head: string, base: string) =>
        runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, {
          ...shim.env,
          MSTAR_GH_PR_LIST: "[]",
          MSTAR_GH_MERGED_PR_LIST: JSON.stringify([{ headRefName: layer, headRefOid: head, baseRefName: base, mergedAt: "2026-12-01T00:00:00Z" }]),
        });

      const exact = run(tip, fx.mainBranch);
      expect(exact.exitCode, exact.stdout + exact.stderr).toBe(0);
      expect(decisionRows(exact)).toContain(`remove | local-branch | ${layer} | cleanup.remove.merged`);
      expect(decisionRows(run("f".repeat(40), fx.mainBranch))).toContain(`refuse | local-branch | ${layer} | cleanup.refuse.unmerged`);
      expect(decisionRows(run(tip, "release/other"))).toContain(`refuse | local-branch | ${layer} | cleanup.refuse.unmerged`);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("head-scoped merged-PR probe removes an exact squash-merged branch past the 1000-row cap", async () => {
    const fx = await layerFixture("mstar-cleanup-squash-cap-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      const layer = "iteration-stack/iter-1/s01";
      git(["branch", layer], fx.root);
      const tmp = join(fx.root, "wt-squash-cap");
      git(["worktree", "add", "-q", tmp, layer], fx.root);
      writeFileSync(join(tmp, "squash.txt"), "squash\n");
      git(["add", "-A"], tmp);
      git(["commit", "-q", "-m", "squash work"], tmp);
      const tip = git(["rev-parse", "HEAD"], tmp);
      git(["worktree", "remove", tmp], fx.root);
      const run = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: "[]",
        MSTAR_GH_MERGED_PR_COUNT: "1000",
        MSTAR_GH_MERGED_PR_EXACT: JSON.stringify({ headRefName: layer, headRefOid: tip, baseRefName: fx.mainBranch, mergedAt: "2026-12-01T00:00:00Z" }),
      });
      expect(run.exitCode, run.stdout + run.stderr).toBe(0);
      expect(decisionRows(run)).toContain(`remove | local-branch | ${layer} | cleanup.remove.merged`);
      const probe = readJsonLog(shim.logPath).find((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list" && entry.argv[entry.argv.indexOf("--state") + 1] === "merged");
      expect(probe?.argv[probe.argv.indexOf("--head") + 1]).toBe(layer);
      expect(probe?.argv[probe.argv.indexOf("--base") + 1]).toBe(fx.mainBranch);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("a layer ref of another workflow stays foreign and still gates the probe", async () => {
    const fx = await layerFixture("mstar-cleanup-layer-foreign-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      git(["branch", "iteration-stack/wf-other/s01"], fx.root);
      const dry = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(dry.exitCode).toBe(0);
      expect(decisionRows(dry).join("\n")).not.toContain("iteration-stack/wf-other");
      const all = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--all-workflows"], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(all.exitCode).toBe(0);
      expect(decisionRows(all)).toContain("refuse | local-branch | iteration-stack/wf-other/s01 | cleanup.refuse.foreign-branch");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("the verified probe guards every branch candidate; a probe failure refuses only the probed layer ref", async () => {
    const fx = await layerFixture("mstar-cleanup-layer-mixed-", [
      { id: "plan-a", title: "Plan A", file: "plan-a.md", status: "Done", metadata: { working_branch: "feature/plan-a" } },
    ]);
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      git(["branch", "iteration/iter-1"], fx.root);
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      git(["branch", "feature/plan-a"], fx.root);

      const prBase = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "feature/plan-a", headRefName: "feature/follow-up" }]),
      });
      expect(prBase.exitCode).toBe(0);
      expect(decisionRows(prBase).join("\n")).toContain("refuse | local-branch | feature/plan-a | cleanup.refuse.open-pr-base");
      expect(decisionRows(prBase).join("\n")).toContain("remove | local-branch | iteration-stack/iter-1/s01 | cleanup.remove.merged");

      const failed = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_FAIL: "1" });
      expect(failed.exitCode).toBe(0);
      expect(decisionRows(failed).join("\n")).toContain("refuse | local-branch | iteration-stack/iter-1/s01 | cleanup.refuse.open-pr-base");
      expect(decisionRows(failed).join("\n")).toContain("remove | local-branch | feature/plan-a | cleanup.remove.merged");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("--apply keeps a verified open-PR base refused after the last layer ref is gone", async () => {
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
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toBe("");
      expect(git(["branch", "--list", "feature/plan-a"], fx.root)).toContain("feature/plan-a");
      expect(readJsonLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")).toHaveLength(6);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("a probe failure in the branch pass refuses only layer refs and never reuses the first list", async () => {
    const fx = await layerFixture("mstar-cleanup-layer-failmid-", [
      { id: "plan-a", title: "Plan A", file: "plan-a.md", status: "Done", metadata: { working_branch: "feature/plan-a" } },
    ]);
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      git(["branch", "iteration/iter-1"], fx.root);
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      git(["branch", "feature/plan-a"], fx.root);
      const apply = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--apply"], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: JSON.stringify([{ baseRefName: "feature/plan-a", headRefName: "feature/follow-up" }]),
        MSTAR_GH_FAIL_LATER: "1",
      });
      expect(apply.exitCode, apply.stdout + apply.stderr).toBe(0);
      expect(git(["branch", "--list", "feature/plan-a"], fx.root)).toBe("");
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toContain("s01");
      expect(readJsonLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")).toHaveLength(6);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("a remote-tracking target anchor deletes its merged layer from the main checkout when the same-named checkout is stale", async () => {
    const fx = await layerFixture("mstar-cleanup-layer-remote-target-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      const base = git(["rev-parse", fx.mainBranch], fx.root);
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      git(["checkout", "-q", "iteration-stack/iter-1/s01"], fx.root);
      writeFileSync(join(fx.root, "layer.txt"), "layer\n");
      git(["add", "-A"], fx.root);
      git(["commit", "-q", "-m", "layer work"], fx.root);
      git(["checkout", "-q", fx.mainBranch], fx.root);
      git(["merge", "-q", "--no-ff", "-m", "land layer", "iteration-stack/iter-1/s01"], fx.root);
      git(["branch", "release/2.x", "iteration-stack/iter-1/s01"], fx.root);
      const bare = join(dirname(fx.root), "origin.git");
      const transport = `url.${bare}.insteadOf=https://ghe.example.com/acme/tools.git`;
      git(["-c", transport, "push", "-q", "origin", "release/2.x"], fx.root);
      git(["-c", transport, "fetch", "-q", "origin"], fx.root);
      git(["branch", "-f", "release/2.x", base], fx.root);
      const staleWt = join(fx.root, "wt-stale");
      git(["worktree", "add", "-q", staleWt, "release/2.x"], fx.root);
      const apply = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--apply"], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(apply.exitCode, apply.stdout + apply.stderr).toBe(0);
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toBe("");
      expect(existsSync(staleWt)).toBe(true);
      expect(git(["branch", "--list", "release/2.x"], fx.root)).toContain("release/2.x");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("a user-less scp-like origin still resolves to its GitHub repo", async () => {
    const fx = await layerFixture("mstar-cleanup-layer-scp-");
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      git(["remote", "set-url", "origin", "ghe.example.com:acme/tools.git"], fx.root);
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      const dry = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(dry.exitCode, dry.stdout + dry.stderr).toBe(0);
      expect(decisionRows(dry)).toContain("remove | local-branch | iteration-stack/iter-1/s01 | cleanup.remove.merged");
      const probe = readJsonLog(shim.logPath).find((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list")!;
      expect(probe.argv[probe.argv.indexOf("--repo") + 1]).toBe("ghe.example.com/acme/tools");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("an apply run re-probes while a layer ref remains, so a base gained between passes refuses the branch pass", async () => {
    const fx = await layerFixture("mstar-cleanup-layer-apply-refresh-", (root) => [
      { id: "plan-a", title: "Plan A", file: "plan-a.md", status: "Done", metadata: { working_branch: "feature/plan-a", worktree_path: join(root, "wt-feature") } },
    ]);
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      git(["branch", "iteration/iter-1"], fx.root);
      git(["worktree", "add", join(fx.root, "wt-feature"), "-b", "feature/plan-a"], fx.root);
      git(["branch", "iteration-stack/iter-1/s01"], fx.root);
      const apply = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--apply"], fx.root, {
        ...shim.env,
        MSTAR_GH_PR_LIST: "[]",
        MSTAR_GH_PR_LIST_2: JSON.stringify([{ baseRefName: "iteration-stack/iter-1/s01", headRefName: "feature/next" }]),
      });
      expect(apply.exitCode, apply.stdout + apply.stderr).toBe(0);
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toContain("s01");
      expect(existsSync(join(fx.root, "wt-feature"))).toBe(false);
      expect(git(["branch", "--list", "feature/plan-a"], fx.root)).toBe("");
      expect(readJsonLog(shim.logPath).filter((entry) => entry.argv[0] === "pr" && entry.argv[1] === "list").length).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("apply deletes a merged layer branch from its qualified target checkout and defers that worktree", async () => {
    const fx = await layerFixture(
      "mstar-cleanup-layer-qualified-target-",
      (root) => [{ id: "plan-t", title: "Plan T", file: "plan-t.md", status: "Done", metadata: { worktree_path: join(root, "wt-release") } }],
      { target: "refs/heads/release/2.x" },
    );
    const home = dirname(fx.root);
    const shim = installGhShim(home);
    try {
      const targetWt = addCommittedWorktree(fx.root, "wt-release", "release/2.x", { file: "release.txt" });
      git(["branch", "iteration-stack/iter-1/s01"], targetWt);
      const apply = runCli(["worktree", "cleanup", "--workflow", "iter-1", "--harness", fx.root, "--apply"], fx.root, { ...shim.env, MSTAR_GH_PR_LIST: "[]" });
      expect(apply.exitCode, apply.stdout + apply.stderr).toBe(0);
      expect(git(["branch", "--list", "iteration-stack/iter-1/s01"], fx.root)).toBe("");
      expect(existsSync(targetWt)).toBe(false);
      expect(git(["branch", "--list", "release/2.x"], fx.root)).toContain("release/2.x");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});
