/**
 * Engine cleanup module — pure worktree/branch cleanup planner.
 * Contract: see skills/mstar-branch-worktree/references/worktree-cleanup.md
 *
 * `planWorktreeCleanup` is the ONE planner ( — no `planBranchCleanup`, no
 * injected callback/git probe, no IO/time/env access): immutable facts in,
 * one stable decision per candidate out, in input order, facts never
 * mutated. The CLI alone probes Git/state and applies current decisions;
 * the planner only classifies.
 *
 * Behavior contract (locked):
 * - Locked interface block, candidate ownership/attribution, decision
 *   precedence, two timing lanes and every `cleanup.*` machine code are a
 *   stable contract: consumers match on the exact codes, so both codes and
 *   precedence may only change as a deliberate contract update.
 * - Reuses the P1 canonical snapshot shape (`WorkflowSnapshot`) and the P2
 *   terminal predicate (`isTerminalSnapshot`); snapshot/terminal semantics
 *   are never re-derived here.
 *
 * Locked decision precedence (first match wins):
 *   1. main-worktree keep            → cleanup.keep.main-worktree
 *   2. default/base-ref keep         → cleanup.keep.protected-ref
 *   3. active execution/merge lease  → cleanup.refuse.active-lease
 *   4. recorded checkout retention   → cleanup.refuse.protective-path /
 *                                      cleanup.refuse.operation-active /
 *                                      cleanup.refuse.operation-changed
 *   5. missing/foreign ownership     → cleanup.refuse.foreign-worktree /
 *                                      cleanup.refuse.foreign-branch
 *   6. non-terminal integration or non-Done plan
 *                                    → cleanup.refuse.non-terminal
 *   7. branch checked out anywhere   → cleanup.refuse.checked-out
 *   8. open PR base (unverified fails closed on the
 *      probed layer refs only)       → cleanup.refuse.open-pr-base
 *   9. unmerged/missing evidence     → cleanup.refuse.unmerged
 *  10. dirty/locked worktree         → cleanup.refuse.dirty-worktree /
 *                                      cleanup.refuse.locked-worktree /
 *                                      cleanup.refuse.unreferenced-commit
 *                                      (a detached eligible tip no ref holds)
 *  11. eligible                      → cleanup.remove.merged
 *
 * Guard scoping locked by the spec: the checked-out guard applies to branch
 * deletion (local and remote candidates), never to removal of the eligible
 * owned worktree (otherwise physical cleanup could never remove a normal
 * attached worktree — dry-run correctly prints worktree `remove` plus its
 * branch `refuse` until the post-removal re-plan). Merged evidence is a
 * branch-deletion precondition; removing a clean owned worktree loses no
 * commits, so worktree decisions are gated by ownership/eligibility and
 * cleanliness/lock only. Non-terminal delivery worktrees and
 * non-Done plan/track branches stay protected across ALL supplied
 * lifecycles, not only the selected one; a main worktree is never removed
 * and its branch candidate is independently protected by the ordinary
 * rules.
 *
 * Rule 4 reads the recorded-checkout facts the CLI attributed to each live
 * path (`CleanupFacts.worktrees[].operation`): an explicit row protection, a
 * still-active operation record, or a released record whose checkout moved
 * each retain it. A protection refuses only while the protecting workflow can
 * still revise it (`revisable`): the clear path is that workflow's own row
 * metadata edit, and a closed lifecycle offers none, so it never refuses. A
 * released record that still matches the live head and
 * branch releases ONLY its own workflow's non-terminal obstacle in rule 6 —
 * never another row's protection, another workflow's claim, or a branch
 * candidate (see skills/mstar-branch-worktree/references/worktree-cleanup.md).
 *
 * Only a path's CURRENT operation records are attributed: every active record,
 * or else the greatest `recorded_at` released cohort (an equal timestamp stays
 * one cohort). An older released record is superseded history — it neither
 * owns nor retains the checkout, whatever its lifecycle status.
 */
