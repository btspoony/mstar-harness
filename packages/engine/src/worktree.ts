/**
 * Engine worktree module — main-worktree discovery + residency, L1/L2
 * pre-dispatch checklists, main/delivery/feature checkout identity,
 * git branch alignment probe, QC/QA field alignment.
 *
 * Spec sources (semantic SSOT — the skills stay authoritative; this module
 * implements their deterministic rules without forking semantics):
 * - L1/L2 layer split + stacking — main control root + dedicated
 *   delivery checkout + per-plan feature worktrees recorded in row
 *   metadata; within-plan parallel writable tracks need their own distinct
 *   worktrees and L1 does not replace L2:
 *   `mstar-branch-worktree` SKILL.md § "Worktree isolation layers (L1 vs L2)"
 *   § "Stacking rules".
 * - Main control root — the process-SSOT holder is the Git-derived MAIN
 *   worktree (first `git worktree list --porcelain -z` record); the
 *   dedicated delivery checkout (`delivery_worktree_path`, a detached
 *   checkout at `delivery.head_ref`) is the sole merge cwd and MUST be distinct from
 *   main; the row metadata worktree MUST be a distinct checkout from main
 *   and never holds product edits in main:
 *   SKILL.md § "Control worktree vs feature worktree (iteration / L1)" +
 *   iteration spec worktree-write-model § "Three domains" / § "Field
 *   semantics" / § "Primary residency".
 * - Primary residency — the expected main branch is the value RECORDED at
 *   lifecycle start (or the explicit `branch.base` fallback), never the
 *   branch observed at check time as its own expected value; main on any
 *   active lifecycle-owned branch is refused; detached/unresolved main
 *   fails closed.
 * - L2 pre-dispatch checklist — per-track worktree dirs exist, `worktreePath`
 *   values are absolute and distinct (one Worktree per track; N parallel
 *   invokes ≠ isolation) and `git -C <path> branch --show-current` matches
 *   the Assignment Working branch before the first concurrent writable
 *   dispatch; emit zero until ready:
 *   `mstar-branch-worktree` `references/parallel-writable-pre-dispatch.md`
 *   § "Pre-dispatch checklist (HARD)".
 * - QC/QA alignment — `plan_id` + `Review range`/`Diff basis` byte-identical
 *   (逐字相同) across the QC tri + QA assignments; single review snapshot
 *   precondition (all reviewable commits on ONE Working branch HEAD before
 *   QC tri + QA):
 *   SKILL.md § "QC / QA 检出对齐与多 worktree 门禁衔接" § 对齐字段契约 +
 *   § "单一待审 Git 快照（派 QC 前置条件）".
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import type { GateResult, ValidationResult, Severity } from "./core.js";
import type { ActiveLifecycleBranch } from "./lifecycle-branches.js";
import { checkoutRoot, gitProbeTimeoutMs, worktreeList } from "./git-probe.js";
import { resolveHarnessDir } from "./path.js";
import { deliveryBranchOf, validateIntegrationMergeLease, type WorkflowBranchAnchors, type WorkflowLifecycleType } from "./workflow.js";

// Git probe timeout — bounded so a hung git (dead NFS mount, pathological
// repo, stray hook) cannot block `mstar worktree check` or engine callers
// indefinitely. Owned by `git-probe.ts` (default 10s;
// `MSTAR_GIT_PROBE_TIMEOUT_MS` or a per-call `timeoutMs` overrides it).
export { gitProbeTimeoutMs };

/** One L2 parallel implement track (mstar-branch-worktree L2 table). */
export type WorktreeTrack = {
  /** Absolute worktree checkout path for the track. */
  worktreePath: string;
  /** PM-approved Working branch checked out in that worktree. */
  workingBranch: string;
};

/** The Git-derived main worktree of the repository containing a cwd. */
export type MainWorktreeInfo = {
  /** Absolute (realpath'd) main-worktree checkout root. */
  root: string;
  /** Branch checked out at the main worktree (`""` when detached). */
  branch: string;
};

/**
 * Discover the main worktree of the repository containing `cwd` (default
 * `process.cwd()`): the FIRST record of `git worktree list --porcelain -z`,
 * never the first attached branch or a name-matched path. Bounded by the
 * shared probe timeout; unavailable Git, a hung git, a bare repository,
 * malformed output, or an inaccessible root yield `null` — callers fail
 * closed (`worktree.main.unresolved`), never fall through.
 */
export function readMainWorktree(cwd?: string): MainWorktreeInfo | null {
  const parsed = worktreeList(cwd ?? process.cwd());
  // A record without a branch attribute and not detached is malformed, and an
  // inaccessible root is not a proof of identity — both fail closed.
  if (parsed === null || parsed.branch === null) return null;
  try {
    realpathSync(parsed.root);
  } catch {
    return null;
  }
  return { root: parsed.root, branch: parsed.branch };
}

/**
 * Primary-residency equality primitive: the main worktree must be on the
 * branch RECORDED at lifecycle start (`expectedBranch` — callers transport
 * the recorded value or the explicit `branch.base` fallback, never the
 * branch observed at check time as its own expected value). Detached main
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

/** invariant: a tracked-changes refusal names at most this many paths, then summarizes the rest. */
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
  // why: a porcelain line is two status columns, a space, then the path — the path is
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
  /** Governing snapshot lifecycle type — `plan` standalone or `iteration`. */
  workflowType: WorkflowLifecycleType;
  /**
   * `delivery_worktree_path` — the dedicated delivery checkout (a detached
   * worktree; no branch identity). A standalone plan without one passes `""`;
   * an iteration must record it.
   */
  deliveryWorktreePath: string;
  /** Recorded `delivery.head_ref`; absent means no layer ref exists yet. */
  deliveryHeadRef?: string;
  /** Git-derived main worktree (`readMainWorktree`); `null` = unresolved — a failure, never a skipped row. */
  mainWorktree: MainWorktreeInfo | null;
  /** Recorded main-worktree branch (plan header) or the explicit `branch.base` fallback — never the branch observed at check time. */
  expectedMainBranch: string;
  /** Active lifecycle owner claims; the expected main branch is sanctioned residency. */
  lifecycleBranches: readonly ActiveLifecycleBranch[];
  /** `plans[].metadata.worktree_path` — the plan's feature worktree. */
  rowWorktreePath: string;
  /** `plans[].metadata.working_branch` — the plan's Working branch. */
  rowWorkingBranch: string;
  /** Workflow id for a direct coordinator `plan prepare` recovery instruction. */
  workflowId?: string;
  /** Plan id (`status.json.plans[].id` / `{SDD_DIR}` segment) — message context. */
  planId: string;
};

/** L2 pre-dispatch checklist input — the plan's parallel writable tracks. */
export type L2PreDispatchInput = {
  tracks: readonly WorktreeTrack[];
};

