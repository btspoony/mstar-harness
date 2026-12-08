import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { GateResult, ValidationResult } from "../../kernel/core.js";
import { gitProbeTimeoutMs } from "../../kernel/git-probe.js";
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
  signal?: AbortSignal;
};

const MAX_TIMER_MS = 2_147_483_647;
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

async function git(gitPath: string, repo: string, env: NodeJS.ProcessEnv, args: readonly string[], signal?: AbortSignal): Promise<RunResult> {
  return runProcess(gitPath, ["-C", repo, ...args], repo, gitProbeTimeoutMs(), env, signal);
}

function outputTail(output: string): string {
  const trimmed = output.trim();
  return trimmed.length > OUTPUT_TAIL ? `...${trimmed.slice(-OUTPUT_TAIL)}` : trimmed;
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

/**
 * The working tree this check handed to its command, read once between `worktree
 * add` and the command: a clean baseline attributes every later change in this
 * private checkout to that command, while a tree already dirty at that moment was
 * written by something else and makes the whole tree unattributable.
 * see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker)
 */
type CheckoutBaseline = { clean: boolean; detail: string };
async function captureCheckoutBaseline(gitPath: string, checkout: string, env: NodeJS.ProcessEnv): Promise<CheckoutBaseline> {
  const run = await runProcess(gitPath, ["-C", checkout, "status", "--porcelain"], checkout, gitProbeTimeoutMs(), env, new AbortController().signal);
  if (run.status !== 0 || run.timedOut || run.overflowed || run.error !== undefined) {
    const detail = run.stderr.trim() || run.error || (run.timedOut ? "timed out" : `exited ${run.status}`);
    return { clean: false, detail: `its working tree state could not be read before the final command ran (${detail})` };
  }
  const changes = run.stdout.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean);
  return changes.length === 0
    ? { clean: true, detail: "" }
    : { clean: false, detail: `it was already dirty before the final command ran (${changes.slice(0, 5).join("; ")})` };
}

/**
 * The command's own output, cleared from the disposable checkout so the identity
 * proof below can hand a clean tree back to its own no-force removal. Only a tree
 * whose baseline was clean reaches this call, and only the checkout directory is
 * touched — never a ref, a commit object or the repository working tree.
 * see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker)
 */
async function clearCheckoutArtifacts(gitPath: string, checkout: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const steps: readonly (readonly string[])[] = [
    ["restore", "--source=HEAD", "--staged", "--worktree", "--", ":/"],
    ["clean", "-ffdx"],
  ];
  for (const args of steps) {
    const run = await runProcess(gitPath, ["-C", checkout, ...args], checkout, gitProbeTimeoutMs(), env, new AbortController().signal);
    if (run.status !== 0 || run.timedOut || run.overflowed || run.error !== undefined) {
      return `${run.stderr.trim() || run.error || (run.timedOut ? "timed out" : `exited ${run.status}`)} running git ${args.join(" ")}`;
    }
  }
  return undefined;
}

/**
 * Why the temporary checkout must stay, or—when it is this check's own to delete—what
 * its own command left in it. `undefined` means the checkout is still the detached
 * checkout this check created: same registration, path, root, head, clean and
 * unlocked, with no commit no surviving ref holds.
 * see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheckWithPlatform)
 */
type CheckoutRetention =
  | { kind: "retain"; reason: string; recovery: string; leftover: string }
  | { kind: "own-artifacts"; changes: string[] };