import { isTerminalSnapshot, type WorkflowSnapshot } from "./workflow.js";

export type CleanupTargetKind = "worktree" | "local-branch" | "remote-branch";
export type CleanupTarget = {
  kind: CleanupTargetKind;
  ref: string;
  branch: string;
  tip: string;
  owner: { workflowId: string; planId?: string } | null;
};
export type CleanupDecision = {
  kind: CleanupTargetKind;
  ref: string;
  verdict: "remove" | "keep" | "refuse";
  reason: string;
};
/**
 * The recorded ownership one live checkout resolves to. The CLI attributes it
 * because only it can canonicalize a recorded path against Git's own listing.
 * Only the path's CURRENT operation records appear here: every active record,
 * or else the greatest `recorded_at` released cohort, with ties kept together.
 * An older released record is superseded history, so it neither claims the
 * path nor classifies as changed.
 *
 * `released` names a workflow whose released record still matches this
 * checkout's live head and branch; `changed` names one whose record no longer
 * matches, which keeps the checkout residue until it is reactivated or
 * released again.
 */
export type CleanupOperationClaims = {
  active: readonly string[];
  released: readonly string[];
  changed: readonly string[];
  /**
   * see packages/engine/src/application/execution-coordination.ts (protectionEdit) — one row's
   * `metadata.cleanup_protective_worktree_paths` claim on this path. `revisable` says whether the protecting
   * workflow can still revise that metadata: a closed lifecycle is frozen by the engine, so its rows hold no
   * supported way to release the claim and it must not become a refusal.
   */
  protective: readonly { workflowId: string; planId?: string; revisable: boolean }[];
};
export type CleanupFacts = {
  targets: readonly CleanupTarget[];
  worktrees: readonly {
    path: string;
    branch: string | null;
    isMain: boolean;
    clean: boolean;
    locked: boolean;
    detachedTipProven?: boolean;
    operation?: CleanupOperationClaims;
  }[];
  snapshots: readonly WorkflowSnapshot[];
  defaultBranch: string;
  mergedLocalBranches: Readonly<Record<string, readonly string[]>>;
  remoteEvidence: readonly {
    branch: string;
    tip: string;
    base: string;
    ancestor: boolean;
    prMerged: boolean | null;
  }[];
  /** Exact local squash-merge PR proof rows: one row accepts only the same `{branch, tip, base}` with `prMerged: true` — see skills/mstar-branch-worktree/references/worktree-cleanup.md. */
  localEvidence?: readonly {
    branch: string;
    tip: string;
    base: string;
    prMerged: boolean;
  }[];
  /** Open PR base refs (`gh pr list`); `null` = probe unverified, fail closed on `openPullRequestProbeRefs` only — see skills/mstar-branch-worktree/references/worktree-cleanup.md. */
  openPullRequestBases: readonly string[] | null;
  /** see skills/mstar-branch-worktree/references/worktree-cleanup.md — the layer-ref candidates whose presence spawned the open-PR probe; an unverified (`null`) probe refuses exactly this set, never unrelated branch candidates. */
  openPullRequestProbeRefs: readonly string[];
};

/** see skills/mstar-branch-worktree/SKILL.md - Stable machine codes ( — § "Stable machine codes"; never renamed ad hoc). */
const REASON = {
  keepMainWorktree: "cleanup.keep.main-worktree",
  keepProtectedRef: "cleanup.keep.protected-ref",
  refuseActiveLease: "cleanup.refuse.active-lease",
  refuseForeignWorktree: "cleanup.refuse.foreign-worktree",
  refuseForeignBranch: "cleanup.refuse.foreign-branch",
  refuseNonTerminal: "cleanup.refuse.non-terminal",
  refuseCheckedOut: "cleanup.refuse.checked-out",
  refuseUnmerged: "cleanup.refuse.unmerged",
  refuseDirtyWorktree: "cleanup.refuse.dirty-worktree",
  refuseLockedWorktree: "cleanup.refuse.locked-worktree",
  refuseOpenPrBase: "cleanup.refuse.open-pr-base",
  refuseUnreferencedCommit: "cleanup.refuse.unreferenced-commit",
  refuseProtectivePath: "cleanup.refuse.protective-path",
  refuseOperationActive: "cleanup.refuse.operation-active",
  refuseOperationChanged: "cleanup.refuse.operation-changed",
  removeMerged: "cleanup.remove.merged",
} as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** see skills/mstar-branch-worktree/SKILL.md - Plan rows match their canonical id. */
function rowMatchesPlanId(row: unknown, planId: string): row is Record<string, unknown> {
  return isPlainObject(row) && row.id === planId;
}

