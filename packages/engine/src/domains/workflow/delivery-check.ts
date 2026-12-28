import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { GateResult, ValidationResult } from "../../kernel/core.js";
import { gitProbeTimeoutMs } from "../../kernel/git-probe.js";
import { redactDiagnosticText } from "../../kernel/redaction.js";
import { currentDeliveryCommandBoundary, type DeliveryCommandSpawn, type DeliverySignalProcess } from "./delivery-command-boundary.js";
import { shellQuote } from "./worktree.js";

export type DeliveryTreeInput = {
  repo: string;
  head: string;
  testCommand: string;
};

export type DeliveryTreeOptions = {
  gitPath?: string;
  timeoutMs?: number;
  cleanupTimeoutMs?: number;
  signal?: AbortSignal;
};

const MAX_TIMER_MS = 2_147_483_647;
const DEFAULT_CLEANUP_TIMEOUT_MS = 120_000;

/**
 * The budget for `git restore`, `git clean` and `git worktree remove`. Dependency
 * -heavy removals outlive the short read probe, so they get their own bound; an
 * out-of-range value refuses as `worktree.delivery.options-invalid` at the call
 * site rather than silently falling back.
 * see packages/engine/src/kernel/git-probe.ts (gitProbeTimeoutMs)
 */
export function deliveryCleanupTimeoutMs(override?: number): number {
  if (override !== undefined) return override;
  const configured = process.env.MSTAR_GIT_CLEANUP_TIMEOUT_MS;
  return configured === undefined ? DEFAULT_CLEANUP_TIMEOUT_MS : Number(configured);
}
const MAX_OUTPUT_BYTES = 1024 * 1024;
const OUTPUT_TAIL = 4_000;
const LOCAL_GIT_ENV = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
  "GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE",
  "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_SHALLOW_FILE",
  "GIT_COMMON_DIR", "GIT_NAMESPACE",
] as const;
const LOCAL_GIT_PREFIXES = ["GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"] as const;
const REQUIRED_GIT_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"] as const;

type ProcessTermination = "process-group" | "direct-child" | "leader-exited" | "none";

type RunResult = {
  status: number | null; signal: string | null; stdout: string; stderr: string;
  timedOut: boolean; overflowed: boolean; cancelled: boolean; cleanupUnknown: boolean; termination?: ProcessTermination; error?: string;
  processGroup?: number;
};

function violation(code: string, message: string, fix: string): ValidationResult {
  return { ok: false, severity: "high", code, message, fix };
}

function gate(violations: ValidationResult[]): GateResult {
  return { ok: violations.length === 0, violations };
}

function runProcess(file: string, args: readonly string[], cwd: string, timeoutMs: number, env: NodeJS.ProcessEnv, signal?: AbortSignal, shell = false, spawnChild: DeliveryCommandSpawn = spawn, signalProcess: DeliverySignalProcess = (pid, sig) => process.kill(pid, sig)): Promise<RunResult> {
  const { promise, resolve } = Promise.withResolvers<RunResult>();
  if (signal?.aborted) {
    resolve({ status: null, signal: null, stdout: "", stderr: "", timedOut: false, overflowed: false, cancelled: true, cleanupUnknown: false });
    return promise;
  }
  const child = spawnChild(file, [...args], { cwd, env, shell, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  let bytes = 0;
  let timedOut = false;
  let overflowed = false;
  let cancelled = false;
  let settled = false;
  let cleanupUnknown = false;
  let termination: ProcessTermination | undefined;
  let grace: Timer | undefined;
  const killTree = (): void => {
    if (child.pid === undefined || termination !== undefined) return;
    // The leader already exited: a negative PID may now name a reused group.
    // Do not signal it; the checkout is preserved and cleanup is manual.
    // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
    if (child.exitCode !== null || child.signalCode !== null) {
      termination = "leader-exited";
      cleanupUnknown = true;
      return;
    }
    try { signalProcess(-child.pid, "SIGKILL"); termination = "process-group"; }
    catch {
      termination = child.kill("SIGKILL") ? "direct-child" : "none";
      cleanupUnknown = true;
    }
  };
  const finish = (status: number | null, sig: string | null, error?: string): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    clearTimeout(grace);
    signal?.removeEventListener("abort", onAbort);
    child.stdout?.destroy();
    child.stderr?.destroy();
    resolve({ status, signal: sig, stdout, stderr, timedOut, overflowed, cancelled, cleanupUnknown, ...(termination === undefined ? {} : { termination }), ...(error === undefined ? {} : { error }), ...(child.pid !== undefined ? { processGroup: child.pid } : {}) });
  };
  const onAbort = (): void => {
    cancelled = true;
    killTree();
    grace = setTimeout(() => finish(null, "SIGKILL"), 250);
  };
  const collect = (chunk: Buffer, isStderr: boolean): void => {
    if (settled || overflowed) return;
    bytes += chunk.length;
    if (bytes > MAX_OUTPUT_BYTES) {
      overflowed = true;
      killTree();
      grace = setTimeout(() => finish(null, "SIGKILL"), 250);
      return;
    }
    if (isStderr) stderr += chunk.toString("utf8");
    else stdout += chunk.toString("utf8");
  };
  child.stdout?.on("data", (chunk: Buffer) => collect(chunk, false));
  child.stderr?.on("data", (chunk: Buffer) => collect(chunk, true));
  child.on("error", (error) => finish(null, null, error.message));
  child.on("close", (status, sig) => finish(status, sig));
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const timer = setTimeout(() => {
    timedOut = true;
    killTree();
    grace = setTimeout(() => finish(null, "SIGKILL"), 250);
  }, timeoutMs);
  return promise;
}

async function resolveGitEnv(gitPath: string, repo: string, signal?: AbortSignal): Promise<NodeJS.ProcessEnv | null> {
  const minimal: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "HOME", "SystemRoot"] as const) {
    if (process.env[key] !== undefined) minimal[key] = process.env[key];
  }
  const discovered = await runProcess(gitPath, ["rev-parse", "--local-env-vars"], repo, gitProbeTimeoutMs(), minimal, signal);
  if (discovered.cancelled || discovered.error !== undefined || discovered.timedOut || discovered.overflowed || discovered.status !== 0) return null;
  const discoveredNames = new Set<string>();
  const prefixes = new Set<string>(LOCAL_GIT_PREFIXES);
  for (const raw of discovered.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    const template = raw.indexOf("<");
    if (template > 0 && /^GIT_[A-Z0-9_]+<n>$/.test(raw)) prefixes.add(raw.slice(0, template));
    else if (/^GIT_[A-Z0-9_]+$/.test(raw)) discoveredNames.add(raw);
    else return null;
  }
  if (REQUIRED_GIT_ENV.some((name) => !discoveredNames.has(name))) return null;
  const names = new Set<string>([...LOCAL_GIT_ENV, ...discoveredNames]);
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    const probe = process.platform === "win32" ? key.toLowerCase() : key;
    const blocked = [...names].some((name) => (process.platform === "win32" ? name.toLowerCase() : name) === probe);
    if (blocked || [...prefixes].some((prefix) => probe.startsWith(process.platform === "win32" ? prefix.toLowerCase() : prefix))) continue;
    env[key] = value;
  }
  return env;
}

