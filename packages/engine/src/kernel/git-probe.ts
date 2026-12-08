import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, realpathSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { CoordinationError, isNonEmptyString } from "./coordination-primitives.js";

const DEFAULT_PROBE_TIMEOUT_MS = 10_000;

/** Timeout for every Git probe (shared knob: `MSTAR_GIT_PROBE_TIMEOUT_MS`). */
export function gitProbeTimeoutMs(): number {
  const raw = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_PROBE_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_PROBE_TIMEOUT_MS;
}

function probeEnv(): NodeJS.ProcessEnv {
  return { ...process.env, LC_ALL: "C", LANG: "C" };
}

function stderrOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "stderr" in error) {
    const stderr = error.stderr;
    if (typeof stderr === "string") return stderr;
    if (stderr instanceof Uint8Array) return Buffer.from(stderr).toString("utf8");
  }
  return "";
}

/** Exit status of a failed child process, when the platform reports one. */
export function exitStatusOf(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = error.status;
    return typeof status === "number" ? status : undefined;
  }
  return undefined;
}

function realpathOrResolve(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return resolve(target);
  }
}

/**
 * Canonical path for a target that may not exist yet: realpath of the nearest
 * existing ancestor plus the remaining segments.
 */
export function realpathNearest(target: string): string {
  let dir = resolve(target);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(dir), ...rest.reverse());
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return resolve(target);
      rest.push(basename(dir));
      dir = parent;
    }
  }
}

/**
 * Parse the first record of `git worktree list --porcelain -z`.
 */
export function parseWorktreeList(out: string): { root: string; branch: string | null } | null {
  const tokens = out.split("\0");
  const first = tokens.findIndex((t) => t.startsWith("worktree "));
  if (first === -1) return null;
  const rawPath = tokens[first]!.slice("worktree ".length);
  if (rawPath.trim() === "") return null;
  let branch: string | null = null;
  let detached = false;
  for (let i = first + 1; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.startsWith("worktree ")) break;
    if (token === "bare") return null;
    if (token === "detached") detached = true;
    else if (token.startsWith("branch ")) {
      const ref = token.slice("branch ".length).trim();
      branch = ref === "" ? null : ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
    }
  }
  if (detached) branch = "";
  return { root: realpathOrResolve(rawPath), branch };
}

/** One `git worktree list --porcelain -z` run, parsed. */
export function worktreeList(startDir: string, opts: GitProbeOptions = {}): { root: string; branch: string | null } | null {
  try {
    const out = execFileSync(opts.gitPath ?? "git", ["-C", startDir, "worktree", "list", "--porcelain", "-z"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: opts.timeoutMs ?? gitProbeTimeoutMs(),
      env: probeEnv(),
    });
    return parseWorktreeList(out);
  } catch {
    return null;
  }
}

/**
 * The main worktree root of the checkout containing `startDir`, or `null` when
 * Git cannot answer.
 */
export function mainWorktreeRoot(startDir: string, opts: GitProbeOptions = {}): string | null {
  return worktreeList(startDir, opts)?.root ?? null;
}

/**
 * The Git-derived main worktree of the repository containing a cwd
 * (`root`: absolute realpath'd checkout root; `branch`: checked-out branch, or `""` when detached).
 */
export type MainWorktreeInfo = {
  root: string;
  branch: string;
};

/**
 * Discover the main worktree of the repository containing `cwd` (default
 * `process.cwd()`). Returns `null` when Git is unavailable, hung, bare,
 * malformed, or inaccessible.
 */
export function readMainWorktree(cwd?: string): MainWorktreeInfo | null {
  const parsed = worktreeList(cwd ?? process.cwd());
  if (parsed === null || parsed.branch === null) return null;
  try {
    realpathSync(parsed.root);
  } catch {
    return null;
  }
  return { root: parsed.root, branch: parsed.branch };
}

