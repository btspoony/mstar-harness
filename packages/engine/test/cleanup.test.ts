import { describe, expect, test } from "bun:test";
import { planWorktreeCleanup, type CleanupFacts, type CleanupTarget } from "../src/domains/workflow/cleanup.js";
import type { WorkflowSnapshot } from "../src/domains/workflow/workflow.js";

const TIP_MERGED = "1111111111111111111111111111111111111111";
const TIP_OTHER = "2222222222222222222222222222222222222222";
const TIP_MOVED = "3333333333333333333333333333333333333333";

const MAIN_WT = "/repo";
const INT_WT = "/repo/.worktrees/iter-parent";

function snap(overrides: Partial<WorkflowSnapshot> & Pick<WorkflowSnapshot, "id" | "type" | "status">): WorkflowSnapshot {
  return {
    schema_version: 1,
    started_at: "2026-09-12",
    updated_at: "2026-09-12",
    plans: [],
    ...overrides,
  };
}

function worktree(
  path: string,
  branch: string | null,
  extra: {
    isMain?: boolean;
    clean?: boolean;
    locked?: boolean;
    detachedTipProven?: boolean;
    operation?: CleanupFacts["worktrees"][number]["operation"];
  } = {},
) {
  return {
    path,
    branch,
    isMain: extra.isMain ?? false,
    clean: extra.clean ?? true,
    locked: extra.locked ?? false,
    ...(extra.detachedTipProven === undefined ? {} : { detachedTipProven: extra.detachedTipProven }),
    ...(extra.operation === undefined ? {} : { operation: extra.operation }),
  };
}

function target(overrides: Partial<CleanupTarget> & Pick<CleanupTarget, "kind" | "ref" | "branch">): CleanupTarget {
  return { tip: TIP_MERGED, owner: null, ...overrides };
}

/** Running parent iteration: Done plan-1, InProgress plan-2, InReview plan-6, unmerged-Done plan-5. */
const iterParent = snap({
  id: "iter-parent",
  type: "iteration",
  status: "running",
  branch: { base: "main", target: "main" },
  delivery: { head_ref: "iteration/iter-parent" },
  delivery_worktree_path: INT_WT,
  plans: [
    { id: "plan-1", status: "Done", metadata: { working_branch: "feature/plan-1", worktree_path: "/repo/.worktrees/plan-1" } },
    {
      id: "plan-2",
      status: "InProgress",
      metadata: { worktree_path: "/repo/.worktrees/plan-2", working_branch: "feature/plan-2" },
    },
    { id: "plan-5", status: "Done", metadata: { working_branch: "feature/plan-5", worktree_path: "/repo/.worktrees/plan-5" } },
    { id: "plan-6", status: "InReview", metadata: { working_branch: "feature/plan-6" } },
  ],
});

function lane1Facts(worktrees: ReturnType<typeof worktree>[]): CleanupFacts {
  return {
    targets: [],
    worktrees,
    snapshots: [iterParent],
    defaultBranch: "main",
    mergedLocalBranches: {
      main: ["main", "iteration/iter-parent"],
      "iteration/iter-parent": ["feature/plan-1", "iteration/iter-parent"],
    },
    remoteEvidence: [],
    openPullRequestBases: [],
    openPullRequestProbeRefs: [],
  };
}