async function git(gitPath: string, repo: string, env: NodeJS.ProcessEnv, args: readonly string[], signal?: AbortSignal, timeoutMs: number = gitProbeTimeoutMs()): Promise<RunResult> {
  return runProcess(gitPath, ["-C", repo, ...args], repo, timeoutMs, env, signal);
}

function outputTail(output: string): string {
  const trimmed = redactDiagnosticText(output).trim();
  return trimmed.length > OUTPUT_TAIL ? `...${trimmed.slice(-OUTPUT_TAIL)}` : trimmed;
}

/** Redact a child-process failure detail before it enters a diagnostic message.
 * see packages/engine/src/kernel/redaction.ts (redactDiagnosticText) */
function diagnosticRunDetail(run: RunResult, fallback: string): string {
  return redactDiagnosticText(run.stderr.trim() || run.error || fallback);
}

type TemporaryCheckoutRecord = { locked: boolean };
function normalizeCheckoutPath(candidate: string): string {
  try { return realpathSync(candidate).replaceAll("\\", "/"); }
  catch { return candidate.replaceAll("\\", "/"); }
}
// see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker)
function temporaryCheckoutRecord(stdout: string, checkout: string): TemporaryCheckoutRecord | undefined {
  const target = normalizeCheckoutPath(checkout);
  let current: { path: string; locked: boolean } | undefined;
  const matched = (): TemporaryCheckoutRecord | undefined => current !== undefined && current.path === target
    ? { locked: current.locked }
    : undefined;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      const found = matched();
      if (found !== undefined) return found;
      current = { path: normalizeCheckoutPath(line.slice("worktree ".length)), locked: false };
    } else if (current === undefined) continue;
    else if (line === "locked" || line.startsWith("locked ")) current.locked = true;
  }
  return matched();
}

/** One working-tree path the checkout reports, with the kind that decides who owns it. */
export type CheckoutPathKind = "tracked" | "untracked" | "ignored";
export type CheckoutPath = Readonly<{ path: string; kind: CheckoutPathKind }>;

/** see docs/knowledge/tooling-decisions/worktree-cleanup-evidence-bounds-and-scope.md — the checkout's
 * own pre-command state; `at` names which command boundary the capture represents, so a retention
 * message states the moment that actually happened. */
export type CheckoutBaseline = Readonly<{
  entries: ReadonlyMap<string, CheckoutPathKind>;
  detail: string;
  at?: "before-final-command" | "before-any-command";
}>;

/**
 * Parse `git status --porcelain=v1 -z` output, keeping the kind every path has. A
 * rename rides its source in the next NUL-separated field; both sides are tracked
 * so restoring the target also restores the source a run renamed away. A copy's
 * source still exists, so only the copied target is recorded.
 * see packages/engine/src/domains/workflow/delivery-check.ts (clearCheckoutArtifacts)
 */
function parsePorcelainPaths(stdout: string): CheckoutPath[] {
  const fields = stdout.split("\u0000");
  const paths: CheckoutPath[] = [];
  const push = (raw: string, kind: CheckoutPathKind): void => {
    const path = raw.replace(/\/+$/, "");
    if (path !== "") paths.push({ path, kind });
  };
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index] ?? "";
    if (field.length < 4) continue;
    const status = field.slice(0, 2);
    const source = fields[index + 1];
    const kind: CheckoutPathKind = status === "??" ? "untracked" : status === "!!" ? "ignored" : "tracked";
    push(field.slice(3), kind);
    if (source === undefined || !(status.includes("R") || status.includes("C"))) continue;
    index += 1;
    if (status.includes("R")) push(source, "tracked");
  }
  return paths;
}

/**
 * `true` when the baseline already held this path, a directory containing it, or
 * a child of it: `git status --ignored=matching` collapses an ignored directory to
 * one `dir/` entry, so cleaning a later expanded child would delete baseline content.
 * see packages/engine/src/domains/workflow/delivery-check.ts (retentionDecision)
 */
function baselineHeld(baseline: CheckoutBaseline, path: string): boolean {
  let current = path;
  for (;;) {
    if (baseline.entries.has(current)) return true;
    const cut = current.lastIndexOf("/");
    if (cut === -1) break;
    current = current.slice(0, cut);
  }
  const prefix = `${path}/`;
  for (const entry of baseline.entries.keys()) if (entry.startsWith(prefix)) return true;
  return false;
}

/**
 * The working tree this check handed to its command, read once between `worktree
 * add` and the command. Every path it held is foreign and is never cleared; a path
 * absent here was written by the run itself.
 * see packages/engine/src/domains/workflow/delivery-check.ts (retentionDecision)
 */
async function captureCheckoutBaseline(gitPath: string, checkout: string, env: NodeJS.ProcessEnv): Promise<CheckoutBaseline> {
  const run = await runProcess(gitPath, ["-C", checkout, "status", "--porcelain=v1", "-z", "--ignored=matching"], checkout, gitProbeTimeoutMs(), env, new AbortController().signal);
  if (run.status !== 0 || run.timedOut || run.overflowed || run.error !== undefined) {
    const detail = diagnosticRunDetail(run, run.timedOut ? "timed out" : `exited ${run.status}`);
    return { entries: new Map(), detail };
  }
  const entries = new Map<string, CheckoutPathKind>();
  for (const entry of parsePorcelainPaths(run.stdout)) entries.set(entry.path, entry.kind);
  return { entries, detail: "" };
}

/**
 * The run-owned output, cleared by path so a path the baseline already held is
 * never touched. Only the checkout directory is written — never a ref, a commit
 * object or the repository working tree.
 * see packages/engine/src/domains/workflow/delivery-check.ts (retentionDecision)
 */