/** Options for Git worktree/checkout probes (`gitPath` defaults to `"git"`; `timeoutMs` overrides the shared probe timeout). */
export type GitProbeOptions = {
  gitPath?: string;
  timeoutMs?: number;
};

/** The Git checkout root containing `startDir` (a linked worktree answers itself). */
export function checkoutRoot(startDir: string, opts: GitProbeOptions = {}): string | null {
  return checkoutRootOrFailure(startDir, opts).root;
}

/**
 * Checkout probe with the failure state kept: `root` is the checkout root,
 * `failed` is true when Git could not answer at all.
 */
export function checkoutRootOrFailure(
  startDir: string,
  opts: GitProbeOptions = {},
): { root: string | null; failed: boolean } {
  try {
    const out = execFileSync(opts.gitPath ?? "git", ["-C", startDir, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: opts.timeoutMs ?? gitProbeTimeoutMs(),
      env: probeEnv(),
    }).trim();
    if (out === "") return { root: null, failed: false };
    try {
      return { root: realpathSync(out), failed: false };
    } catch {
      return { root: null, failed: false };
    }
  } catch (error) {
    const notARepository = exitStatusOf(error) === 128 && /not a git repository/i.test(stderrOf(error));
    return { root: null, failed: !notARepository };
  }
}

/**
 * `check-ignore` verdict: `true` (ignored), `false` (not ignored), or `null`
 * when Git cannot answer.
 */
export function gitIgnored(root: string, target: string): boolean | null {
  try {
    execFileSync("git", ["-C", root, "check-ignore", "-q", "--", target], {
      stdio: ["ignore", "ignore", "ignore"],
      timeout: gitProbeTimeoutMs(),
      env: probeEnv(),
    });
    return true;
  } catch (error) {
    return exitStatusOf(error) === 1 ? false : null;
  }
}

const GIT_OUTPUT_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Raw stdout of one bounded, read-only Git command: untrimmed bytes.
 */
export function gitOutput(cwd: string, args: readonly string[], opts: GitProbeOptions = {}): Buffer | undefined {
  try {
    return execFileSync(opts.gitPath ?? "git", ["-C", cwd, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
      timeout: opts.timeoutMs ?? gitProbeTimeoutMs(),
      maxBuffer: GIT_OUTPUT_MAX_BYTES,
      env: probeEnv(),
    });
  } catch (error) {
    if (exitStatusOf(error) !== undefined) return undefined;
    throw new Error(`git ${args.join(" ")} could not run in ${cwd}: ${(error as Error).message}`, { cause: error });
  }
}

function propertyOf(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return Object.entries(value).find(([name]) => name === key)?.[1];
}

function gitUnavailable(cwd: string, args: readonly string[], error: unknown): CoordinationError {
  const code = propertyOf(error, "code");
  const signal = propertyOf(error, "signal");
  const message = propertyOf(error, "message");
  const timedOut = code === "ETIMEDOUT";
  const timeoutMs = gitProbeTimeoutMs();
  const cause = timedOut
    ? `git did not answer within ${timeoutMs}ms${typeof signal === "string" ? ` (${signal})` : ""}`
    : typeof code === "string"
      ? code
      : typeof message === "string"
        ? message
        : String(error);
  return new CoordinationError(
    "coordination.git-unavailable",
    "Git state cannot be read. Inspect workflow registration with mstar status validate. Git availability requires a readable checkout.",
    { path: cwd, command: `git ${args.join(" ")}`, cause },
  );
}

function gitScratchUnavailable(scratch: string, error: unknown): CoordinationError {
  const code = propertyOf(error, "code");
  return new CoordinationError(
    "coordination.git-scratch-unavailable",
    `Git state cannot be read: the delivery diff could not be written to its scratch file ${scratch}` +
      `${typeof code === "string" ? ` (${code})` : ""}. Point TMPDIR at a writable directory, then retry the close.`,
    { path: scratch, cause: typeof code === "string" ? code : String(error) },
  );
}