describe("planWorktreeCleanup", () => {
  test("keeps the main worktree and protected refs (default branch + every explicit branch.base)", () => {
    const soloDone = snap({
      id: "plan-solo",
      type: "plan",
      status: "completed",
      ended_at: "2026-09-12",
      branch: { base: "release/9", target: "main" },
    });
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
      snapshots: [iterParent, soloDone],
      targets: [
        target({ kind: "worktree", ref: MAIN_WT, branch: "main", owner: null }),
        target({ kind: "local-branch", ref: "main", branch: "main", owner: null }),
        target({ kind: "remote-branch", ref: "origin/main", branch: "main", owner: null }),
        target({ kind: "local-branch", ref: "release/9", branch: "release/9", owner: null }),
      ],
    };
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "worktree", ref: MAIN_WT, verdict: "keep", reason: "cleanup.keep.main-worktree" },
      { kind: "local-branch", ref: "main", verdict: "keep", reason: "cleanup.keep.protected-ref" },
      { kind: "remote-branch", ref: "origin/main", verdict: "keep", reason: "cleanup.keep.protected-ref" },
      { kind: "local-branch", ref: "release/9", verdict: "keep", reason: "cleanup.keep.protected-ref" },
    ]);
  });

  test("refuses the non-terminal integration owner without refusing its Done children (active-parent/Done-child eligibility)", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
      targets: [
        target({ kind: "local-branch", ref: "iteration/iter-parent", branch: "iteration/iter-parent", owner: { workflowId: "iter-parent" } }),
        target({ kind: "worktree", ref: INT_WT, branch: "iteration/iter-parent", owner: { workflowId: "iter-parent" } }),
        target({ kind: "local-branch", ref: "feature/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
      ],
    };
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "local-branch", ref: "iteration/iter-parent", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
      { kind: "worktree", ref: INT_WT, verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
      { kind: "local-branch", ref: "feature/plan-1", verdict: "remove", reason: "cleanup.remove.merged" },
    ]);
  });
  test("stopped lifecycle row does not block a completed owner's cleanup target", () => {
    const completed = snap({
      id: "completed-owner",
      type: "iteration",
      status: "completed",
      ended_at: "2026-09-13",
      branch: { base: "main", integration: "main", target: "main" },
      plans: [{ id: "plan-done", status: "Done", metadata: { working_branch: "feature/done", worktree_path: "/repo/.worktrees/done" } }],
    });
    const stopped = snap({
      id: "stopped-owner",
      type: "iteration",
      status: "stopped",
      ended_at: "2026-09-13",
      branch: { base: "main", target: "main" },
      plans: [{ id: "plan-stale", status: "InProgress", metadata: { working_branch: "feature/done", worktree_path: "/repo/.worktrees/done" } }],
    });
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree("/repo/.worktrees/done", "feature/done")]),
      snapshots: [completed, stopped],
      targets: [target({ kind: "worktree", ref: "/repo/.worktrees/done", branch: "feature/done", owner: { workflowId: "completed-owner", planId: "plan-done" } })],
      mergedLocalBranches: { main: ["main", "feature/done"] },
    };
    expect(planWorktreeCleanup(completed, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/done", verdict: "remove", reason: "cleanup.remove.merged" },
    ]);
  });

  test("running lifecycle non-Done row still blocks a cleanup target", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree("/repo/.worktrees/plan-2", "feature/plan-2")]),
      targets: [target({ kind: "worktree", ref: "/repo/.worktrees/plan-2", branch: "feature/plan-2", owner: { workflowId: "iter-parent", planId: "plan-2" } })],
    };
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/plan-2", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
  });

  test("removes the owned attached worktree while its branch stays refused as checked-out until replan", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree("/repo/.worktrees/plan-1", "feature/plan-1")]),
      targets: [
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
        target({ kind: "local-branch", ref: "feature/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
      ],
    };
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/plan-1", verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "local-branch", ref: "feature/plan-1", verdict: "refuse", reason: "cleanup.refuse.checked-out" },
    ]);
  });

  test("refuses non-Done row ownership targets by recorded path and branch", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree("/repo/.worktrees/plan-2", "feature/plan-2")]),
      targets: [
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-2", branch: "feature/plan-2", owner: { workflowId: "iter-parent", planId: "plan-2" } }),
        target({ kind: "local-branch", ref: "feature/plan-2", branch: "feature/plan-2", owner: { workflowId: "iter-parent", planId: "plan-2" } }),
      ],
    };
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/plan-2", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
      { kind: "local-branch", ref: "feature/plan-2", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
  });

  test("refuses targets referenced by an active integration merge lease, before the non-terminal check", () => {
    const iterMerging = snap({
      id: "iter-m",
      type: "iteration",
      status: "running",
      branch: { base: "main", integration: "iteration/iter-m", target: "main" },
      integration_merge_lease: { holder: "pm", claimed_at: "2026-09-12", plan_id: "plan-7", source_branch: "feature/plan-7", target_branch: "iteration/iter-m" },
      plans: [{ id: "plan-7", status: "Done", metadata: { working_branch: "feature/plan-7" } }],
    });
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
      snapshots: [iterMerging],
      targets: [
        target({ kind: "local-branch", ref: "feature/plan-7", branch: "feature/plan-7", owner: { workflowId: "iter-m", planId: "plan-7" } }),
        target({ kind: "local-branch", ref: "iteration/iter-m", branch: "iteration/iter-m", owner: { workflowId: "iter-m" } }),
      ],
    };
    expect(planWorktreeCleanup(iterMerging, facts)).toEqual([
      { kind: "local-branch", ref: "feature/plan-7", verdict: "refuse", reason: "cleanup.refuse.active-lease" },
      { kind: "local-branch", ref: "iteration/iter-m", verdict: "refuse", reason: "cleanup.refuse.active-lease" },
    ]);
  });

  test("refuses foreign ownership for worktrees and branches (owner null)", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
      targets: [
        target({ kind: "worktree", ref: "/repo/.worktrees/foreign", branch: "feature/foreign", owner: null }),
        target({ kind: "local-branch", ref: "feature/orphan", branch: "feature/orphan", owner: null }),
      ],
    };
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/foreign", verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" },
      { kind: "local-branch", ref: "feature/orphan", verdict: "refuse", reason: "cleanup.refuse.foreign-branch" },
    ]);
  });

  test("refuses dirty and locked worktrees", () => {
    const iterParentWithDone34: WorkflowSnapshot = {
      ...iterParent,
      plans: [
        ...iterParent.plans,
        { id: "plan-3", status: "Done", metadata: { working_branch: "feature/plan-3", worktree_path: "/repo/.worktrees/plan-3" } },
        { id: "plan-4", status: "Done", metadata: { working_branch: "feature/plan-4", worktree_path: "/repo/.worktrees/plan-4" } },
      ],
    };
    const facts: CleanupFacts = {
      ...lane1Facts([
        worktree(MAIN_WT, "main", { isMain: true }),
        worktree("/repo/.worktrees/plan-3", "feature/plan-3", { clean: false }),
        worktree("/repo/.worktrees/plan-4", "feature/plan-4", { locked: true }),
      ]),
      snapshots: [iterParentWithDone34],
      mergedLocalBranches: {
        ...lane1Facts([]).mergedLocalBranches,
        "iteration/iter-parent": ["feature/plan-1", "feature/plan-3", "feature/plan-4", "iteration/iter-parent"],
      },
      targets: [
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-3", branch: "feature/plan-3", owner: { workflowId: "iter-parent", planId: "plan-3" } }),
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-4", branch: "feature/plan-4", owner: { workflowId: "iter-parent", planId: "plan-4" } }),
      ],
    };
    expect(planWorktreeCleanup(iterParentWithDone34, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/plan-3", verdict: "refuse", reason: "cleanup.refuse.dirty-worktree" },
      { kind: "worktree", ref: "/repo/.worktrees/plan-4", verdict: "refuse", reason: "cleanup.refuse.locked-worktree" },
    ]);
  });

  test("refuses a non-Done row's branch even without an active lease", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
      targets: [
        target({ kind: "local-branch", ref: "feature/plan-6", branch: "feature/plan-6", owner: { workflowId: "iter-parent", planId: "plan-6" } }),
      ],
    };
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "local-branch", ref: "feature/plan-6", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
  });

  test("refuses a local branch without matching merged membership at its correct base", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
      targets: [
        target({ kind: "local-branch", ref: "feature/plan-5", branch: "feature/plan-5", owner: { workflowId: "iter-parent", planId: "plan-5" } }),
      ],
    };
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "local-branch", ref: "feature/plan-5", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
    ]);
  });

  test("standalone plan requires terminal close first and evaluates evidence against branch.target", () => {
    const soloRunning = snap({ id: "plan-solo", type: "plan", status: "running", branch: { base: "main", target: "main" } });
    const soloDone = snap({ id: "plan-solo", type: "plan", status: "completed", ended_at: "2026-09-12", branch: { base: "main", target: "main" } });
    const base: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
      mergedLocalBranches: { main: ["main", "feature/solo"] },
    };
    const runningRefused = planWorktreeCleanup(soloRunning, {
      ...base,
      snapshots: [soloRunning],
      targets: [target({ kind: "local-branch", ref: "feature/solo", branch: "feature/solo", owner: { workflowId: "plan-solo" } })],
    });
    expect(runningRefused).toEqual([
      { kind: "local-branch", ref: "feature/solo", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
    const doneEligible = planWorktreeCleanup(soloDone, {
      ...base,
      snapshots: [soloDone],
      targets: [target({ kind: "local-branch", ref: "feature/solo", branch: "feature/solo", owner: { workflowId: "plan-solo" } })],
    });
    expect(doneEligible).toEqual([{ kind: "local-branch", ref: "feature/solo", verdict: "remove", reason: "cleanup.remove.merged" }]);
  });

  test("removes the terminal integration worktree while its branch stays refused as checked-out until replan", () => {
    const iterDone = snap({
      id: "iter-done",
      type: "iteration",
      status: "completed",
      ended_at: "2026-09-12",
      branch: { base: "main", target: "main" },
      delivery: { head_ref: "iteration/iter-done" },
      delivery_worktree_path: "/repo/.worktrees/iter-done",
    });
    const facts: CleanupFacts = {
      targets: [
        target({ kind: "worktree", ref: "/repo/.worktrees/iter-done", branch: "iteration/iter-done", owner: { workflowId: "iter-done" } }),
        target({ kind: "local-branch", ref: "iteration/iter-done", branch: "iteration/iter-done", owner: { workflowId: "iter-done" } }),
      ],
      worktrees: [worktree(MAIN_WT, "main", { isMain: true }), worktree("/repo/.worktrees/iter-done", "iteration/iter-done")],
      snapshots: [iterDone, iterParent],
      defaultBranch: "main",
      mergedLocalBranches: {
        main: ["main", "iteration/iter-done"],
        "iteration/iter-parent": ["feature/plan-1", "iteration/iter-parent"],
      },
      remoteEvidence: [],
      openPullRequestBases: [],
      openPullRequestProbeRefs: [],
    };
    expect(planWorktreeCleanup(iterDone, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/iter-done", verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "local-branch", ref: "iteration/iter-done", verdict: "refuse", reason: "cleanup.refuse.checked-out" },
    ]);
  });

  test("integration branch + remote evidence after the worktree removal replan: merged, known-unmerged, ancestor-only, moved tip, missing evidence", () => {
    const iterDone = snap({
      id: "iter-done",
      type: "iteration",
      status: "completed",
      ended_at: "2026-09-12",
      branch: { base: "main", target: "main" },
      delivery: { head_ref: "iteration/iter-done" },
      delivery_worktree_path: "/repo/.worktrees/iter-done",
    });
    const facts: CleanupFacts = {
      targets: [
        target({ kind: "local-branch", ref: "iteration/iter-done", branch: "iteration/iter-done", owner: { workflowId: "iter-done" } }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-done", branch: "iteration/iter-done", tip: TIP_MERGED, owner: { workflowId: "iter-done" } }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-unmerged", branch: "iteration/iter-unmerged", tip: TIP_MERGED, owner: { workflowId: "iter-done" } }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-ancestor-only", branch: "iteration/iter-ancestor-only", tip: TIP_MERGED, owner: { workflowId: "iter-done" } }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-no-ancestor", branch: "iteration/iter-no-ancestor", tip: TIP_MERGED, owner: { workflowId: "iter-done" } }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-squashed", branch: "iteration/iter-squashed", tip: TIP_OTHER, owner: { workflowId: "iter-done" } }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-moved", branch: "iteration/iter-moved", tip: TIP_MOVED, owner: { workflowId: "iter-done" } }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-no-evidence", branch: "iteration/iter-no-evidence", tip: TIP_MERGED, owner: { workflowId: "iter-done" } }),
      ],
      worktrees: [worktree(MAIN_WT, "main", { isMain: true })],
      snapshots: [iterDone, iterParent],
      defaultBranch: "main",
      mergedLocalBranches: {
        main: ["main", "iteration/iter-done"],
        "iteration/iter-parent": ["feature/plan-1", "iteration/iter-parent"],
      },
      remoteEvidence: [
        { branch: "iteration/iter-done", tip: TIP_MERGED, base: "main", ancestor: true, prMerged: true },
        { branch: "iteration/iter-unmerged", tip: TIP_MERGED, base: "main", ancestor: true, prMerged: false },
        { branch: "iteration/iter-ancestor-only", tip: TIP_MERGED, base: "main", ancestor: true, prMerged: null },
        { branch: "iteration/iter-no-ancestor", tip: TIP_MERGED, base: "main", ancestor: false, prMerged: null },
        { branch: "iteration/iter-squashed", tip: TIP_OTHER, base: "main", ancestor: false, prMerged: true },
        { branch: "iteration/iter-moved", tip: TIP_MERGED, base: "main", ancestor: true, prMerged: true },
      ],
      openPullRequestBases: [],
      openPullRequestProbeRefs: [],
    };
    expect(planWorktreeCleanup(iterDone, facts)).toEqual([
      { kind: "local-branch", ref: "iteration/iter-done", verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "remote-branch", ref: "origin/iteration/iter-done", verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "remote-branch", ref: "origin/iteration/iter-unmerged", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
      { kind: "remote-branch", ref: "origin/iteration/iter-ancestor-only", verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "remote-branch", ref: "origin/iteration/iter-no-ancestor", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
      { kind: "remote-branch", ref: "origin/iteration/iter-squashed", verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "remote-branch", ref: "origin/iteration/iter-moved", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
      { kind: "remote-branch", ref: "origin/iteration/iter-no-evidence", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
    ]);
  });

  test("emits one decision per target in input order and never mutates facts", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree("/repo/.worktrees/plan-1", "feature/plan-1")]),
      targets: [
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
        target({ kind: "local-branch", ref: "feature/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
        target({ kind: "worktree", ref: MAIN_WT, branch: "main", owner: null }),
        target({ kind: "local-branch", ref: "feature/orphan", branch: "feature/orphan", owner: null }),
      ],
    };
    const before = structuredClone(facts);
    const decisions = planWorktreeCleanup(iterParent, facts);
    expect(decisions.map((d) => `${d.kind}:${d.ref}:${d.verdict}:${d.reason}`)).toEqual([
      `worktree:/repo/.worktrees/plan-1:remove:cleanup.remove.merged`,
      `local-branch:feature/plan-1:refuse:cleanup.refuse.checked-out`,
      `worktree:/repo:keep:cleanup.keep.main-worktree`,
      `local-branch:feature/orphan:refuse:cleanup.refuse.foreign-branch`,
    ]);
    expect(facts).toEqual(before);
  });
});