/** see skills/mstar-branch-worktree/SKILL.md
 * The safety-check universe: every supplied lifecycle plus the selected one
 * ( — `facts.snapshots` includes the selected snapshot; keep that promise
 * even against a malformed caller).
 */
function safetySnapshots(snapshot: WorkflowSnapshot, facts: CleanupFacts): readonly WorkflowSnapshot[] {
  return facts.snapshots.some((doc) => doc.id === snapshot.id) ? facts.snapshots : [...facts.snapshots, snapshot];
}

/** see skills/mstar-branch-worktree/SKILL.md - Resolve the attributed owner's lifecycle snapshot; `undefined` = unresolvable. */
function ownerSnapshot(
  snapshots: readonly WorkflowSnapshot[],
  snapshot: WorkflowSnapshot,
  owner: NonNullable<CleanupTarget["owner"]>,
): WorkflowSnapshot | undefined {
  return snapshots.find((doc) => doc.id === owner.workflowId) ?? (owner.workflowId === snapshot.id ? snapshot : undefined);
}

/** see skills/mstar-branch-worktree/SKILL.md
 * Rule 3 — any active integration merge attempt referencing the target.
 * Plan row ownership is ordinary metadata and is handled by the non-terminal
 * guard below rather than a per-plan lease.
 */
function integrationMutexRefusesTarget(snapshots: readonly WorkflowSnapshot[], target: CleanupTarget): boolean {
  for (const doc of snapshots) {
    const merge = doc.integration_merge_lease;
    if (merge && (merge.source_branch === target.branch || merge.target_branch === target.branch)) return true;
  }
  return false;
}

/** see skills/mstar-branch-worktree/SKILL.md - Rule 2 — default branch or any explicit `branch.base` across all snapshots. */
function protectedRefReason(snapshots: readonly WorkflowSnapshot[], facts: CleanupFacts, target: CleanupTarget): string | null {
  if (target.branch === facts.defaultBranch) return REASON.keepProtectedRef;
  for (const doc of snapshots) {
    if (doc.branch?.base === target.branch) return REASON.keepProtectedRef;
  }
  return null;
}

/**
 * Rule 6 — non-terminal protection across ALL supplied lifecycles: a
 * non-terminal lifecycle's delivery worktree and each non-Done row's working
 * branch, worktree and track branches refuse independently of attribution.
 * `releasedOwner` exempts only the owning workflow's own lifecycle obstacle:
 * every row-level claim above and every sibling lifecycle still refuses.
 * see docs/knowledge/tooling-decisions/worktree-cleanup-evidence-bounds-and-scope.md
 */