async function clearCheckoutArtifacts(gitPath: string, checkout: string, env: NodeJS.ProcessEnv, paths: readonly CheckoutPath[], timeoutMs: number): Promise<string | undefined> {
  const tracked = paths.filter((entry) => entry.kind === "tracked").map((entry) => entry.path);
  const disposable = paths.filter((entry) => entry.kind !== "tracked").map((entry) => entry.path);
  const steps: (readonly string[])[] = [];
  if (tracked.length > 0) steps.push(["restore", "--source=HEAD", "--staged", "--worktree", "--", ...tracked]);
  if (disposable.length > 0) steps.push(["clean", "-ffdx", "--", ...disposable]);
  for (const args of steps) {
    const run = await runProcess(gitPath, ["-C", checkout, ...args], checkout, timeoutMs, env, new AbortController().signal);
    if (run.status !== 0 || run.timedOut || run.overflowed || run.error !== undefined) {
      return `${diagnosticRunDetail(run, run.timedOut ? "timed out" : `exited ${run.status}`)} running git ${args[0]} over ${paths.length} run-owned path(s)`;
    }
  }
  return undefined;
}

/**
 * Why the temporary checkout must stay, or—when it is this check's own to delete—the
 * paths its own command left in it. `undefined` means the checkout is still the
 * detached checkout this check created.
 * see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheckWithPlatform)
 */
type CheckoutRetention =
  | { kind: "retain"; reason: string; recovery: string; leftover: string }
  | { kind: "own-artifacts"; paths: readonly CheckoutPath[] };

/** The guard that decided a retention, named so a caller can publish it and a test can flip it. */
export type RetentionGuard =
  | "locked"
  | "directory-missing"
  | "root-unreadable"
  | "root-mismatch"
  | "head-unreadable"
  | "head-moved"
  | "head-moved-covered"
  | "refs-unreadable"
  | "refs-unreachable"
  | "status-unreadable"
  | "baseline-unreadable"
  | "baseline";

/** Everything the retention decision reads; the Git probes stay in `checkoutRetentionBlocker`. */
export type RetentionFacts = Readonly<{
  locked: boolean;
  directoryExists: boolean;
  root: string;
  checkout: string;
  head: string;
  currentHead: string;
  survivor: string;
  refsDetail: string;
  dirty: readonly CheckoutPath[];
  statusDetail: string;
  baseline: CheckoutBaseline;
}>;

export type RetentionDecision =
  | Readonly<{ kind: "clean" }>
  | Readonly<{ kind: "own-artifacts"; paths: readonly CheckoutPath[] }>
  | Readonly<{ kind: "retain"; guard: RetentionGuard; foreign: readonly CheckoutPath[]; owned: readonly CheckoutPath[] }>;

/**
 * The retention fact, from facts alone: the checkout is still this check's own,
 * unlocked, at its recorded head with a surviving ref, and only the run wrote into
 * it. Anything unproven retains.
 * see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker)
 */
export function retentionDecision(facts: RetentionFacts): RetentionDecision {
  const retain = (guard: RetentionGuard, foreign: readonly CheckoutPath[] = [], owned: readonly CheckoutPath[] = []): RetentionDecision => ({ kind: "retain", guard, foreign, owned });
  if (facts.locked) return retain("locked");
  if (!facts.directoryExists) return retain("directory-missing");
  if (facts.root === "") return retain("root-unreadable");
  if (facts.root !== facts.checkout) return retain("root-mismatch");
  if (facts.currentHead === "") return retain("head-unreadable");
  if (facts.currentHead !== facts.head) {
    // see docs/knowledge/tooling-decisions/worktree-cleanup-evidence-bounds-and-scope.md — a failed
    // surviving-ref read leaves reachability unproven; never guess "no surviving ref".
    if (facts.refsDetail !== "") return retain("refs-unreadable");
    return retain(facts.survivor === "" ? "head-moved" : "head-moved-covered");
  }
  if (facts.refsDetail !== "") return retain("refs-unreadable");
  if (facts.survivor === "") return retain("refs-unreachable");
  if (facts.statusDetail !== "") return retain("status-unreadable");
  const foreign = facts.dirty.filter((entry) => baselineHeld(facts.baseline, entry.path));
  const owned = facts.dirty.filter((entry) => !baselineHeld(facts.baseline, entry.path));
  if (facts.baseline.detail !== "") return retain("baseline-unreadable", foreign, owned);
  if (facts.baseline.entries.size > 0) return retain("baseline", foreign, owned);
  return owned.length > 0 ? { kind: "own-artifacts", paths: owned } : { kind: "clean" };
}

function pathsOf(paths: readonly CheckoutPath[]): string {
  return paths.slice(0, 5).map((entry) => entry.path).join("; ");
}

/**
 * The commit hashes the checkout's own HEAD reflog recorded before the final
 * command ran, so a commit this checkout creates during the run can be told
 * apart from dangling objects elsewhere in the repository. A failed read or a
 * disabled reflog sets `detail` and then the cleanup fails closed.
 * see packages/engine/src/domains/workflow/delivery-check.ts (postCleanReachability)
 */
type HeadReflog = Readonly<{ commits: ReadonlySet<string>; detail: string }>;

const REFLOG_DISABLED = new Set(["false", "0", "no", "off"]);
const REFLOG_ENABLED = new Set(["true", "1", "yes", "on", "always"]);

async function readHeadReflog(gitPath: string, checkout: string, env: NodeJS.ProcessEnv): Promise<HeadReflog> {
  const signal = new AbortController().signal;
  const trouble = (run: RunResult): string | undefined => run.status !== 0 || run.timedOut || run.overflowed || run.error !== undefined
    ? diagnosticRunDetail(run, run.overflowed ? "output overflowed" : run.timedOut ? "timed out" : `exited ${run.status}`)
    : undefined;
  // Git's default for a non-bare repository is enabled; an explicit false/0/no/off
  // disables the log silently, which is why a disabled reflog is retained unproven.
  // see packages/engine/src/domains/workflow/delivery-check.ts (postCleanReachability)
  const configured = await runProcess(gitPath, ["-C", checkout, "config", "--get", "core.logAllRefUpdates"], checkout, gitProbeTimeoutMs(), env, signal);
  if (configured.status === 0 && configured.error === undefined && !configured.timedOut && !configured.overflowed) {
    const value = configured.stdout.trim().toLowerCase();
    if (REFLOG_DISABLED.has(value)) return { commits: new Set(), detail: "the checkout HEAD reflog is disabled (core.logAllRefUpdates=false)" };
    if (!REFLOG_ENABLED.has(value)) return { commits: new Set(), detail: `core.logAllRefUpdates is ${JSON.stringify(value)}, not a recognized value` };
  } else if (configured.status !== 1) {
    const configTrouble = trouble(configured);
    if (configTrouble !== undefined) return { commits: new Set(), detail: `core.logAllRefUpdates could not be read (${configTrouble})` };
  }
  const run = await runProcess(gitPath, ["-C", checkout, "reflog", "show", "--format=%H", "HEAD"], checkout, gitProbeTimeoutMs(), env, signal);
  const reflogTrouble = trouble(run);
  if (reflogTrouble !== undefined) return { commits: new Set(), detail: `the checkout HEAD reflog could not be read (${reflogTrouble})` };
  const commits = new Set<string>();
  for (const line of run.stdout.split(/\r?\n/)) {
    const value = line.trim();
    if (/^[0-9a-f]{7,64}$/.test(value)) commits.add(value);
  }
  return { commits, detail: "" };
}