describe("merged evidence and open-PR probe scoping", () => {
    test("local branch squash-merge proof requires exact branch, tip, and base with prMerged true while ancestor membership still removes", () => {
      const iterDone = snap({
        id: "iter-done",
        type: "iteration",
        status: "completed",
        ended_at: "2026-09-12",
        branch: { base: "main", integration: "iteration/iter-done", target: "main" },
        delivery: { head_ref: "iteration/iter-done" },
        plans: [{ id: "plan-a", status: "Done", metadata: { working_branch: "feature/plan-a" } }],
      });
      const owner = { workflowId: "iter-done", planId: "plan-a" };
      const facts: CleanupFacts = {
        ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
        snapshots: [iterDone],
        mergedLocalBranches: {
          main: ["main", "iteration/iter-done"],
          "iteration/iter-done": ["feature/ancestor", "iteration/iter-done"],
        },
        localEvidence: [
          { branch: "feature/plan-a", tip: TIP_OTHER, base: "iteration/iter-done", prMerged: true },
          { branch: "feature/moved", tip: TIP_OTHER, base: "iteration/iter-done", prMerged: true },
          { branch: "feature/other", tip: TIP_OTHER, base: "iteration/iter-done", prMerged: true },
          { branch: "feature/unmatched-base", tip: TIP_OTHER, base: "main", prMerged: true },
          { branch: "feature/pr-unmerged", tip: TIP_OTHER, base: "iteration/iter-done", prMerged: false },
        ],
        targets: [
          target({ kind: "local-branch", ref: "feature/plan-a", branch: "feature/plan-a", tip: TIP_OTHER, owner }),
          target({ kind: "local-branch", ref: "feature/moved", branch: "feature/moved", tip: TIP_MOVED, owner }),
          target({ kind: "local-branch", ref: "feature/unmatched-branch", branch: "feature/unmatched-branch", tip: TIP_OTHER, owner }),
          target({ kind: "local-branch", ref: "feature/unmatched-base", branch: "feature/unmatched-base", tip: TIP_OTHER, owner }),
          target({ kind: "local-branch", ref: "feature/missing", branch: "feature/missing", tip: TIP_OTHER, owner }),
          target({ kind: "local-branch", ref: "feature/pr-unmerged", branch: "feature/pr-unmerged", tip: TIP_OTHER, owner }),
          target({ kind: "local-branch", ref: "feature/ancestor", branch: "feature/ancestor", tip: TIP_MERGED, owner }),
        ],
      };
      expect(planWorktreeCleanup(iterDone, facts)).toEqual([
        { kind: "local-branch", ref: "feature/plan-a", verdict: "remove", reason: "cleanup.remove.merged" },
        { kind: "local-branch", ref: "feature/moved", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
        { kind: "local-branch", ref: "feature/unmatched-branch", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
        { kind: "local-branch", ref: "feature/unmatched-base", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
        { kind: "local-branch", ref: "feature/missing", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
        { kind: "local-branch", ref: "feature/pr-unmerged", verdict: "refuse", reason: "cleanup.refuse.unmerged" },
        { kind: "local-branch", ref: "feature/ancestor", verdict: "remove", reason: "cleanup.remove.merged" },
      ]);
    });

    test("a layer ref attributed to its naming workflow removes with branch.target evidence", () => {
      const iterDone = snap({
        id: "iter-done",
        type: "iteration",
        status: "completed",
        ended_at: "2026-09-12",
        branch: { base: "main", integration: "iteration/iter-done", target: "main" },
      });
      const facts: CleanupFacts = {
        ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
        snapshots: [iterDone],
        mergedLocalBranches: { main: ["main", "iteration-stack/iter-done/s01"] },
        targets: [
          // see skills/mstar-iteration/references/pr-stack.md — CLI attribution names {workflowId}, no planId.
          target({ kind: "local-branch", ref: "iteration-stack/iter-done/s01", branch: "iteration-stack/iter-done/s01", owner: { workflowId: "iter-done" } }),
        ],
      };
      // see skills/mstar-iteration/references/pr-stack.md — no planId, so
      // mergedEvidenceBase resolves branch.target and membership carries remove.
      expect(planWorktreeCleanup(iterDone, facts)).toEqual([
        { kind: "local-branch", ref: "iteration-stack/iter-done/s01", verdict: "remove", reason: "cleanup.remove.merged" },
      ]);
    });

    test("a branch that is an open PR's base refuses, and an unverified probe refuses the same way", () => {
      const iterDone = snap({
        id: "iter-done",
        type: "iteration",
        status: "completed",
        ended_at: "2026-09-12",
        branch: { base: "main", integration: "iteration/iter-done", target: "main" },
      });
      const layer = target({ kind: "local-branch", ref: "iteration-stack/iter-done/s02", branch: "iteration-stack/iter-done/s02", owner: { workflowId: "iter-done" } });
      const shared: CleanupFacts = {
        ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
        snapshots: [iterDone],
        mergedLocalBranches: { main: ["main", "iteration-stack/iter-done/s02"] },
        targets: [layer],
      };
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — merged evidence passes, but the open-PR-base rule fires first.
      expect(planWorktreeCleanup(iterDone, { ...shared, openPullRequestBases: ["iteration-stack/iter-done/s02"], openPullRequestProbeRefs: ["iteration-stack/iter-done/s02"] })).toEqual([
        { kind: "local-branch", ref: "iteration-stack/iter-done/s02", verdict: "refuse", reason: "cleanup.refuse.open-pr-base" },
      ]);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — null = probe unverified, fail closed with the same code on the probed ref.
      expect(planWorktreeCleanup(iterDone, { ...shared, openPullRequestBases: null, openPullRequestProbeRefs: ["iteration-stack/iter-done/s02"] })).toEqual([
        { kind: "local-branch", ref: "iteration-stack/iter-done/s02", verdict: "refuse", reason: "cleanup.refuse.open-pr-base" },
      ]);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a layer that is nobody's open base still removes.
      expect(planWorktreeCleanup(iterDone, { ...shared, openPullRequestBases: ["feature/other"], openPullRequestProbeRefs: ["iteration-stack/iter-done/s02"] })).toEqual([
        { kind: "local-branch", ref: "iteration-stack/iter-done/s02", verdict: "remove", reason: "cleanup.remove.merged" },
      ]);
    });

    test("an unverified probe refuses only the probed layer ref; a verified probe still covers every branch candidate", () => {
      const iterDone = snap({
        id: "iter-done",
        type: "iteration",
        status: "completed",
        ended_at: "2026-09-12",
        branch: { base: "main", target: "main" },
        delivery: { head_ref: "iteration/iter-done" },
        plans: [{ id: "plan-a", status: "Done", metadata: { working_branch: "feature/plan-a" } }],
      });
      const layer = target({ kind: "local-branch", ref: "iteration-stack/iter-done/s01", branch: "iteration-stack/iter-done/s01", owner: { workflowId: "iter-done" } });
      const feature = target({ kind: "local-branch", ref: "feature/plan-a", branch: "feature/plan-a", owner: { workflowId: "iter-done", planId: "plan-a" } });
      const shared: CleanupFacts = {
        ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true })]),
        snapshots: [iterDone],
        mergedLocalBranches: {
          main: ["main", "iteration/iter-done", "iteration-stack/iter-done/s01"],
          "iteration/iter-done": ["feature/plan-a", "iteration/iter-done"],
        },
        openPullRequestProbeRefs: ["iteration-stack/iter-done/s01"],
        targets: [layer, feature],
      };
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — an
      // unverified probe fails closed on the probed layer ref only; the ordinary
      // merged plan branch it shares the run with still removes.
      expect(planWorktreeCleanup(iterDone, { ...shared, openPullRequestBases: null })).toEqual([
        { kind: "local-branch", ref: "iteration-stack/iter-done/s01", verdict: "refuse", reason: "cleanup.refuse.open-pr-base" },
        { kind: "local-branch", ref: "feature/plan-a", verdict: "remove", reason: "cleanup.remove.merged" },
      ]);
      // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
      // verified probe's base list covers every branch candidate, so an ordinary
      // branch that is an open PR's base refuses too.
      expect(planWorktreeCleanup(iterDone, { ...shared, openPullRequestBases: ["feature/plan-a"] })).toEqual([
        { kind: "local-branch", ref: "iteration-stack/iter-done/s01", verdict: "remove", reason: "cleanup.remove.merged" },
        { kind: "local-branch", ref: "feature/plan-a", verdict: "refuse", reason: "cleanup.refuse.open-pr-base" },
      ]);
    });

    test("the open-PR-base refusal does not apply to worktree candidates", () => {
      const iterDone = snap({
        id: "iter-done",
        type: "iteration",
        status: "completed",
        ended_at: "2026-09-12",
        branch: { base: "main", integration: "iteration/iter-done", target: "main" },
      });
      const facts: CleanupFacts = {
        ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree("/repo/.worktrees/iter-done", "iteration-stack/iter-done/s01")]),
        snapshots: [iterDone],
        openPullRequestBases: ["iteration-stack/iter-done/s01"],
        openPullRequestProbeRefs: ["iteration-stack/iter-done/s01"],
        targets: [
          target({ kind: "worktree", ref: "/repo/.worktrees/iter-done", branch: "iteration-stack/iter-done/s01", owner: { workflowId: "iter-done" } }),
        ],
      };
      expect(planWorktreeCleanup(iterDone, facts)).toEqual([
        { kind: "worktree", ref: "/repo/.worktrees/iter-done", verdict: "remove", reason: "cleanup.remove.merged" },
      ]);
    });
});