/** Git branch probe options — keep checks pure by precomputing probe inputs. */
export type BranchProbeOptions = {
  /** git executable to invoke (default `git`). */
  gitPath?: string;
  /**
   * Precomputed branch lookup keyed by absolute worktree path; return
   * `undefined` to fall back to a real `git -C <path> branch --show-current`
   * probe. Lets callers (tests, host hooks) inject probe inputs without a
   * subprocess.
   */
  branchOf?: (worktreePath: string) => string | undefined;
  /** Precomputed output of `git status --porcelain`; undefined uses git. */
  statusOf?: (worktreePath: string) => string | undefined;
  /**
   * Precomputed commit lookup keyed by checkout path and ref (HEAD included);
   * undefined runs `git -C <path> rev-parse --verify <ref>^{commit}`.
   */
  commitOf?: (worktreePath: string, ref: string) => string | undefined;
  /**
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
  deliveryWorktreePath?: string;
  /** Recorded `delivery.head_ref`; absent until the first layer ref exists. */
  deliveryHeadRef?: string;
  mainWorktree: MainWorktreeInfo | null;
  lifecycleBranches: readonly ActiveLifecycleBranch[];
  integrationLease?: unknown;
};

export type WorkflowEntryPreDispatchResult = GateResult & {
  lease: { claimed: boolean; lease?: unknown };
  scope: "engine-enforced workflow-entry facts only";
};

/**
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

/** The subset of a failed `execFileSync` call this module reads. */
type GitProbeFailure = { message?: string; stderr?: string | Buffer; killed?: boolean; signal?: string };

/** Resolve one ref (HEAD included) to its commit id, bounded like the other probes. */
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
    // why: execFileSync surfaces stderr/kill metadata that no Error subtype exposes.
    const e = error as GitProbeFailure;
    if (e.killed === true || e.signal !== undefined) return { error: `git probe timed out after ${timeout}ms (killed by ${e.signal ?? "SIGTERM"})` };
    return { error: (e.stderr !== undefined ? e.stderr.toString().trim() : "") || e.message || "git probe failed" };
  }
}

type DeliveryHeadProbe = { ok: true } | { ok: false; kind: "unverified" | "mismatch"; detail: string };

/**
 * A detached delivery checkout sits exactly on the recorded delivery head ref.
 * An unset ref means no layer has landed yet, so there is nothing to compare.
 */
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

/** `true` = the same checkout, `false` = distinct, `null` = unprovable (fail closed). */
function sameCheckout(aPath: string, bPath: string, opts: BranchProbeOptions): boolean | null {
  const a = probeCheckout(aPath, opts);
  const b = probeCheckout(bPath, opts);
  if ("error" in a || "error" in b) return null;
  return a.gitDir === b.gitDir;
}

/**
 * The recordable branch anchors of `mstar workflow delivery-anchors`, keyed by
 * the anchor name: `base`, `work` and `target` are that operation's admissible
 * keys, so a missing one of those is repaired in place. An iteration carries
 * only `base` / `target` anchors - its delivery line is `delivery.head_ref`,
 * which advances through completion, never through anchor repair.
 */
const deliveryAnchorFlags: Readonly<Record<string, string | null>> = {
  base: "--branch-base",
  work: "--branch-work",
  target: "--branch-target",
};

/** The one recovery for a missing branch anchor: repair it, or replace the lifecycle when no repair exists. */
function anchorRecovery(workflowId: string, key: string): string {
  const flag = deliveryAnchorFlags[key];
  return flag === null || flag === undefined
    ? `The anchor is recorded only at registration, so no running-workflow repair admits it. Close it with mstar workflow lifecycle --workflow ${workflowId} --status failed --reason "<blocker>", then register a replacement with the correct branch anchors; rerun mstar worktree check --workflow <new-id> --entry.`
    : `Record the missing branch.${key} with mstar workflow delivery-anchors --workflow ${workflowId} ${flag} <branch> --reason "<why branch.${key} is absent>", then rerun mstar worktree check --workflow ${workflowId} --entry.`;
}

