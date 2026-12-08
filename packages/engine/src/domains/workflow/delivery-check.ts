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

type TemporaryCheckoutRecord = { head: string; locked: boolean };
function normalizeCheckoutPath(candidate: string): string {
  try { return realpathSync(candidate).replaceAll("\\", "/"); }
  catch { return candidate.replaceAll("\\", "/"); }
}
// see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker)
function temporaryCheckoutRecord(stdout: string, checkout: string): TemporaryCheckoutRecord | undefined {
  const target = normalizeCheckoutPath(checkout);
  let current: { path: string; head: string; locked: boolean } | undefined;
  const matched = (): TemporaryCheckoutRecord | undefined => current !== undefined && current.path === target
    ? { head: current.head, locked: current.locked }
    : undefined;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      const found = matched();
      if (found !== undefined) return found;
      current = { path: normalizeCheckoutPath(line.slice("worktree ".length)), head: "", locked: false };
    } else if (current === undefined) continue;
    else if (line.startsWith("HEAD ")) current.head = line.slice("HEAD ".length).trim();
    else if (line === "locked" || line.startsWith("locked ")) current.locked = true;
  }
  return matched();
}

/**
 * Why the temporary checkout must stay, or `undefined` when this check can
 * prove it is still the detached checkout it created: same registration, path,
 * root, head, clean and unlocked, with no commit no surviving ref holds.
 * see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheckWithPlatform)
 */
