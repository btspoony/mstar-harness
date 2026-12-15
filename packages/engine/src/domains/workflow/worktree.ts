/**
 * Engine worktree module — main-worktree discovery and residency, L1/L2
 * pre-dispatch checklists, main/delivery/feature checkout identity, branch
 * alignment and QC/QA field alignment.
 * see skills/mstar-branch-worktree/SKILL.md
 */
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import type { GateResult, ValidationResult, Severity } from "../../kernel/core.js";
import type { ActiveLifecycleBranch } from "./lifecycle-branches.js";
import { checkoutRoot, gitProbeTimeoutMs, readMainWorktree, type MainWorktreeInfo } from "../../kernel/git-probe.js";
import { resolveHarnessDir } from "../../kernel/path.js";
import { deliveryBranchOf, validateIntegrationMergeLease, type WorkflowBranchAnchors, type WorkflowLifecycleType } from "../../kernel/contracts.js";

// see skills/mstar-branch-worktree/SKILL.md - Git probe timeout — bounded so a hung git (dead NFS mount, pathological
// repo, stray hook) cannot block `mstar worktree verify` or engine callers
// indefinitely. Owned by `git-probe.ts` (default 10s;
// `MSTAR_GIT_PROBE_TIMEOUT_MS` or a per-call `timeoutMs` overrides it).
export { gitProbeTimeoutMs, readMainWorktree, type MainWorktreeInfo };

/** One L2 parallel implement track (mstar-branch-worktree L2 table). */
export type WorktreeTrack = {
  /** see skills/mstar-branch-worktree/SKILL.md - Absolute worktree checkout path for the track. */
  worktreePath: string;
  /** see skills/mstar-branch-worktree/SKILL.md - PM-approved Working branch checked out in that worktree. */
  workingBranch: string;
};

// see packages/engine/src/kernel/git-probe.ts — readMainWorktree and MainWorktreeInfo re-exported above

/**
 * Primary-residency equality primitive: the main worktree must be on the
 * branch RECORDED at lifecycle start (`expectedBranch` — callers transport
 * the recorded main-branch value, never the branch observed at check time as
 * its own expected value). Detached main
 * (`branch: ""`) and any mismatch are `worktree.main.residency-switched`
 * (high). Never switch main to satisfy this check.
 */
export function assertMainWorktreeResidency(main: MainWorktreeInfo, expectedBranch: string): GateResult {
  const violations: ValidationResult[] = [];
  if (main.branch === "") {
    violations.push(
      violation(
        "high",
        "worktree.main.residency-switched",
        `main worktree "${main.root}" is detached (no branch checked out) \u2014 residency cannot match the recorded expectation ${JSON.stringify(expectedBranch)}`,
        `Inspect \`git -C ${shellQuote(main.root)} status --short\`; after resolving local changes, run \`git -C ${shellQuote(main.root)} checkout ${shellQuote(expectedBranch)}\` to restore the recorded main branch.`,
      ),
    );
  } else if (main.branch !== expectedBranch) {
    violations.push(
      violation(
        "high",
        "worktree.main.residency-switched",
        `main worktree "${main.root}" is on branch "${main.branch}", expected the recorded branch "${expectedBranch}" \u2014 residency is checked against the value recorded at lifecycle start, never re-pointed at the observed branch`,
        `Inspect \`git -C ${shellQuote(main.root)} status --short\`; after resolving local changes, run \`git -C ${shellQuote(main.root)} checkout ${shellQuote(expectedBranch)}\` to restore the recorded main branch.`,
      ),
    );
  }
  return gate(violations);
}

/** see skills/mstar-branch-worktree/SKILL.md - a tracked-changes refusal names at most this many paths, then summarizes the rest. */
const TRACKED_CHANGE_LIMIT = 20;

/**
 * True when `root` is a checkout that carries the fixed harness root, decided
 * by the same `{HARNESS_DIR}` resolver every other reader uses (`<root>/.mstar`)
 * rather than a hand-rolled name check. `localProbe` + a `root` boundary keep
 * the question about that checkout alone (no main-worktree substitution, no
 * upward walk past it); `MSTAR_HARNESS_DIR`, a `.mstarc` `harness_dir` and the
 * retired `.agents/` / `.plans/` / `plans/` candidates select nothing, so a
 * repository that declares nothing resolves no harness from them.
 */
export function hasHarnessRoot(root: string): boolean {
  return resolveHarnessDir(root, { localProbe: true, workspaceRoot: root }) !== null;
}

/**
 * Control root tracked-change gate: a writable dispatch (and the same check as a
 * standalone verb) refuses while the Git MAIN worktree — the checkout that
 * carries the process SSOT — has any committable change, because tracked corpus
 * writes (ADR, knowledge, specs) belong to the checkout that carries the target
 * branch. The verdict is Git state alone: an empty `git status --porcelain`
 * means clean, and ignored paths never appear there, so `.mstar/**` cannot fail
 * it. `input.status` / `opts.statusOf` precompute the probe (tests, host
 * hooks); an unprovable control root or a failed probe fails closed with
 * `worktree.main.unresolved` rather than passing.
 */
export function assertControlClean(
  input: { controlRoot: MainWorktreeInfo | null; status?: string },
  opts: BranchProbeOptions = {},
): GateResult {
  const violations: ValidationResult[] = [];
  const main = input.controlRoot;
  if (main === null) {
    violations.push(
      violation(
        "high",
        "worktree.main.unresolved",
        "control root identity cannot be proved (Git main-worktree discovery failed or is unavailable) \u2014 the tracked-change check refuses instead of passing",
        "Run `git worktree list --porcelain` from an accessible checkout of this repository, then rerun this check.",
      ),
    );
    return gate(violations);
  }
  const probe = input.status === undefined ? probeStatus(main.root, opts, true) : { status: input.status };
  if ("error" in probe) {
    violations.push(
      violation(
        "high",
        "worktree.main.unresolved",
        `cannot inspect the control root "${main.root}" for tracked changes: ${probe.error}`,
        `Inspect \`git -C ${shellQuote(main.root)} rev-parse --show-toplevel\` and \`git -C ${shellQuote(main.root)} status --porcelain\`, restore access to the control checkout, then rerun this check.`,
      ),
    );
    return gate(violations);
  }
  // see skills/mstar-branch-worktree/SKILL.md - a porcelain line is two status columns, a space, then the path — the path is
  // what an operator moves; the columns are not.
  const paths = probe.status
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => (line.length > 3 ? line.slice(3) : line.trim()));
  if (paths.length === 0) return gate(violations);
  const listed = paths.slice(0, TRACKED_CHANGE_LIMIT).join(", ");
  const more = paths.length > TRACKED_CHANGE_LIMIT ? ` \u2026and ${paths.length - TRACKED_CHANGE_LIMIT} more` : "";
  violations.push(
    violation(
      "high",
      "worktree.main.tracked-changes",
      `control root "${main.root}" carries ${paths.length} committable change(s): ${listed}${more}`,
      "Move these edits to the checkout that carries the target branch (the delivery or feature worktree) and commit there \u2014 the control root carries only gitignored process state. Then rerun this check.",
    ),
  );
  return gate(violations);
}