/** Engine-enforced workflow-entry subset; this does not clear the full pre-dispatch checklist. */
export function workflowEntryPreDispatchCheck(input: WorkflowEntryPreDispatchInput, opts: BranchProbeOptions = {}): WorkflowEntryPreDispatchResult {
  const violations: ValidationResult[] = [];
  const { base = "", target = "" } = input.branch;
  const iteration = input.workflowType === "iteration";
  // The delivery branch resolves through the one rule that knows both spellings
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
  const expected = (iteration ? base : target).trim();
  if (input.mainWorktree === null) {
    violations.push(violation("high", "worktree.main.unresolved", `main worktree identity cannot be proved for workflow "${input.workflowId}"`, "Run git worktree list --porcelain from an accessible repository checkout, then rerun mstar worktree check --workflow <id> --entry."));
  } else {
    if (expected === "") violations.push(violation("high", "worktree.main.expected-branch-missing", `workflow "${input.workflowId}" has no recorded main branch expectation`, anchorRecovery(input.workflowId, iteration ? "base" : "target")));
    else violations.push(...assertMainWorktreeResidency(input.mainWorktree, expected).violations);
    const owner = input.lifecycleBranches.find((entry) => entry.branch === input.mainWorktree!.branch && entry.branch !== expected);
    if (owner) {
      const recovery = owner.workflowId === null
        ? `Run mstar status validate to identify the active lifecycle owner of branch "${owner.branch}", then coordinate its supported close process before switching branches.`
        : `Coordinate with workflow ${owner.workflowId}'s coordinator; if its lifecycle is ready to close, run mstar status workflow-close --workflow ${owner.workflowId} --reason <reason>, verify ownership is released with mstar status validate, then restore the recorded branch using git -C ${shellQuote(input.mainWorktree.root)} checkout ${shellQuote(expected)}.`;
      violations.push(violation("high", "worktree.main.residency-switched", `main worktree branch "${owner.branch}" is owned by workflow ${owner.workflowId ?? "unknown"}`, recovery));
    }
  }
  const deliveryPath = input.deliveryWorktreePath?.trim() ?? "";
  if (iteration) {
    // The recorded state names the commit a (re)created checkout must carry: the
    // recorded delivery line if a layer has landed, else the registered base a
    // first selection starts from. The advertised argv carries ONE commit token.
    const recordedHeadRef = input.deliveryHeadRef?.trim() ?? "";
    const headArgument = recordedHeadRef === "" ? "<delivery-start-commit>" : `"${recordedHeadRef}"`;
    const headStateNote = recordedHeadRef === ""
      ? "<delivery-start-commit> is the pinned delivery.base_sha when the workflow has one, otherwise the commit the registered branch.base resolves to."
      : "If that recorded delivery line ref does not resolve here, restore or fetch it first.";
    if (deliveryPath === "") {
      violations.push(violation("high", "worktree.entry.delivery-path-missing", `iteration "${input.workflowId}" has no recorded delivery_worktree_path`, `Create a fresh detached checkout at the recorded commit with \`git worktree add --detach <fresh-path> ${headArgument}\` (never over an existing path), then register it through \`mstar workflow delivery-worktree --workflow ${shellQuote(input.workflowId)} --path <fresh-path>\`. ${headStateNote} A delivery checkout must be clean before entry and use; this check verifies that.`));
    } else if (!existsSync(deliveryPath)) {
      violations.push(violation("high", "worktree.entry.delivery-missing", `delivery worktree "${deliveryPath}" does not exist`, `Recreate the recorded checkout at the same commit with \`git worktree add --detach ${shellQuote(deliveryPath)} ${headArgument}\` if that path is free, otherwise detach an existing clean checkout there (\`git -C ${shellQuote(deliveryPath)} checkout --detach ${headArgument}\`); ${headStateNote} then register or verify it with \`mstar workflow delivery-worktree --workflow ${shellQuote(input.workflowId)} --path ${shellQuote(deliveryPath)}\`.`));
    } else {
      const probe = probeBranch(deliveryPath, opts);
      if ("error" in probe) violations.push(violation("high", "worktree.entry.delivery-branch-probe-failed", `cannot probe the delivery worktree: ${probe.error}`, `Inspect \`git -C ${shellQuote(deliveryPath)} rev-parse --show-toplevel\` and \`git -C ${shellQuote(deliveryPath)} branch --show-current\`; restore the accessible recorded checkout before rerunning mstar worktree check --workflow ${shellQuote(input.workflowId)} --entry.`));
      else if (probe.branch !== "") violations.push(violation("high", "worktree.entry.delivery-branch-attached", `delivery worktree is on "${probe.branch}" \u2014 a delivery worktree is never branch-attached`, `Detach that clean checkout at the recorded commit (\`git -C ${shellQuote(deliveryPath)} checkout --detach ${headArgument}\`) or replace it with a fresh checkout at a new path; never add a worktree over the existing path. ${headStateNote} The delivery head ref advances through completion, not anchor repair.`));
      else {
        // Detached: when a layer has landed, the checkout must sit exactly on it.
        const headRef = input.deliveryHeadRef?.trim() ?? "";
        if (headRef !== "") {
          const head = probeDeliveryHead(deliveryPath, headRef, opts);
          if (!head.ok) {
            violations.push(head.kind === "mismatch"
              ? violation("high", "worktree.entry.delivery-head-mismatch", `delivery worktree is detached, but ${head.detail}`, `Check out the recorded head (\`git -C ${shellQuote(deliveryPath)} checkout --detach ${shellQuote(headRef)}\`); the delivery head ref advances through completion, not anchor repair.`)
              : violation("high", "worktree.entry.delivery-head-unverified", `cannot verify the delivery checkout against its recorded head ref: ${head.detail}`, `Run \`git -C ${shellQuote(deliveryPath)} rev-parse --verify ${shellQuote(headRef)}^{commit}\` and \`git -C ${shellQuote(deliveryPath)} rev-parse --verify HEAD\`; restore the recorded layer ref before rerunning mstar worktree check --workflow ${shellQuote(input.workflowId)} --entry.`));
          }
        }
      }
      // Explicit untracked reporting: a checkout configured with
      // `status.showUntrackedFiles=no` must not hide a committable new file.
      const status = probeStatus(deliveryPath, opts, true);
      if ("error" in status) violations.push(violation("high", "worktree.entry.delivery-status-probe-failed", `cannot inspect delivery worktree status: ${status.error}`, `Inspect \`git -C ${shellQuote(deliveryPath)} rev-parse --show-toplevel\`, then run \`git -C ${shellQuote(deliveryPath)} status --short\` once the checkout is accessible.`));
      else if (status.status.trim() !== "") violations.push(violation("high", "worktree.entry.delivery-dirty", "delivery worktree has uncommitted changes", `Inspect \`git -C ${shellQuote(deliveryPath)} status --short\`; commit intended changes or explicitly restore only changes you own, then rerun mstar worktree check --workflow ${shellQuote(input.workflowId)} --entry. Do not use git clean or reset as automatic cleanup.`));
      // The delivery checkout is the sole merge cwd: it is never the main
      // (control) checkout, nor a subdirectory or alias of it.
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
  /** Precomputed review HEAD (full SHA preferred) for that assignment. */
  head?: string;
};

type BranchProbe = { branch: string } | { error: string };

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

function gate(violations: ValidationResult[]): GateResult {
  return { ok: violations.length === 0, violations };
}

/**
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
    // A detached HEAD has no branch: reported as the empty branch, so the
    // delivery-worktree checks can distinguish "detached (expected)" from a
    // failed probe, and a detached feature/track worktree honestly fails its
    // own branch comparison.
    return { branch };
  } catch (err) {
    const e = err as { message?: string; stderr?: string | Buffer; status?: number; killed?: boolean; signal?: string };
    // execFileSync throws with killed=true + SIGTERM when the timeout fires —
        // fail closed with an explicit timeout error.
    if (e.killed === true || e.signal !== undefined) {
      return { error: `git probe timed out after ${timeout}ms (killed by ${e.signal ?? "SIGTERM"})` };
    }
    const detail = (e.stderr !== undefined ? e.stderr.toString().trim() : "") || e.message || "git probe failed";
    return { error: detail };
  }
}

/**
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
    // git prints the git dir relative to the probed cwd (`.git` at the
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
  // Invocation-local identity memo: each checkout is probed once across all pairs.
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

  // Main residency row — never skipped. Null discovery is itself a failure.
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
          `neither a recorded main-worktree branch nor an explicit branch.base is available for plan "${planId}" \u2014 the expectation is never the branch observed at check time`,
          "record the main worktree branch at lifecycle start (plan header / --main-branch) or carry the explicit branch.base",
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

  // Delivery worktree inputs: an iteration requires the recorded checkout; a
  // standalone plan without one passes an empty string (main vs feature only).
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

  // Delivery worktree existence + detached-HEAD fact (only when supplied;
  // the generic probe codes cover their unchanged conditions).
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
        // Detached is only half the fact: the checkout must sit on the head ref.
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

  /**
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
    if (!existsSync(aPath) || !existsSync(bPath)) return null; // absence is reported by its own check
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

  // Feature worktree vs MAIN worktree.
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
  // delivery worktree vs MAIN worktree.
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
  // Feature worktree vs delivery checkout.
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
    // Normalized collision check : '/a/b/' and '/a/b/../b' alias the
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
 * Commit-boundary check input (issue #945): every intended commit in
 * `base..head` must be independently checkoutable and green, because
 * interleaved commits in a shared worktree can leave early split points red
 * even when paths and branches are aligned. `base` MUST be an ancestor of
 * `head` (predecessor semantics); the range is the commits AFTER `base`
 * through `head`, and a non-ancestor pair is refused rather than treated as a
 * boundary range.
 *
 * `repo` is used for Git plumbing: the check creates transient
 * `.git/worktrees/<name>` registrations for its own temporary checkouts and
 * attempts their removal afterwards; it never checks out over, edits, or
 * removes an existing worktree. `testCommand` is required and shell-interpreted
 * in each fresh worktree, never defaulted.
 */
export type CommitBoundaryInput = {
  repo: string;
  base: string;
  head: string;
  testCommand: string;
};

/**
 * Options for {@link commitBoundaryCheck}.
 *
 * `maxCommits` defaults to 50 and supports 1..1500, applied after the single
 * reverse-topological walk; a longer range is refused as
 * `worktree.commit.range-too-large`. `timeoutMs` defaults to the scoped
 * command's own 10000 ms (independent of `MSTAR_GIT_PROBE_TIMEOUT_MS`) and
 * supports 1..2147483647. `signal` cancellation stops scheduling new
 * boundaries, attempts to signal the active command tree (POSIX process group,
 * direct child on Windows), and runs the bounded cleanup before the check
 * returns `worktree.commit.cancelled`; the bounded return does not confirm that
 * a descendant exited.
 */
export type CommitBoundaryOptions = {
  gitPath?: string;
  maxCommits?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
};

const COMMIT_BOUNDARY_MAX_COMMITS = 50;
const COMMIT_BOUNDARY_MAX_MATRIX = 1500;
const DEFAULT_COMMAND_TIMEOUT_MS = 10_000;
const MAX_TIMER_MS = 2_147_483_647;
const COMMIT_BOUNDARY_MAX_BUFFER = 64 * 1024;
const COMMIT_ID_LINE_BYTES = 65;
const COMMIT_BOUNDARY_GIT_BUFFER = (COMMIT_BOUNDARY_MAX_MATRIX + 1) * COMMIT_ID_LINE_BYTES + 1024;
const COMMIT_BOUNDARY_OUTPUT_TAIL = 2000;

type ProcessTermination = "process-group" | "direct-child" | "none";

const DISCOVERED_LOCAL_GIT_ENV = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CONFIG",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
  "GIT_OBJECT_DIRECTORY",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_GRAFT_FILE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_REPLACE_REF_BASE",
  "GIT_PREFIX",
  "GIT_SHALLOW_FILE",
  "GIT_COMMON_DIR",
] as const;

const REPOSITORY_LOCAL_GIT_ENV = [...DISCOVERED_LOCAL_GIT_ENV, "GIT_NAMESPACE"] as const;

const REQUIRED_LOCAL_GIT_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
] as const;

