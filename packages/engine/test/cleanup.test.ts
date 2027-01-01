import { describe, expect, test } from "bun:test";
import { planWorktreeCleanup, type CleanupFacts, type CleanupTarget } from "../src/domains/run/cleanup.js";
import type { WorkflowSnapshot } from "../src/domains/run/workflow.js";
import { recoveryFor } from "../src/kernel/refusal-recovery.js";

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

const iterParent = snap({
  id: "iter-parent",
  type: "iteration",
  status: "running",
  branch: { base: "main", target: "main" },
  delivery: { head_ref: "iteration/iter-parent" },
  delivery_worktree_path: INT_WT,
  plans: [
    { id: "plan-1", status: "Done", metadata: { working_branch: "feature/plan-1", worktree_path: "/repo/.worktrees/plan-1" } },
    { id: "plan-2", status: "InProgress", metadata: { worktree_path: "/repo/.worktrees/plan-2", working_branch: "feature/plan-2" } },
    { id: "plan-5", status: "Done", metadata: { working_branch: "feature/plan-5", worktree_path: "/repo/.worktrees/plan-5" } },
    { id: "plan-6", status: "InReview", metadata: { working_branch: "feature/plan-6" } },
  ],
});

function factsOf(
  targets: CleanupTarget[],
  extra: Partial<CleanupFacts> = {},
  extraWorktrees: ReturnType<typeof worktree>[] = [],
): CleanupFacts {
  return {
    targets,
    worktrees: [worktree(MAIN_WT, "main", { isMain: true }), ...extraWorktrees],
    snapshots: [iterParent],
    defaultBranch: "main",
    mergedLocalBranches: {
      main: ["main", "iteration/iter-parent"],
      "iteration/iter-parent": ["feature/plan-1", "iteration/iter-parent"],
    },
    remoteEvidence: [],
    openPullRequestBases: [],
    openPullRequestProbeRefs: [],
    ...extra,
  };
}

const iterDone = (extra: Partial<WorkflowSnapshot> = {}) =>
  snap({
    id: "iter-done",
    type: "iteration",
    status: "completed",
    ended_at: "2026-09-12",
    branch: { base: "main", integration: "iteration/iter-done", target: "main" },
    ...extra,
  });

const opClaims = (overrides: Partial<NonNullable<CleanupFacts["worktrees"][number]["operation"]>> = {}) => ({
  active: [],
  released: [],
  changed: [],
  protective: [],
  ...overrides,
});