function nonTerminalRefuses(
  snapshots: readonly WorkflowSnapshot[],
  target: CleanupTarget,
  ownerDoc: WorkflowSnapshot | undefined,
  releasedOwner: boolean,
): boolean {
  for (const doc of snapshots) {
    if (isTerminalSnapshot(doc)) continue;
    if (!Array.isArray(doc.plans)) continue;
    for (const row of doc.plans) {
      if (!isPlainObject(row) || row.status === "Done") continue;
      const meta = row.metadata;
      if (isPlainObject(meta)) {
        if (meta.working_branch === target.branch) return true;
        if (meta.worktree_path === target.ref) return true;
        if (Array.isArray(meta.track_branches) && meta.track_branches.includes(target.branch)) return true;
      }
    }
  }
  if (ownerDoc === undefined) return true;
  if (releasedOwner && target.owner?.planId === undefined) return false;
  if (target.owner?.planId !== undefined) {
    const planId = target.owner.planId;
    let row: Record<string, unknown> | undefined;
    for (const candidate of ownerDoc.plans) {
      if (rowMatchesPlanId(candidate, planId)) {
        row = candidate;
        break;
      }
    }
    if (!row || row.status !== "Done") return true;
    if (ownerDoc.type === "plan") return !isTerminalSnapshot(ownerDoc);
    return false;
  }
  return !isTerminalSnapshot(ownerDoc);
}

function mergedEvidenceBase(ownerDoc: WorkflowSnapshot, owner: NonNullable<CleanupTarget["owner"]>): string | null {
  if (owner.planId !== undefined && ownerDoc.type === "iteration") return ownerDoc.delivery?.head_ref ?? null;
  return ownerDoc.branch?.target ?? null;
}

/** see skills/mstar-branch-worktree/SKILL.md
 * Rule 9 — matching merged evidence for branch candidates.
 * Local: exact `git branch --merged <base>` membership OR exact
 * `localEvidence` row matching `{branch, tip, base}` with `prMerged: true`;
 * a moved, unmatched, missing, or `prMerged: false` row never matches and
 * refuses unless ancestor membership applies. Remote: the evidence must
 * bind the same branch incarnation `{branch, tip, base}` — an old merged PR
 * or stale ancestry for a moved ref matches nothing and refuses;
 * `prMerged: false` refuses even with ancestry, `null` (no PR record)
 * permits the verified ancestor-only historical-residue route.
 */
function mergedEvidenceRefuses(
  facts: CleanupFacts,
  ownerDoc: WorkflowSnapshot,
  owner: NonNullable<CleanupTarget["owner"]>,
  target: CleanupTarget,
): boolean {
  const base = mergedEvidenceBase(ownerDoc, owner);
  if (base === null || base === "") return true;
  if (target.kind === "local-branch") {
    const merged = facts.mergedLocalBranches[base];
    if (Array.isArray(merged) && merged.includes(target.ref)) return false;
    const evidence = (facts.localEvidence ?? []).find(
      (entry) => entry.branch === target.branch && entry.tip === target.tip && entry.base === base,
    );
    return evidence?.prMerged !== true;
  }
  if (target.kind === "remote-branch") {
    const evidence = facts.remoteEvidence.find(
      (entry) => entry.branch === target.branch && entry.tip === target.tip && entry.base === base,
    );
    if (!evidence) return true;
    if (evidence.prMerged === false) return true;
    if (evidence.prMerged === true) return false;
    return !evidence.ancestor;
  }
  return false; // see skills/mstar-branch-worktree/SKILL.md - worktree removal is not gated by merged evidence ( — see module header)
}

/**
 * Pure cleanup planner ( — locked interface). Consumes immutable facts,
 * returns exactly one decision per candidate in input order, never mutates
 * its inputs and never touches Git, the filesystem, the clock or the
 * environment.
 */