/**
 * L1 pre-dispatch checklist input — the three-domain topology: the
 * Git-derived main worktree (process-SSOT holder), the governing snapshot's
 * dedicated detached delivery checkout, and the plan's feature worktree
 * (`plans[].metadata.worktree_path` / `metadata.working_branch`). Callers carry the actual snapshot type and
 * resolve the recorded residency expectation + active lifecycle branches
 * from the governing snapshots.
 */
export type L1PreDispatchInput = {
  /** see skills/mstar-branch-worktree/SKILL.md - Governing snapshot lifecycle type — `plan` standalone or `iteration`. */
  workflowType: WorkflowLifecycleType;
  deliveryWorktreePath: string;
  deliveryHeadRef?: string;
  /** see skills/mstar-branch-worktree/SKILL.md - Git-derived main worktree (`readMainWorktree`); `null` = unresolved — a failure, never a skipped row. */
  mainWorktree: MainWorktreeInfo | null;
  /** see skills/mstar-branch-worktree/SKILL.md - Recorded main-worktree branch (plan header) or the explicit `branch.base` fallback — never the branch observed at check time. */
  expectedMainBranch: string;
  /** see skills/mstar-branch-worktree/SKILL.md - Active lifecycle owner claims; the expected main branch is sanctioned residency. */
  lifecycleBranches: readonly ActiveLifecycleBranch[];
  /** see skills/mstar-branch-worktree/SKILL.md - `plans[].metadata.worktree_path` — the plan's feature worktree. */
  rowWorktreePath: string;
  /** see skills/mstar-branch-worktree/SKILL.md - `plans[].metadata.working_branch` — the plan's Working branch. */
  rowWorkingBranch: string;
  /** see skills/mstar-branch-worktree/SKILL.md - Workflow id for a direct coordinator `plan prepare` recovery instruction. */
  workflowId?: string;
  /** see skills/mstar-branch-worktree/SKILL.md - Plan id (`status.json.plans[].id` / `{SDD_DIR}` segment) — message context. */
  planId: string;
};

/** L2 pre-dispatch checklist input — the plan's parallel writable tracks. */
export type L2PreDispatchInput = {
  tracks: readonly WorktreeTrack[];
};

/** Git branch probe options — keep checks pure by precomputing probe inputs. */
export type BranchProbeOptions = {
  /** see skills/mstar-branch-worktree/SKILL.md - git executable to invoke (default `git`). */
  gitPath?: string;
  /** see skills/mstar-branch-worktree/SKILL.md
   * Precomputed branch lookup keyed by absolute worktree path; return
   * `undefined` to fall back to a real `git -C <path> branch --show-current`
   * probe. Lets callers (tests, host hooks) inject probe inputs without a
   * subprocess.
   */
  branchOf?: (worktreePath: string) => string | undefined;
  /** see skills/mstar-branch-worktree/SKILL.md - Precomputed output of `git status --porcelain`; undefined uses git. */
  statusOf?: (worktreePath: string) => string | undefined;
  commitOf?: (worktreePath: string, ref: string) => string | undefined;
  /** see skills/mstar-branch-worktree/SKILL.md
   * Git probe timeout in ms (default 10s; `MSTAR_GIT_PROBE_TIMEOUT_MS` env
   * overrides; per-call value wins). On timeout the probe fails closed into
   * `branch-probe-failed` — never hangs, never guesses a branch.
   */
  timeoutMs?: number;
};

export type WorkflowEntryPreDispatchInput = {
  workflowId: string;
  workflowType: WorkflowLifecycleType;
  branch: WorkflowBranchAnchors;
  expectedMainBranch?: string;
  deliveryWorktreePath?: string;
  deliveryHeadRef?: string;
  mainWorktree: MainWorktreeInfo | null;
  lifecycleBranches: readonly ActiveLifecycleBranch[];
  integrationLease?: unknown;
};

export type WorkflowEntryPreDispatchResult = GateResult & {
  lease: { claimed: boolean; lease?: unknown };
  scope: "engine-enforced workflow-entry facts only";
};

/** see skills/mstar-branch-worktree/SKILL.md
 * why: `explicitUntracked` asks Git for untracked files regardless of the checkout's
 * own `status.showUntrackedFiles` setting: a repository configured `no` would
 * otherwise report a clean tree that still holds committable new files. Opt-in
 * so the other callers keep their configured view.
 */
