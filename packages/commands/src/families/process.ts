import fs, { realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { SddScriptError } from "@mstar-harness/engine/kernel";
import { pickReviewBranchName, preflightChangeset } from "@mstar-harness/engine/review-qc";
import { z } from "zod";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { refusalEnvelope } from "../envelope.js";
import { formatRecoveryArgv } from "../refusal-recovery.js";
import { unexpectedThrowFailure } from "./family-refusal.js";
import type { ReviewCommand } from "./pr-review.js";

const prepareObject = z.object({ pr: z.string().optional(), branch: z.string().optional(), diff: z.boolean().optional(), workingTree: z.boolean().optional(), commit: z.string().optional(), targetPath: z.string().optional() });
/**
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
 * The review worktree-preparation contract published by `review.prepare`;
 * one declaration keeps its fields, help and effects in one place.
 */
export const reviewPrepareDefinition = {
  input: prepareObject,
  options: [
    { key: "pr", flags: "--pr <n>", required: false, help: "Prepare review materials from a pull request number." },
    { key: "branch", flags: "--branch <name>", required: false, help: "Prepare review materials from a branch ref." },
    { key: "diff", flags: "--diff", required: false, help: "Prepare review materials from a diff range." },
    { key: "workingTree", flags: "--working-tree", required: false, help: "Prepare review materials from uncommitted working-tree changes." },
    { key: "commit", flags: "--commit <sha>", required: false, help: "Prepare review materials from a single commit SHA." },
    { key: "targetPath", flags: "--path <dir>", required: false, help: "Optional target directory for the isolated review worktree." },
  ],
  effects: ["read", "write", "process"],
  description: "Create an isolated review worktree: resolve the base, fetch explicit refs, run one admitted input mode, compute its diff basis inside the worktree, and write an identity-bound sidecar and diff snapshot.",
} as const satisfies Readonly<{ input: z.ZodType; options: CommandDefinition["cli"]["options"]; effects: CommandDefinition["effects"]; description: string }>;
/** see packages/commands/src/families/process.ts (setupReviewWorktree) — the inputs preparation consumes, resolved at execution. */
export type ReviewPrepareInput = Readonly<{ pr?: string; branch?: string; diff?: boolean; workingTree?: boolean; commit?: string; targetPath?: string }>;

function ok(id: string, data: unknown): CommandEnvelope { return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data }; }
export function failure(id: string, error: unknown, context?: InvocationContext): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  const details = error !== null && typeof error === "object" && "details" in error
    && error.details !== null && typeof error.details === "object" && !Array.isArray(error.details)
    ? error.details as Record<string, unknown>
    : undefined;
  if (error instanceof SddScriptError && error.exitCode === 2) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message, ...(details === undefined ? {} : { details }) });
  if (error instanceof SddScriptError) return { version: 1, command: id, status: "error", code: `${id}.refused`, exitCode: error.exitCode, message, ...(details === undefined ? {} : { details }) };
  if (error !== null && typeof error === "object" && "exitCode" in error && typeof error.exitCode === "number") {
    return { version: 1, command: id, status: "error", code: "command.child-failed", exitCode: error.exitCode, message, ...(details === undefined ? {} : { details }) };
  }
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
  if (code === undefined && context !== undefined) return unexpectedThrowFailure(id, error, context);
  return refusalEnvelope({
    command: id, status: "refused", code: code ?? `${id}.refused`, exitCode: 1, message, ...(details === undefined ? {} : { details }),
    recovery: code === "prreview.setup.probe-signaled"
      ? `A signal-terminated optional probe leaves the base unknown, so no fallback base is assumed. Verify the base ref and source checkout are reachable and correct the worktree setup inputs. Run mstar review prepare --path <worktree-path> --branch <branch>.`
      : `Verify the base ref and source checkout are reachable and correct the worktree setup inputs. Run mstar review prepare --path <worktree-path> --branch <branch>.`,
  });
}