async function checkoutRetentionBlocker(gitPath: string, repo: string, env: NodeJS.ProcessEnv, checkout: string, temp: string, headSha: string, record: TemporaryCheckoutRecord): Promise<{ reason: string; recovery: string; leftover: string } | undefined> {
  const signal = new AbortController().signal;
  const probe = (args: readonly string[]): Promise<RunResult> => runProcess(gitPath, ["-C", checkout, ...args], checkout, gitProbeTimeoutMs(), env, signal);
  const trouble = (run: RunResult): string | undefined => run.status !== 0 || run.timedOut || run.overflowed || run.error !== undefined
    ? run.stderr.trim() || run.error || (run.timedOut ? "timed out" : `exited ${run.status}`)
    : undefined;
  const removeStep = `run git -C ${shellQuote(repo)} worktree remove ${shellQuote(checkout)}`;
  const bothLeft = `The directory ${shellQuote(checkout)} and ${shellQuote(temp)} were preserved.`;
  if (record.locked) {
    return { reason: "it is locked", recovery: `Confirm the lock is no longer needed, run git -C ${shellQuote(repo)} worktree unlock ${shellQuote(checkout)}, then ${removeStep}.`, leftover: bothLeft };
  }
  if (!existsSync(checkout)) {
    return { reason: "its directory is gone while Git still registers it", recovery: `Run git -C ${shellQuote(repo)} worktree prune to drop the stale registration; no checkout directory was deleted by this check.`, leftover: `${shellQuote(temp)} was preserved.` };
  }
  const top = await probe(["rev-parse", "--show-toplevel"]);
  const topTrouble = trouble(top);
  if (topTrouble !== undefined) {
    return { reason: `its checkout root could not be read (${topTrouble})`, recovery: `Inspect ${shellQuote(checkout)}, then ${removeStep} once it is still the checkout this check created.`, leftover: bothLeft };
  }
  if (normalizeCheckoutPath(top.stdout.trim()) !== normalizeCheckoutPath(checkout)) {
    return { reason: `the directory is not that checkout's root (git reported ${top.stdout.trim()})`, recovery: `Inspect ${shellQuote(checkout)} and remove only the registration you own, then ${removeStep}.`, leftover: bothLeft };
  }
  const head = await probe(["rev-parse", "HEAD"]);
  const headTrouble = trouble(head);
  if (headTrouble !== undefined) {
    return { reason: `its head could not be read (${headTrouble})`, recovery: `Run git -C ${shellQuote(checkout)} rev-parse HEAD, then ${removeStep}.`, leftover: bothLeft };
  }
  const currentHead = head.stdout.trim();
  if (currentHead !== headSha) {
    const survivors = await git(gitPath, repo, env, ["for-each-ref", "--contains", currentHead, "--format=%(refname)"], signal);
    const survivor = survivors.status === 0 && !survivors.timedOut && !survivors.overflowed && survivors.error === undefined
      ? survivors.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0]
      : undefined;
    return survivor === undefined
      ? {
        reason: `its head moved from ${headSha.slice(0, 12)} to ${currentHead.slice(0, 12)}, and no surviving ref contains commit ${currentHead}`,
        recovery: `Keep that commit with git -C ${shellQuote(checkout)} branch <name> ${currentHead} or another copy, then ${removeStep}.`,
        leftover: bothLeft,
      }
      : {
        reason: `its head moved from ${headSha.slice(0, 12)} to ${currentHead.slice(0, 12)}, which ${survivor} also contains`,
        recovery: `Inspect git -C ${shellQuote(checkout)} log, then ${removeStep}.`,
        leftover: bothLeft,
      };
  }
  const status = await probe(["status", "--porcelain"]);
  const statusTrouble = trouble(status);
  if (statusTrouble !== undefined) {
    return { reason: `its working tree state could not be read (${statusTrouble})`, recovery: `Run git -C ${shellQuote(checkout)} status --porcelain, then ${removeStep} once it is clean.`, leftover: bothLeft };
  }
  const changes = status.stdout.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean);
  if (changes.length > 0) {
    return {
      reason: `it has uncommitted changes (${changes.slice(0, 5).join("; ")})`,
      recovery: `Inspect git -C ${shellQuote(checkout)} status --porcelain, keep or discard those changes, then ${removeStep}; add --force only after you decide the changes are disposable.`,
      leftover: bothLeft,
    };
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
  let preserveCheckout = false;
  let outcome: ValidationResult[] = [];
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
      const blocker = await checkoutRetentionBlocker(gitPath, repo, env, checkout, temp, headSha, record);
      if (blocker !== undefined) {
        const retainedOutcome = signal?.aborted && !outcome.some((item) => item.code === "worktree.delivery.cancelled")
          ? [...outcome, cancelled()]
          : outcome;
        throw new DeliveryCleanupError(
          `temporary checkout ${checkout} was preserved because ${blocker.reason} (root ${root})`,
          `${blocker.recovery} ${blocker.leftover} Then rerun.`,
          retainedOutcome,
        );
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
        const cleanupOutcome = signal?.aborted && !outcome.some((item) => item.code === "worktree.delivery.cancelled")
          ? [...outcome, cancelled()]
          : outcome;
        throw new DeliveryCleanupError(
          `${state} under ${root}; remove did not complete: ${detail}`,
          `Run git -C ${shellQuote(repo)} worktree remove --force ${shellQuote(checkout)}; if the directory is already gone or locked, run git -C ${shellQuote(repo)} worktree unlock ${shellQuote(checkout)} followed by git -C ${shellQuote(repo)} worktree prune. ${preserved} Then rerun.`,
          cleanupOutcome,
        );
      }
    }
    rmSync(temp, { recursive: true, force: true });
    if (signal?.aborted) {
      if (addAttempted && !registrationKnown) {
        throw new DeliveryCleanupUnknownCancelled(
          `The final-tree check was cancelled and temporary checkout ${checkout} under ${root} may still be registered because the registration probe failed${registrationDetail === "" ? "" : `: ${registrationDetail}`}.`,
          `Inspect git -C ${shellQuote(repo)} worktree list --porcelain. If ${shellQuote(checkout)} is registered, remove it with git -C ${shellQuote(repo)} worktree remove --force ${shellQuote(checkout)}; otherwise run git -C ${shellQuote(repo)} worktree prune. Delete ${shellQuote(temp)} if it remains, then rerun.`,
          outcome,
        );
      }
      throw new DeliveryCleanupCancelled(outcome);
    }
    if (addAttempted && !registrationKnown) {
      throw new DeliveryCleanupError(
        `cannot determine whether temporary checkout ${checkout} under ${root} is still registered${registrationDetail === "" ? "" : `: ${registrationDetail}`}`,
        `Inspect git -C ${shellQuote(repo)} worktree list --porcelain. If ${shellQuote(checkout)} is registered, remove it with git -C ${shellQuote(repo)} worktree remove --force ${shellQuote(checkout)}; otherwise run git -C ${shellQuote(repo)} worktree prune. Delete ${shellQuote(temp)} if it remains, then rerun.`,
        outcome,
      );
    }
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