function probeStatus(worktreePath: string, opts: BranchProbeOptions, explicitUntracked = false): { status: string } | { error: string } {
  const precomputed = opts.statusOf?.(worktreePath);
  if (precomputed !== undefined) return { status: precomputed };
  const timeout = opts.timeoutMs ?? gitProbeTimeoutMs();
  const args = ["-C", worktreePath, "status", "--porcelain", ...(explicitUntracked ? ["--untracked-files=normal"] : [])];
  try {
    return { status: execFileSync(opts.gitPath ?? "git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout }) };
  } catch (error) {
    return { error: (error as { message?: string }).message ?? "git status probe failed" };
  }
}

type CommitProbe = { commit: string } | { error: string };

type GitProbeFailure = { message?: string; stderr?: string | Buffer; killed?: boolean; signal?: string };

function probeCommit(worktreePath: string, ref: string, opts: BranchProbeOptions): CommitProbe {
  const precomputed = opts.commitOf?.(worktreePath, ref);
  if (precomputed !== undefined) return { commit: precomputed };
  const timeout = opts.timeoutMs ?? gitProbeTimeoutMs();
  try {
    const stdout = execFileSync(opts.gitPath ?? "git", ["-C", worktreePath, "rev-parse", "--verify", `${ref}^{commit}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout,
    });
    const commit = stdout.trim();
    return commit === "" ? { error: `ref "${ref}" resolved to nothing` } : { commit };
  } catch (error) {
    const e = error as GitProbeFailure;
    if (e.killed === true || e.signal !== undefined) return { error: `git probe timed out after ${timeout}ms (killed by ${e.signal ?? "SIGTERM"})` };
    return { error: (e.stderr !== undefined ? e.stderr.toString().trim() : "") || e.message || "git probe failed" };
  }
}

type DeliveryHeadProbe = { ok: true } | { ok: false; kind: "unverified" | "mismatch"; detail: string };

function probeDeliveryHead(worktreePath: string, headRef: string, opts: BranchProbeOptions): DeliveryHeadProbe {
  const recorded = probeCommit(worktreePath, headRef, opts);
  if ("error" in recorded) return { ok: false, kind: "unverified", detail: `cannot resolve the recorded delivery head ref "${headRef}": ${recorded.error}` };
  const head = probeCommit(worktreePath, "HEAD", opts);
  if ("error" in head) return { ok: false, kind: "unverified", detail: `cannot probe HEAD: ${head.error}` };
  if (head.commit !== recorded.commit) {
    return { ok: false, kind: "mismatch", detail: `checkout HEAD ${head.commit} is not the recorded delivery head ref "${headRef}" (${recorded.commit})` };
  }
  return { ok: true };
}

function sameCheckout(aPath: string, bPath: string, opts: BranchProbeOptions): boolean | null {
  const a = probeCheckout(aPath, opts);
  const b = probeCheckout(bPath, opts);
  if ("error" in a || "error" in b) return null;
  return a.gitDir === b.gitDir;
}

const deliveryAnchorFlags: Readonly<Record<string, string | null>> = {
  base: "--branch-base",
  work: "--branch-work",
  target: "--branch-target",
};

/** see skills/mstar-branch-worktree/SKILL.md - The one recovery for a missing branch anchor: repair it, or replace the lifecycle when no repair exists. */
function anchorRecovery(workflowId: string, key: string): string {
  const flag = deliveryAnchorFlags[key];
  return flag === null || flag === undefined
    ? `The anchor is recorded only at registration, so no running-workflow repair admits it. Close it with mstar workflow resume --workflow ${workflowId} --status failed --reason "<blocker>", then register a replacement with the correct branch anchors; rerun mstar worktree verify --workflow <new-id> --entry.`
    : `Record the missing branch.${key} with mstar workflow delivery-anchors --workflow <workflow-id> --reason <text> ${flag} <branch> --reason "<why branch.${key} is absent>", then rerun mstar worktree verify --workflow ${workflowId} --entry.`;
}

/** Engine-enforced workflow-entry subset; this does not clear the full pre-dispatch checklist. */
export function workflowEntryPreDispatchCheck(input: WorkflowEntryPreDispatchInput, opts: BranchProbeOptions = {}): WorkflowEntryPreDispatchResult {
  const violations: ValidationResult[] = [];
  const { base = "", target = "" } = input.branch;
  const iteration = input.workflowType === "iteration";
  // see skills/mstar-branch-worktree/SKILL.md - The delivery branch resolves through the one rule that knows both spellings
  // (`work` is current, `source` the pre-rename key), so a standalone plan is
  // judged by the same value however it was registered.
  const anchors = iteration
    ? [["base", base], ["target", target]] as const
    : [["work", deliveryBranchOf(input.branch) ?? ""], ["target", target]] as const;
  for (const [key, value] of anchors) {
    if (value.trim() === "") {
      violations.push(violation("high", `worktree.entry.branch-${key}-missing`, `workflow "${input.workflowId}" has no registered branch.${key}`, anchorRecovery(input.workflowId, key)));
    }
  }
  const expected = input.expectedMainBranch?.trim() ?? "";
  if (input.mainWorktree === null) {
    violations.push(violation("high", "worktree.main.unresolved", `main worktree identity cannot be proved for workflow "${input.workflowId}"`, "Run git worktree list --porcelain from an accessible repository checkout, then rerun mstar worktree verify --workflow <id> --entry."));
  } else {
    if (expected === "") violations.push(violation("high", "worktree.main.expected-branch-missing", `workflow "${input.workflowId}" has no recorded main branch expectation`, "Declare `main_worktree_branch: <branch>` in every registered plan header, then rerun mstar worktree verify --workflow <id> --entry."));
    else violations.push(...assertMainWorktreeResidency(input.mainWorktree, expected).violations);
    const owner = input.lifecycleBranches.find((entry) => entry.branch === input.mainWorktree!.branch && entry.branch !== expected);
    if (owner) {
      const recovery = owner.workflowId === null
        ? `Run mstar status validate to identify the active lifecycle owner of branch "${owner.branch}", then coordinate its supported close process before switching branches.`
        : `Coordinate with workflow ${owner.workflowId}'s coordinator; if its lifecycle is ready to close, run mstar workflow close --workflow ${owner.workflowId} --reason <reason>, verify ownership is released with mstar status validate, then restore the recorded branch using git -C ${shellQuote(input.mainWorktree.root)} checkout ${shellQuote(expected)}.`;
      violations.push(violation("high", "worktree.main.residency-switched", `main worktree branch "${owner.branch}" is owned by workflow ${owner.workflowId ?? "unknown"}`, recovery));
    }
  }
  const deliveryPath = input.deliveryWorktreePath?.trim() ?? "";
  if (iteration) {
    const recordedHeadRef = input.deliveryHeadRef?.trim() ?? "";
    const headArgument = recordedHeadRef === "" ? "<delivery-start-commit>" : `"${recordedHeadRef}"`;
    const headStateNote = recordedHeadRef === ""
      ? "<delivery-start-commit> is the pinned delivery.base_sha when the workflow has one, otherwise the commit the registered branch.base resolves to."
      : "If that recorded delivery line ref does not resolve here, restore or fetch it first.";
    if (deliveryPath === "") {
      violations.push(violation("high", "worktree.entry.delivery-path-missing", `iteration "${input.workflowId}" has no recorded delivery_worktree_path`, `Create a fresh detached checkout at the recorded commit with \`git worktree add --detach <fresh-path> ${headArgument}\` (never over an existing path), then register it through \`mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.workflowId)} --path <fresh-path>\`. ${headStateNote} A delivery checkout must be clean before entry and use; this check verifies that.`));
    } else if (!existsSync(deliveryPath)) {
      violations.push(violation("high", "worktree.entry.delivery-missing", `delivery worktree "${deliveryPath}" does not exist`, `Recreate the recorded checkout at the same commit with \`git worktree add --detach ${shellQuote(deliveryPath)} ${headArgument}\` if that path is free, otherwise detach an existing clean checkout there (\`git -C ${shellQuote(deliveryPath)} checkout --detach ${headArgument}\`); ${headStateNote} then register or verify it with \`mstar worktree register --workflow <workflow-id> --path <path> --purpose <purpose> --reason <text>.workflowId)} --path ${shellQuote(deliveryPath)}\`.`));
    } else {
      const probe = probeBranch(deliveryPath, opts);
      if ("error" in probe) violations.push(violation("high", "worktree.entry.delivery-branch-probe-failed", `cannot probe the delivery worktree: ${probe.error}`, `Inspect \`git -C ${shellQuote(deliveryPath)} rev-parse --show-toplevel\` and \`git -C ${shellQuote(deliveryPath)} branch --show-current\`; restore the accessible recorded checkout before rerunning mstar worktree verify --workflow ${shellQuote(input.workflowId)} --entry.`));
      else if (probe.branch !== "") violations.push(violation("high", "worktree.entry.delivery-branch-attached", `delivery worktree is on "${probe.branch}" \u2014 a delivery worktree is never branch-attached`, `Detach that clean checkout at the recorded commit (\`git -C ${shellQuote(deliveryPath)} checkout --detach ${headArgument}\`) or replace it with a fresh checkout at a new path; never add a worktree over the existing path. ${headStateNote} The delivery head ref advances through completion, not anchor repair.`));
      else {
        const headRef = input.deliveryHeadRef?.trim() ?? "";
        if (headRef !== "") {
          const head = probeDeliveryHead(deliveryPath, headRef, opts);
          if (!head.ok) {
            violations.push(head.kind === "mismatch"
              ? violation("high", "worktree.entry.delivery-head-mismatch", `delivery worktree is detached, but ${head.detail}`, `Check out the recorded head (\`git -C ${shellQuote(deliveryPath)} checkout --detach ${shellQuote(headRef)}\`); the delivery head ref advances through completion, not anchor repair.`)
              : violation("high", "worktree.entry.delivery-head-unverified", `cannot verify the delivery checkout against its recorded head ref: ${head.detail}`, `Run \`git -C ${shellQuote(deliveryPath)} rev-parse --verify ${shellQuote(headRef)}^{commit}\` and \`git -C ${shellQuote(deliveryPath)} rev-parse --verify HEAD\`; restore the recorded layer ref before rerunning mstar worktree verify --workflow ${shellQuote(input.workflowId)} --entry.`));
          }
        }
      }
      const status = probeStatus(deliveryPath, opts, true);
      if ("error" in status) violations.push(violation("high", "worktree.entry.delivery-status-probe-failed", `cannot inspect delivery worktree status: ${status.error}`, `Inspect \`git -C ${shellQuote(deliveryPath)} rev-parse --show-toplevel\`, then run \`git -C ${shellQuote(deliveryPath)} status --short\` once the checkout is accessible.`));
      else if (status.status.trim() !== "") violations.push(violation("high", "worktree.entry.delivery-dirty", "delivery worktree has uncommitted changes", `Inspect \`git -C ${shellQuote(deliveryPath)} status --short\`; commit intended changes or explicitly restore only changes you own, then rerun mstar worktree verify --workflow ${shellQuote(input.workflowId)} --entry. Do not use git clean or reset as automatic cleanup.`));
      if (input.mainWorktree !== null) {
        const same = sameCheckout(input.mainWorktree.root, deliveryPath, opts);
        if (same === true) violations.push(violation("critical", "worktree.entry.delivery-equals-main", `delivery worktree "${deliveryPath}" is the main worktree "${input.mainWorktree.root}" \u2014 the delivery checkout is the sole merge cwd and must be dedicated`, `Create a dedicated detached checkout (\`git worktree add --detach ${shellQuote(deliveryPath)}\`) and record it as delivery_worktree_path.`));
        else if (same === null) violations.push(violation("high", "worktree.entry.delivery-identity-probe-failed", `cannot establish that the delivery worktree "${deliveryPath}" is a Git checkout distinct from main`, `Verify both paths with \`git -C <path> rev-parse --git-dir\`, then create the delivery worktree with \`git worktree add --detach ${shellQuote(deliveryPath)}\`.`));
      }
    }
  }
  const lease = input.integrationLease == null ? { claimed: false } : { claimed: true, lease: input.integrationLease };
  if (lease.claimed) {
    const result = validateIntegrationMergeLease(lease.lease);
    violations.push(...result.violations);
  }
  return { ok: violations.length === 0, violations, lease, scope: "engine-enforced workflow-entry facts only" };
}

/**
 * QC/QA alignment fields — `plan_id` + `Review range`/`Diff basis` must be
 * byte-identical across the QC tri + QA assignments (逐字相同).
 */
export type QcAlignmentAssignment = {
  planId: string;
  reviewRange: string;
  diffBasis: string;
};

/** `singleReviewSnapshot` input — alignment fields plus a precomputed review HEAD. */
export type QcSnapshotAssignment = QcAlignmentAssignment & {
  /** see skills/mstar-branch-worktree/SKILL.md - Precomputed review HEAD (full SHA preferred) for that assignment. */
  head?: string;
};

type BranchProbe = { branch: string } | { error: string };

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

function gate(violations: ValidationResult[]): GateResult {
  return { ok: violations.length === 0, violations };
}

/** see skills/mstar-branch-worktree/SKILL.md
 * Probe the checked-out branch of a worktree via
 * `git -C <path> branch --show-current` (parallel-writable-pre-dispatch
 * checklist step 4). `opts.branchOf` precomputes the answer and skips the
 * subprocess entirely (purity); the probe fails closed — a non-repo path or
 * a detached HEAD (empty stdout) is an error, never a branch match.
 */
function probeBranch(worktreePath: string, opts: BranchProbeOptions): BranchProbe {
  const precomputed = opts.branchOf?.(worktreePath);
  if (precomputed !== undefined) return { branch: precomputed };
  const timeout = opts.timeoutMs ?? gitProbeTimeoutMs();
  try {
    const stdout = execFileSync(opts.gitPath ?? "git", ["-C", worktreePath, "branch", "--show-current"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout,
    });
    const branch = stdout.trim();
    return { branch };
  } catch (err) {
    const e = err as { message?: string; stderr?: string | Buffer; status?: number; killed?: boolean; signal?: string };
    // see skills/mstar-branch-worktree/SKILL.md - execFileSync throws with killed=true + SIGTERM when the timeout fires —
        // fail closed with an explicit timeout error.
    if (e.killed === true || e.signal !== undefined) {
      return { error: `git probe timed out after ${timeout}ms (killed by ${e.signal ?? "SIGTERM"})` };
    }
    const detail = (e.stderr !== undefined ? e.stderr.toString().trim() : "") || e.message || "git probe failed";
    return { error: detail };
  }
}

/** see skills/mstar-branch-worktree/SKILL.md
 * Probe the per-worktree git dir of a checkout via
 * `git -C <path> rev-parse --git-dir` — bounded exactly like `probeBranch`
 * (same timeout policy, same fail-closed shape). The resolved + realpath'd
 * git dir is the checkout's identity: a linked worktree from
 * `git worktree add` has its own git dir under the common dir, while a
 * plain subdirectory or a symlink alias of a checkout resolves to that
 * checkout's git dir. A non-repo path, a hung git, or an unresolvable git
 * dir is an error — never an identity.
 */
type CheckoutProbe = { gitDir: string } | { error: string };

function probeCheckout(worktreePath: string, opts: BranchProbeOptions): CheckoutProbe {
  const timeout = opts.timeoutMs ?? gitProbeTimeoutMs();
  try {
    const stdout = execFileSync(opts.gitPath ?? "git", ["-C", worktreePath, "rev-parse", "--git-dir"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout,
    });
    const raw = stdout.trim();
    if (raw === "") return { error: `no git dir reported at "${worktreePath}"` };
    // see skills/mstar-branch-worktree/SKILL.md - git prints the git dir relative to the probed cwd (`.git` at the
    // checkout top, `../.git` from a subdirectory) or absolute (linked
    // worktrees); resolve against the probed path, then realpath so a
    // symlink alias of a checkout compares equal to the checkout itself.
    const abs = isAbsolute(raw) ? raw : join(worktreePath, raw);
    return { gitDir: realpathSync(abs) };
  } catch (err) {
    const e = err as { message?: string; stderr?: string | Buffer; status?: number; killed?: boolean; signal?: string };
    if (e.killed === true || e.signal !== undefined) {
      return { error: `git probe timed out after ${timeout}ms (killed by ${e.signal ?? "SIGTERM"})` };
    }
    const detail = (e.stderr !== undefined ? e.stderr.toString().trim() : "") || e.message || "git probe failed";
    return { error: detail };
  }
}

/**
 * True when `candidatePath` is a Git checkout DISTINCT from `controlPath` —
 * the canonical per-worktree git dirs differ. A linked worktree from
 * `git worktree add` (nested inside the control checkout or a sibling) has
 * its own git dir and is distinct; the same checkout, a plain subdirectory
 * of it, or a symlink alias of it resolves to the same git dir and is NOT
 * distinct. Everything unprovable — a non-repo path or a probe failure —
 * is NOT distinct: fail closed, never guess an identity.
 */
export function isDistinctCheckout(controlPath: string, candidatePath: string, opts: BranchProbeOptions = {}): boolean {
  const control = probeCheckout(controlPath, opts);
  const candidate = probeCheckout(candidatePath, opts);
  if ("error" in control || "error" in candidate) return false;
  return control.gitDir !== candidate.gitDir;
}

/**
 * Probe the repository top-level (worktree root) of a checkout via
 * `git -C <path> rev-parse --show-toplevel` — bounded exactly like
 * `probeBranch` / `probeCheckout`, fail-closed (null on any failure). The
 * canonical top-level is the checkout root regardless of where inside it
 * the probed path sits — a `.mstarc`-declared nested harness dir like
 * `<control>/state/.mstar` included — so callers never infer the checkout
 * root from `dirname(harness)` (a layout assumption that only holds when
 * the harness sits directly under the checkout).
 */
export function probeCheckoutRoot(path: string, opts: BranchProbeOptions = {}): string | null {
  return checkoutRoot(path, { gitPath: opts.gitPath, timeoutMs: opts.timeoutMs });
}

/**
 * L1 cross-plan pre-dispatch checklist (mstar-branch-worktree L1 table +
 * iteration spec worktree-write-model § "Locked interfaces (P1 engine)"):
 * main residency against the recorded expectation + non-ownership of any
 * active lifecycle branch, delivery presence/alignment (iterations
 * require a recorded detached delivery checkout at `delivery.head_ref`; a
 * standalone plan without one checks main vs feature only), pairwise
 * main/delivery/feature Git-checkout identity, and the existing
 * feature/lease checks. Null main discovery is a failure
 * (`worktree.main.unresolved`), never a skipped row.
 */
export function l1PreDispatchCheck(input: L1PreDispatchInput, opts: BranchProbeOptions = {}): GateResult {
  const violations: ValidationResult[] = [];
  // see skills/mstar-branch-worktree/SKILL.md - Invocation-local identity memo: each checkout is probed once across all pairs.
  const checkoutCache = new Map<string, CheckoutProbe>();
  const checkout = (path: string): CheckoutProbe => {
    const key = resolve(path);
    if (!checkoutCache.has(key)) checkoutCache.set(key, probeCheckout(path, opts));
    return checkoutCache.get(key)!;
  };
  const {
    workflowType,
    deliveryWorktreePath,
    deliveryHeadRef,
    mainWorktree,
    expectedMainBranch,
    lifecycleBranches,
    rowWorktreePath,
    rowWorkingBranch,
    planId,
  } = input;

  // see skills/mstar-branch-worktree/SKILL.md - Main residency row — never skipped. Null discovery is itself a failure.
  if (mainWorktree === null) {
    violations.push(
      violation(
        "high",
        "worktree.main.unresolved",
        `main worktree identity cannot be proved for plan "${planId}" (git worktree discovery failed or unavailable) \u2014 L1 refuses instead of skipping the residency row`,
        "run from inside the repository (or pass a resolvable cwd) so the main worktree can be discovered",
      ),
    );
  } else {
    if (expectedMainBranch.trim() === "") {
      violations.push(
        violation(
          "high",
          "worktree.main.expected-branch-missing",
          `plan "${planId}" has no recorded \`main_worktree_branch\` plan-header declaration, no L1-only \`--main-branch\` override, and no explicit \`branch.base\` fallback \u2014 the expectation is never the branch observed at check time`,
          `Declare \`main_worktree_branch: <branch>\` in the plan header, pass the L1-only \`mstar worktree verify <plan-id> --workflow <workflow-id> --main-branch <branch>\` override, or provide explicit \`branch.base\` for SDD/dsh callers`,
        ),
      );
    } else {
      violations.push(...assertMainWorktreeResidency(mainWorktree, expectedMainBranch).violations);
    }
    const owner = lifecycleBranches.find((entry) => entry.branch === mainWorktree.branch && entry.branch !== expectedMainBranch);
    if (mainWorktree.branch !== "" && owner) {
      const ownerLabel = owner.workflowId === null ? "an active lifecycle with no recorded workflow id" : `workflow ${owner.workflowId}`;
      const ownerRecovery =
        owner.workflowId === null
          ? "wait for the owning lifecycle to finish and close through its documented lifecycle verbs"
          : `wait for workflow ${owner.workflowId} to finish and close through its documented lifecycle verbs`;
      violations.push(
        violation(
          "high",
          "worktree.main.residency-switched",
          `main worktree "${mainWorktree.root}" is on branch "${mainWorktree.branch}", owned by ${ownerLabel}${owner.planId ? ` plan ${owner.planId}` : ""}`,
          `${ownerRecovery}, or have its coordinator correct the row via mstar plan prepare`,
        ),
      );
    }
  }

  const deliveryRequired = workflowType === "iteration" || deliveryWorktreePath.trim() !== "";
  if (deliveryRequired && deliveryWorktreePath.trim() === "") {
    violations.push(
      violation(
        "high",
        "worktree.l1.delivery-path-missing",
        `delivery_worktree_path is required (workflow type "${workflowType}") for plan "${planId}" \u2014 got an empty path`,
        "record snapshot delivery_worktree_path (the dedicated detached delivery checkout), or pass an empty path for a standalone plan without one",
      ),
    );
  }

  if (rowWorktreePath.trim() === "") {
    violations.push(
      violation(
        "high",
        "worktree.l1.feature-scope-missing",
        `metadata.worktree_path is empty for plan "${planId}" \u2014 no registered feature worktree to dispatch against`,
        `Run \`mstar plan prepare --workflow ${input.workflowId ?? "<workflow-id>"} --plan ${planId} --worktree-path <absolute-feature-worktree> --working-branch ${rowWorkingBranch.trim() === "" ? "<feature-branch>" : JSON.stringify(rowWorkingBranch)}\` to record the missing worktree path`,
      ),
    );
  }
  if (rowWorkingBranch.trim() === "") {
    violations.push(
      violation(
        "high",
        "worktree.l1.feature-branch-missing",
        `metadata.working_branch is empty for plan "${planId}"`,
        `Run \`mstar plan prepare --workflow ${input.workflowId ?? "<workflow-id>"} --plan ${planId} --worktree-path ${rowWorktreePath.trim() === "" ? "<absolute-feature-worktree>" : JSON.stringify(rowWorktreePath)} --working-branch <feature-branch>\` to record the missing feature branch`,
      ),
    );
  }

  if (deliveryRequired && deliveryWorktreePath.trim() !== "") {
    if (!existsSync(deliveryWorktreePath)) {
      violations.push(
        violation(
          "high",
          "worktree.l1.delivery-missing",
          `delivery worktree "${deliveryWorktreePath}" does not exist for plan "${planId}" \u2014 the delivery checkout must exist before dispatch`,
          `create it before dispatch: git worktree add --detach ${shellQuote(deliveryWorktreePath)}`,
        ),
      );
    } else {
      const probe = probeBranch(deliveryWorktreePath, opts);
      if ("error" in probe) {
        violations.push(
          violation(
            "high",
            "worktree.branch-probe-failed",
            `cannot probe branch at the delivery worktree "${deliveryWorktreePath}" for plan "${planId}": ${probe.error}`,
            "verify the path is a git worktree checkout detached at the delivery head ref",
          ),
        );
      } else if (probe.branch !== "") {
        violations.push(
          violation(
            "high",
            "worktree.branch-attached",
            `delivery worktree "${deliveryWorktreePath}" sits on branch "${probe.branch}" (plan "${planId}") \u2014 a delivery worktree is never branch-attached`,
            `recreate it detached: git worktree add --detach ${shellQuote(deliveryWorktreePath)}`,
          ),
        );
      } else if ((deliveryHeadRef ?? "").trim() !== "") {
        const headRef = (deliveryHeadRef ?? "").trim();
        const head = probeDeliveryHead(deliveryWorktreePath, headRef, opts);
        if (!head.ok) {
          violations.push(head.kind === "mismatch"
            ? violation("high", "worktree.l1.delivery-head-mismatch", `${head.detail} (plan "${planId}")`, `check out the recorded head: git -C ${shellQuote(deliveryWorktreePath)} checkout --detach ${shellQuote(headRef)}`)
            : violation("high", "worktree.l1.delivery-head-unverified", `cannot verify the delivery checkout against its recorded head ref for plan "${planId}": ${head.detail}`, `resolve both refs in the delivery worktree (git -C ${shellQuote(deliveryWorktreePath)} rev-parse --verify ${shellQuote(headRef)}^{commit}; git -C ${shellQuote(deliveryWorktreePath)} rev-parse --verify HEAD), then restore the recorded layer ref before dispatch`));
        }
      }
    }
  }

  /** see skills/mstar-branch-worktree/SKILL.md
   * Pairwise Git-checkout identity: normalized path equality is the same
   * checkout (no probe); otherwise both paths must exist and their
   * canonical per-worktree git dirs must differ. A probe failure is
   * `worktree.l1.checkout-probe-failed` (fail closed, never an identity).
   */
  const identityViolation = (
    aPath: string,
    bPath: string,
    code: string,
    describe: string,
    fix: string,
  ): ValidationResult | null => {
    if (resolve(aPath) === resolve(bPath)) {
      return violation(
        "critical",
        code,
        `${describe} \u2014 the same checkout (normalized path equality) is not isolation`,
        fix,
      );
    }
    if (!existsSync(aPath) || !existsSync(bPath)) return null; // see skills/mstar-branch-worktree/SKILL.md - absence is reported by its own check
    const a = checkout(aPath);
    const b = checkout(bPath);
    if ("error" in a) {
      return violation(
        "high",
        "worktree.l1.checkout-probe-failed",
        `cannot establish the Git-checkout identity of "${aPath}" for plan "${planId}": ${a.error}`,
        "verify the path is a git checkout",
      );
    }
    if ("error" in b) {
      return violation(
        "high",
        "worktree.l1.checkout-probe-failed",
        `cannot establish the Git-checkout identity of "${bPath}" for plan "${planId}": ${b.error}`,
        "verify the path is a git checkout",
      );
    }
    if (a.gitDir === b.gitDir) {
      return violation(
        "critical",
        code,
        `${describe} \u2014 a plain subdirectory or symlink alias of the other checkout is not isolation (canonical per-worktree git dirs match)`,
        fix,
      );
    }
    return null;
  };

  // see skills/mstar-branch-worktree/SKILL.md - Feature worktree vs MAIN worktree.
  if (mainWorktree !== null && rowWorktreePath.trim() !== "") {
    const v = identityViolation(
      mainWorktree.root,
      rowWorktreePath,
      "worktree.l1.feature-equals-main",
      `row metadata worktree "${rowWorktreePath}" is the same Git checkout as the main worktree "${mainWorktree.root}" (plan "${planId}")`,
      "use a distinct feature worktree for the plan (git worktree add <path> <branch>)",
    );
    if (v !== null) violations.push(v);
  }
  if (mainWorktree !== null && deliveryRequired && deliveryWorktreePath.trim() !== "") {
    const v = identityViolation(
      mainWorktree.root,
      deliveryWorktreePath,
      "worktree.l1.delivery-equals-main",
      `delivery worktree "${deliveryWorktreePath}" is the same Git checkout as the main worktree "${mainWorktree.root}" (plan "${planId}") \u2014 the delivery checkout is the sole merge cwd and must be dedicated`,
      "use a dedicated detached delivery checkout (git worktree add --detach <path>) and record it as delivery_worktree_path",
    );
    if (v !== null) violations.push(v);
  }
  if (deliveryRequired && deliveryWorktreePath.trim() !== "" && rowWorktreePath.trim() !== "") {
    const v = identityViolation(
      deliveryWorktreePath,
      rowWorktreePath,
      "worktree.l1.feature-equals-delivery",
      `row metadata worktree "${rowWorktreePath}" is the same Git checkout as the delivery worktree "${deliveryWorktreePath}" (plan "${planId}") \u2014 the feature worktree must be distinct from both main and delivery`,
      "use a distinct feature worktree for the plan (git worktree add <path> <working-branch>)",
    );
    if (v !== null) violations.push(v);
  }

  if (rowWorktreePath.trim() !== "" && !existsSync(rowWorktreePath)) {
    violations.push(
      violation(
        "high",
        "worktree.l1.feature-missing",
        `feature worktree directory "${rowWorktreePath}" does not exist for plan "${planId}"`,
        `create it before dispatch: git worktree add ${shellQuote(rowWorktreePath)} <working-branch>`,
      ),
    );
  } else if (rowWorktreePath.trim() !== "" && rowWorkingBranch.trim() !== "") {
    const probe = probeBranch(rowWorktreePath, opts);
    if ("error" in probe) {
      violations.push(
        violation(
          "high",
          "worktree.l1.branch-probe-failed",
          `cannot probe branch at "${rowWorktreePath}" for plan "${planId}": ${probe.error}`,
          "verify the path is a git worktree checkout on the recorded working branch (not detached)",
        ),
      );
    } else if (probe.branch !== rowWorkingBranch) {
      violations.push(
        violation(
          "high",
          "worktree.l1.branch-mismatch",
          `feature worktree "${rowWorktreePath}" is on branch "${probe.branch}", expected metadata.working_branch "${rowWorkingBranch}" (plan "${planId}")`,
          `checkout ${shellQuote(rowWorkingBranch)} in the feature worktree`,
        ),
      );
    }
  }

  return gate(violations);
}

/**
 * L2 within-plan pre-dispatch checklist (parallel-writable-pre-dispatch.md):
 * every parallel writable track's `worktreePath` must be absolute and
 * distinct (one Worktree per track — N parallel invokes ≠ isolation), the
 * worktree dir must exist, and `git -C <path> branch --show-current` must
 * match its Working branch — before the first concurrent writable dispatch.
 * Fewer than one track is itself a violation (the checklist needs something
 * to verify).
 */
export function l2PreDispatchCheck(input: L2PreDispatchInput, opts: BranchProbeOptions = {}): GateResult {
  const violations: ValidationResult[] = [];
  const tracks = input.tracks ?? [];
  const seenPaths = new Set<string>();

  if (tracks.length < 1) {
    violations.push(
      violation(
        "high",
        "worktree.l2.no-tracks",
        "no parallel writable tracks \u2014 the L2 pre-dispatch checklist requires at least one track with an absolute worktreePath and Working branch",
        "pass each track's absolute Worktree path and PM-approved Working branch",
      ),
    );
  }

  tracks.forEach((track, index) => {
    if (track.worktreePath.trim() === "" || track.workingBranch.trim() === "") {
      violations.push(
        violation(
          "high",
          "worktree.l2.track-invalid",
          `track ${index + 1} is missing worktreePath and/or workingBranch`,
          "fill both fields for every track",
        ),
      );
      return;
    }
    if (!isAbsolute(track.worktreePath)) {
      violations.push(
        violation(
          "high",
          "worktree.l2.track-path-relative",
          `track ${index + 1} worktreePath "${track.worktreePath}" is not an absolute path \u2014 L2 tracks MUST use absolute worktree checkout paths (consistent with the lease validator's absolute worktree_path enforcement)`,
          `use an absolute path for track ${index + 1} (e.g. /Users/<you>/worktrees/<branch>)`,
        ),
      );
      return;
    }
    // see skills/mstar-branch-worktree/SKILL.md - Normalized collision check : '/a/b/' and '/a/b/../b' alias the
    // same directory as '/a/b' — resolve before the seen-set comparison.
    const normalized = resolve(track.worktreePath);
    if (seenPaths.has(normalized)) {
      violations.push(
        violation(
          "high",
          "worktree.l2.track-path-collision",
          `duplicate worktreePath "${track.worktreePath}" across parallel tracks \u2014 L2 parallel-writable isolation requires a distinct absolute Worktree path per track (N parallel invokes \u2260 isolation)`,
          "give every parallel track its own git worktree checkout",
        ),
      );
      return;
    }
    seenPaths.add(normalized);
    if (!existsSync(track.worktreePath)) {
      violations.push(
        violation(
          "high",
          "worktree.l2.track-missing",
          `track worktree directory "${track.worktreePath}" does not exist`,
          `create it before dispatch: git worktree add ${track.worktreePath} ${track.workingBranch}`,
        ),
      );
      return;
    }
    const probe = probeBranch(track.worktreePath, opts);
    if ("error" in probe) {
      violations.push(
        violation(
          "high",
          "worktree.l2.branch-probe-failed",
          `cannot probe branch at "${track.worktreePath}": ${probe.error}`,
          "verify the path is a git worktree checkout on its Working branch (not detached)",
        ),
      );
    } else if (probe.branch !== track.workingBranch) {
      violations.push(
        violation(
          "high",
          "worktree.l2.branch-mismatch",
          `track worktree "${track.worktreePath}" is on branch "${probe.branch}", expected Working branch "${track.workingBranch}"`,
          `checkout ${track.workingBranch} in that worktree`,
        ),
      );
    }
  });

  return gate(violations);
}


/**
 * L1 hard rule (main control root vs feature): the path recorded in
 * `plans[].metadata.worktree_path` MUST be a Git checkout DISTINCT from the
 * MAIN worktree (the process-SSOT control root). Same checkout, subdirectory
 * and symlink aliases fail closed. Both-empty is invalid; one empty leaves
 * comparison to the metadata/scope validator.
 */
export function assertControlVsFeaturePath(
  controlWorktreePath: string,
  featureWorktreePath: string,
  opts: BranchProbeOptions = {},
): GateResult {
  const violations: ValidationResult[] = [];
  if (controlWorktreePath === "" && featureWorktreePath === "") {
    violations.push(
      violation(
        "critical",
        "worktree.control-feature.same",
        `main control root and feature worktree path are both empty \u2014 metadata.worktree_path MUST be a distinct checkout from the main worktree`,
        "record a distinct feature worktree path",
      ),
    );
    return gate(violations);
  }
  if (controlWorktreePath === "" || featureWorktreePath === "") {
    return gate(violations); // see skills/mstar-branch-worktree/SKILL.md - one empty — nothing to compare (retained contract)
  }
  if (!isDistinctCheckout(controlWorktreePath, featureWorktreePath, opts)) {
    violations.push(
      violation(
        "critical",
        "worktree.control-feature.same",
        `main control root "${controlWorktreePath}" and feature worktree path "${featureWorktreePath}" are not distinct Git checkouts \u2014 a plain subdirectory or symlink alias of the main checkout is not isolation; metadata.worktree_path MUST be a distinct checkout`,
        "use a distinct feature worktree for the plan's product edits (git worktree add <path> <branch>)",
      ),
    );
  }
  return gate(violations);
}

/**
 * Assert the branch checked out at `worktreePath` matches `expectedBranch`
 * (the Assignment Working branch). Probe = `git -C <path> branch
 * --show-current`; precompute via `opts.branchOf` for purity. Fail-closed on
 * probe errors and detached HEAD.
 */
export function assertBranchAlignment(worktreePath: string, expectedBranch: string, opts: BranchProbeOptions = {}): GateResult {
  const violations: ValidationResult[] = [];
  const probe = probeBranch(worktreePath, opts);
  if ("error" in probe) {
    violations.push(
      violation(
        "high",
        "worktree.branch-probe-failed",
        `cannot probe branch at "${worktreePath}": ${probe.error}`,
        "verify the path is a git worktree checkout on the expected branch (not detached)",
      ),
    );
  } else if (probe.branch !== expectedBranch) {
    violations.push(
      violation(
        "high",
        "worktree.branch-mismatch",
        `worktree "${worktreePath}" is on branch "${probe.branch}", expected "${expectedBranch}" (Assignment Working branch)`,
        `checkout ${expectedBranch} in that worktree`,
      ),
    );
  }
  return gate(violations);
}

const QC_ALIGNMENT_FIELDS: ReadonlyArray<{ key: keyof QcAlignmentAssignment; label: string }> = [
  { key: "planId", label: "plan_id" },
  { key: "reviewRange", label: "Review range" },
  { key: "diffBasis", label: "Diff basis" },
];

/**
 * QC/QA 对齐字段契约: `plan_id` + `Review range`/`Diff basis` must be
 * byte-identical (逐字相同 — no trimming, no normalization) across every
 * assignment in the set, so the QC tri + QA review the same plan/feature and
 * the same diff range. One violation per field that differs.
 */
export function assertQcAlignment(assignments: readonly QcAlignmentAssignment[]): GateResult {
  const violations: ValidationResult[] = [];
  const list = assignments ?? [];

  for (const { key, label } of QC_ALIGNMENT_FIELDS) {
    const distinct = [...new Set(list.map((a) => a[key]))];
    if (distinct.length > 1) {
      violations.push(
        violation(
          "high",
          "qc.alignment.mismatch",
          `QC/QA alignment field "${label}" is not byte-identical across ${list.length} assignments: ${distinct
            .map((v) => `"${v}"`)
            .join(" vs ")}`,
          `copy the same ${label} value verbatim into every QC tri and QA Assignment`,
        ),
      );
    }
  }
  return gate(violations);
}

/**
 * Single review snapshot precondition (派 QC 前置条件): all reviewable
 * commits must sit on ONE Working branch HEAD before the QC tri + QA are
 * dispatched. `head` is precomputed per assignment (full SHA preferred);
 * different heads → violation; a missing head cannot confirm the snapshot →
 * violation (fail-closed).
 */
export function singleReviewSnapshot(assignments: readonly QcSnapshotAssignment[]): GateResult {
  const violations: ValidationResult[] = [];
  const list = assignments ?? [];

  list.forEach((a, index) => {
    if ((a.head ?? "").trim() === "") {
      violations.push(
        violation(
          "high",
          "qc.alignment.snapshot-missing",
          `review head not provided for assignment ${index + 1} (plan_id "${a.planId}") \u2014 cannot confirm the single review snapshot precondition`,
          "precompute and pass the review HEAD (full SHA) for every assignment",
        ),
      );
    }
  });

  const distinct = [...new Set(list.map((a) => a.head ?? "").filter((h) => h.trim() !== ""))];
  if (distinct.length > 1) {
    violations.push(
      violation(
        "high",
        "qc.alignment.single-snapshot",
        `assignments cover ${distinct.length} different review heads (${distinct.join(", ")}) \u2014 all reviewable commits must sit on ONE Working branch HEAD before QC tri + QA`,
        "merge the parallel tracks to a single Working branch HEAD, then re-derive the heads",
      ),
    );
  }
  return gate(violations);
}

/** Shell-safe display of snapshot-controlled command arguments. */
export function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}