export function getProcessCommandDefinitions(): readonly CommandDefinition[] { return []; }
type ProcessReply = { exitCode: number | null; signal: string | null; stdout: string; stderr: string };
/** A git child exited non-zero: expected setup blockers map this; uncoded faults still classify internal.
 * see packages/commands/src/families/process.ts (failure)
 */
class GitExitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitExitError";
  }
}
class GitProbeSignalError extends Error {
  readonly code = "prreview.setup.probe-signaled";
  constructor(signal: string) {
    super(`optional git probe terminated by ${signal}`);
    this.name = "GitProbeSignalError";
  }
}
type ReplyOptions = { signalTermination?: "throw" | "empty" };
async function processReply(invocation: InvocationContext, argv: readonly string[], cwd: string, options?: ReplyOptions): Promise<ProcessReply> {
  if (invocation.signal.aborted) throw Object.assign(new Error("process admission cancelled"), { code: "command.cancelled" });
  const result = await invocation.effects.spawn({ argv, cwd, env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), signal: invocation.signal });
  // A killed child is a cancellation only when the invocation itself was aborted;
  // SIGSEGV, SIGKILL and the like are unexpected deaths the classifier owns.
  // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
  if (invocation.signal.aborted) throw Object.assign(new Error("process cancelled"), { code: "command.cancelled" });
  if (result.signal !== null && options?.signalTermination !== "empty") throw new Error(`process terminated by ${result.signal}`);
  return result;
}
async function git(invocation: InvocationContext, args: readonly string[], cwd: string): Promise<string> {
  const result = await processReply(invocation, ["git", ...args], cwd);
  if (result.exitCode !== 0) throw new GitExitError(result.stderr.trim() || `git ${args.join(" ")} exited ${result.exitCode}`);
  return result.stdout.trim();
}
async function gitProbe(invocation: InvocationContext, args: readonly string[], cwd: string): Promise<string> {
  // A signal-terminated optional probe leaves the fact unknown; it must not
  // become an empty answer that a caller turns into a fallback ref.
  // see packages/commands/src/families/process.ts (processReply)
  const result = await processReply(invocation, ["git", ...args], cwd, { signalTermination: "empty" });
  if (result.signal !== null) throw new GitProbeSignalError(result.signal);
  return result.exitCode === 0 ? result.stdout.trim() : "";
}
function gitCommand(args: readonly string[]): string {
  return formatRecoveryArgv(["git", ...args]);
}
type WorktreeRegistration = { path: string; head: string; branch: string; locked: boolean };
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
/** see packages/commands/src/families/process.ts (processReply) - a cancelled invocation keeps its own code on every
 * path, so the rollback rethrows it instead of republishing the cancellation as a retention refusal. */
function isCancellation(invocation: InvocationContext, error: unknown): boolean {
  const code = error !== null && typeof error === "object" && "code" in error ? error.code : undefined;
  return invocation.signal.aborted || code === "command.cancelled";
}
/**
 * The identity a review checkout must still hold: the head and branch this
 * setup created, where a detached setup claims only the empty branch its
 * registration reports. `undefined` means the registration still sits there;
 * otherwise the two identities, as the refusal reads them.
 * see packages/commands/src/families/process.ts (rollbackReviewCheckout)
 */
export function rollbackIdentityBlocker(
  created: Readonly<{ head: string; branch: string }>,
  registration: Readonly<{ head: string; branch: string }>,
): Readonly<{ created: string; observed: string }> | undefined {
  // see packages/commands/src/families/process.ts (rollbackReviewCheckout) - a detached setup created no branch, so
  // the only branch identity it may still claim is the empty one a detached registration reports.
  const expectedBranch = created.branch === "" ? "" : `refs/heads/${created.branch}`;
  if (created.head !== "" && registration.head === created.head && registration.branch === expectedBranch) return undefined;
  return {
    created: `${created.head === "" ? "unreadable head" : created.head}${created.branch === "" ? " detached" : ` on ${created.branch}`}`,
    observed: `${registration.head === "" ? "an unreadable head" : registration.head}${registration.branch === "" ? " detached" : ` on ${registration.branch}`}`,
  };
}