export function planWorktreeCleanup(snapshot: WorkflowSnapshot, facts: CleanupFacts): CleanupDecision[] {
  const snapshots = safetySnapshots(snapshot, facts);
  return facts.targets.map((target): CleanupDecision => {
    const decide = (verdict: CleanupDecision["verdict"], reason: string): CleanupDecision => ({
      kind: target.kind,
      ref: target.ref,
      verdict,
      reason,
    });
    // see skills/mstar-branch-worktree/SKILL.md - 1. main-worktree keep — a main worktree is never removed.
    if (target.kind === "worktree" && facts.worktrees.some((wt) => wt.path === target.ref && wt.isMain)) {
      return decide("keep", REASON.keepMainWorktree);
    }
    // see skills/mstar-branch-worktree/SKILL.md - 2. default/base-ref keep — protected regardless of lifecycle state.
    const protectedReason = protectedRefReason(snapshots, facts, target);
    if (protectedReason !== null) return decide("keep", protectedReason);
    // see skills/mstar-branch-worktree/SKILL.md - 3. an active workflow integration merge mutex, across all snapshots.
    if (integrationMutexRefusesTarget(snapshots, target)) return decide("refuse", REASON.refuseActiveLease);
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md - 4. recorded checkout retention: an explicit row
    // protection outlives its row's status while its workflow can still revise it, an active operation record still owns
    // the checkout, and a released record's moved checkout is residue. Each is independent of ownership ambiguity pruning.
    const operation = target.kind === "worktree" ? facts.worktrees.find((wt) => wt.path === target.ref)?.operation : undefined;
    if (operation !== undefined) {
      if (operation.protective.some((claim) => claim.revisable)) return decide("refuse", REASON.refuseProtectivePath);
      if (operation.active.length > 0) return decide("refuse", REASON.refuseOperationActive);
      if (operation.changed.length > 0) return decide("refuse", REASON.refuseOperationChanged);
    }
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md - 5. missing/foreign ownership — `owner` is the CLI's verified
    // attribution; unknown/ambiguous is `null`, never inferred.
    if (target.owner === null) {
      return decide("refuse", target.kind === "worktree" ? REASON.refuseForeignWorktree : REASON.refuseForeignBranch);
    }
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md - Past this point `target.owner` is non-null; resolve its lifecycle once.
    const ownerDoc = ownerSnapshot(snapshots, snapshot, target.owner);
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md - 6. non-terminal integration or non-Done plan, across all lifecycles.
    const releasedOwner = operation !== undefined && operation.released.includes(target.owner.workflowId);
    if (nonTerminalRefuses(snapshots, target, ownerDoc, releasedOwner)) return decide("refuse", REASON.refuseNonTerminal);
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md - 7. branch checked out anywhere — branch deletion only; the eligible
    // owned attached worktree is removed first, then the branch re-plans.
    if (target.kind !== "worktree" && facts.worktrees.some((wt) => wt.branch !== null && wt.branch === target.branch)) {
      return decide("refuse", REASON.refuseCheckedOut);
    }
    // 8. open-PR-base refuse — branch candidates only; an unverified probe
    // fails closed on the probed layer refs alone, never on unrelated
    // candidates — see skills/mstar-branch-worktree/references/worktree-cleanup.md.
    if (target.kind !== "worktree" &&
      (facts.openPullRequestBases === null ? facts.openPullRequestProbeRefs.includes(target.branch) : facts.openPullRequestBases.includes(target.branch))) {
      return decide("refuse", REASON.refuseOpenPrBase);
    }
    // 9. unmerged/missing merge evidence — branch candidates only (ownerless
    // targets already refused at rule 5) — see
    // skills/mstar-branch-worktree/references/worktree-cleanup.md.
    if (target.kind !== "worktree" && ownerDoc !== undefined && mergedEvidenceRefuses(facts, ownerDoc, target.owner, target)) {
      return decide("refuse", REASON.refuseUnmerged);
    }
    // 10. dirty/locked worktree — a missing probe record fails closed — see
    // skills/mstar-branch-worktree/references/worktree-cleanup.md.
    if (target.kind === "worktree") {
      const record = facts.worktrees.find((wt) => wt.path === target.ref);
      if (!record || !record.clean) return decide("refuse", REASON.refuseDirtyWorktree);
      if (record.locked) return decide("refuse", REASON.refuseLockedWorktree);
      if (record.detachedTipProven === false) return decide("refuse", REASON.refuseUnreferencedCommit);
    }
    // 11. owned, eligible, protected-state checks passed — see skills/mstar-branch-worktree/references/worktree-cleanup.md.
    return decide("remove", REASON.removeMerged);
  });
}