describe("planWorktreeCleanup", () => {
  test("keeps the main worktree and protected refs (default branch + every explicit branch.base)", () => {
    const soloDone = snap({
      id: "plan-solo",
      type: "plan",
      status: "completed",
      ended_at: "2026-09-12",
      branch: { base: "release/9", target: "main" },
    });
    const facts = factsOf(
      [
        target({ kind: "worktree", ref: MAIN_WT, branch: "main" }),
        target({ kind: "local-branch", ref: "main", branch: "main" }),
        target({ kind: "remote-branch", ref: "origin/main", branch: "main" }),
        target({ kind: "local-branch", ref: "release/9", branch: "release/9" }),
      ],
      { snapshots: [iterParent, soloDone] },
    );
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "worktree", ref: MAIN_WT, verdict: "keep", reason: "cleanup.keep.main-worktree" },
      { kind: "local-branch", ref: "main", verdict: "keep", reason: "cleanup.keep.protected-ref" },
      { kind: "remote-branch", ref: "origin/main", verdict: "keep", reason: "cleanup.keep.protected-ref" },
      { kind: "local-branch", ref: "release/9", verdict: "keep", reason: "cleanup.keep.protected-ref" },
    ]);
  });

  test("refuses the non-terminal integration owner without refusing its Done children (active-parent/Done-child eligibility)", () => {
    const facts = factsOf([
      target({ kind: "local-branch", ref: "iteration/iter-parent", branch: "iteration/iter-parent", owner: { workflowId: "iter-parent" } }),
      target({ kind: "worktree", ref: INT_WT, branch: "iteration/iter-parent", owner: { workflowId: "iter-parent" } }),
      target({ kind: "local-branch", ref: "feature/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
    ]);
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
    const facts = factsOf(
      [target({ kind: "worktree", ref: "/repo/.worktrees/done", branch: "feature/done", owner: { workflowId: "completed-owner", planId: "plan-done" } })],
      { snapshots: [completed, stopped], mergedLocalBranches: { main: ["main", "feature/done"] } },
      [worktree("/repo/.worktrees/done", "feature/done")],
    );
    expect(planWorktreeCleanup(completed, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/done", verdict: "remove", reason: "cleanup.remove.merged" },
    ]);
  });

  test("removes the owned attached worktree while its branch stays refused as checked-out until replan", () => {
    const facts = factsOf(
      [
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
        target({ kind: "local-branch", ref: "feature/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
      ],
      {},
      [worktree("/repo/.worktrees/plan-1", "feature/plan-1")],
    );
    expect(planWorktreeCleanup(iterParent, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/plan-1", verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "local-branch", ref: "feature/plan-1", verdict: "refuse", reason: "cleanup.refuse.checked-out" },
    ]);
  });

  test.each([
    {
      name: "refuses non-Done row ownership targets by recorded path and branch",
      targets: [
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-2", branch: "feature/plan-2", owner: { workflowId: "iter-parent", planId: "plan-2" } }),
        target({ kind: "local-branch", ref: "feature/plan-2", branch: "feature/plan-2", owner: { workflowId: "iter-parent", planId: "plan-2" } }),
      ],
      extraWorktrees: [worktree("/repo/.worktrees/plan-2", "feature/plan-2")],
      expected: [
        { kind: "worktree", ref: "/repo/.worktrees/plan-2", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
        { kind: "local-branch", ref: "feature/plan-2", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
      ],
    },
    {
      name: "refuses foreign ownership for worktrees and branches (owner null)",
      targets: [
        target({ kind: "worktree", ref: "/repo/.worktrees/foreign", branch: "feature/foreign" }),
        target({ kind: "local-branch", ref: "feature/orphan", branch: "feature/orphan" }),
      ],
      extraWorktrees: [],
      expected: [
        { kind: "worktree", ref: "/repo/.worktrees/foreign", verdict: "refuse", reason: "cleanup.refuse.foreign-worktree" },
        { kind: "local-branch", ref: "feature/orphan", verdict: "refuse", reason: "cleanup.refuse.foreign-branch" },
      ],
    },
    {
      name: "refuses a non-Done row's branch even without an active lease",
      targets: [target({ kind: "local-branch", ref: "feature/plan-6", branch: "feature/plan-6", owner: { workflowId: "iter-parent", planId: "plan-6" } })],
      extraWorktrees: [],
      expected: [{ kind: "local-branch", ref: "feature/plan-6", verdict: "refuse", reason: "cleanup.refuse.non-terminal" }],
    },
    {
      name: "refuses a local branch without matching merged membership at its correct base",
      targets: [target({ kind: "local-branch", ref: "feature/plan-5", branch: "feature/plan-5", owner: { workflowId: "iter-parent", planId: "plan-5" } })],
      extraWorktrees: [],
      expected: [{ kind: "local-branch", ref: "feature/plan-5", verdict: "refuse", reason: "cleanup.refuse.unmerged" }],
    },
  ])("$name", ({ targets, extraWorktrees, expected }) => {
    expect(planWorktreeCleanup(iterParent, factsOf(targets, {}, extraWorktrees))).toEqual(expected);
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
    const facts = factsOf(
      [
        target({ kind: "local-branch", ref: "feature/plan-7", branch: "feature/plan-7", owner: { workflowId: "iter-m", planId: "plan-7" } }),
        target({ kind: "local-branch", ref: "iteration/iter-m", branch: "iteration/iter-m", owner: { workflowId: "iter-m" } }),
      ],
      { snapshots: [iterMerging] },
    );
    expect(planWorktreeCleanup(iterMerging, facts)).toEqual([
      { kind: "local-branch", ref: "feature/plan-7", verdict: "refuse", reason: "cleanup.refuse.active-lease" },
      { kind: "local-branch", ref: "iteration/iter-m", verdict: "refuse", reason: "cleanup.refuse.active-lease" },
    ]);
  });

  test("refuses dirty and locked worktrees", () => {
    const iterWith34: WorkflowSnapshot = {
      ...iterParent,
      plans: [
        ...iterParent.plans,
        { id: "plan-3", status: "Done", metadata: { working_branch: "feature/plan-3", worktree_path: "/repo/.worktrees/plan-3" } },
        { id: "plan-4", status: "Done", metadata: { working_branch: "feature/plan-4", worktree_path: "/repo/.worktrees/plan-4" } },
      ],
    };
    const facts = factsOf(
      [
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-3", branch: "feature/plan-3", owner: { workflowId: "iter-parent", planId: "plan-3" } }),
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-4", branch: "feature/plan-4", owner: { workflowId: "iter-parent", planId: "plan-4" } }),
      ],
      {
        snapshots: [iterWith34],
        mergedLocalBranches: { main: ["main", "iteration/iter-parent"], "iteration/iter-parent": ["feature/plan-1", "feature/plan-3", "feature/plan-4", "iteration/iter-parent"] },
      },
      [worktree("/repo/.worktrees/plan-3", "feature/plan-3", { clean: false }), worktree("/repo/.worktrees/plan-4", "feature/plan-4", { locked: true })],
    );
    expect(planWorktreeCleanup(iterWith34, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/plan-3", verdict: "refuse", reason: "cleanup.refuse.dirty-worktree" },
      { kind: "worktree", ref: "/repo/.worktrees/plan-4", verdict: "refuse", reason: "cleanup.refuse.locked-worktree" },
    ]);
  });

  test("standalone plan requires terminal close first and evaluates evidence against branch.target", () => {
    const soloRunning = snap({ id: "plan-solo", type: "plan", status: "running", branch: { base: "main", target: "main" } });
    const soloDone = snap({ id: "plan-solo", type: "plan", status: "completed", ended_at: "2026-09-12", branch: { base: "main", target: "main" } });
    const targets = [target({ kind: "local-branch", ref: "feature/solo", branch: "feature/solo", owner: { workflowId: "plan-solo" } })];
    expect(planWorktreeCleanup(soloRunning, factsOf(targets, { snapshots: [soloRunning], mergedLocalBranches: { main: ["main", "feature/solo"] } }))).toEqual([
      { kind: "local-branch", ref: "feature/solo", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
    expect(planWorktreeCleanup(soloDone, factsOf(targets, { snapshots: [soloDone], mergedLocalBranches: { main: ["main", "feature/solo"] } }))).toEqual([
      { kind: "local-branch", ref: "feature/solo", verdict: "remove", reason: "cleanup.remove.merged" },
    ]);
  });

  test("removes the terminal integration worktree while its branch stays refused as checked-out until replan", () => {
    const done = iterDone({ branch: { base: "main", target: "main" }, delivery: { head_ref: "iteration/iter-done" }, delivery_worktree_path: "/repo/.worktrees/iter-done" });
    const facts = factsOf(
      [
        target({ kind: "worktree", ref: "/repo/.worktrees/iter-done", branch: "iteration/iter-done", owner: { workflowId: "iter-done" } }),
        target({ kind: "local-branch", ref: "iteration/iter-done", branch: "iteration/iter-done", owner: { workflowId: "iter-done" } }),
      ],
      {
        snapshots: [done, iterParent],
        mergedLocalBranches: { main: ["main", "iteration/iter-done"], "iteration/iter-parent": ["feature/plan-1", "iteration/iter-parent"] },
      },
      [worktree("/repo/.worktrees/iter-done", "iteration/iter-done")],
    );
    expect(planWorktreeCleanup(done, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/iter-done", verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "local-branch", ref: "iteration/iter-done", verdict: "refuse", reason: "cleanup.refuse.checked-out" },
    ]);
  });

  test("integration branch + remote evidence after the worktree removal replan: merged, known-unmerged, ancestor-only, moved tip, missing evidence", () => {
    const done = iterDone({ branch: { base: "main", target: "main" }, delivery: { head_ref: "iteration/iter-done" }, delivery_worktree_path: "/repo/.worktrees/iter-done" });
    const owner = { workflowId: "iter-done" };
    const facts = factsOf(
      [
        target({ kind: "local-branch", ref: "iteration/iter-done", branch: "iteration/iter-done", owner }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-done", branch: "iteration/iter-done", tip: TIP_MERGED, owner }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-unmerged", branch: "iteration/iter-unmerged", tip: TIP_MERGED, owner }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-ancestor-only", branch: "iteration/iter-ancestor-only", tip: TIP_MERGED, owner }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-no-ancestor", branch: "iteration/iter-no-ancestor", tip: TIP_MERGED, owner }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-squashed", branch: "iteration/iter-squashed", tip: TIP_OTHER, owner }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-moved", branch: "iteration/iter-moved", tip: TIP_MOVED, owner }),
        target({ kind: "remote-branch", ref: "origin/iteration/iter-no-evidence", branch: "iteration/iter-no-evidence", tip: TIP_MERGED, owner }),
      ],
      {
        snapshots: [done, iterParent],
        mergedLocalBranches: { main: ["main", "iteration/iter-done"], "iteration/iter-parent": ["feature/plan-1", "iteration/iter-parent"] },
        remoteEvidence: [
          { branch: "iteration/iter-done", tip: TIP_MERGED, base: "main", ancestor: true, prMerged: true },
          { branch: "iteration/iter-unmerged", tip: TIP_MERGED, base: "main", ancestor: true, prMerged: false },
          { branch: "iteration/iter-ancestor-only", tip: TIP_MERGED, base: "main", ancestor: true, prMerged: null },
          { branch: "iteration/iter-no-ancestor", tip: TIP_MERGED, base: "main", ancestor: false, prMerged: null },
          { branch: "iteration/iter-squashed", tip: TIP_OTHER, base: "main", ancestor: false, prMerged: true },
          { branch: "iteration/iter-moved", tip: TIP_MERGED, base: "main", ancestor: true, prMerged: true },
        ],
      },
    );
    expect(planWorktreeCleanup(done, facts)).toEqual([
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
    const facts = factsOf(
      [
        target({ kind: "worktree", ref: "/repo/.worktrees/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
        target({ kind: "local-branch", ref: "feature/plan-1", branch: "feature/plan-1", owner: { workflowId: "iter-parent", planId: "plan-1" } }),
        target({ kind: "worktree", ref: MAIN_WT, branch: "main" }),
        target({ kind: "local-branch", ref: "feature/orphan", branch: "feature/orphan" }),
      ],
      {},
      [worktree("/repo/.worktrees/plan-1", "feature/plan-1")],
    );
    const before = structuredClone(facts);
    expect(planWorktreeCleanup(iterParent, facts).map((d) => `${d.kind}:${d.ref}:${d.verdict}:${d.reason}`)).toEqual([
      "worktree:/repo/.worktrees/plan-1:remove:cleanup.remove.merged",
      "local-branch:feature/plan-1:refuse:cleanup.refuse.checked-out",
      "worktree:/repo:keep:cleanup.keep.main-worktree",
      "local-branch:feature/orphan:refuse:cleanup.refuse.foreign-branch",
    ]);
    expect(facts).toEqual(before);
  });
});

describe("merged evidence and open-PR probe scoping", () => {
  test("local branch squash-merge proof requires exact branch, tip, and base with prMerged true while ancestor membership still removes", () => {
    const done = iterDone({
      delivery: { head_ref: "iteration/iter-done" },
      plans: [{ id: "plan-a", status: "Done", metadata: { working_branch: "feature/plan-a" } }],
    });
    const owner = { workflowId: "iter-done", planId: "plan-a" };
    const facts = factsOf(
      [
        target({ kind: "local-branch", ref: "feature/plan-a", branch: "feature/plan-a", tip: TIP_OTHER, owner }),
        target({ kind: "local-branch", ref: "feature/moved", branch: "feature/moved", tip: TIP_MOVED, owner }),
        target({ kind: "local-branch", ref: "feature/unmatched-branch", branch: "feature/unmatched-branch", tip: TIP_OTHER, owner }),
        target({ kind: "local-branch", ref: "feature/unmatched-base", branch: "feature/unmatched-base", tip: TIP_OTHER, owner }),
        target({ kind: "local-branch", ref: "feature/missing", branch: "feature/missing", tip: TIP_OTHER, owner }),
        target({ kind: "local-branch", ref: "feature/pr-unmerged", branch: "feature/pr-unmerged", tip: TIP_OTHER, owner }),
        target({ kind: "local-branch", ref: "feature/ancestor", branch: "feature/ancestor", tip: TIP_MERGED, owner }),
      ],
      {
        snapshots: [done],
        mergedLocalBranches: { main: ["main", "iteration/iter-done"], "iteration/iter-done": ["feature/ancestor", "iteration/iter-done"] },
        localEvidence: [
          { branch: "feature/plan-a", tip: TIP_OTHER, base: "iteration/iter-done", prMerged: true },
          { branch: "feature/moved", tip: TIP_OTHER, base: "iteration/iter-done", prMerged: true },
          { branch: "feature/other", tip: TIP_OTHER, base: "iteration/iter-done", prMerged: true },
          { branch: "feature/unmatched-base", tip: TIP_OTHER, base: "main", prMerged: true },
          { branch: "feature/pr-unmerged", tip: TIP_OTHER, base: "iteration/iter-done", prMerged: false },
        ],
      },
    );
    expect(planWorktreeCleanup(done, facts)).toEqual([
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
    const done = iterDone();
    const facts = factsOf(
      [target({ kind: "local-branch", ref: "iteration-stack/iter-done/s01", branch: "iteration-stack/iter-done/s01", owner: { workflowId: "iter-done" } })],
      { snapshots: [done], mergedLocalBranches: { main: ["main", "iteration-stack/iter-done/s01"] } },
    );
    expect(planWorktreeCleanup(done, facts)).toEqual([
      { kind: "local-branch", ref: "iteration-stack/iter-done/s01", verdict: "remove", reason: "cleanup.remove.merged" },
    ]);
  });

  test("a branch that is an open PR's base refuses, and an unverified probe refuses the same way", () => {
    const done = iterDone();
    const layer = "iteration-stack/iter-done/s02";
    const shared = factsOf(
      [target({ kind: "local-branch", ref: layer, branch: layer, owner: { workflowId: "iter-done" } })],
      { snapshots: [done], mergedLocalBranches: { main: ["main", layer] }, openPullRequestProbeRefs: [layer] },
    );
    expect(planWorktreeCleanup(done, { ...shared, openPullRequestBases: [layer] })).toEqual([
      { kind: "local-branch", ref: layer, verdict: "refuse", reason: "cleanup.refuse.open-pr-base" },
    ]);
    expect(planWorktreeCleanup(done, { ...shared, openPullRequestBases: null })).toEqual([
      { kind: "local-branch", ref: layer, verdict: "refuse", reason: "cleanup.refuse.open-pr-base" },
    ]);
    expect(planWorktreeCleanup(done, { ...shared, openPullRequestBases: ["feature/other"] })).toEqual([
      { kind: "local-branch", ref: layer, verdict: "remove", reason: "cleanup.remove.merged" },
    ]);
  });

  test("an unverified probe refuses only the probed layer ref; a verified probe still covers every branch candidate", () => {
    const done = iterDone({
      branch: { base: "main", target: "main" },
      delivery: { head_ref: "iteration/iter-done" },
      plans: [{ id: "plan-a", status: "Done", metadata: { working_branch: "feature/plan-a" } }],
    });
    const shared = factsOf(
      [
        target({ kind: "local-branch", ref: "iteration-stack/iter-done/s01", branch: "iteration-stack/iter-done/s01", owner: { workflowId: "iter-done" } }),
        target({ kind: "local-branch", ref: "feature/plan-a", branch: "feature/plan-a", owner: { workflowId: "iter-done", planId: "plan-a" } }),
      ],
      {
        snapshots: [done],
        mergedLocalBranches: { main: ["main", "iteration/iter-done", "iteration-stack/iter-done/s01"], "iteration/iter-done": ["feature/plan-a", "iteration/iter-done"] },
        openPullRequestProbeRefs: ["iteration-stack/iter-done/s01"],
      },
    );
    expect(planWorktreeCleanup(done, { ...shared, openPullRequestBases: null })).toEqual([
      { kind: "local-branch", ref: "iteration-stack/iter-done/s01", verdict: "refuse", reason: "cleanup.refuse.open-pr-base" },
      { kind: "local-branch", ref: "feature/plan-a", verdict: "remove", reason: "cleanup.remove.merged" },
    ]);
    expect(planWorktreeCleanup(done, { ...shared, openPullRequestBases: ["feature/plan-a"] })).toEqual([
      { kind: "local-branch", ref: "iteration-stack/iter-done/s01", verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "local-branch", ref: "feature/plan-a", verdict: "refuse", reason: "cleanup.refuse.open-pr-base" },
    ]);
  });

  test("the open-PR-base refusal does not apply to worktree candidates", () => {
    const done = iterDone();
    const facts = factsOf(
      [target({ kind: "worktree", ref: "/repo/.worktrees/iter-done", branch: "iteration-stack/iter-done/s01", owner: { workflowId: "iter-done" } })],
      { snapshots: [done], openPullRequestBases: ["iteration-stack/iter-done/s01"], openPullRequestProbeRefs: ["iteration-stack/iter-done/s01"] },
      [worktree("/repo/.worktrees/iter-done", "iteration-stack/iter-done/s01")],
    );
    expect(planWorktreeCleanup(done, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/iter-done", verdict: "remove", reason: "cleanup.remove.merged" },
    ]);
  });
});

describe("recorded checkout retention", () => {
  const OP_WT = "/repo/.worktrees/op";
  const OP_WT_ALT = "/repo/.worktrees/op-alt";
  const OP_WT_PLAN = "/repo/.worktrees/op-plan";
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
    const facts = factsOf(
      [
        target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-op" } }),
        target({ kind: "local-branch", ref: "iteration-stack/iter-op/s01", branch: "iteration-stack/iter-op/s01", owner: { workflowId: "iter-op" } }),
      ],
      { snapshots: [iterOp] },
      [worktree(OP_WT, null, { detachedTipProven: true, operation: opClaims({ released: ["iter-op"] }) })],
    );
    expect(planWorktreeCleanup(iterOp, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "local-branch", ref: "iteration-stack/iter-op/s01", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
  });

  test.each([
    {
      name: "rule 4 keeps its own order: protective > active > changed",
      cases: [
        { operation: opClaims({ protective: [{ workflowId: "iter-done", planId: "plan-a", revisable: true }], active: ["iter-done"], changed: ["iter-done"] }), reason: "cleanup.refuse.protective-path" },
        { operation: opClaims({ active: ["iter-done"], changed: ["iter-done"] }), reason: "cleanup.refuse.operation-active" },
        { operation: opClaims({ changed: ["iter-done"] }), reason: "cleanup.refuse.operation-changed" },
      ],
    },
  ])("$name", ({ cases }) => {
    const done = iterDone();
    for (const { operation, reason } of cases) {
      const facts = factsOf(
        [target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-done" } })],
        { snapshots: [done] },
        [worktree(OP_WT, null, { operation })],
      );
      expect(planWorktreeCleanup(done, facts)).toEqual([{ kind: "worktree", ref: OP_WT, verdict: "refuse", reason }]);
    }
  });

  test.each([
    {
      name: "an explicit protective path outlives its row's Done status while its workflow can still revise it, before ownership",
      status: "running" as const,
      revisable: true,
      expected: "cleanup.refuse.protective-path",
    },
    {
      name: "a closed workflow's protective claim is not a refusal: ownership decides",
      status: "completed" as const,
      revisable: false,
      expected: "cleanup.refuse.foreign-worktree",
    },
  ])("$name", ({ status, revisable, expected }) => {
    const owner = snap({
      id: "iter-prot",
      type: "iteration",
      status,
      ...(status === "completed" ? { ended_at: "2026-09-12" } : {}),
      branch: { base: "main", integration: "iteration/iter-prot", target: "main" },
      plans: [{ id: "plan-a", status: "Done", metadata: { working_branch: "feature/plan-a", cleanup_protective_worktree_paths: [OP_WT] } }],
    });
    const facts = factsOf(
      [target({ kind: "worktree", ref: OP_WT, branch: "feature/plan-a" })],
      { snapshots: [owner] },
      [worktree(OP_WT, "feature/plan-a", { operation: opClaims({ protective: [{ workflowId: "iter-prot", planId: "plan-a", revisable }] }) })],
    );
    expect(planWorktreeCleanup(owner, facts)).toEqual([{ kind: "worktree", ref: OP_WT, verdict: "refuse", reason: expected }]);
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
    const facts = factsOf(
      [
        target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-op" } }),
        target({ kind: "worktree", ref: OP_WT_ALT, branch: "", owner: { workflowId: "iter-op" } }),
        target({ kind: "worktree", ref: OP_WT_PLAN, branch: "feature/plan-x", owner: { workflowId: "iter-stale", planId: "plan-x" } }),
      ],
      { snapshots: [iterOp, iterSibling, iterStale] },
      [
        worktree(OP_WT, null, { detachedTipProven: true, operation: opClaims({ released: ["iter-op"] }) }),
        worktree(OP_WT_ALT, null, { detachedTipProven: true, operation: opClaims({ released: ["iter-op"] }) }),
        worktree(OP_WT_PLAN, "feature/plan-x", { operation: opClaims({ released: ["iter-stale"] }) }),
      ],
    );
    expect(planWorktreeCleanup(iterOp, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
      { kind: "worktree", ref: OP_WT_ALT, verdict: "remove", reason: "cleanup.remove.merged" },
      { kind: "worktree", ref: OP_WT_PLAN, verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
  });

  test("a detached tip no ref holds still refuses unreferenced-commit whatever the release says", () => {
    const facts = factsOf(
      [
        target({ kind: "worktree", ref: OP_WT, branch: "", owner: { workflowId: "iter-op" } }),
        target({ kind: "local-branch", ref: "iteration-stack/iter-op/s01", branch: "iteration-stack/iter-op/s01", owner: { workflowId: "iter-op" } }),
      ],
      { snapshots: [iterOp] },
      [worktree(OP_WT, null, { detachedTipProven: false, operation: opClaims({ released: ["iter-op"] }) })],
    );
    expect(planWorktreeCleanup(iterOp, facts)).toEqual([
      { kind: "worktree", ref: OP_WT, verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" },
      { kind: "local-branch", ref: "iteration-stack/iter-op/s01", verdict: "refuse", reason: "cleanup.refuse.non-terminal" },
    ]);
  });
});

describe("detached delivery tip retention", () => {
  test("a terminal delivery workflow's detached tip no ref holds refuses unreferenced-commit and names its recovery", () => {
    const done = iterDone({
      branch: { base: "main", target: "main" },
      delivery: { head_ref: "iteration/iter-done" },
      delivery_worktree_path: "/repo/.worktrees/iter-done",
    });
    const facts = factsOf(
      [target({ kind: "worktree", ref: "/repo/.worktrees/iter-done", branch: "", owner: { workflowId: "iter-done" } })],
      { snapshots: [done] },
      [worktree("/repo/.worktrees/iter-done", null, { detachedTipProven: false })],
    );
    expect(planWorktreeCleanup(done, facts)).toEqual([
      { kind: "worktree", ref: "/repo/.worktrees/iter-done", verdict: "refuse", reason: "cleanup.refuse.unreferenced-commit" },
    ]);
    const recovery = recoveryFor("cleanup.refuse.unreferenced-commit");
    expect(recovery).toBeDefined();
    expect(recovery?.intent).toBe("cleanup.git-branch");
  });
});