// see packages/commands/src/families/process.ts (rollbackReviewCheckout)
function canonicalCheckoutPath(candidate: string): string {
  try { return realpathSync(path.resolve(candidate)).replaceAll("\\", "/"); }
  catch { return path.resolve(candidate).replaceAll("\\", "/"); }
}
// see packages/commands/src/families/process.ts (rollbackReviewCheckout)
function parseWorktreeInventory(stdout: string): WorktreeRegistration[] {
  const entries: WorktreeRegistration[] = [];
  let current: WorktreeRegistration | undefined;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      current = { path: canonicalCheckoutPath(line.slice("worktree ".length)), head: "", branch: "", locked: false };
      entries.push(current);
    } else if (current === undefined) continue;
    else if (line.startsWith("HEAD ")) current.head = line.slice("HEAD ".length).trim();
    else if (line.startsWith("branch ")) current.branch = line.slice("branch ".length).trim();
    else if (line === "locked" || line.startsWith("locked ")) current.locked = true;
  }
  return entries;
}
/**
 * Remove the review checkout only while it is still the one this setup created:
 * registered at this path, at the created head and branch, clean, unlocked, and
 * holding no commit a surviving ref does not. Everything unproven is retained
 * and returned as the residual clause the refusal publishes.
 * see packages/commands/src/families/process.ts (setupReviewWorktree)
 */