async function checkoutRetentionBlocker(gitPath: string, repo: string, env: NodeJS.ProcessEnv, checkout: string, temp: string, headSha: string, record: TemporaryCheckoutRecord, baseline: CheckoutBaseline): Promise<CheckoutRetention | undefined> {
  const signal = new AbortController().signal;
  const probe = (args: readonly string[]): Promise<RunResult> => runProcess(gitPath, ["-C", checkout, ...args], checkout, gitProbeTimeoutMs(), env, signal);
  const trouble = (run: RunResult): string | undefined => run.status !== 0 || run.timedOut || run.overflowed || run.error !== undefined
    ? run.stderr.trim() || run.error || (run.timedOut ? "timed out" : `exited ${run.status}`)
    : undefined;
  const removeStep = `run git -C ${shellQuote(repo)} worktree remove ${shellQuote(checkout)}`;
  const bothLeft = `The directory ${shellQuote(checkout)} and ${shellQuote(temp)} were preserved.`;
  const retain = (reason: string, recovery: string, leftover: string = bothLeft): CheckoutRetention => ({ kind: "retain", reason, recovery, leftover });
  if (record.locked) {
    return retain("it is locked", `Confirm the lock is no longer needed, run git -C ${shellQuote(repo)} worktree unlock ${shellQuote(checkout)}, then ${removeStep}.`);
  }
  if (!existsSync(checkout)) {
    return retain("its directory is gone while Git still registers it", `Run git -C ${shellQuote(repo)} worktree prune to drop the stale registration; no checkout directory was deleted by this check.`, `${shellQuote(temp)} was preserved.`);
  }
  const top = await probe(["rev-parse", "--show-toplevel"]);
  const topTrouble = trouble(top);
  if (topTrouble !== undefined) {
    return retain(`its checkout root could not be read (${topTrouble})`, `Inspect ${shellQuote(checkout)}, then ${removeStep} once it is still the checkout this check created.`);
  }
  if (normalizeCheckoutPath(top.stdout.trim()) !== normalizeCheckoutPath(checkout)) {
    return retain(`the directory is not that checkout's root (git reported ${top.stdout.trim()})`, `Inspect ${shellQuote(checkout)} and remove only the registration you own, then ${removeStep}.`);
  }
  const head = await probe(["rev-parse", "HEAD"]);
  const headTrouble = trouble(head);
  if (headTrouble !== undefined) {
    return retain(`its head could not be read (${headTrouble})`, `Run git -C ${shellQuote(checkout)} rev-parse HEAD, then ${removeStep}.`);
  }
  const currentHead = head.stdout.trim();
  if (currentHead !== headSha) {
    const survivors = await git(gitPath, repo, env, ["for-each-ref", "--contains", currentHead, "--format=%(refname)"], signal);
    const survivor = survivors.status === 0 && !survivors.timedOut && !survivors.overflowed && survivors.error === undefined
      ? survivors.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0]
      : undefined;
    return survivor === undefined
      ? retain(`its head moved from ${headSha.slice(0, 12)} to ${currentHead.slice(0, 12)}, and no surviving ref contains commit ${currentHead}`, `Keep that commit with git -C ${shellQuote(checkout)} branch <name> ${currentHead} or another copy, then ${removeStep}.`)
      : retain(`its head moved from ${headSha.slice(0, 12)} to ${currentHead.slice(0, 12)}, which ${survivor} also contains`, `Inspect git -C ${shellQuote(checkout)} log, then ${removeStep}.`);
  }
  const holders = await git(gitPath, repo, env, ["for-each-ref", "--contains", currentHead, "--format=%(refname)"], signal);
  const holderTrouble = trouble(holders);
  if (holderTrouble !== undefined) {
    return retain(`its surviving refs could not be read (${holderTrouble})`, `Run git -C ${shellQuote(repo)} for-each-ref --contains ${currentHead}, then ${removeStep}.`);
  }
  if (holders.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).length === 0) {
    return retain(`it holds commit ${currentHead}, which no surviving ref contains`, `Keep that commit with git -C ${shellQuote(checkout)} branch <name> ${currentHead}, then ${removeStep}.`);
  }
  const status = await probe(["status", "--porcelain"]);
  const statusTrouble = trouble(status);
  if (statusTrouble !== undefined) {
    return retain(`its working tree state could not be read (${statusTrouble})`, `Run git -C ${shellQuote(checkout)} status --porcelain, then ${removeStep} once it is clean.`);
  }
  const changes = status.stdout.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean);
  if (changes.length > 0) {
    if (!baseline.clean) return retain(baseline.detail, `Inspect git -C ${shellQuote(checkout)} status --porcelain, keep or discard those changes, then ${removeStep}; add --force only after you decide the changes are disposable.`);
    // see packages/engine/src/domains/workflow/delivery-check.ts (captureCheckoutBaseline) - a tree this check
    // handed to its command clean was written by that command, so its output is this check's own to clear.
    return { kind: "own-artifacts", changes };
  }
  return undefined;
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
      return gate([...base, violation("worktree.delivery.cleanup-failed", error.message, error.recovery)]);
    }
    if (error instanceof DeliveryCleanupCancelled) {
      const base = error.outcome.some((item) => item.code === "worktree.delivery.cancelled")
        ? error.outcome
        : [...error.outcome, violation("worktree.delivery.cancelled", "the final-tree delivery check was cancelled", "Rerun the final-tree check when the invocation is not being cancelled.")];
      return gate(base);
    }
    if (error instanceof DeliveryCleanupError) {
      return gate([...error.outcome, violation("worktree.delivery.cleanup-failed", error.message, error.recovery)]);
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
  const signal = opts.signal;
  const boundary = currentDeliveryCommandBoundary();
  const cancelled = (): ValidationResult => violation("worktree.delivery.cancelled", "the final-tree delivery check was cancelled", "Rerun the final-tree check when the invocation is not being cancelled.");
  if (signal?.aborted) return gate([cancelled()]);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMER_MS) {
    return gate([violation("worktree.delivery.options-invalid", `timeoutMs ${JSON.stringify(opts.timeoutMs ?? null)} is outside 1..${MAX_TIMER_MS}`, `Pass timeoutMs as an integer from 1 to ${MAX_TIMER_MS}.`)]);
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
  if (top.status !== 0 || top.timedOut || top.overflowed) return gate([signal?.aborted ? cancelled() : violation("worktree.delivery.repo-invalid", `cannot use repo as a Git checkout: ${top.stderr.trim() || top.error || "rev-parse failed"}`, "Pass an accessible Git checkout and rerun.")]);
  if (head === "" || head.includes("\u0000")) return gate([violation("worktree.delivery.head-invalid", "head is empty or contains NUL", "Pass the final PR head commit or ref.")]);
  const resolved = await git(gitPath, repo, env, ["rev-parse", "--verify", `${head}^{commit}`], signal);
  if (resolved.status !== 0 || resolved.timedOut || resolved.overflowed) return gate([signal?.aborted ? cancelled() : violation("worktree.delivery.head-invalid", `head ${JSON.stringify(head)} does not resolve to a commit: ${resolved.stderr.trim() || resolved.error || "rev-parse failed"}`, "Pass an existing final PR head commit or ref, then rerun.")]);
  const headSha = resolved.stdout.split(/\r?\n/)[0] ?? "";
  const root = realpathSync(top.stdout.replace(/[\r\n]+$/, ""));
  const temp = mkdtempSync(join(tmpdir(), "mstar-delivery-tree-"));
  const checkout = realpathSync(temp).replaceAll("\\", "/") + "/wt";
  let addAttempted = false;
  let addSucceeded = false;
  let preserveCheckout = false;
  let outcome: ValidationResult[] = [];
  let baseline: CheckoutBaseline = { clean: false, detail: "its working tree state was never read before a command ran" };
  try {
    addAttempted = true;
    const added = await git(gitPath, repo, env, ["worktree", "add", "--detach", checkout, headSha], signal);
    if (added.cleanupUnknown) {
      preserveCheckout = true;
      outcome = added.status !== 0 || added.timedOut || added.overflowed
        ? [signal?.aborted ? cancelled() : violation("worktree.delivery.checkout-failed", `cannot check out final head ${headSha.slice(0, 12)}: ${added.stderr.trim() || added.error || "worktree add failed"}`, "Verify the final head can be checked out in a detached worktree, then rerun.")]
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
      outcome = [signal?.aborted ? cancelled() : violation("worktree.delivery.checkout-failed", `cannot check out final head ${headSha.slice(0, 12)}: ${added.stderr.trim() || added.error || "worktree add failed"}`, "Verify the final head can be checked out in a detached worktree, then rerun.")];
      return gate(outcome);
    }
    addSucceeded = true;
    baseline = await captureCheckoutBaseline(gitPath, checkout, env);
    const run = await runProcess(testCommand, [], checkout, timeoutMs, env, signal, true, boundary.spawn, boundary.signal);
    const output = outputTail(run.stdout + run.stderr);
    const commandOutcome = (): ValidationResult[] => {
      const items: ValidationResult[] = [];
      if (run.cancelled) items.push(cancelled());
      if (run.timedOut) items.push(violation("worktree.delivery.timeout", `final head ${headSha.slice(0, 12)} timed out after ${timeoutMs}ms${output === "" ? "" : `; output tail: ${output}`}`, "Raise timeoutMs or narrow the scoped command, then rerun the final-tree check."));
      if (run.overflowed) items.push(violation("worktree.delivery.failed", `final-tree command exceeded the ${MAX_OUTPUT_BYTES}-byte output bound${output === "" ? "" : `; output tail: ${output}`}`, "Make the command quieter or narrow its output, then rerun."));
      if (!run.cancelled && !run.timedOut && !run.overflowed && (run.error !== undefined || run.status !== 0)) {
        const result = run.error ?? (run.status === null ? `was killed by ${run.signal ?? "a signal"}` : `exited ${run.status}`);
        items.push(violation("worktree.delivery.failed", `final head ${headSha.slice(0, 12)} is red: testCommand ${JSON.stringify(testCommand)} ${result}${output === "" ? " with no output" : `; output tail: ${output}`}`, "Fix the final PR tree or its install/build/test command, then rerun; intermediate commits do not block publication."));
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
        registrationDetail = listed.stderr.trim() || listed.error || (listed.timedOut ? "worktree list timed out" : "worktree list failed");
      }
    }
    if (registered && record !== undefined) {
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
        const clearTrouble = await clearCheckoutArtifacts(gitPath, checkout, env);
        if (clearTrouble !== undefined) {
          throw new DeliveryCleanupError(
            `temporary checkout ${checkout} was preserved because its own command left ${blocker.changes.slice(0, 5).join("; ")}, which this check could not clear (${clearTrouble}) (root ${root})`,
            `Clear that output with git -C ${shellQuote(checkout)} restore --source=HEAD --staged --worktree -- :/ and git -C ${shellQuote(checkout)} clean -ffdx, then run git -C ${shellQuote(repo)} worktree remove ${shellQuote(checkout)}. The directory ${shellQuote(checkout)} and ${shellQuote(temp)} were preserved. Then rerun.`,
            retained(),
          );
        }
      }
      const removed = await git(gitPath, repo, env, ["worktree", "remove", checkout], new AbortController().signal);
      const checkoutExists = existsSync(checkout);
      if (removed.status !== 0 || removed.timedOut || removed.overflowed || removed.error !== undefined || checkoutExists) {
        const detail = removed.stderr.trim() || removed.error || (removed.timedOut ? "worktree remove timed out" : "worktree remove failed");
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