const REPOSITORY_LOCAL_GIT_ENV_PREFIXES = ["GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"] as const;

const MINIMAL_GIT_ENV_KEYS = ["PATH", "HOME", "SystemRoot"] as const;

function minimalGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of MINIMAL_GIT_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export function sanitizeRepositoryLocalGitEnv(
  env: NodeJS.ProcessEnv,
  names: Iterable<string>,
  prefixes: readonly string[],
  opts: { caseInsensitive?: boolean } = {},
): NodeJS.ProcessEnv {
  const insensitive = opts.caseInsensitive === true;
  const blocked = new Set([...names].map((name) => (insensitive ? name.toLowerCase() : name)));
  const stripped = prefixes.map((prefix) => (insensitive ? prefix.toLowerCase() : prefix));
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const probe = insensitive ? key.toLowerCase() : key;
    if (blocked.has(probe)) continue;
    if (stripped.some((prefix) => probe.startsWith(prefix))) continue;
    out[key] = value;
  }
  return out;
}

type ResolvedBoundaryEnv =
  | { ok: true; env: NodeJS.ProcessEnv }
  | { ok: false; detail: string; cancelled: boolean };

async function resolveBoundaryEnv(gitPath: string, repo: string, signal?: AbortSignal): Promise<ResolvedBoundaryEnv> {
  const run = await boundedProcess({
    file: gitPath,
    args: ["rev-parse", "--local-env-vars"],
    cwd: repo,
    env: minimalGitEnv(),
    timeoutMs: gitProbeTimeoutMs(),
    signal,
    maxOutputBytes: COMMIT_BOUNDARY_GIT_BUFFER,
  });
  const invalid = (detail: string): ResolvedBoundaryEnv => ({ ok: false, detail, cancelled: false });
  if (run.cancelled) return { ok: false, detail: "cancelled", cancelled: true };
  if (run.error !== undefined) return invalid(run.error);
  if (run.overflowed) return invalid("git rev-parse --local-env-vars exceeded the output budget");
  if (run.timedOut) return invalid(`git rev-parse --local-env-vars timed out after ${gitProbeTimeoutMs()}ms (${terminationNote(run.termination)})`);
  if (run.status !== 0) {
    return invalid(run.stderr.trim() || `git rev-parse --local-env-vars exited ${run.status === null ? `by ${run.signal ?? "a signal"}` : run.status}`);
  }
  const lines = run.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length === 0) return invalid("git rev-parse --local-env-vars produced no variable names");
  const discovered = new Set<string>();
  const prefixes = new Set<string>(REPOSITORY_LOCAL_GIT_ENV_PREFIXES);
  for (const name of lines) {
    const template = name.indexOf("<");
    if (template > 0) {
      if (!/^GIT_[A-Z0-9_]+<n>$/.test(name)) return invalid(`malformed variable name ${JSON.stringify(name)}`);
      prefixes.add(name.slice(0, template));
      continue;
    }
    if (!/^GIT_[A-Z0-9_]+$/.test(name)) return invalid(`malformed variable name ${JSON.stringify(name)}`);
    discovered.add(name);
  }
  const missing = REQUIRED_LOCAL_GIT_ENV.filter((name) => !discovered.has(name));
  if (missing.length > 0) return invalid(`incomplete variable set: missing ${missing.join(", ")}`);
  const names = new Set<string>([...REPOSITORY_LOCAL_GIT_ENV, ...discovered]);
  const env = sanitizeRepositoryLocalGitEnv(process.env, names, [...prefixes], { caseInsensitive: process.platform === "win32" });
  return { ok: true, env };
}

type BoundedProcessSpec = {
  file: string;
  args?: readonly string[];
  cwd: string;
  timeoutMs: number;
  env: NodeJS.ProcessEnv;
  shell?: boolean;
  signal?: AbortSignal;
  maxOutputBytes?: number;
};

type BoundedProcessRun = {
  status: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  overflowed: boolean;
  cancelled: boolean;
  termination: ProcessTermination | null;
  error?: string;
};

function terminationNote(termination: ProcessTermination | null): string {
  if (termination === "process-group") return "process group SIGKILL attempted";
  if (termination === "direct-child") return "direct child SIGKILL attempted";
  if (termination === "none") return "no signal delivered; descendant state unconfirmed";
  return "process termination not attempted";
}