type RollbackRetained = Readonly<{ clause: string; shape: string; preserveHead?: string }>;
async function rollbackReviewCheckout(invocation: InvocationContext, repoRoot: string, worktreePath: string, created: { head: string; branch: string }): Promise<RollbackRetained | undefined> {
  const retained = (reason: string, recovery: string, shape: string, preserveHead?: string): RollbackRetained => ({
    clause: `the review worktree ${worktreePath} was retained because ${reason}; ${recovery}`, shape,
    ...(preserveHead === undefined ? {} : { preserveHead }),
  });
  const unreadable = (fact: string, error: unknown): RollbackRetained => retained(`its ${fact} could not be read (${errorText(error)})`, `inspect it with ${gitCommand(["-C", worktreePath, "status", "--porcelain"])} and ${gitCommand(["-C", repoRoot, "worktree", "list", "--porcelain"])}, then remove the checkout with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])} once it is clean and unlocked`, "unknown");
  let inventory: WorktreeRegistration[];
  try {
    inventory = parseWorktreeInventory(await git(invocation, ["worktree", "list", "--porcelain"], repoRoot));
  } catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return retained(`the live worktree inventory could not be read (${errorText(error)})`, `inspect ${gitCommand(["-C", repoRoot, "worktree", "list", "--porcelain"])}, then remove the checkout with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])} once it is clean and unlocked`, "unknown");
  }
  const registration = inventory.find((entry) => entry.path === canonicalCheckoutPath(worktreePath));
  // see packages/commands/src/families/process.ts (rollbackReviewCheckout) - an absent registration gives this helper
  // no ownership, so a repeated rollback stays a no-op; a directory that outlived its registration is named instead
  // of passing as "nothing left behind".
  if (registration === undefined) {
    if (!fs.existsSync(worktreePath)) return undefined;
    return retained(`it is not a registered worktree while its directory still exists`, `inspect it with ${formatRecoveryArgv(["ls", "-a", worktreePath])} and delete it with ${formatRecoveryArgv(["rm", "-rf", worktreePath])} once nothing in it is needed; this setup has no registration to remove`, "unregistered");
  }
  if (registration.locked) return retained("it is locked", `confirm the lock is no longer needed, run ${gitCommand(["-C", repoRoot, "worktree", "unlock", worktreePath])}, then remove it with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "locked");
  const identity = rollbackIdentityBlocker(created, registration);
  if (identity !== undefined) {
    return retained(`it no longer sits at the head and branch this setup created (${identity.created} became ${identity.observed})`, `preserve the work that moved it with ${gitCommand(["-C", worktreePath, "branch", "<name>", registration.head === "" ? "HEAD" : registration.head])}, then remove the checkout with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "moved", registration.head === "" ? undefined : registration.head);
  }
  let status: string;
  try { status = await git(invocation, ["status", "--porcelain"], worktreePath); }
  catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return unreadable("working tree state", error);
  }
  if (status !== "") return retained(`it has uncommitted changes (${status.split(/\r?\n/).slice(0, 5).join("; ")})`, `commit, stash or discard those changes in ${worktreePath}, then remove it with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "dirty");
  let top: string;
  try { top = await git(invocation, ["rev-parse", "--show-toplevel"], worktreePath); }
  catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return unreadable("checkout root", error);
  }
  if (canonicalCheckoutPath(top) !== canonicalCheckoutPath(worktreePath)) return retained(`the directory is not that checkout's root (git reported ${top})`, `inspect ${worktreePath} and remove only your own registration with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "not-root");
  let holders: string;
  try { holders = await git(invocation, ["for-each-ref", "--contains", registration.head, "--format=%(refname)"], repoRoot); }
  catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return unreadable("surviving refs", error);
  }
  if (holders === "") return retained(`it holds commit ${registration.head}, which no surviving ref contains`, `make that commit reachable with ${gitCommand(["-C", worktreePath, "branch", "<name>", registration.head])}, then remove the checkout with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "unproven", registration.head);
  try { await git(invocation, ["worktree", "remove", worktreePath], repoRoot); }
  catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return retained(`git refused the no-force removal (${errorText(error)})`, `fix the reported blocker, then remove it with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}; when only the registration remains after the directory is gone, run ${gitCommand(["-C", repoRoot, "worktree", "prune"])}`, "unknown");
  }
  return undefined;
}
/**
 * The failure a review setup publishes after its rollback: the original fault
 * plus every resource the helper could not prove safe to delete, each named
 * with the exact step that removes it.
 * see packages/commands/src/families/process.ts (setupReviewWorktree)
 */
async function reviewSetupRollback(invocation: InvocationContext, error: unknown, created: { repoRoot: string; worktreePath: string; createdWorktree: boolean; createdHead: string; branch: string; branchPreExisting: boolean; resume?: Readonly<Record<string, string>> }): Promise<unknown> {
  if (!created.createdWorktree) return error;
  const residual: string[] = [];
  const shapes: string[] = [];
  let preserveHead: string | undefined;
  const rollbackCancelled = (cancellation: unknown): unknown => {
    residual.push(`nothing was removed because the invocation was cancelled before the checkout's state could be proven; inspect ${gitCommand(["-C", created.repoRoot, "worktree", "list", "--porcelain"])} and rerun the setup when it is no longer being cancelled`);
    return Object.assign(new Error(`${errorText(error)} ${residual.join("; ")}`), { code: "command.cancelled", cause: cancellation });
  };
  try {
    const checkout = await rollbackReviewCheckout(invocation, created.repoRoot, created.worktreePath, { head: created.createdHead, branch: created.branch });
    if (checkout !== undefined) {
      residual.push(checkout.clause);
      shapes.push(checkout.shape);
      if (checkout.preserveHead !== undefined) preserveHead = checkout.preserveHead;
    }
    // see packages/commands/src/families/process.ts (reviewSetupRollback) - a review branch this setup created is
    // never deleted here: it is the only local ref holding the fetched head, so the operator decides after reading it.
    if (created.branch !== "" && !created.branchPreExisting) {
      try {
        if (await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `refs/heads/${created.branch}`], created.repoRoot) !== "") {
          residual.push(`the review branch ${created.branch} this setup created was kept because it holds the fetched head; delete it with ${gitCommand(["-C", created.repoRoot, "branch", "-D", created.branch])} once that head is reviewed or merged`);
          shapes.push("branch-kept");
        }
      } catch (probeError) {
        if (isCancellation(invocation, probeError)) return rollbackCancelled(probeError);
        residual.push(`the review branch ${created.branch} this setup created could not be verified (${errorText(probeError)}); inspect it with ${gitCommand(["-C", created.repoRoot, "branch", "--list", created.branch])}`);
      }
    }
  } catch (rollbackError) {
    if (!isCancellation(invocation, rollbackError)) throw rollbackError;
    return rollbackCancelled(rollbackError);
  }
  if (residual.length === 0) return error;
  return Object.assign(new Error(`${errorText(error)} ${residual.join("; ")}`), {
    code: "prreview.setup.rollback-incomplete",
    cause: error,
    details: {
      repo_root: created.repoRoot, worktree_path: created.worktreePath,
      ...(created.resume ?? {}),
      shapes: shapes.length === 0 ? ["locked"] : shapes,
      ...(preserveHead === undefined ? {} : { preserve_head: preserveHead }),
    },
  });
}
async function setupReviewWorktree(input: ReviewPrepareInput, invocation: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  const refused = (code: string, message: string, details?: Record<string, unknown>): CommandEnvelope<never> =>
    refusalEnvelope({
      command: command.id,
      status: "refused",
      code,
      exitCode: 1,
      message,
      recovery: code === "prreview.setup.not-a-repository"
        ? `Run mstar review prepare --path <worktree-path> --branch <branch> from inside a Git checkout, then retry.`
        : code === "prreview.setup.fetch-failed"
          ? `Verify network access and Git credentials for origin, then retry. Run mstar review prepare --path <worktree-path> --branch <branch> from inside the source checkout.`
          : code === "prreview.setup.worktree-add-failed"
            ? `Choose a free --path outside existing worktrees, or remove and prune the stale worktree entry. Run mstar review prepare --path <worktree-path> --branch <branch> to retry.`
            : code === "prreview.setup.probe-signaled"
              ? `A signal-terminated optional probe leaves the base unknown, so no fallback base is assumed. Verify the base ref and source checkout are reachable and correct the worktree setup inputs. Run mstar review prepare --path <worktree-path> --branch <branch>.`
              : code === "prreview.preflight.refs-unresolved" || code === "prreview.preflight.changeset-empty"
                ? `Verify the base ref and source checkout are reachable and correct the worktree setup inputs. Run mstar review prepare --path <worktree-path> --branch <branch>.`
                : `Correct the reported worktree setup input, then rerun mstar review prepare --path <worktree-path> --branch <branch>.`,
      details: details ?? {},
      failure: { category: "input", retryable: true },
    });
  const modes = [input.pr !== undefined, input.branch !== undefined, input.diff === true, input.workingTree === true, input.commit !== undefined].filter(Boolean).length;
  if (modes !== 1) throw new SddScriptError(`usage: ${command.cli.replace(/^mstar /, "")} requires exactly one of --pr, --branch, --diff, --working-tree, or --commit`, 2);
  let repoRoot: string;
  try {
    repoRoot = await git(invocation, ["rev-parse", "--show-toplevel"], invocation.cwd);
  } catch (error) {
    if (!(error instanceof GitExitError)) throw error;
    return refused(
      "prreview.setup.not-a-repository",
      `not a Git worktree: ${error.message}`,
      { cwd: invocation.cwd },
    );
  }
  const mode = input.pr !== undefined ? "pr" : input.branch !== undefined ? "branch" : input.diff ? "diff" : input.workingTree ? "working-tree" : "commit";
  if (mode === "pr" && !/^\d+$/.test(input.pr!)) throw new SddScriptError(`usage: --pr requires a positive integer PR number, got ${JSON.stringify(input.pr)}`, 2);
  if (mode === "diff" || mode === "working-tree") {
    if (mode === "working-tree") {
      const status = await git(invocation, ["status", "--porcelain"], repoRoot);
      const gate = preflightChangeset(mode, { refsResolve: true, changesetEmpty: status === "" });
      if (!gate.ok) {
        const first = gate.violations[0];
        return refused(
          first?.code ?? "prreview.preflight.changeset-empty",
          gate.violations.map(({ message }) => message).join("; "),
          { mode },
        );
      }
    }
    return { ...ok(command.id, { reviewBranch: null, worktreePath: repoRoot, base: null, mergeBase: null, diffCmd: mode === "diff" ? "(provided changeset)" : "git diff + git diff --cached + ls-files --others", diffFile: null }), next: [["mstar", "review", "budget"]] };
  }
  let baseRef = "";
  let headSpec = input.commit ?? input.branch ?? "";
  let prNumber = 0;
  if (mode === "pr") {
    prNumber = Number(input.pr);
    const gh = await processReply(invocation, ["gh", "pr", "view", String(prNumber), "--json", "baseRefName", "--jq", ".baseRefName"], repoRoot);
    if (gh.exitCode !== 0) throw new Error(gh.stderr.trim() || `gh pr view exited ${gh.exitCode}`);
    baseRef = gh.stdout.trim();
    if (baseRef === "") throw new Error(`gh pr view returned an empty base ref for PR ${prNumber}`);
    headSpec = `pull/${prNumber}/head`;
  } else if (mode === "branch") {
    baseRef = (await gitProbe(invocation, ["symbolic-ref", "refs/remotes/origin/HEAD"], repoRoot)).replace("refs/remotes/origin/", "");
    if (!baseRef) {
      const remoteHeads = await gitProbe(invocation, ["ls-remote", "--symref", "origin", "HEAD"], repoRoot);
      baseRef = /ref: refs\/heads\/(\S+)\s+HEAD/.exec(remoteHeads)?.[1] ?? "";
    }
    if (!baseRef && await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", "origin/main"], repoRoot)) baseRef = "main";
    if (!baseRef) return refused(
      "prreview.preflight.refs-unresolved",
      "cannot resolve origin default branch",
      { mode, headSpec },
    );
  } else {
    if (!await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `${headSpec}^{commit}`], repoRoot)) return refused(
      "prreview.preflight.refs-unresolved",
      `commit does not resolve: ${headSpec}`,
      { mode, headSpec },
    );
    const defaultBranch = (await gitProbe(invocation, ["symbolic-ref", "refs/remotes/origin/HEAD"], repoRoot)).replace("refs/remotes/origin/", "");
    baseRef = defaultBranch && await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `origin/${defaultBranch}`], repoRoot) ? `origin/${defaultBranch}` : `${headSpec}^`;
  }
  const existing = new Set((await git(invocation, ["for-each-ref", "--format=%(refname:short)", "refs/heads"], repoRoot)).split(/\r?\n/).filter(Boolean));
  const seed = mode === "pr" ? prNumber : Math.abs([...headSpec].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 1_000_003, 7)) || 1;
  const reviewBranch = pickReviewBranchName(existing, seed, new Date().toISOString().slice(0, 10).replace(/-/g, ""));
  const repoReal = realpathSync(repoRoot);
  const defaultRoot = path.join(path.dirname(repoReal), `${path.basename(repoReal)}.worktrees`);
  // see skills/mstar-audit/references/pr-review-operations.md (Worktree isolation) — the default destination is free in BOTH senses: no directory exists there, and no registered worktree holds it. A detached branch-mode checkout occupies its path without a local branch ref, so refs alone would re-select it.
  const preferred = path.join(defaultRoot, `review-${reviewBranch}${mode === "pr" ? "" : `-${headSpec.slice(0, 8)}`}`);
  let destination = input.targetPath ?? preferred;
  if (input.targetPath === undefined) {
    // see skills/mstar-audit/references/pr-review-operations.md (Worktree isolation) — the
    // probe reads once, and only for the automatic destination: an explicit
    // --path is the caller's choice, not a collision to avoid.
    const occupiedWorktrees = new Set((await git(invocation, ["worktree", "list", "--porcelain"], repoRoot))
      .split(/\r?\n/).filter((line) => line.startsWith("worktree ")).map((line) => path.resolve(line.slice("worktree ".length))));
    fs.mkdirSync(defaultRoot, { recursive: true });
    for (let suffix = 2; fs.existsSync(destination) || occupiedWorktrees.has(path.resolve(destination)); suffix += 1) destination = `${preferred}-${suffix}`;
  }
  // see packages/cli/src/mcp/stdio.ts (createContextResolver) — `cwd` is the
  // admitted workspace, which the MCP resolver sets from the declared root. A
  // one-argument resolve would anchor a relative --path to the server process.
  const worktreePath = path.resolve(invocation.cwd, destination);
  const origin = await gitProbe(invocation, ["remote", "get-url", "origin"], repoRoot);
  let fetched = true;
  let fetchError: string | undefined;
  if (origin) {
    try {
      const base = baseRef.replace(/^origin\//, "");
      await git(invocation, ["fetch", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`], repoRoot);
      if (mode === "pr") await git(invocation, ["fetch", "origin", `+${headSpec}:${reviewBranch}`], repoRoot);
      else if (mode === "branch") await git(invocation, ["fetch", "origin", `+refs/heads/${headSpec}:refs/remotes/origin/${headSpec}`], repoRoot);
    } catch (error) {
      if (!(error instanceof GitExitError)) throw error;
      fetched = false;
      fetchError = error.message;
    }
  }
  const recordedBase = mode === "commit" ? baseRef : `origin/${baseRef.replace(/^origin\//, "")}`;
  const headRef = mode === "pr" ? reviewBranch : mode === "branch" ? `origin/${headSpec}` : headSpec;
  const baseResolved = mode === "commit" && baseRef === `${headSpec}^` || Boolean(await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `${recordedBase}^{commit}`], repoRoot));
  const resolved = Boolean(await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `${headRef}^{commit}`], repoRoot)) && baseResolved && (mode !== "branch" || origin !== "");
  const diffCheck = await processReply(invocation, ["git", "diff", "--quiet", mode === "commit" ? `${headSpec}^...${headSpec}` : `${recordedBase}...${headRef}`], repoRoot);
  const changesetEmpty = diffCheck.exitCode === 0;
  const admission = preflightChangeset(mode, { refsResolve: resolved && fetched, changesetEmpty });
  if (!admission.ok) {
    if (fetchError !== undefined) {
      return refused(
        "prreview.setup.fetch-failed",
        `cannot fetch the review refs from origin: ${fetchError}`,
        { mode, headSpec, recordedBase, fetchError },
      );
    }
    const first = admission.violations[0];
    return refused(
      first?.code ?? "prreview.preflight.refs-unresolved",
      admission.violations.map(({ message }) => message).join("; "),
      { mode, headSpec, recordedBase, ...(fetchError === undefined ? {} : { fetchError }) },
    );
  }
  let createdWorktree = false;
  let createdHead = "";
  try {
  try {
    if (mode === "pr") await git(invocation, ["worktree", "add", worktreePath, reviewBranch], repoRoot);
    else if (mode === "branch") await git(invocation, ["worktree", "add", "--detach", worktreePath, headRef], repoRoot);
    else await git(invocation, ["worktree", "add", "--detach", worktreePath, headSpec], repoRoot);
  } catch (error) {
    if (!(error instanceof GitExitError)) throw error;
    return refused(
      "prreview.setup.worktree-add-failed",
      `cannot create review worktree at ${worktreePath}: ${error.message}`,
      { mode, worktreePath },
    );
  }
  createdWorktree = true;
  createdHead = await gitProbe(invocation, ["rev-parse", "HEAD"], worktreePath);
  const mergeBase = await gitProbe(invocation, ["merge-base", recordedBase, headRef], worktreePath);
  const range = `${recordedBase}...${headRef}`;
  const diffCmd = mode === "commit" ? `git show ${headSpec}` : `git diff ${range}`;
  const parts = mode === "commit"
    ? [`# Review package: ${recordedBase} (single commit)\n\n## Commits\n`, await git(invocation, ["log", "--oneline", "-1", headSpec], worktreePath), "\n\n## Files changed\n", await git(invocation, ["show", "--stat", headSpec], worktreePath), "\n\n## Diff\n", await git(invocation, ["show", "-U10", headSpec], worktreePath)]
    : [`# Review package: ${recordedBase}..${headRef}\n\n## Commits\n`, await git(invocation, ["log", "--oneline", `${recordedBase}..${headRef}`], worktreePath), "\n\n## Files changed\n", await git(invocation, ["diff", "--stat", range], worktreePath), "\n\n## Diff\n", await git(invocation, ["diff", "-U10", range], worktreePath)];
  const diffText = parts.join("");
  const diffFile = path.join(path.dirname(worktreePath), `.${path.basename(worktreePath)}.prreview.diff`);
  const sidecarFile = path.join(path.dirname(worktreePath), `.${path.basename(worktreePath)}.prreview.json`);
  let diffFd: number | undefined;
  let sidecarFd: number | undefined;
  let snapshotStat: { dev: number; ino: number } | undefined;
  try {
    sidecarFd = fs.openSync(sidecarFile, "wx+");
    const sidecar = { reviewBranch: mode === "pr" ? reviewBranch : "", worktreePath, base: recordedBase, mergeBase, diffCmd, reportSaved: false, createdAt: new Date().toISOString(), repoRoot, diffFile, diffFileSha256: createHash("sha256").update(diffText).digest("hex") };
    fs.writeSync(sidecarFd, JSON.stringify(sidecar, null, 2));
    diffFd = fs.openSync(diffFile, "wx");
    fs.writeFileSync(diffFd, diffText);
    const stat = fs.fstatSync(diffFd);
    snapshotStat = { dev: stat.dev, ino: stat.ino };
    fs.ftruncateSync(sidecarFd, 0);
    fs.writeSync(sidecarFd, JSON.stringify({ ...sidecar, diffFileDev: stat.dev, diffFileIno: String(stat.ino), diffFileMtimeMs: stat.mtimeMs }, null, 2), 0);
    fs.closeSync(diffFd);
    diffFd = undefined;
    fs.closeSync(sidecarFd);
    sidecarFd = undefined;
    return { ...ok(command.id, { reviewBranch: mode === "pr" ? reviewBranch : null, worktreePath, base: recordedBase, mergeBase: mergeBase || null, diffCmd, diffFile }), next: [["mstar", "review", "budget"]] };
  } catch (error) {
    if (diffFd !== undefined) {
      const openStat = fs.fstatSync(diffFd);
      fs.closeSync(diffFd);
      try { const pathStat = fs.lstatSync(diffFile); if (pathStat.dev === openStat.dev && pathStat.ino === openStat.ino) fs.unlinkSync(diffFile); } catch {}
    } else if (snapshotStat !== undefined) {
      try { const pathStat = fs.lstatSync(diffFile); if (pathStat.dev === snapshotStat.dev && pathStat.ino === snapshotStat.ino) fs.unlinkSync(diffFile); } catch {}
    }
    if (sidecarFd !== undefined) {
      const openStat = fs.fstatSync(sidecarFd);
      fs.closeSync(sidecarFd);
      try { const pathStat = fs.lstatSync(sidecarFile); if (pathStat.dev === openStat.dev && pathStat.ino === openStat.ino) fs.unlinkSync(sidecarFile); } catch {}
    }
    throw error;
  }
  } catch (error) {
    throw await reviewSetupRollback(invocation, error, {
      repoRoot, worktreePath, createdWorktree, createdHead,
      branch: mode === "pr" ? reviewBranch : "", branchPreExisting: existing.has(reviewBranch),
      resume: mode === "pr" ? { pr: String(input.pr) } : mode === "branch" ? { branch: String(input.branch) } : { commit: String(input.commit) },
    });
  }
}

/**
 * see packages/commands/src/families/review.impl.ts (executeRun)
 * Prepare review materials under a caller-supplied command identity; a composed
 * call refuses with the same codes as the standalone entry.
 */
export async function prepareReviewMaterials(input: ReviewPrepareInput, invocation: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  try {
    return await setupReviewWorktree(input, invocation, command);
  } catch (error) {
    return failure(command.id, error, invocation);
  }
}