type PostCleanBlocker = Readonly<{ reason: string; recovery: string }>;

/**
 * Why the checkout must stay before it is handed to the no-force removal: a head
 * that moved past the recorded one is held only when a ref contains it, and every
 * commit this checkout's own HEAD reflog recorded during the run must be held by a
 * surviving ref too. Pre-existing dangling objects, commits from sibling worktrees
 * and other worktrees' histories stay outside this verdict. A reflog that cannot
 * be read retains with the reflog read failure named, never a guessed commit.
 * see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker)
 */
async function postCleanReachability(gitPath: string, repo: string, env: NodeJS.ProcessEnv, checkout: string, headSha: string, baseline: HeadReflog, baselineAt?: CheckoutBaseline["at"]): Promise<PostCleanBlocker | undefined> {
  const signal = new AbortController().signal;
  const removeStep = `run git -C ${shellQuote(repo)} worktree remove ${shellQuote(checkout)}`;
  const preserved = "The checkout was preserved.";
  const head = await runProcess(gitPath, ["-C", checkout, "rev-parse", "HEAD"], checkout, gitProbeTimeoutMs(), env, signal);
  if (head.status !== 0 || head.timedOut || head.overflowed || head.error !== undefined) {
    const detail = diagnosticRunDetail(head, head.overflowed ? "output overflowed" : head.timedOut ? "timed out" : `exited ${head.status}`);
    return {
      reason: `its head could not be re-read after cleanup (${detail})`,
      recovery: `Run git -C ${shellQuote(checkout)} rev-parse HEAD, then ${removeStep}; inspect what the checkout holds first. ${preserved}`,
    };
  }
  const currentHead = head.stdout.trim();
  if (currentHead !== headSha) {
    const survivors = await git(gitPath, repo, env, ["for-each-ref", "--contains", currentHead, "--format=%(refname)"], signal);
    if (survivors.status !== 0 || survivors.timedOut || survivors.overflowed || survivors.error !== undefined) {
      const detail = diagnosticRunDetail(survivors, `exited ${survivors.status}`);
      return {
        reason: `its surviving refs could not be re-read after cleanup (${detail})`,
        recovery: `Run git -C ${shellQuote(repo)} for-each-ref --contains ${currentHead}, then ${removeStep}. ${preserved}`,
      };
    }
    if (!survivors.stdout.split(/\r?\n/).some((line) => line.trim() !== "")) {
      return {
        reason: `cleanup left commit ${currentHead} reachable from no surviving ref`,
        recovery: `Keep that commit with git -C ${shellQuote(checkout)} branch <name> ${currentHead} or another copy, then ${removeStep}. ${preserved}`,
      };
    }
  }
  if (baseline.detail !== "") {
    return {
      reason: `its HEAD reflog could not be read ${baselineAt === "before-any-command" ? "before any command ran" : "before the final command ran"} (${baseline.detail})`,
      recovery: `Run git -C ${shellQuote(checkout)} reflog show HEAD to see why the checkout reflog cannot be read and enable core.logAllRefUpdates, then ${removeStep}. ${preserved}`,
    };
  }
  const after = await readHeadReflog(gitPath, checkout, env);
  if (after.detail !== "") {
    return {
      reason: `its HEAD reflog could not be re-read after cleanup (${after.detail})`,
      recovery: `Run git -C ${shellQuote(checkout)} reflog show HEAD to see why the checkout reflog cannot be read, check any commit the run recorded, then ${removeStep}. ${preserved}`,
    };
  }
  const lost = [...baseline.commits].filter((commit) => !after.commits.has(commit));
  if (lost.length > 0) {
    // see docs/knowledge/testing-patterns/load-bearing-regression-proof.md — a reflog that shrank or
    // was expired during the run cannot prove the run's commits reachable.
    return {
      reason: `its HEAD reflog lost commit(s) ${lost.slice(0, 5).join(", ")} that it held before the run, so the run's reachability cannot be proven`,
      recovery: `Run git -C ${shellQuote(checkout)} reflog show HEAD to inspect the expired or cleared checkout reflog, keep the checkout for inspection, then ${removeStep} once the run's commits are proven reachable. ${preserved}`,
    };
  }
  const recorded = [...after.commits].filter((commit) => !baseline.commits.has(commit));
  const uncovered: string[] = [];
  for (const commit of recorded) {
    const survivors = await git(gitPath, repo, env, ["for-each-ref", "--contains", commit, "--format=%(refname)"], signal);
    if (survivors.status !== 0 || survivors.timedOut || survivors.overflowed || survivors.error !== undefined) {
      const detail = diagnosticRunDetail(survivors, `exited ${survivors.status}`);
      return {
        reason: `its surviving refs for reflog-recorded commit ${commit} could not be read after cleanup (${detail})`,
        recovery: `Run git -C ${shellQuote(repo)} for-each-ref --contains ${commit}, then ${removeStep}. ${preserved}`,
      };
    }
    if (!survivors.stdout.split(/\r?\n/).some((line) => line.trim() !== "")) uncovered.push(commit);
  }
  return uncovered.length === 0
    ? undefined
    : {
      reason: `this checkout's HEAD reflog recorded commit(s) ${uncovered.slice(0, 5).join(", ")} during the run, and no surviving ref contains them`,
      recovery: `Keep those commits with git -C ${shellQuote(checkout)} branch <name> <commit>, then ${removeStep}. ${preserved}`,
    };
}