function boundedProcess(spec: BoundedProcessSpec): Promise<BoundedProcessRun> {
  const { promise, resolve } = Promise.withResolvers<BoundedProcessRun>();
  const aborted = (): boolean => spec.signal?.aborted === true;
  if (aborted()) {
    resolve({ status: null, signal: null, stdout: "", stderr: "", timedOut: false, overflowed: false, cancelled: true, termination: null });
    return promise;
  }
  const child = spawn(spec.file, spec.args === undefined ? [] : [...spec.args], {
    cwd: spec.cwd,
    env: spec.env,
    shell: spec.shell === true,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const outputLimit = spec.maxOutputBytes ?? COMMIT_BOUNDARY_MAX_BUFFER;
  let stdout = "";
  let stderr = "";
  let bytes = 0;
  let overflowed = false;
  let timedOut = false;
  let cancelled = false;
  let settled = false;
  let termination: ProcessTermination | null = null;
  let timer: Timer | undefined;
  let grace: Timer | undefined;
  const killTree = (): void => {
    if (termination !== null) return;
    if (child.pid === undefined) {
      termination = "none";
      return;
    }
    if (process.platform === "win32") {
      termination = child.kill("SIGKILL") ? "direct-child" : "none";
      return;
    }
    try {
      process.kill(-child.pid, "SIGKILL");
      termination = "process-group";
    } catch {
      termination = child.kill("SIGKILL") ? "direct-child" : "none";
    }
  };
  const finish = (status: number | null, signal: string | null, error?: string): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    clearTimeout(grace);
    spec.signal?.removeEventListener("abort", onAbort);
    child.stdout?.destroy();
    child.stderr?.destroy();
    resolve({
      status,
      signal,
      stdout,
      stderr,
      timedOut,
      overflowed,
      cancelled,
      termination,
      ...(error === undefined ? {} : { error }),
    });
  };
  const onAbort = (): void => {
    cancelled = true;
    killTree();
    grace = setTimeout(() => finish(null, "SIGKILL"), 250);
  };
  const collect = (chunk: Buffer, toStderr: boolean): void => {
    if (settled || overflowed) return;
    bytes += chunk.length;
    if (bytes > outputLimit) {
      overflowed = true;
      killTree();
      grace = setTimeout(() => finish(null, "SIGKILL"), 250);
      return;
    }
    if (toStderr) stderr += chunk.toString("utf8");
    else stdout += chunk.toString("utf8");
  };
  child.stdout?.on("data", (chunk: Buffer) => collect(chunk, false));
  child.stderr?.on("data", (chunk: Buffer) => collect(chunk, true));
  child.on("error", (error) => finish(null, null, error.message));
  child.on("close", (status, signal) => {
    killTree();
    finish(status, signal);
  });
  spec.signal?.addEventListener("abort", onAbort, { once: true });
  if (aborted()) onAbort();
  timer = setTimeout(() => {
    timedOut = true;
    killTree();
    grace = setTimeout(() => finish(null, "SIGKILL"), 250);
  }, spec.timeoutMs);

  return promise;
}

type BoundaryGitRun =
  | { ok: true; stdout: string }
  | { ok: false; status: number | undefined; detail: string; timedOut: boolean; cancelled: boolean; overflowed: boolean };

async function boundaryGit(gitPath: string, repo: string, args: readonly string[], env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<BoundaryGitRun> {
  const timeout = gitProbeTimeoutMs();
  const run = await boundedProcess({
    file: gitPath,
    args: ["-C", repo, ...args],
    cwd: repo,
    timeoutMs: timeout,
    env,
    signal,
    maxOutputBytes: COMMIT_BOUNDARY_GIT_BUFFER,
  });
  const failed = (detail: string, timedOut = false, cancelled = false, overflowed = false): BoundaryGitRun => ({
    ok: false,
    status: undefined,
    detail,
    timedOut,
    cancelled,
    overflowed,
  });
  if (run.cancelled) return failed("cancelled", false, true);
  if (run.error !== undefined) return failed(run.error);
  if (run.overflowed) {
    return failed(`git ${args[0]} exceeded the ${COMMIT_BOUNDARY_GIT_BUFFER}-byte output budget`, false, false, true);
  }
  if (run.timedOut) return failed(`git ${args[0]} timed out after ${timeout}ms (${terminationNote(run.termination)})`, true);
  if (run.status !== 0) {
    return {
      ok: false,
      status: run.status ?? undefined,
      detail: run.stderr.trim() || `git ${args[0]} exited ${run.status === null ? `by ${run.signal ?? "a signal"}` : run.status}`,
      timedOut: false,
      cancelled: false,
      overflowed: false,
    };
  }
  return { ok: true, stdout: run.stdout };
}

type BoundaryCommandRun = {
  status: number | null;
  signal: string | null;
  output: string;
  timedOut: boolean;
  overflowed: boolean;
  cancelled: boolean;
  termination: ProcessTermination | null;
  error?: string;
};

async function boundaryCommand(command: string, cwd: string, timeoutMs: number, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<BoundaryCommandRun> {
  const run = await boundedProcess({ file: command, cwd, timeoutMs, env, shell: true, signal });
  return {
    status: run.status,
    signal: run.signal,
    output: run.stdout + run.stderr,
    timedOut: run.timedOut,
    overflowed: run.overflowed,
    cancelled: run.cancelled,
    termination: run.termination,
    ...(run.error === undefined ? {} : { error: run.error }),
  };
}

function boundaryOutputTail(output: string): string {
  const trimmed = output.trim();
  return trimmed.length > COMMIT_BOUNDARY_OUTPUT_TAIL ? `...${trimmed.slice(-COMMIT_BOUNDARY_OUTPUT_TAIL)}` : trimmed;
}

/**
 * Validate every commit boundary of `input.base..input.head` in isolation.
 *
 * `base` must be an ancestor of `head` (`git merge-base --is-ancestor`), refs
 * must resolve to commits, the range must be non-empty and at most
 * `maxCommits` long — every refusal names the range and its recovery. Commits
 * come from one bounded reverse-topological walk (`--topo-order --reverse`),
 * so a parent is always checked before its children; the Git probe timeout is
 * the traversal bound and `maxCommits` is applied to the walk result.
 *
 * Each commit is then checked out alone in a temporary DETACHED worktree, the
 * caller's `testCommand` runs there shell-interpreted with a bounded timeout
 * and output buffer, and the FIRST red boundary stops the check (later commits
 * are never tested); a cleanup failure also stops the run. Temporary
 * worktree removal is attempted after every boundary; an existing worktree is
 * never touched, and leftovers are reported by directory and/or registration.
 *
 * The command and the Git plumbing share one bounded process-group runner:
 * the owned group is signalled at the bound and again when the command exits
 * on its own (a SIGKILL attempt into the POSIX process group, or the direct
 * child on win32), and a grace timer bounds the return even when a descendant
 * escaped the group. Aborting `opts.signal` stops scheduling new boundaries,
 * attempts to signal the active command tree (POSIX process group, direct
 * child on Windows), and runs the bounded cleanup before returning
 * `worktree.commit.cancelled`; the bounded return does not confirm that a
 * descendant exited.
 *
 * The command runs in a FRESH checkout, so install/build prerequisites belong
 * to `testCommand`; the engine never defaults a command and never runs a
 * project full suite.
 */
export async function commitBoundaryCheck(input: CommitBoundaryInput, opts: CommitBoundaryOptions = {}): Promise<GateResult> {
  const violations: ValidationResult[] = [];
  const gitPath = opts.gitPath ?? "git";
  const rawRepo = input.repo ?? "";
  const repo = rawRepo.trim() === "" ? "" : rawRepo;
  const base = input.base?.trim() ?? "";
  const head = input.head?.trim() ?? "";
  const testCommand = input.testCommand?.trim() ?? "";
  const maxCommits = opts.maxCommits ?? COMMIT_BOUNDARY_MAX_COMMITS;
  const commandTimeout = opts.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  const signal = opts.signal;
  const isCancelled = (): boolean => signal?.aborted === true;
  const cancelledViolation = (phase: string): ValidationResult =>
    violation(
      "high",
      "worktree.commit.cancelled",
      `the commit-boundary check was cancelled ${phase} - no further boundary was scheduled`,
      "Rerun the check when the invocation is not being cancelled.",
    );

  if (!Number.isSafeInteger(maxCommits) || maxCommits < 1 || maxCommits > COMMIT_BOUNDARY_MAX_MATRIX) {
    violations.push(
      violation(
        "high",
        "worktree.commit.options-invalid",
        `maxCommits ${JSON.stringify(opts.maxCommits ?? null)} is outside the supported range 1..${COMMIT_BOUNDARY_MAX_MATRIX}`,
        `Pass maxCommits as an integer from 1 to ${COMMIT_BOUNDARY_MAX_MATRIX}; above that, split base..head into smaller slices and validate each slice.`,
      ),
    );
    return gate(violations);
  }
  if (!Number.isSafeInteger(commandTimeout) || commandTimeout < 1 || commandTimeout > MAX_TIMER_MS) {
    violations.push(
      violation(
        "high",
        "worktree.commit.options-invalid",
        `timeoutMs ${JSON.stringify(opts.timeoutMs ?? null)} is outside the supported range 1..${MAX_TIMER_MS} ms (the platform timer ceiling)`,
        `Pass timeoutMs as an integer from 1 to ${MAX_TIMER_MS}; a scoped command should finish far below it.`,
      ),
    );
    return gate(violations);
  }
  const gitTimeout = gitProbeTimeoutMs();
  if (!Number.isSafeInteger(gitTimeout) || gitTimeout < 1 || gitTimeout > MAX_TIMER_MS) {
    violations.push(
      violation(
        "high",
        "worktree.commit.options-invalid",
        `MSTAR_GIT_PROBE_TIMEOUT_MS resolves to ${gitTimeout}, outside the supported timer range 1..${MAX_TIMER_MS} ms`,
        `Set MSTAR_GIT_PROBE_TIMEOUT_MS to an integer from 1 to ${MAX_TIMER_MS} (or unset it for the 10000 ms default), then rerun.`,
      ),
    );
    return gate(violations);
  }

  if ((input.repo ?? "").includes("\u0000")) {
    violations.push(
      violation(
        "high",
        "worktree.commit.repo-invalid",
        "repo contains a NUL byte - no process argument can carry it, so no Git command can run against it",
        "Remove the NUL byte from repo and rerun with an accessible checkout path.",
      ),
    );
    return gate(violations);
  }
  if (repo === "" || !isAbsolute(repo)) {
    violations.push(
      violation(
        "high",
        "worktree.commit.repo-invalid",
        `repo ${JSON.stringify(input.repo ?? "")} is not an absolute path - the boundary check needs an explicit checkout to run Git against`,
        "Pass the absolute path of an accessible Git checkout for repo.",
      ),
    );
    return gate(violations);
  }
  if (testCommand === "") {
    violations.push(
      violation(
        "high",
        "worktree.commit.test-command-missing",
        "testCommand is empty - the boundary check never defaults a command or runs a project full suite",
        "Pass the plan's scoped test command; it is shell-interpreted in each fresh detached worktree, so install/build prerequisites must be part of that command.",
      ),
    );
    return gate(violations);
  }
  if (testCommand.includes("\u0000")) {
    violations.push(
      violation(
        "high",
        "worktree.commit.test-command-invalid",
        "testCommand contains a NUL byte - no process argument can carry it, so the command can never be executed as given",
        "Remove the NUL byte from testCommand and rerun with a command a shell can execute.",
      ),
    );
    return gate(violations);
  }
  if (isCancelled()) {
    violations.push(
      violation(
        "high",
        "worktree.commit.cancelled",
        "the commit-boundary check was cancelled before the first boundary - no checkout was created",
        "Rerun the check when the invocation is not being cancelled.",
      ),
    );
    return gate(violations);
  }

  let repoStat: ReturnType<typeof statSync>;
  try {
    repoStat = statSync(repo);
  } catch {
    violations.push(
      violation(
        "high",
        "worktree.commit.repo-invalid",
        `repo "${repo}" does not exist or cannot be inspected - the boundary check needs an accessible checkout directory`,
        "Pass an existing absolute directory that is a Git checkout, then rerun.",
      ),
    );
    return gate(violations);
  }
  if (!repoStat.isDirectory()) {
    violations.push(
      violation(
        "high",
        "worktree.commit.repo-invalid",
        `repo "${repo}" is not a directory - the boundary check needs a checkout directory, not a file`,
        "Pass an existing absolute directory that is a Git checkout, then rerun.",
      ),
    );
    return gate(violations);
  }

  const resolvedEnv = await resolveBoundaryEnv(gitPath, repo, signal);
  if (!resolvedEnv.ok) {
    if (resolvedEnv.cancelled) {
      violations.push(cancelledViolation("while resolving the repository-local Git environment"));
      return gate(violations);
    }
    violations.push(
      violation(
        "high",
        "worktree.commit.env-unresolved",
        `cannot resolve the repository-local Git environment with git rev-parse --local-env-vars: ${resolvedEnv.detail}`,
        "Ensure the gitPath used for this check is a supported Git that forwards `git rev-parse --local-env-vars` completely (fix the wrapper), then rerun.",
      ),
    );
    return gate(violations);
  }
  const env = resolvedEnv.env;
  const git = (args: readonly string[], sig?: AbortSignal) => boundaryGit(gitPath, repo, args, env, sig);

  const top = await git(["rev-parse", "--show-toplevel"], signal);
  if (!top.ok) {
    if (top.cancelled) {
      violations.push(cancelledViolation("while resolving the repository"));
      return gate(violations);
    }
    violations.push(
      violation(
        "high",
        "worktree.commit.repo-invalid",
        `cannot use repo "${repo}" as a Git checkout: ${top.detail}`,
        `Pass an accessible checkout whose root resolves with git -C ${shellQuote(repo)} rev-parse --show-toplevel, then rerun.`,
      ),
    );
    return gate(violations);
  }

  if (base.includes("\u0000") || head.includes("\u0000")) {
    violations.push(
      violation(
        "high",
        "worktree.commit.range-invalid",
        `range base/head contains a NUL byte (base ${JSON.stringify(input.base ?? "")}, head ${JSON.stringify(input.head ?? "")}) - no Git argument can carry it`,
        "Remove the NUL byte from base/head and rerun with existing commit refs.",
      ),
    );
    return gate(violations);
  }
  if (base === "" || head === "") {
    violations.push(
      violation(
        "high",
        "worktree.commit.range-invalid",
        `range base/head is empty (base ${JSON.stringify(input.base ?? "")}, head ${JSON.stringify(input.head ?? "")}) - a boundary range needs both ends`,
        "Pass base as the ancestor of the first validated commit and head as the commit whose history is being validated.",
      ),
    );
    return gate(violations);
  }

  const shas: { base: string; head: string } = { base: "", head: "" };
  for (const [label, ref] of [
    ["base", base],
    ["head", head],
  ] as const) {
    const rev = await git(["rev-parse", "--verify", `${ref}^{commit}`], signal);
    if (!rev.ok) {
      if (rev.cancelled) {
        violations.push(cancelledViolation("while resolving the range endpoints"));
        return gate(violations);
      }
      violations.push(
        violation(
          "high",
          "worktree.commit.range-invalid",
          `range ${label} ${JSON.stringify(ref)} does not resolve to a commit: ${rev.detail}`,
          `Pass an existing commit or branch for ${label} (git -C ${shellQuote(repo)} rev-parse --verify ${shellQuote(ref)}^{commit}).`,
        ),
      );
      return gate(violations);
    }
    shas[label] = rev.stdout.trim().split(/\r?\n/)[0] ?? "";
  }
  const { base: baseSha, head: headSha } = shas;
  const short = (sha: string): string => sha.slice(0, 12);

  const ancestor = await git(["merge-base", "--is-ancestor", baseSha, headSha], signal);
  if (!ancestor.ok) {
    if (ancestor.cancelled) {
      violations.push(cancelledViolation("while checking range ancestry"));
      return gate(violations);
    }
    violations.push(
      violation(
        "high",
        ancestor.timedOut ? "worktree.commit.range-timeout" : "worktree.commit.range-invalid",
        ancestor.timedOut
          ? `the ancestry check for "${base}..${head}" did not finish within ${gitProbeTimeoutMs()}ms (${ancestor.detail}) - the repository is too large for the probe bound`
          : ancestor.status === 1
            ? `base "${base}" (${short(baseSha)}) is not an ancestor of head "${head}" (${short(headSha)}) - a commit-boundary range needs predecessor semantics (base..head)`
            : `cannot test whether base "${base}" is an ancestor of head "${head}": ${ancestor.detail}`,
        ancestor.timedOut
          ? `Raise MSTAR_GIT_PROBE_TIMEOUT_MS (up to ${MAX_TIMER_MS} ms) and rerun, or validate a range in a smaller checkout.`
          : "Pass base as an ancestor of head (the merge-base, or the parent of the first commit that needs boundary validation), then rerun.",
      ),
    );
    return gate(violations);
  }

  const listed = await git(["rev-list", "--topo-order", "--reverse", `${baseSha}..${headSha}`], signal);
  if (!listed.ok) {
    if (listed.cancelled) {
      violations.push(cancelledViolation("while enumerating the range"));
      return gate(violations);
    }
    if (listed.timedOut) {
      violations.push(
        violation(
          "high",
          "worktree.commit.range-timeout",
          `the commit walk for "${base}..${head}" did not finish within ${gitProbeTimeoutMs()}ms (${listed.detail}) - the repository or the range is too large for the probe bound`,
          `Raise MSTAR_GIT_PROBE_TIMEOUT_MS (up to ${MAX_TIMER_MS} ms) or narrow base..head, then rerun.`,
        ),
      );
      return gate(violations);
    }
    if (listed.overflowed) {
      violations.push(
        violation(
          "high",
          "worktree.commit.range-too-large",
          `range "${base}..${head}" produced more commit ids than the ${COMMIT_BOUNDARY_GIT_BUFFER}-byte id budget holds (the matrix ceiling is ${COMMIT_BOUNDARY_MAX_MATRIX} commits) - refusing instead of trusting a truncated walk`,
          `Narrow base..head to fewer commits per run or split it into slices, then rerun each slice; the Git id budget is fixed.`,
        ),
      );
      return gate(violations);
    }
    violations.push(
      violation(
        "high",
        "worktree.commit.range-invalid",
        `cannot enumerate the commits in "${base}..${head}": ${listed.detail}`,
        `Inspect the range with git -C ${shellQuote(repo)} rev-list --topo-order --reverse ${short(baseSha)}..${short(headSha)} and correct base/head, then rerun.`,
      ),
    );
    return gate(violations);
  }
  const commits = listed.stdout.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (commits.length === 0) {
    violations.push(
      violation(
        "high",
        "worktree.commit.range-empty",
        `range "${base}..${head}" contains no commits - both ends resolve to ${short(baseSha)}, so there is no boundary to validate`,
        "Point base at the predecessor of the first commit that needs validation, or skip the boundary check when nothing needs validating.",
      ),
    );
    return gate(violations);
  }
  if (commits.length > maxCommits) {
    violations.push(
      violation(
        "high",
        "worktree.commit.range-too-large",
        `range "${base}..${head}" has ${commits.length} commits, above the admitted maxCommits=${maxCommits} - refusing instead of running an unbounded boundary matrix`,
        commits.length > COMMIT_BOUNDARY_MAX_MATRIX
          ? `Narrow base..head or split it into slices; ${commits.length} commits exceed the ${COMMIT_BOUNDARY_MAX_MATRIX}-commit ceiling, so raising maxCommits cannot admit them.`
          : `Raise maxCommits to at least ${commits.length} (up to ${COMMIT_BOUNDARY_MAX_MATRIX}), or split base..head into smaller slices and validate each slice; rerun per slice.`,
      ),
    );
    return gate(violations);
  }

  for (let index = 0; index < commits.length; index++) {
    const sha = commits[index]!;
    const position = `${index + 1}/${commits.length}`;
    if (isCancelled()) {
      violations.push(
        violation(
          "high",
          "worktree.commit.cancelled",
          `the commit-boundary check was cancelled before boundary ${position} (${short(sha)}) - later commits were not checked`,
          "Rerun the check when the invocation is not being cancelled; boundaries checked before this point stay valid.",
        ),
      );
      break;
    }
    let dir: string;
    try {
      dir = mkdtempSync(join(tmpdir(), "mstar-commit-boundary-"));
    } catch (error) {
      violations.push(
        violation(
          "high",
          "worktree.commit.temp-dir-failed",
          `cannot create a temporary directory for commit ${position} (${short(sha)}): ${(error as { message?: string }).message ?? "mkdtemp failed"}`,
          "Make the system temporary directory usable (TMPDIR, free space, write permission), then rerun; nothing was checked out and no existing worktree was touched.",
        ),
      );
      return gate(violations);
    }
    const worktree = join(dir, "wt");
    let red: ValidationResult | null = null;
    let cleanup: ValidationResult | null = null;
    try {
      const added = await git(["worktree", "add", "--detach", worktree, sha], signal);
      if (!added.ok) {
        red = added.cancelled
          ? cancelledViolation(`during the checkout of boundary ${position} (${short(sha)})`)
          : violation(
              "high",
              "worktree.commit.checkout-failed",
              `cannot check out commit ${position} (${short(sha)}) in a temporary detached worktree: ${added.detail}`,
              `Verify the checkout works with git -C ${shellQuote(repo)} worktree add --detach <path> ${short(sha)}, then rerun.`,
            );
      } else {
        const run = await boundaryCommand(testCommand, worktree, commandTimeout, env, signal);
        const output = boundaryOutputTail(run.output);
        const detail = output === "" ? " with no output" : `; output tail: ${output}`;
        if (run.error !== undefined) {
          red = violation(
            "high",
            "worktree.commit.failed",
            `commit ${position} (${short(sha)}) is red: testCommand ${JSON.stringify(testCommand)} could not start: ${run.error}${detail}`,
            "Check that the command can run in this environment, then rerun.",
          );
        } else if (run.cancelled) {
          red = violation(
            "high",
            "worktree.commit.cancelled",
            `the commit-boundary check was cancelled during boundary ${position} (${short(sha)}); ${terminationNote(run.termination)} and this boundary is not certified${detail}`,
            "Rerun the check when the invocation is not being cancelled; cleanup of this boundary's temporary worktree is still attempted and any leftover is reported separately.",
          );
        } else if (run.timedOut) {
          red = violation(
            "high",
            "worktree.commit.timeout",
            `commit ${position} (${short(sha)}) timed out after ${commandTimeout}ms (${terminationNote(run.termination)}) running testCommand ${JSON.stringify(testCommand)}${detail}`,
            "Raise timeoutMs for this boundary (a scoped command should finish well inside it) or narrow testCommand, then rerun.",
          );
        } else if (run.overflowed) {
          red = violation(
            "high",
            "worktree.commit.failed",
            `commit ${position} (${short(sha)}) is red: testCommand ${JSON.stringify(testCommand)} exceeded the ${COMMIT_BOUNDARY_MAX_BUFFER}-byte output bound${detail}`,
            "Make the scoped command quieter (or narrow its scope) so a failing boundary stays readable, then rerun.",
          );
        } else if (run.status !== 0) {
          const outcome = run.status === null ? `was killed by ${run.signal ?? "a signal"}` : `exited ${run.status}`;
          red = violation(
            "high",
            "worktree.commit.failed",
            `commit ${position} (${short(sha)}) is red: testCommand ${JSON.stringify(testCommand)} ${outcome} in its fresh detached worktree${detail}`,
            `Inspect git -C ${shellQuote(repo)} show --stat ${short(sha)}, then fix that commit (or squash the interleaved history) so the command passes from a clean checkout. Install/build prerequisites belong in testCommand.`,
          );
        }
      }
    } finally {
      let leftoverWorktreeDir = false;
      let leftoverParentDir = false;
      let leftoverRegistration = false;
      let registrationChecked = true;
      let detail = "";
      const removed = await git(["worktree", "remove", "--force", worktree]);
      try {
        rmdirSync(dir);
      } catch {}
      leftoverParentDir = existsSync(dir);
      leftoverWorktreeDir = existsSync(worktree);
      if (!removed.ok) {
        const listed = await git(["worktree", "list", "--porcelain"]);
        const marker = basename(dir);
        if (!listed.ok) registrationChecked = false;
        else leftoverRegistration = listed.stdout.split(/\r?\n/).some((line) => line.startsWith("worktree ") && line.includes(marker));
        detail = removed.detail;
      }
      const leftoverDir = leftoverWorktreeDir || leftoverParentDir;
      if (leftoverDir || leftoverRegistration || !registrationChecked) {
        const findings = [
          leftoverWorktreeDir ? `directory ${JSON.stringify(worktree)} still exists` : "",
          !leftoverWorktreeDir && leftoverParentDir ? `temporary directory ${JSON.stringify(dir)} still exists` : "",
          leftoverRegistration ? "its Git registration is still present" : "",
          !registrationChecked ? `its Git registration could not be checked (${detail})` : "",
        ].filter((part) => part !== "");
        const removeCommand = `git -C ${shellQuote(repo)} worktree remove --force ${shellQuote(worktree)}`;
        const pruneCommand = `git -C ${shellQuote(repo)} worktree unlock ${shellQuote(worktree)} then git -C ${shellQuote(repo)} worktree prune`;
        cleanup = violation(
          "high",
          "worktree.commit.cleanup-failed",
          `temporary worktree for commit ${position} (${short(sha)}) was not fully removed: ${findings.join("; ")}${detail === "" ? "" : ` (${detail})`}`,
          leftoverRegistration || !registrationChecked
            ? `Clear the leftover registration with ${removeCommand}; when the directory is already gone or the worktree is locked, run ${pruneCommand}. Delete any remaining directory afterwards.`
            : `Delete the leftover ${leftoverWorktreeDir ? `directory ${shellQuote(worktree)} and its parent ${shellQuote(dir)}` : `directory ${shellQuote(dir)}`}; its Git registration is already gone.`,
        );
      }
    }
    if (isCancelled()) {
      if (red !== null && red.code === "worktree.commit.cancelled") violations.push(red);
      else {
        violations.push(
          cancelledViolation(
            `during or after boundary ${position} (${short(sha)}); cleanup was attempted and any leftover is reported separately`,
          ),
        );
      }
      if (cleanup !== null) violations.push(cleanup);
      break;
    }
    if (red !== null) violations.push(red);
    if (cleanup !== null) violations.push(cleanup);
    if (red !== null || cleanup !== null) break;
  }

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
    return gate(violations); // one empty — nothing to compare (retained contract)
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