describe("recorded checkout retention", () => {
  const OP_WT = "/repo/.worktrees/op";
  const OP_WT_ALT = "/repo/.worktrees/op-alt";
  const OP_WT_PLAN = "/repo/.worktrees/op-plan";
  const none = (overrides: Partial<NonNullable<CleanupFacts["worktrees"][number]["operation"]>> = {}) => ({
    active: [],
    released: [],
    changed: [],
    protective: [],
    ...overrides,
  });
  const iterOp = snap({
    id: "iter-op",
    type: "iteration",
    status: "running",
    branch: { base: "main", target: "main" },
    delivery: { head_ref: "iteration-stack/iter-op/s01" },
    operation_checkouts: [
      {
        path: OP_WT,
        purpose: "validation",
        state: "released",
        head: TIP_MERGED,
        branch: null,
        reason: "holder released the checkout",
        recorded_at: "2026-09-12T00:00:00.000Z",
        released_at: "2026-09-12T01:00:00.000Z",
      },
    ],
    plans: [],
  });

  test("a released operation checkout removes inside its running iteration while that workflow's layer ref stays non-terminal", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([
        worktree(MAIN_WT, "main", { isMain: true }),
        worktree(OP_WT, null, { detachedTipProven: true, operation: none({ released: ["iter-op"] }) }),
      ]),
      snapshots: [iterOp],
      targets: [
        target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-op" } }),
        target({ kind: "local-branch", ref: "iteration-stack/iter-op/s01", branch: "iteration-stack/iter-op/s01", owner: { workflowId: "iter-op" } }),
      ],
    };
    expect(planWorktreeCleanup(iterOp, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "local-branch", ref: "iteration-stack/iter-op/s01", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
  });

  test("an active operation record retains the checkout even when its workflow is terminal", () => {
    const iterDone = snap({
      id: "iter-done",
      type: "iteration",
      status: "completed",
      ended_at: "2026-09-12",
      branch: { base: "main", integration: "iteration/iter-done", target: "main" },
      plans: [{ id: "plan-a", status: "Done", metadata: { working_branch: "feature/plan-a", worktree_path: OP_WT } }],
    });
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree(OP_WT, null, { operation: none({ active: ["iter-done"] }) })]),
      snapshots: [iterDone],
      targets: [target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-done" } })],
    };
    expect(planWorktreeCleanup(iterDone, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.operation-active" },
    ]);
  });

  test("a released record whose checkout moved retains it as residue", () => {
    const iterDone = snap({
      id: "iter-done",
      type: "iteration",
      status: "completed",
      ended_at: "2026-09-12",
      branch: { base: "main", integration: "iteration/iter-done", target: "main" },
    });
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree(OP_WT, null, { operation: none({ changed: ["iter-done"] }) })]),
      snapshots: [iterDone],
      targets: [target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-done" } })],
    };
    expect(planWorktreeCleanup(iterDone, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.operation-changed" },
    ]);
  });

  test("rule 4 keeps its own order: a revisable protection outranks an active record, which outranks a moved release", () => {
    // see packages/engine/src/domains/workflow/cleanup.ts (planWorktreeCleanup rule 4) — the three claim kinds are read
    // protective, active, changed, and each returns its own machine code, so a reordering changes the reason these assert.
    const iterDone = snap({
      id: "iter-done",
      type: "iteration",
      status: "completed",
      ended_at: "2026-09-12",
      branch: { base: "main", integration: "iteration/iter-done", target: "main" },
    });
    const factsWith = (operation: NonNullable<CleanupFacts["worktrees"][number]["operation"]>): CleanupFacts => ({
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree(OP_WT, null, { operation })]),
      snapshots: [iterDone],
      targets: [target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-done" } })],
    });
    expect(planWorktreeCleanup(iterDone, factsWith(none({
      protective: [{ workflowId: "iter-done", planId: "plan-a", revisable: true }],
      active: ["iter-done"],
      changed: ["iter-done"],
    })))).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.protective-path" },
    ]);
    expect(planWorktreeCleanup(iterDone, factsWith(none({ active: ["iter-done"], changed: ["iter-done"] })))).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.operation-active" },
    ]);
    expect(planWorktreeCleanup(iterDone, factsWith(none({ changed: ["iter-done"] })))).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.operation-changed" },
    ]);
  });

  test("an explicit protective path outlives its row's Done status while its workflow can still revise it, before ownership", () => {
    const iterLive = snap({
      id: "iter-live",
      type: "iteration",
      status: "running",
      branch: { base: "main", target: "main" },
      plans: [
        {
          id: "plan-a",
          status: "Done",
          metadata: { working_branch: "feature/plan-a", cleanup_protective_worktree_paths: [OP_WT] },
        },
      ],
    });
    const facts: CleanupFacts = {
      ...lane1Facts([
        worktree(MAIN_WT, "main", { isMain: true }),
        worktree(OP_WT, "feature/plan-a", { operation: none({ protective: [{ workflowId: "iter-live", planId: "plan-a", revisable: true }] }) }),
      ]),
      snapshots: [iterLive],
      targets: [
        target({ kind: "worktree", ref: OP_WT, branch: "feature/plan-a", owner: null }),
      ],
    };
    expect(planWorktreeCleanup(iterLive, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.protective-path" },
    ]);
  });

  test("a closed workflow's protective claim is not a refusal: its rows hold no supported clear path, so ownership decides", () => {
    const iterDone = snap({
      id: "iter-done",
      type: "iteration",
      status: "completed",
      ended_at: "2026-09-12",
      branch: { base: "main", integration: "iteration/iter-done", target: "main" },
      plans: [
        {
          id: "plan-a",
          status: "Done",
          metadata: { working_branch: "feature/plan-a", cleanup_protective_worktree_paths: [OP_WT] },
        },
      ],
    });
    const facts: CleanupFacts = {
      ...lane1Facts([
        worktree(MAIN_WT, "main", { isMain: true }),
        worktree(OP_WT, "feature/plan-a", { operation: none({ protective: [{ workflowId: "iter-done", planId: "plan-a", revisable: false }] }) }),
      ]),
      snapshots: [iterDone],
      targets: [
        target({ kind: "worktree", ref: OP_WT, branch: "feature/plan-a", owner: null }),
      ],
    };
    expect(planWorktreeCleanup(iterDone, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" },
    ]);
  });

  test("a release releases only its own workflow's lifecycle obstacle: a sibling row claim and a plan-scoped owner still refuse", () => {
    const iterSibling = snap({
      id: "iter-sibling",
      type: "iteration",
      status: "running",
      branch: { base: "main", target: "main" },
      plans: [{ id: "plan-s", status: "InProgress", metadata: { working_branch: "feature/plan-s", worktree_path: OP_WT } }],
    });
    const iterStale = snap({
      id: "iter-stale",
      type: "iteration",
      status: "completed",
      ended_at: "2026-09-12",
      branch: { base: "main", integration: "iteration/iter-stale", target: "main" },
      plans: [{ id: "plan-x", status: "InProgress", metadata: { working_branch: "feature/plan-x", worktree_path: OP_WT_PLAN } }],
    });
    const facts: CleanupFacts = {
      ...lane1Facts([
        worktree(MAIN_WT, "main", { isMain: true }),
        worktree(OP_WT, null, { detachedTipProven: true, operation: none({ released: ["iter-op"] }) }),
        worktree(OP_WT_ALT, null, { detachedTipProven: true, operation: none({ released: ["iter-op"] }) }),
        worktree(OP_WT_PLAN, "feature/plan-x", { operation: none({ released: ["iter-stale"] }) }),
      ]),
      snapshots: [iterOp, iterSibling, iterStale],
      targets: [
        target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-op" } }),
        target({ kind: "worktree", ref: OP_WT_ALT, branch: "", owner: { workflowId: "iter-op" } }),
        target({ kind: "worktree", ref: OP_WT_PLAN, branch: "feature/plan-x", owner: { workflowId: "iter-stale", planId: "plan-x" } }),
      ],
    };
    expect(planWorktreeCleanup(iterOp, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
      { kind: "worktree", ref: OP_WT_ALT, verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "worktree", ref: OP_WT_PLAN, verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
  });

  test("a detached tip no ref holds still refuses unreferenced-commit whatever the release says", () => {
    const facts: CleanupFacts = {
      ...lane1Facts([worktree(MAIN_WT, "main", { isMain: true }), worktree(OP_WT, null, { detachedTipProven: false, operation: none({ released: ["iter-op"] }) })]),
      snapshots: [iterOp],
      targets: [
        target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-op" } }),
        target({ kind: "local-branch", ref: "iteration-stack/iter-op/s01", branch: "iteration-stack/iter-op/s01", owner: { workflowId: "iter-op" } }),
      ],
    };
    expect(planWorktreeCleanup(iterOp, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" },
      { kind: "local-branch", ref: "iteration-stack/iter-op/s01", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
  });
});