async function checkoutRetentionBlocker(gitPath: string, repo: string, env: NodeJS.ProcessEnv, checkout: string, temp: string, headSha: string, record: TemporaryCheckoutRecord, baseline: CheckoutBaseline): Promise<CheckoutRetention | undefined> {
  // see packages/engine/src/domains/workflow/delivery-check.ts (captureCheckoutBaseline) — the
  // retained text names the moment the baseline was actually captured.
  const baselineMoment = baseline.at === "before-any-command" ? "before any command ran" : "before the final command ran";
  const signal = new AbortController().signal;
  const probe = (args: readonly string[]): Promise<RunResult> => runProcess(gitPath, ["-C", checkout, ...args], checkout, gitProbeTimeoutMs(), env, signal);
  const trouble = (run: RunResult): string | undefined => run.status !== 0 || run.timedOut || run.overflowed || run.error !== undefined
    ? diagnosticRunDetail(run, run.timedOut ? "timed out" : `exited ${run.status}`)
    : undefined;
  const removeStep = `run git -C ${shellQuote(repo)} worktree remove ${shellQuote(checkout)}`;
  const bothLeft = `The directory ${shellQuote(checkout)} and ${shellQuote(temp)} were preserved.`;
  const inspectKeep = `Inspect git -C ${shellQuote(checkout)} status --porcelain --ignored, keep or discard those changes, then ${removeStep}; add --force only after you decide the changes are disposable.`;
  const retain = (reason: string, recovery: string, leftover: string = bothLeft): CheckoutRetention => ({ kind: "retain", reason, recovery, leftover });
  const directoryExists = existsSync(checkout);
  const probing = directoryExists && !record.locked;
  const top = probing ? await probe(["rev-parse", "--show-toplevel"]) : undefined;
  const topTrouble = top === undefined ? undefined : trouble(top);
  const head = probing && topTrouble === undefined ? await probe(["rev-parse", "HEAD"]) : undefined;
  const headTrouble = head === undefined ? undefined : trouble(head);
  const currentHead = head === undefined || headTrouble !== undefined ? "" : head.stdout.trim();
  // see docs/knowledge/best-practices/single-read-seams.md — one survivor read answers both the
  // moved-head proof and the recorded-head reachability proof.
  const survivors = currentHead === "" ? undefined : await git(gitPath, repo, env, ["for-each-ref", "--contains", currentHead, "--format=%(refname)"], signal);
  const refsDetail = survivors === undefined ? "" : trouble(survivors) ?? "";
  const survivor = survivors === undefined || refsDetail !== ""
    ? ""
    : survivors.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0] ?? "";
  const reached = currentHead !== "" && currentHead === headSha && refsDetail === "" && survivor !== "";
  const status = reached ? await probe(["status", "--porcelain=v1", "-z", "--ignored=matching"]) : undefined;
  const statusDetail = status === undefined ? "" : trouble(status) ?? "";
  const dirty = status === undefined || statusDetail !== "" ? [] : parsePorcelainPaths(status.stdout);
  const decision = retentionDecision({
    locked: record.locked,
    directoryExists,
    root: top === undefined || topTrouble !== undefined ? "" : normalizeCheckoutPath(top.stdout.trim()),
    checkout: normalizeCheckoutPath(checkout),
    head: headSha,
    currentHead,
    survivor,
    refsDetail,
    dirty,
    statusDetail,
    baseline,
  });
  if (decision.kind === "own-artifacts") return { kind: "own-artifacts", paths: decision.paths };
  if (decision.kind === "clean") return undefined;
  switch (decision.guard) {
    case "locked":
      return retain("it is locked", `Confirm the lock is no longer needed, run git -C ${shellQuote(repo)} worktree unlock ${shellQuote(checkout)}, then ${removeStep}.`);
    case "directory-missing":
      return retain("its directory is gone while Git still registers it", `Run git -C ${shellQuote(repo)} worktree prune to drop the stale registration; no checkout directory was deleted by this check.`, `${shellQuote(temp)} was preserved.`);
    case "root-unreadable":
      return retain(`its checkout root could not be read (${topTrouble ?? "unknown"})`, `Inspect ${shellQuote(checkout)}, then ${removeStep} once it is still the checkout this check created.`);
    case "root-mismatch":
      return retain(`the directory is not that checkout's root (git reported ${top?.stdout.trim() ?? ""})`, `Inspect ${shellQuote(checkout)} and remove only the registration you own, then ${removeStep}.`);
    case "head-unreadable":
      return retain(`its head could not be read (${headTrouble ?? "unknown"})`, `Run git -C ${shellQuote(checkout)} rev-parse HEAD, then ${removeStep}.`);
    case "head-moved":
      return retain(`its head moved from ${headSha.slice(0, 12)} to ${currentHead.slice(0, 12)}, and no surviving ref contains commit ${currentHead}`, `Keep that commit with git -C ${shellQuote(checkout)} branch <name> ${currentHead} or another copy, then ${removeStep}.`);
    case "head-moved-covered":
      return retain(`its head moved from ${headSha.slice(0, 12)} to ${currentHead.slice(0, 12)}, which ${survivor} also contains`, `Inspect git -C ${shellQuote(checkout)} log, then ${removeStep}.`);
    case "refs-unreadable":
      return retain(`its surviving refs could not be read (${refsDetail})`, `Run git -C ${shellQuote(repo)} for-each-ref --contains ${currentHead}, then ${removeStep}.`);
    case "refs-unreachable":
      return retain(`it holds commit ${currentHead}, which no surviving ref contains`, `Keep that commit with git -C ${shellQuote(checkout)} branch <name> ${currentHead}, then ${removeStep}.`);
    case "status-unreadable":
      return retain(`its working tree state could not be read (${statusDetail})`, `Run git -C ${shellQuote(checkout)} status --porcelain --ignored, then ${removeStep} once it is clean.`);
    case "baseline-unreadable":
      return retain(`its working tree state could not be read ${baselineMoment} (${baseline.detail})`, inspectKeep);
    case "baseline": {
      const foreign = pathsOf(decision.foreign);
      const owned = pathsOf(decision.owned);
      const detail = decision.foreign.length === 0
        ? `it was already dirty ${baselineMoment}; the paths it held are no longer dirty, so this refusal names only what the run wrote (${owned})`
        : `it was already dirty ${baselineMoment} (${foreign})${decision.owned.length === 0 ? "" : `; the final command also wrote ${owned}`}`;
      return retain(detail, inspectKeep);
    }
  }
}

/** Validate only the delivered PR head tree; intermediate commits are not publication gates. */
export async function deliveryTreeCheck(input: DeliveryTreeInput, opts: DeliveryTreeOptions = {}): Promise<GateResult> {
  return deliveryTreeCheckWithPlatform(input, opts, process.platform);
}