/** Raw UTF-8 stdout of a read-only Git command with optional stdin; non-zero exits return `undefined`. */
export function gitPipe(cwd: string, args: readonly string[], stdin?: string): string | undefined {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      stdio: [stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      input: stdin,
      encoding: "utf8",
      timeout: gitProbeTimeoutMs(),
      maxBuffer: GIT_OUTPUT_MAX_BYTES,
    });
  } catch (error) {
    if (typeof propertyOf(error, "status") === "number") return undefined;
    throw gitUnavailable(cwd, args, error);
  }
}

/** One read-only `git` read (trimmed stdout); non-zero exit resolves to `undefined`. */
export function gitRead(cwd: string, args: readonly string[]): string | undefined {
  return gitPipe(cwd, args)?.trim();
}

/** True when `sha` resolves to an existing commit in `cwd`. */
export function gitObjectExists(cwd: string, sha: string): boolean {
  return gitRead(cwd, ["cat-file", "-e", `${sha}^{commit}`]) !== undefined;
}

/** `git merge-base --is-ancestor`: the repository's own answer, never a heuristic. */
export function gitIsAncestor(cwd: string, ancestor: string, descendant: string): boolean {
  return gitRead(cwd, ["merge-base", "--is-ancestor", ancestor, descendant]) !== undefined;
}

/**
 * see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — `merge-base
 * --is-ancestor` as a three-state answer: `true`/`false` when Git answered, `undefined` when the
 * history could not be walked, so a gate never reports an unreadable walk as a proven non-ancestor.
 */
export function gitAncestry(cwd: string, ancestor: string, descendant: string): boolean | undefined {
  const result = spawnSync("git", ["-C", cwd, "merge-base", "--is-ancestor", ancestor, descendant], {
    stdio: "ignore",
    timeout: gitProbeTimeoutMs(),
  });
  if (result.status === 0) return true;
  return result.status === 1 ? false : undefined;
}

/**
 * `git patch-id --stable` over one diff range streamed via `TMPDIR`.
 */
export function gitPatchId(cwd: string, from: string, to: string): string | undefined {
  const scratch = join(tmpdir(), `mstar-patchid-${process.pid}-${randomUUID()}`);
  let diffFd: number | undefined;
  try {
    diffFd = openSync(scratch, "w+");
  } catch (error) {
    throw gitScratchUnavailable(scratch, error);
  }
  try {
    const timeoutMs = gitProbeTimeoutMs();
    const diff = spawnSync("git", ["-C", cwd, "diff", "--no-color", "--no-ext-diff", from, to], {
      stdio: ["ignore", diffFd, "pipe"],
      encoding: "utf8",
      timeout: timeoutMs,
    });
    if (diff.error !== undefined) throw gitUnavailable(cwd, ["diff", from, to], diff.error);
    if (diff.status !== 0) return undefined;
    if (fstatSync(diffFd).size === 0) return undefined;
    closeSync(diffFd);
    diffFd = undefined;
    const patchFd = openSync(scratch, "r");
    try {
      const id = spawnSync("git", ["-C", cwd, "patch-id", "--stable"], {
        stdio: [patchFd, "pipe", "pipe"],
        encoding: "utf8",
        timeout: timeoutMs,
      });
      if (id.error !== undefined) throw gitUnavailable(cwd, ["patch-id", "--stable"], id.error);
      const first = id.status === 0 ? id.stdout.trim().split(" ")[0] : undefined;
      return isNonEmptyString(first) ? first : undefined;
    } finally {
      closeSync(patchFd);
    }
  } catch (error) {
    if (error instanceof Error && error.name === "CoordinationError") throw error;
    throw gitUnavailable(cwd, ["diff", from, to], error);
  } finally {
    if (diffFd !== undefined) {
      try {
        closeSync(diffFd);
      } catch {
        // see packages/engine/src/kernel/git-probe.ts — already closed
      }
    }
    try {
      unlinkSync(scratch);
    } catch {
      // see packages/engine/src/kernel/git-probe.ts — best-effort scratch cleanup
    }
  }
}