export async function deliveryTreeCheckWithPlatform(input: DeliveryTreeInput, opts: DeliveryTreeOptions, platform: NodeJS.Platform): Promise<GateResult> {
  try {
    return await runDeliveryTreeCheck(input, opts, platform);
  } catch (error) {
    if (error instanceof DeliveryCleanupUnknownCancelled) {
      const base = error.outcome.some((item) => item.code === "worktree.delivery.cancelled")
        ? error.outcome
        : [...error.outcome, violation("worktree.delivery.cancelled", "the final-tree delivery check was cancelled", "Rerun the final-tree check when the invocation is not being cancelled.")];
      return gate([...base, violation("worktree.delivery.cleanup-failed", redactDiagnosticText(error.message), redactDiagnosticText(error.recovery))]);
    }
    if (error instanceof DeliveryCleanupCancelled) {
      const base = error.outcome.some((item) => item.code === "worktree.delivery.cancelled")
        ? error.outcome
        : [...error.outcome, violation("worktree.delivery.cancelled", "the final-tree delivery check was cancelled", "Rerun the final-tree check when the invocation is not being cancelled.")];
      return gate(base);
    }
    if (error instanceof DeliveryCleanupError) {
      return gate([...error.outcome, violation("worktree.delivery.cleanup-failed", redactDiagnosticText(error.message), redactDiagnosticText(error.recovery))]);
    }
    throw error;
  }
}

async function runDeliveryTreeCheck(input: DeliveryTreeInput, opts: DeliveryTreeOptions, platform: NodeJS.Platform): Promise<GateResult> {
  if (platform === "win32") {
    return gate([violation(
      "worktree.delivery.platform-unsupported",
      "the final-tree delivery check cannot prove Windows process-tree cleanup",
      "Run the final-tree check from a POSIX runner, or verify and clean the temporary checkout manually on Windows.",
    )]);
  }
  const repo = input.repo ?? "";
  const head = input.head ?? "";
  const testCommand = input.testCommand ?? "";
  const timeoutMs = opts.timeoutMs ?? 600_000;
  const cleanupTimeoutMs = deliveryCleanupTimeoutMs(opts.cleanupTimeoutMs);
  const signal = opts.signal;
  const boundary = currentDeliveryCommandBoundary();
  const cancelled = (): ValidationResult => violation("worktree.delivery.cancelled", "the final-tree delivery check was cancelled", "Rerun the final-tree check when the invocation is not being cancelled.");
  if (signal?.aborted) return gate([cancelled()]);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMER_MS) {
    return gate([violation("worktree.delivery.options-invalid", `timeoutMs ${JSON.stringify(opts.timeoutMs ?? null)} is outside 1..${MAX_TIMER_MS}`, `Pass timeoutMs as an integer from 1 to ${MAX_TIMER_MS}.`)]);
  }
  if (!Number.isSafeInteger(cleanupTimeoutMs) || cleanupTimeoutMs < 1 || cleanupTimeoutMs > MAX_TIMER_MS) {
    return gate([violation("worktree.delivery.options-invalid", `cleanupTimeoutMs ${JSON.stringify(cleanupTimeoutMs)} is outside 1..${MAX_TIMER_MS}`, `Pass cleanupTimeoutMs (or MSTAR_GIT_CLEANUP_TIMEOUT_MS) as an integer from 1 to ${MAX_TIMER_MS}.`)]);
  }
  if (repo.includes("\u0000") || !isAbsolute(repo)) {
    return gate([violation("worktree.delivery.repo-invalid", `repo ${JSON.stringify(input.repo ?? "")} is not an absolute path without NUL`, "Pass the absolute path of an accessible Git checkout.")]);
  }
  let stat: ReturnType<typeof statSync>;
  try { stat = statSync(repo); } catch {
    return gate([violation("worktree.delivery.repo-invalid", `repo "${repo}" does not exist or cannot be inspected`, "Pass an existing absolute Git checkout directory.")]);
  }
  if (!stat.isDirectory()) return gate([violation("worktree.delivery.repo-invalid", `repo "${repo}" is not a directory`, "Pass an existing absolute Git checkout directory.")]);
  if (testCommand.trim() === "" || testCommand.includes("\u0000")) {
    return gate([violation("worktree.delivery.test-command-invalid", "testCommand is empty or contains NUL", "Pass one shell command that installs dependencies, builds, and runs the scoped tests for the final PR tree.")]);
  }
  const gitPath = opts.gitPath ?? "git";
  const env = await resolveGitEnv(gitPath, repo, signal);
  if (env === null) return gate([signal?.aborted ? cancelled() : violation("worktree.delivery.env-unresolved", "cannot resolve a complete repository-local Git environment", "Use a supported Git that reports git rev-parse --local-env-vars completely, then rerun.")]);
  const top = await git(gitPath, repo, env, ["rev-parse", "--show-toplevel"], signal);
  if (top.status !== 0 || top.timedOut || top.overflowed) return gate([signal?.aborted ? cancelled() : violation("worktree.delivery.repo-invalid", `cannot use repo as a Git checkout: ${diagnosticRunDetail(top, "rev-parse failed")}`, "Pass an accessible Git checkout and rerun.")]);
  if (head === "" || head.includes("\u0000")) return gate([violation("worktree.delivery.head-invalid", "head is empty or contains NUL", "Pass the final PR head commit or ref.")]);
  const resolved = await git(gitPath, repo, env, ["rev-parse", "--verify", `${head}^{commit}`], signal);
  if (resolved.status !== 0 || resolved.timedOut || resolved.overflowed) return gate([signal?.aborted ? cancelled() : violation("worktree.delivery.head-invalid", `head ${JSON.stringify(head)} does not resolve to a commit: ${diagnosticRunDetail(resolved, "rev-parse failed")}`, "Pass an existing final PR head commit or ref, then rerun.")]);
  const headSha = resolved.stdout.split(/\r?\n/)[0] ?? "";
  const root = realpathSync(top.stdout.replace(/[\r\n]+$/, ""));
  const temp = mkdtempSync(join(tmpdir(), "mstar-delivery-tree-"));
  const checkout = realpathSync(temp).replaceAll("\\", "/") + "/wt";
  let addAttempted = false;
  let addSucceeded = false;
  let preserveCheckout = false;
  let outcome: ValidationResult[] = [];
  let baseline: CheckoutBaseline = { entries: new Map(), detail: "its working tree state was never read before a command ran" };
  let reflog: HeadReflog = { commits: new Set(), detail: "its HEAD reflog was never read before a command ran" };
  try {
    addAttempted = true;
    const added = await git(gitPath, repo, env, ["worktree", "add", "--detach", checkout, headSha], signal);
    const addDetail = diagnosticRunDetail(added, "worktree add failed");
    if (added.cleanupUnknown) {
      preserveCheckout = true;
      outcome = added.status !== 0 || added.timedOut || added.overflowed
        ? [signal?.aborted ? cancelled() : violation("worktree.delivery.checkout-failed", `cannot check out final head ${headSha.slice(0, 12)}: ${addDetail}`, "Verify the final head can be checked out in a detached worktree, then rerun.")]
        : [];
      return gate([
        ...outcome,
        violation(
          "worktree.delivery.cleanup-failed",
          `worktree add ended after its leader exited, so process-group cleanup is unproven; temporary checkout ${checkout} was preserved`,
          `Inspect and terminate any surviving processes of worktree add manually, then run git -C ${shellQuote(repo)} worktree remove --force ${shellQuote(checkout)} and delete ${shellQuote(temp)}. This check never signals a possibly reused process group.`,
        ),
      ]);
    }
    if (added.status !== 0 || added.timedOut || added.overflowed) {
      outcome = [signal?.aborted ? cancelled() : violation("worktree.delivery.checkout-failed", `cannot check out final head ${headSha.slice(0, 12)}: ${addDetail}`, "Verify the final head can be checked out in a detached worktree, then rerun.")];
      return gate(outcome);
    }
    addSucceeded = true;
    baseline = await captureCheckoutBaseline(gitPath, checkout, env);
    reflog = await readHeadReflog(gitPath, checkout, env);
    const run = await runProcess(testCommand, [], checkout, timeoutMs, env, signal, true, boundary.spawn, boundary.signal);
    const output = outputTail(run.stdout + run.stderr);
    const diagnosticCommand = redactDiagnosticText(testCommand);
    const commandOutcome = (): ValidationResult[] => {
      const items: ValidationResult[] = [];
      if (run.cancelled) items.push(cancelled());
      if (run.timedOut) items.push(violation("worktree.delivery.timeout", `final head ${headSha.slice(0, 12)} timed out after ${timeoutMs}ms${output === "" ? "" : `; output tail: ${output}`}`, "Raise timeoutMs or narrow the scoped command, then rerun the final-tree check."));
      if (run.overflowed) items.push(violation("worktree.delivery.failed", `final-tree command exceeded the ${MAX_OUTPUT_BYTES}-byte output bound${output === "" ? "" : `; output tail: ${output}`}`, "Make the command quieter or narrow its output, then rerun."));
      if (!run.cancelled && !run.timedOut && !run.overflowed && (run.error !== undefined || run.status !== 0)) {
        const result = run.error !== undefined ? redactDiagnosticText(run.error) : (run.status === null ? `was killed by ${run.signal ?? "a signal"}` : `exited ${run.status}`);
        items.push(violation("worktree.delivery.failed", `final head ${headSha.slice(0, 12)} is red: testCommand ${JSON.stringify(diagnosticCommand)} ${result}${output === "" ? " with no output" : `; output tail: ${output}`}`, "Fix the final PR tree or its install/build/test command, then rerun; intermediate commits do not block publication."));
      }
      return items;
    };
    outcome = commandOutcome();
    if (run.cleanupUnknown) {
      preserveCheckout = true;
      return gate([
        ...outcome,
        violation(
          "worktree.delivery.cleanup-failed",
          `final command ended after its leader exited, so process-group cleanup is unproven; temporary checkout ${checkout} was preserved`,
          `Inspect and terminate any surviving processes of the final command manually, then run git -C ${shellQuote(repo)} worktree remove --force ${shellQuote(checkout)} and delete ${shellQuote(temp)}. This check never signals a possibly reused process group.`,
        ),
      ]);
    }
    // Probe before any outcome return: a failed, timed-out or cancelled command
    // can still leave a background process group alive, and deleting the
    // checkout would strand it. Never signal a possibly recycled group.
    // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
    if (run.processGroup !== undefined) {
      const groupAlive = (): boolean => {
        try {
          boundary.signal(-run.processGroup!, 0);
          return true;
        } catch (error) {
          return (error as NodeJS.ErrnoException).code === "EPERM";
        }
      };
      if (groupAlive()) {
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 250);
        await promise;
        if (groupAlive()) {
          preserveCheckout = true;
          return gate([
            ...outcome,
            violation(
              "worktree.delivery.cleanup-failed",
              `final command ended but process group ${run.processGroup} still has live members; temporary checkout ${checkout} was preserved`,
              `Inspect processes in group ${run.processGroup} and terminate them manually, then run git -C ${shellQuote(repo)} worktree remove --force ${shellQuote(checkout)} and delete ${shellQuote(temp)}. This check never signals a possibly recycled process group.`,
            ),
          ]);
        }
      }
    }
    return gate(outcome);
  } finally {
    if (!preserveCheckout) {
    let registered = false;
    let record: TemporaryCheckoutRecord | undefined;
    let registrationKnown = !addAttempted;
    let registrationDetail = "";
    if (addAttempted) {
      const listed = await git(gitPath, repo, env, ["worktree", "list", "--porcelain"], new AbortController().signal);
      if (listed.status === 0 && !listed.timedOut && !listed.overflowed && listed.error === undefined) {
        registrationKnown = true;
        record = temporaryCheckoutRecord(listed.stdout, checkout);
        registered = record !== undefined;
      } else {
        registrationDetail = diagnosticRunDetail(listed, listed.timedOut ? "worktree list timed out" : "worktree list failed");
      }
    }
    if (registered && record !== undefined) {
      // see docs/knowledge/tooling-decisions/worktree-cleanup-evidence-bounds-and-scope.md — a failed
      // or cancelled `worktree add` never ran the final command, so the created checkout's
      // current state IS the pre-command state; a clean one is removable while an unreadable
      // or dirty one still retains through the ordinary baseline/reflog guards.
      if (!addSucceeded) {
        baseline = { ...(await captureCheckoutBaseline(gitPath, checkout, env)), at: "before-any-command" };
        reflog = await readHeadReflog(gitPath, checkout, env);
      }
      // The checkout is only this check's to delete while it is still the one it
      // created: same registration, path, head, clean tree, no lock, and no
      // commit a surviving ref does not hold. Anything unproven stays on disk.
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheckWithPlatform)
      const blocker = await checkoutRetentionBlocker(gitPath, repo, env, checkout, temp, headSha, record, baseline);
      const retained = (): ValidationResult[] => signal?.aborted && !outcome.some((item) => item.code === "worktree.delivery.cancelled")
        ? [...outcome, cancelled()]
        : outcome;
      if (blocker?.kind === "retain") {
        throw new DeliveryCleanupError(
          `temporary checkout ${checkout} was preserved because ${blocker.reason} (root ${root})`,
          `${blocker.recovery} ${blocker.leftover} Then rerun.`,
          retained(),
        );
      }
      if (blocker?.kind === "own-artifacts") {
        const clearTrouble = await clearCheckoutArtifacts(gitPath, checkout, env, blocker.paths, cleanupTimeoutMs);
        if (clearTrouble !== undefined) {
          throw new DeliveryCleanupError(
            `temporary checkout ${checkout} was preserved because its own command left ${pathsOf(blocker.paths)}, which this check could not clear (${clearTrouble}) (root ${root})`,
            `Clear those run-owned paths with git -C ${shellQuote(checkout)} restore --source=HEAD --staged --worktree -- <paths> and git -C ${shellQuote(checkout)} clean -ffdx -- <paths>, then run git -C ${shellQuote(repo)} worktree remove ${shellQuote(checkout)}. The directory ${shellQuote(checkout)} and ${shellQuote(temp)} were preserved. Then rerun.`,
            retained(),
          );
        }
      }
      // see packages/engine/src/domains/workflow/delivery-check.ts (postCleanReachability) - before the checkout is
      // removed, prove no commit this checkout recorded during the run is left with no surviving ref.
      const reachability = await postCleanReachability(gitPath, repo, env, checkout, headSha, reflog, baseline.at);
      if (reachability !== undefined) {
        throw new DeliveryCleanupError(
          `temporary checkout ${checkout} was preserved because ${reachability.reason} (root ${root})`,
          `${reachability.recovery} The directory ${shellQuote(checkout)} and ${shellQuote(temp)} were preserved. Then rerun.`,
          retained(),
        );
      }
      const removed = await git(gitPath, repo, env, ["worktree", "remove", checkout], new AbortController().signal, cleanupTimeoutMs);
      const checkoutExists = existsSync(checkout);
      if (removed.status !== 0 || removed.timedOut || removed.overflowed || removed.error !== undefined || checkoutExists) {
        const detail = diagnosticRunDetail(removed, removed.timedOut ? "worktree remove timed out" : "worktree remove failed");
        const state = checkoutExists
          ? `temporary checkout ${checkout} still exists`
          : `temporary checkout ${checkout} is no longer on disk but Git may still register it`;
        const preserved = checkoutExists
          ? `The directory ${shellQuote(checkout)} and ${shellQuote(temp)} were preserved.`
          : `Delete ${shellQuote(temp)} if it remains.`;
        throw new DeliveryCleanupError(
          `${state} under ${root}; remove did not complete: ${detail}`,
          `Run git -C ${shellQuote(repo)} worktree remove --force ${shellQuote(checkout)}; if the directory is already gone or locked, run git -C ${shellQuote(repo)} worktree unlock ${shellQuote(checkout)} followed by git -C ${shellQuote(repo)} worktree prune. ${preserved} Then rerun.`,
          retained(),
        );
      }
    }
    // see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker) - a directory that
    // outlived its registration was never proven to be this check's, so it is not deleted with its temp parent.
    if (addSucceeded && registrationKnown && !registered && existsSync(checkout)) {
      throw new DeliveryCleanupError(
        `the directory ${checkout} under ${root} exists but Git no longer registers it as a worktree, so this check cannot prove it created it; temporary directory ${temp} was preserved`,
        `Inspect git -C ${shellQuote(repo)} worktree list --porcelain and ${shellQuote(checkout)}, then delete ${shellQuote(checkout)} and ${shellQuote(temp)} yourself once nothing in them is needed. Then rerun.`,
        signal?.aborted && !outcome.some((item) => item.code === "worktree.delivery.cancelled") ? [...outcome, cancelled()] : outcome,
      );
    }
    // An unproven registration keeps both directories: deleting the temp parent
    // would strand a Git registration without its checkout.
    // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
    if (addAttempted && !registrationKnown) {
      const checkoutPreserved = existsSync(checkout);
      const preserved = checkoutPreserved
        ? `Delete ${shellQuote(checkout)} and ${shellQuote(temp)} yourself once nothing in them is needed; both were preserved.`
        : `Delete ${shellQuote(temp)} yourself once nothing in it is needed; it was preserved.`;
      // The preserved checkout may hold the final command's uncommitted work or a
      // commit no other ref reaches, so no removal is suggested before it is inspected.
      // see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker)
      const inspect = checkoutPreserved
        ? `Before removing anything, inspect what ${shellQuote(checkout)} holds: git -C ${shellQuote(checkout)} status --porcelain --ignored lists modified, untracked and ignored files and git -C ${shellQuote(checkout)} log --oneline HEAD --not --branches --tags --remotes lists commits no branch, tag or remote reaches; --not --all would hide them because --all includes this checkout's own HEAD. Preserve whatever is still needed first. A commit made on this detached HEAD is reachable only from this checkout, so put HEAD on a new branch before committing: git -C ${shellQuote(checkout)} switch -c <name> moves the current commit onto that branch, then git -C ${shellQuote(checkout)} add -A and git -C ${shellQuote(checkout)} commit -m '<message>' keep the files there. A branch or tag created without switching preserves commits only, so a tag <name> marks the current commit and a later commit stays detached. Alternatively copy the files out of ${shellQuote(checkout)}. A stash is not a substitute. git add -A skips ignored paths, so copy any needed ignored output out of ${shellQuote(checkout)} before the removal below, which deletes the whole checkout, ignored files included. Run the removal below only once status --porcelain --ignored lists nothing you still need. `
        : "";
      const recovery = `${inspect}Then inspect git -C ${shellQuote(repo)} worktree list --porcelain. If ${shellQuote(checkout)} is registered, remove it with git -C ${shellQuote(repo)} worktree remove --force ${shellQuote(checkout)}; otherwise run git -C ${shellQuote(repo)} worktree prune. ${preserved} Then rerun.`;
      const detail = registrationDetail === "" ? "" : `: ${registrationDetail}`;
      if (signal?.aborted) {
        throw new DeliveryCleanupUnknownCancelled(
          `The final-tree check was cancelled and temporary checkout ${checkout} under ${root} may still be registered because the registration probe failed${detail}; the registration is unproven, so no directory was deleted`,
          recovery,
          outcome,
        );
      }
      throw new DeliveryCleanupError(
        `cannot determine whether temporary checkout ${checkout} under ${root} is still registered${detail}; the registration is unproven, so no directory was deleted`,
        recovery,
        outcome,
      );
    }
    rmSync(temp, { recursive: true, force: true });
    if (signal?.aborted) throw new DeliveryCleanupCancelled(outcome);
    }
  }
}

class DeliveryCleanupError extends Error {
  constructor(message: string, readonly recovery: string, readonly outcome: ValidationResult[] = []) {
    super(message);
  }
}

class DeliveryCleanupUnknownCancelled extends DeliveryCleanupError {
  constructor(message: string, recovery: string, outcome: ValidationResult[] = []) {
    super(message, recovery, outcome);
  }
}

class DeliveryCleanupCancelled extends DeliveryCleanupError {
  constructor(outcome: ValidationResult[] = []) {
    super("the final-tree delivery check was cancelled", "Rerun the final-tree check when the invocation is not being cancelled.", outcome);
  }
}
