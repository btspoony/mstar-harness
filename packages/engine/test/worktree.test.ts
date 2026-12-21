/**
 * Engine worktree module — main-worktree discovery + residency, L1/L2
 * pre-dispatch checklists, main/integration/feature checkout identity,
 * branch alignment probe, QC/QA field alignment.
 *
 * see skills/mstar-branch-worktree/SKILL.md (each test cites the section it enforces):
 * - L1/L2 layer split + stacking — main control root + dedicated
 *   integration checkout + per-plan feature worktrees recorded in row
 *   metadata; within-plan parallel writable tracks need their own distinct
 *   worktrees (L2, L1 does not replace L2): `mstar-branch-worktree` SKILL.md
 *   § "Worktree isolation layers (L1 vs L2)" § "Stacking rules" + iteration
 *   spec worktree-write-model § "Three domains".
 * - Main control root vs feature — `plans[].metadata.worktree_path` MUST be a
 *   Git checkout distinct from the MAIN worktree; pairwise main/integration/
 *   feature identity via the canonical per-worktree git dir: SKILL.md
 *   § "Control worktree vs feature worktree (iteration / L1)" § "Hard rules".
 * - Primary residency — the expectation is the branch RECORDED at lifecycle
 *   start (never the branch observed at check time as its own expected value);
 *   main on any active lifecycle-owned branch is refused; detached/unresolved
 *   main fails closed: spec § "Primary residency" + § "Stable machine codes".
 * - L2 pre-dispatch checklist — per-track worktree dirs exist and
 * `git -C <path> branch --show-current` matches the Assignment Working
 * branch before the first concurrent writable dispatch; N parallel invokes
 * ≠ isolation; emit zero until ready:
 * `mstar-branch-worktree` `references/parallel-writable-pre-dispatch.md`
 * § "Pre-dispatch checklist (HARD)".
 * - QC/QA alignment — `plan_id` + `Review range`/`Diff basis` byte-identical
 * (逐字相同) across the QC dual + QA assignments; single review snapshot
 * precondition (all reviewable commits on ONE Working branch HEAD before
 * QC dual + QA):
 * SKILL.md § "QC / QA 检出对齐与多 worktree 门禁衔接" § 对齐字段契约 +
 * § "单一待审 Git 快照（派 QC 前置条件）".
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { GateResult } from "../src/kernel/core.js";
import {
  assertBranchAlignment,
  assertControlClean,
  assertControlVsFeaturePath,
  assertMainWorktreeResidency,
  assertQcAlignment,
  hasHarnessRoot,
  l1PreDispatchCheck,
  l2PreDispatchCheck,
  readMainWorktree,
  singleReviewSnapshot,
  workflowEntryPreDispatchCheck,
  type MainWorktreeInfo,
} from "../src/domains/workflow/worktree.js";

function tmpRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/**
 * Init a git repo with one commit at `root/repo`; returns the repo path.
 */
function gitRepo(root: string): string {
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(["init", "-q"], repo);
  git(["config", "user.email", "worktree-test@example.com"], repo);
  git(["config", "user.name", "Worktree Test"], repo);
  writeFileSync(join(repo, "README.md"), "fixture\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "initial"], repo);
  return repo;
}

/** Hand-build or probe the MainWorktreeInfo for a real main checkout. */
function mainInfo(repo: string): MainWorktreeInfo {
  return { root: realpathSync(repo), branch: git(["branch", "--show-current"], repo) };
}

/**
 * Create a temp git repo with an initial commit and one linked worktree per
 * branch via real `git worktree add` (L1/L2 probe realism). Returns
 * branch → absolute worktree path.
 */
function worktreeFixture(root: string, branches: readonly string[]): Map<string, string> {
  const repo = gitRepo(root);
  const paths = new Map<string, string>();
  for (const branch of branches) {
    const path = join(root, `wt-${branch}`);
    git(["worktree", "add", "-q", "-b", branch, path], repo);
    paths.set(branch, path);
  }
  return paths;
}

/**
 * Nested variant: linked worktrees created INSIDE the repo checkout (the
 * documented `.worktrees` layout) under an arbitrary folder name — the
 * checkout-identity gate must accept them without a name special-case.
 */
function nestedWorktreeFixture(root: string, branches: readonly string[]): { repo: string; paths: Map<string, string> } {
  const repo = gitRepo(root);
  const paths = new Map<string, string>();
  for (const branch of branches) {
    const path = join(repo, "nested-checkouts", `wt-${branch.replace(/\//g, "-")}`);
    git(["worktree", "add", "-q", "-b", branch, path], repo);
    paths.set(branch, path);
  }
  return { repo, paths };
}

/** Add a detached-HEAD linked worktree (branch --show-current prints nothing). */
function detachedWorktree(repo: string, root: string): string {
  const path = join(root, "wt-detached");
  git(["worktree", "add", "-q", "--detach", path, "HEAD"], repo);
  return path;
}

function codesOf(result: GateResult): string[] {
  return result.violations.map((v) => v.code);
}

function severitiesOf(result: GateResult): string[] {
  return result.violations.map((v) => v.severity);
}

function findViolation(result: GateResult, code: string): (typeof result.violations)[number] | undefined {
  return result.violations.find((v) => v.code === code);
}
function ownerEntries(...branches: string[]) {
  return branches.map((branch) => ({ branch, workflowId: "wf-fixture", planId: "plan-fixture" }));
}

describe("readMainWorktree — first-record main-worktree discovery", () => {
  test("probes the main worktree (first porcelain record) with refs/heads stripped", () => {
    const root = tmpRoot("worktree-main-ok-");
    try {
      const wts = worktreeFixture(root, ["feature/a"]);
      const repo = join(root, "repo");
      expect(wts.size).toBe(1);
      const main = readMainWorktree(repo);
      expect(main).toEqual({ root: realpathSync(repo), branch: git(["branch", "--show-current"], repo) });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("discovery from a linked checkout still reaches the main worktree (first record, not the linked cwd)", () => {
    const root = tmpRoot("worktree-main-linked-");
    try {
      const wts = worktreeFixture(root, ["feature/a"]);
      const repo = join(root, "repo");
      const main = readMainWorktree(wts.get("feature/a")!);
      expect(main).toEqual({ root: realpathSync(repo), branch: git(["branch", "--show-current"], repo) });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("paths with spaces survive the porcelain NUL form", () => {
    const root = tmpRoot("worktree-main-space-");
    try {
      const dir = join(root, "my repo");
      mkdirSync(dir);
      const repo = join(dir, "repo");
      mkdirSync(repo);
      git(["init", "-q"], repo);
      git(["config", "user.email", "worktree-test@example.com"], repo);
      git(["config", "user.name", "Worktree Test"], repo);
      writeFileSync(join(repo, "README.md"), "fixture\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "initial"], repo);
      const main = readMainWorktree(repo);
      expect(main?.root).toBe(realpathSync(repo));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("detached main yields branch \"\" (residency must fail)", () => {
    const root = tmpRoot("worktree-main-detached-");
    try {
      const repo = gitRepo(root);
      git(["checkout", "-q", "--detach"], repo);
      const main = readMainWorktree(repo);
      expect(main).not.toBeNull();
      expect(main!.branch).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("non-repo directory, bare repository and failed probes yield null (fail closed)", () => {
    const root = tmpRoot("worktree-main-null-");
    try {
      const dir = join(root, "not-a-repo");
      mkdirSync(dir);
      expect(readMainWorktree(dir)).toBeNull();
      const bare = join(root, "bare.git");
      mkdirSync(bare);
      git(["init", "-q", "--bare"], bare);
      expect(readMainWorktree(bare)).toBeNull();
      expect(readMainWorktree(join(root, "does-not-exist"))).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("assertMainWorktreeResidency — recorded-branch equality primitive", () => {
  test("main on the recorded branch passes", () => {
    const result = assertMainWorktreeResidency({ root: "/repo/main", branch: "develop" }, "develop");
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("main on a different branch than the recorded expectation → worktree.main.residency-switched (high)", () => {
    const result = assertMainWorktreeResidency({ root: "/repo/main", branch: "feature/x" }, "main");
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toEqual(["worktree.main.residency-switched"]);
    expect(severitiesOf(result)).toEqual(["high"]);
    expect(result.violations[0]!.message).toContain("feature/x");
    expect(result.violations[0]!.message).toContain("main");
    const fix = result.violations[0]!.fix ?? "";
    expect(fix).toContain("git -C '/repo/main' status --short");
    expect(fix).toContain("git -C '/repo/main' checkout 'main'");
  });

  test("detached main (empty branch) → worktree.main.residency-switched", () => {
    const result = assertMainWorktreeResidency({ root: "/repo/main", branch: "" }, "main");
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toContain("worktree.main.residency-switched");
    expect(result.violations[0]!.fix).toContain("checkout 'main'");
  });
});

describe("l1PreDispatchCheck — L1 cross-plan checklist (main / delivery / feature)", () => {
  test("passes for an iteration with distinct main/delivery/feature checkouts and aligned branches (real git worktrees)", () => {
    const root = tmpRoot("worktree-l1-ok-");
    try {
      const wts = worktreeFixture(root, ["iteration/int", "feature/a"]);
      const repo = join(root, "repo");
      git(["-C", wts.get("iteration/int")!, "checkout", "-q", "--detach"], repo);
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "iteration",
        deliveryWorktreePath: wts.get("iteration/int")!,
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("iteration/int", "feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("delivery checkout detached off the recorded head ref → worktree.l1.delivery-head-mismatch", () => {
    const root = tmpRoot("worktree-l1-head-");
    try {
      const wts = worktreeFixture(root, ["iteration/int", "feature/a"]);
      const repo = join(root, "repo");
      const delivery = wts.get("iteration/int")!;
      git(["-C", delivery, "checkout", "-q", "--detach"], repo);
      writeFileSync(join(repo, "layer.txt"), "layer\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "layer"], repo);
      git(["branch", "iteration-stack/wf/s01"], repo);
      const main = mainInfo(repo);
      const input = {
        workflowType: "iteration" as const,
        deliveryWorktreePath: delivery,
        deliveryHeadRef: "iteration-stack/wf/s01",
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      };
      const mismatched = l1PreDispatchCheck(input);
      expect(codesOf(mismatched)).toContain("worktree.l1.delivery-head-mismatch");
      git(["-C", delivery, "checkout", "-q", "--detach", "iteration-stack/wf/s01"], repo);
      expect(l1PreDispatchCheck(input).ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("passes for a standalone plan with an empty delivery path (main vs feature only)", () => {
    const root = tmpRoot("worktree-l1-standalone-");
    try {
      const wts = worktreeFixture(root, ["feature/a"]);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "plan",
        deliveryWorktreePath: "",
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("iteration without a recorded delivery path → worktree.l1.delivery-path-missing", () => {
    const result = l1PreDispatchCheck({
      workflowType: "iteration",
      deliveryWorktreePath: "",
      mainWorktree: { root: "/repo/main", branch: "main" },
      expectedMainBranch: "main",
      lifecycleBranches: [],
      rowWorktreePath: "/tmp/feature",
      rowWorkingBranch: "feature/a",
      planId: "p-1",
    });
    expect(codesOf(result)).toContain("worktree.l1.delivery-path-missing");
    expect(result.ok).toBe(false);
  });

  test("nonexistent delivery worktree → worktree.l1.delivery-missing (absent or unusable)", () => {
    const root = tmpRoot("worktree-l1-intmissing-");
    try {
      const wts = worktreeFixture(root, ["feature/a"]);
      const result = l1PreDispatchCheck({
        workflowType: "iteration",
        deliveryWorktreePath: join(root, "no-such-integration"),
        mainWorktree: mainInfo(join(root, "repo")),
        expectedMainBranch: mainInfo(join(root, "repo")).branch,
        lifecycleBranches: ownerEntries("iteration/int", "feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(codesOf(result)).toContain("worktree.l1.delivery-missing");
      expect(result.ok).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("branch-attached delivery worktree → worktree.branch-attached (real git worktrees)", () => {
    const root = tmpRoot("worktree-l1-intalign-");
    try {
      const wts = worktreeFixture(root, ["iteration/int", "feature/a"]);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "iteration",
        deliveryWorktreePath: wts.get("iteration/int")!,
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("iteration/int", "feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.branch-attached");
      expect(findViolation(result, "worktree.branch-attached")?.message).toContain("iteration/int");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("null main discovery → worktree.main.unresolved (a failure, never a skipped row)", () => {
    const result = l1PreDispatchCheck({
      workflowType: "plan",
      deliveryWorktreePath: "",
      mainWorktree: null,
      expectedMainBranch: "main",
      lifecycleBranches: [],
      rowWorktreePath: "/tmp/feature",
      rowWorkingBranch: "feature/a",
      planId: "p-1",
    });
    expect(codesOf(result)).toContain("worktree.main.unresolved");
    expect(result.ok).toBe(false);
  });

  test("empty expectedMainBranch → worktree.main.expected-branch-missing (never the observed branch as its own expectation)", () => {
    const result = l1PreDispatchCheck({
      workflowType: "plan",
      deliveryWorktreePath: "",
      mainWorktree: { root: "/repo/main", branch: "main" },
      expectedMainBranch: "",
      lifecycleBranches: [],
      rowWorktreePath: "/tmp/feature",
      rowWorkingBranch: "feature/a",
      planId: "p-1",
    });
    expect(codesOf(result)).toContain("worktree.main.expected-branch-missing");
    expect(codesOf(result)).not.toContain("worktree.main.residency-switched");
    expect(result.ok).toBe(false);
    const missing = findViolation(result, "worktree.main.expected-branch-missing");
    expect(missing?.message).toContain("branch.base");
    expect(missing?.fix).toContain("main_worktree_branch");
    expect(missing?.fix).toContain("--main-branch");
    expect(missing?.fix).toContain("branch.base");
    expect(missing?.fix).toContain("mstar worktree verify");
  });

  test("main switched away from the recorded branch → worktree.main.residency-switched", () => {
    const root = tmpRoot("worktree-l1-switched-");
    try {
      const wts = worktreeFixture(root, ["feature/a"]);
      const repo = join(root, "repo");
      const result = l1PreDispatchCheck({
        workflowType: "plan",
        deliveryWorktreePath: "",
        mainWorktree: { root: realpathSync(repo), branch: "release/other" },
        expectedMainBranch: "main",
        lifecycleBranches: ownerEntries("feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.main.residency-switched");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("anchor-less sibling working_branch on the expected main branch does not block residency", () => {
    const root = tmpRoot("worktree-l1-main-row-");
    try {
      const wts = worktreeFixture(root, ["feature/current"]);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "plan", deliveryWorktreePath: "",
        mainWorktree: main, expectedMainBranch: main.branch,
        lifecycleBranches: [{ branch: main.branch, workflowId: "wf-sibling", planId: "plan-main-row" }],
        rowWorktreePath: wts.get("feature/current")!, rowWorkingBranch: "feature/current", planId: "plan-current",
      });
      expect(result.ok).toBe(true);
      expect(codesOf(result)).not.toContain("worktree.main.residency-switched");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("a sibling-owned feature branch refusal names its owning workflow and plan", () => {
    const root = tmpRoot("worktree-l1-owner-copy-");
    try {
      const wts = worktreeFixture(root, ["feature/current"]);
      const main = mainInfo(join(root, "repo"));
      const result = l1PreDispatchCheck({
        workflowType: "plan", deliveryWorktreePath: "",
        mainWorktree: { ...main, branch: "feature/x" }, expectedMainBranch: "main",
        lifecycleBranches: [{ branch: "feature/x", workflowId: "wf-owner", planId: "plan-owner" }],
        rowWorktreePath: wts.get("feature/current")!, rowWorkingBranch: "feature/current", planId: "plan-current",
      });
      expect(result.ok).toBe(false);
      const ownerViolation = result.violations.find((entry) => entry.message.includes("workflow wf-owner"));
      expect(ownerViolation?.message).toContain("plan-owner");
      expect(ownerViolation?.fix).toContain("mstar plan prepare");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("an owner without a recorded workflow id is described without inventing one", () => {
    const root = tmpRoot("worktree-l1-owner-identity-missing-");
    try {
      const wts = worktreeFixture(root, ["feature/current"]);
      const main = mainInfo(join(root, "repo"));
      const result = l1PreDispatchCheck({
        workflowType: "plan", deliveryWorktreePath: "",
        mainWorktree: { ...main, branch: "feature/x" }, expectedMainBranch: "main",
        lifecycleBranches: [{ branch: "feature/x", workflowId: null, planId: "plan-owner" }],
        rowWorktreePath: wts.get("feature/current")!, rowWorkingBranch: "feature/current", planId: "plan-current",
      });
      const ownerViolation = result.violations.find((entry) => entry.message.includes("owned by"));
      expect(ownerViolation?.message).toContain("no recorded workflow id");
      expect(ownerViolation?.message).not.toContain("workflow unknown");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("ownership still refuses when main matches a lifecycle row but not its recorded expectation", () => {
    const root = tmpRoot("worktree-l1-expectation-mismatch-");
    try {
      const wts = worktreeFixture(root, ["feature/current"]);
      const main = mainInfo(join(root, "repo"));
      const result = l1PreDispatchCheck({
        workflowType: "plan", deliveryWorktreePath: "",
        mainWorktree: main, expectedMainBranch: "feature/other",
        lifecycleBranches: [{ branch: "main", workflowId: "wf-owner", planId: "plan-owner" }],
        rowWorktreePath: wts.get("feature/current")!, rowWorkingBranch: "feature/current", planId: "plan-current",
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.main.residency-switched");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("main on an expected lifecycle-owned branch is sanctioned residency", () => {
    const root = tmpRoot("worktree-l1-owned-");
    try {
      const repo = gitRepo(root);
      git(["checkout", "-q", "-b", "iteration/owned"], repo);
      const paths = new Map<string, string>();
      for (const branch of ["iteration/int", "feature/a"]) {
        const path = join(root, `wt-${branch.replace(/\//g, "-")}`);
        git(["worktree", "add", "-q", "-b", branch, path], repo);
        paths.set(branch, path);
      }
      git(["-C", paths.get("iteration/int")!, "checkout", "-q", "--detach"], repo);
      const result = l1PreDispatchCheck({
        workflowType: "iteration",
        deliveryWorktreePath: paths.get("iteration/int")!,
        mainWorktree: { root: realpathSync(repo), branch: "iteration/owned" },
        expectedMainBranch: "iteration/owned",
        lifecycleBranches: [{ branch: "iteration/owned", workflowId: "wf-own", planId: "plan-own" }],
        rowWorktreePath: paths.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(result.ok).toBe(true);
      expect(codesOf(result)).not.toContain("worktree.main.residency-switched");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("main on recorded develop with base release/x passes when develop is not lifecycle-owned", () => {
    const root = tmpRoot("worktree-l1-develop-");
    try {
      const repo = gitRepo(root);
      git(["checkout", "-q", "-b", "develop"], repo);
      const paths = new Map<string, string>();
      for (const branch of ["iteration/int", "feature/a"]) {
        const path = join(root, `wt-${branch.replace(/\//g, "-")}`);
        git(["worktree", "add", "-q", "-b", branch, path], repo);
        paths.set(branch, path);
      }
      git(["-C", paths.get("iteration/int")!, "checkout", "-q", "--detach"], repo);
      const result = l1PreDispatchCheck({
        workflowType: "iteration",
        deliveryWorktreePath: paths.get("iteration/int")!,
        mainWorktree: { root: realpathSync(repo), branch: "develop" },
        expectedMainBranch: "develop",
        lifecycleBranches: ownerEntries("iteration/int", "feature/a"),
        rowWorktreePath: paths.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("integration checkout is the main worktree → worktree.l1.delivery-equals-main (critical)", () => {
    const root = tmpRoot("worktree-l1-inteqmain-");
    try {
      const wts = worktreeFixture(root, ["feature/a"]);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "iteration",
        deliveryWorktreePath: repo,
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.l1.delivery-equals-main");
      expect(severitiesOf(result)).toContain("critical");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("feature metadata worktree equals the main checkout → worktree.l1.feature-equals-main (critical)", () => {
    const root = tmpRoot("worktree-l1-eqmain-");
    try {
      const repo = gitRepo(root);
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "plan",
        deliveryWorktreePath: "",
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: [],
        rowWorktreePath: repo,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.l1.feature-equals-main");
      expect(severitiesOf(result)).toContain("critical");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("feature metadata worktree equals the delivery checkout → worktree.l1.feature-equals-delivery (critical)", () => {
    const root = tmpRoot("worktree-l1-eqint-");
    try {
      const wts = worktreeFixture(root, ["iteration/int"]);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "iteration",
        deliveryWorktreePath: wts.get("iteration/int")!,
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("iteration/int"),
        rowWorktreePath: wts.get("iteration/int")!,
        rowWorkingBranch: "iteration/int",
        planId: "p-1",
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.l1.feature-equals-delivery");
      expect(severitiesOf(result)).toContain("critical");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("plain subdirectory of main as feature worktree → worktree.l1.feature-equals-main", () => {
    const root = tmpRoot("worktree-l1-subdir-");
    try {
      const repo = gitRepo(root);
      const subdir = join(repo, "plain-subdir");
      mkdirSync(subdir);
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "plan",
        deliveryWorktreePath: "",
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: [],
        rowWorktreePath: subdir,
        rowWorkingBranch: main.branch,
        planId: "p-1",
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.l1.feature-equals-main");
      expect(severitiesOf(result)).toContain("critical");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("symlink alias of delivery checkout as feature → worktree.l1.feature-equals-delivery", () => {
    const root = tmpRoot("worktree-l1-alias-");
    try {
      const wts = worktreeFixture(root, ["iteration/int"]);
      const repo = join(root, "repo");
      const alias = join(root, "integration-alias");
      symlinkSync(wts.get("iteration/int")!, alias);
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "iteration",
        deliveryWorktreePath: wts.get("iteration/int")!,
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("iteration/int"),
        rowWorktreePath: alias,
        rowWorkingBranch: "iteration/int",
        planId: "p-1",
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.l1.feature-equals-delivery");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("path aliases of the main worktree refuse without a probe (normalization fast path)", () => {
    for (const alias of ["/a/b/", "/a/b/../b"]) {
      const result = l1PreDispatchCheck({
        workflowType: "plan",
        deliveryWorktreePath: "",
        mainWorktree: { root: "/a/b", branch: "main" },
        expectedMainBranch: "main",
        lifecycleBranches: [],
        rowWorktreePath: alias,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(codesOf(result)).toContain("worktree.l1.feature-equals-main");
    }
  });

  test("missing row feature path → worktree.l1.feature-scope-missing", () => {
    const result = l1PreDispatchCheck({
      workflowType: "plan",
      deliveryWorktreePath: "",
      mainWorktree: { root: "/repo/main", branch: "main" },
      expectedMainBranch: "main",
      lifecycleBranches: [],
      rowWorktreePath: "",
      rowWorkingBranch: "feature/a",
      workflowId: "wf-1",
      planId: "p-1",
    });
    expect(codesOf(result)).toContain("worktree.l1.feature-scope-missing");
    expect(result.violations[0]?.fix).toContain("plan prepare --workflow wf-1 --plan p-1 --worktree-path <absolute-feature-worktree>");
  });

  test("missing row working branch → worktree.l1.feature-branch-missing", () => {
    const result = l1PreDispatchCheck({
      workflowType: "plan",
      deliveryWorktreePath: "",
      mainWorktree: { root: "/repo/main", branch: "main" },
      expectedMainBranch: "main",
      lifecycleBranches: [],
      rowWorktreePath: "/tmp/lease",
      rowWorkingBranch: "",
      workflowId: "wf-1",
      planId: "p-1",
    });
    expect(codesOf(result)).toContain("worktree.l1.feature-branch-missing");
    expect(result.violations[0]?.fix).toContain('plan prepare --workflow wf-1 --plan p-1 --worktree-path "/tmp/lease" --working-branch');
  });

  test("missing feature worktree dir → worktree.l1.feature-missing", () => {
    const result = l1PreDispatchCheck({
      workflowType: "plan",
      deliveryWorktreePath: "",
      mainWorktree: { root: "/repo/main", branch: "main" },
      expectedMainBranch: "main",
      lifecycleBranches: [],
      rowWorktreePath: "/tmp/does-not-exist",
      rowWorkingBranch: "feature/a",
      planId: "p-1",
    });
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toContain("worktree.l1.feature-missing");
  });

  test("branch at feature path != lease working branch → worktree.l1.branch-mismatch (real git worktrees)", () => {
    const root = tmpRoot("worktree-l1-branch-");
    try {
      const wts = worktreeFixture(root, ["feature/a", "feature/b"]);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "plan",
        deliveryWorktreePath: "",
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("feature/a", "feature/b"),
        rowWorktreePath: wts.get("feature/a")!,
        rowWorkingBranch: "feature/b",
        planId: "p-1",
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.l1.branch-mismatch");
      expect(findViolation(result, "worktree.l1.branch-mismatch")?.message).toContain("feature/b");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("precomputed branchOf opt skips the branch probe (purity; identity probes still real)", () => {
    const root = tmpRoot("worktree-l1-pure-");
    try {
      const wts = worktreeFixture(root, ["feature/a"]);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const base = {
        workflowType: "plan" as const,
        deliveryWorktreePath: "",
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      };
      const branchOf = () => "feature/a";
      expect(l1PreDispatchCheck(base, { branchOf }).ok).toBe(true);
      const mismatch = l1PreDispatchCheck(base, { branchOf: () => "feature/other" });
      expect(codesOf(mismatch)).toContain("worktree.l1.branch-mismatch");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("non-repo lease dir probe fails closed → worktree.l1.checkout-probe-failed + branch-probe-failed", () => {
    const root = tmpRoot("worktree-l1-probe-");
    try {
      const lease = join(root, "lease");
      mkdirSync(lease);
      // The main control root exists (as `readMainWorktree` output always
      // does) but is not a repo — the pairwise identity probe fails closed.
      const control = join(root, "control");
      mkdirSync(control);
      const result = l1PreDispatchCheck({
        workflowType: "plan",
        deliveryWorktreePath: "",
        mainWorktree: { root: control, branch: "main" },
        expectedMainBranch: "main",
        lifecycleBranches: [],
        rowWorktreePath: lease,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(codesOf(result)).toContain("worktree.l1.checkout-probe-failed");
      expect(codesOf(result)).toContain("worktree.l1.branch-probe-failed");
      expect(result.ok).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("nested linked worktree inside the main checkout passes (arbitrary folder name, no .worktrees special-case)", () => {
    const root = tmpRoot("worktree-l1-nested-");
    try {
      const { repo, paths } = nestedWorktreeFixture(root, ["feature/a"]);
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck({
        workflowType: "plan",
        deliveryWorktreePath: "",
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("feature/a"),
        rowWorktreePath: paths.get("feature/a")!,
        rowWorkingBranch: "feature/a",
        planId: "p-1",
      });
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("l2PreDispatchCheck — within-plan parallel track checklist", () => {
  test("fewer than 1 track → worktree.l2.no-tracks", () => {
    const result = l2PreDispatchCheck({ tracks: [] });
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toContain("worktree.l2.no-tracks");
  });

  test("passes when every track dir exists on its Working branch (real git worktrees)", () => {
    const root = tmpRoot("worktree-l2-ok-");
    try {
      const wts = worktreeFixture(root, ["track/a", "track/b"]);
      const result = l2PreDispatchCheck({
        tracks: [
          { worktreePath: wts.get("track/a")!, workingBranch: "track/a" },
          { worktreePath: wts.get("track/b")!, workingBranch: "track/b" },
        ],
      });
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("missing per-track dir → worktree.l2.track-missing (others still checked)", () => {
    const root = tmpRoot("worktree-l2-missing-");
    try {
      const wts = worktreeFixture(root, ["track/a"]);
      const result = l2PreDispatchCheck({
        tracks: [
          { worktreePath: wts.get("track/a")!, workingBranch: "track/a" },
          { worktreePath: join(root, "track-b"), workingBranch: "track/b" },
        ],
      });
      expect(codesOf(result)).toContain("worktree.l2.track-missing");
      expect(result.ok).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("branch mismatch on one track → worktree.l2.branch-mismatch", () => {
    const root = tmpRoot("worktree-l2-branch-");
    try {
      const wts = worktreeFixture(root, ["track/a", "track/b"]);
      const result = l2PreDispatchCheck({
        tracks: [
          { worktreePath: wts.get("track/a")!, workingBranch: "track/a" },
          { worktreePath: wts.get("track/b")!, workingBranch: "track/a" },
        ],
      });
      expect(codesOf(result)).toContain("worktree.l2.branch-mismatch");
      expect(result.violations.filter((v) => v.code === "worktree.l2.branch-mismatch")).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("duplicate worktreePath across tracks → worktree.l2.track-path-collision (real git worktrees; distinct paths → ok covered by the ok test above)", () => {
    const root = tmpRoot("worktree-l2-collision-");
    try {
      const wts = worktreeFixture(root, ["track/a"]);
      const shared = wts.get("track/a")!;
      const result = l2PreDispatchCheck({
        tracks: [
          { worktreePath: shared, workingBranch: "track/a" },
          { worktreePath: shared, workingBranch: "track/a" },
        ],
      });
      expect(result.ok).toBe(false);
 // exactly one collision violation, nothing else — the duplicate short-circuits before dir/probe checks
      expect(codesOf(result)).toEqual(["worktree.l2.track-path-collision"]);
      expect(severitiesOf(result)).toEqual(["high"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("relative track worktreePath → worktree.l2.track-path-relative", () => {
    const result = l2PreDispatchCheck({
      tracks: [{ worktreePath: "worktrees/track-a", workingBranch: "track/a" }],
    });
    expect(result.ok).toBe(false);
 // the relative path short-circuits before dir/probe checks — no track-missing
    expect(codesOf(result)).toEqual(["worktree.l2.track-path-relative"]);
    const v = findViolation(result, "worktree.l2.track-path-relative");
    expect(v?.severity).toBe("high");
  });

  test("trailing-slash alias of a track path collides → worktree.l2.track-path-collision (normalization)", () => {
    const root = tmpRoot("worktree-l2-cols-");
    try {
      const wts = worktreeFixture(root, ["track/a"]);
      const a = wts.get("track/a")!;
      const result = l2PreDispatchCheck({
        tracks: [
          { worktreePath: `${a}/`, workingBranch: "track/a" },
          { worktreePath: a, workingBranch: "track/a" },
        ],
      });
      expect(result.ok).toBe(false);
 // exactly one collision violation, nothing else — the duplicate short-circuits
      expect(codesOf(result)).toEqual(["worktree.l2.track-path-collision"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("dot-dot alias of a track path collides → worktree.l2.track-path-collision (normalization)", () => {
    const root = tmpRoot("worktree-l2-cold-");
    try {
      const wts = worktreeFixture(root, ["track/a"]);
      const a = wts.get("track/a")!;
 // a == <root>/wt-track/a; <root>/wt-track/../wt-track/a is the same
 // directory via a dot-dot segment.
      const alias = join(a, "..", "..", "wt-track", "a");
      expect(resolve(alias)).toBe(resolve(a));
      const result = l2PreDispatchCheck({
        tracks: [
          { worktreePath: alias, workingBranch: "track/a" },
          { worktreePath: a, workingBranch: "track/a" },
        ],
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toEqual(["worktree.l2.track-path-collision"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("normalized-distinct sibling paths do not collide", () => {
    const result = l2PreDispatchCheck({
      tracks: [
        { worktreePath: "/a/b", workingBranch: "track/a" },
        { worktreePath: "/a/b/c", workingBranch: "track/b" },
      ],
    });
    expect(codesOf(result)).not.toContain("worktree.l2.track-path-collision");
  });

  test("relative path on one track does not skip the other track's checks", () => {
    const root = tmpRoot("worktree-l2-relmixed-");
    try {
      const wts = worktreeFixture(root, ["track/a"]);
      const result = l2PreDispatchCheck({
        tracks: [
          { worktreePath: wts.get("track/a")!, workingBranch: "track/a" },
          { worktreePath: "relative/track-b", workingBranch: "track/b" },
        ],
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toEqual(["worktree.l2.track-path-relative"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("precomputed branchOf opt works per track (purity)", () => {
    const root = tmpRoot("worktree-l2-pure-");
    try {
      const a = join(root, "track-a");
      const b = join(root, "track-b");
      mkdirSync(a);
      mkdirSync(b);
      const branchOf = (p: string) => (p === a ? "track/a" : p === b ? "track/b" : undefined);
      const result = l2PreDispatchCheck(
        {
          tracks: [
            { worktreePath: a, workingBranch: "track/a" },
            { worktreePath: b, workingBranch: "track/b" },
          ],
        },
        { branchOf },
      );
      expect(result.ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("detached track worktree is not on its working branch → worktree.l2.branch-mismatch", () => {
    const root = tmpRoot("worktree-l2-detached-");
    try {
      const repo = join(root, "repo");
      mkdirSync(repo);
      git(["init", "-q"], repo);
      git(["config", "user.email", "worktree-test@example.com"], repo);
      git(["config", "user.name", "Worktree Test"], repo);
      writeFileSync(join(repo, "README.md"), "fixture\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "initial"], repo);
      const path = detachedWorktree(repo, root);
      const result = l2PreDispatchCheck({ tracks: [{ worktreePath: path, workingBranch: "track/a" }] });
      expect(codesOf(result)).toContain("worktree.l2.branch-mismatch");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});


describe("assertControlVsFeaturePath — row metadata worktree must be a distinct Git checkout", () => {
  test("same checkout → worktree.control-feature.same (critical)", () => {
    const root = tmpRoot("worktree-cvf-same-");
    try {
      const repo = gitRepo(root);
      const result = assertControlVsFeaturePath(repo, repo);
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.control-feature.same");
      expect(severitiesOf(result)).toContain("critical");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("both empty → worktree.control-feature.same", () => {
    const result = assertControlVsFeaturePath("", "");
    expect(codesOf(result)).toContain("worktree.control-feature.same");
  });

  test("one empty → ok (nothing to compare; the lease validator owns empty lease paths)", () => {
    expect(assertControlVsFeaturePath("/repo/control", "").ok).toBe(true);
    expect(assertControlVsFeaturePath("", "/repo/feature").ok).toBe(true);
  });

  test("distinct linked worktrees → ok (real git worktrees)", () => {
    const root = tmpRoot("worktree-cvf-ok-");
    try {
      const wts = worktreeFixture(root, ["feature/a"]);
      const result = assertControlVsFeaturePath(join(root, "repo"), wts.get("feature/a")!);
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("nested linked worktree inside the control checkout → ok (arbitrary folder name)", () => {
    const root = tmpRoot("worktree-cvf-nested-");
    try {
      const { repo, paths } = nestedWorktreeFixture(root, ["feature/a"]);
      expect(assertControlVsFeaturePath(repo, paths.get("feature/a")!).ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("plain subdirectory of the control checkout → worktree.control-feature.same", () => {
    const root = tmpRoot("worktree-cvf-subdir-");
    try {
      const repo = gitRepo(root);
      const subdir = join(repo, "plain-subdir");
      mkdirSync(subdir);
      expect(codesOf(assertControlVsFeaturePath(repo, subdir))).toContain("worktree.control-feature.same");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("symlink alias of the control checkout → worktree.control-feature.same", () => {
    const root = tmpRoot("worktree-cvf-alias-");
    try {
      const repo = gitRepo(root);
      const alias = join(root, "alias");
      symlinkSync(repo, alias);
      expect(codesOf(assertControlVsFeaturePath(repo, alias))).toContain("worktree.control-feature.same");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("path aliases of the same dir collide → worktree.control-feature.same (normalization)", () => {
    const root = tmpRoot("worktree-cvf-norm-");
    try {
      const repo = gitRepo(root);
      expect(codesOf(assertControlVsFeaturePath(`${repo}/`, repo))).toContain("worktree.control-feature.same");
      expect(codesOf(assertControlVsFeaturePath(join(repo, "..", "repo"), repo))).toContain("worktree.control-feature.same");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("non-repo dir fails closed → worktree.control-feature.same", () => {
    const root = tmpRoot("worktree-cvf-nonrepo-");
    try {
      const dir = join(root, "not-a-repo");
      mkdirSync(dir);
      expect(codesOf(assertControlVsFeaturePath(dir, join(root, "other")))).toContain("worktree.control-feature.same");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("assertBranchAlignment — git branch probe vs expected Working branch", () => {
  test("matching branch → ok (real git worktree)", () => {
    const root = tmpRoot("worktree-align-ok-");
    try {
      const wts = worktreeFixture(root, ["feature/x"]);
      const result = assertBranchAlignment(wts.get("feature/x")!, "feature/x");
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("mismatch → worktree.branch-mismatch (high)", () => {
    const root = tmpRoot("worktree-align-mismatch-");
    try {
      const wts = worktreeFixture(root, ["feature/x"]);
      const result = assertBranchAlignment(wts.get("feature/x")!, "feature/y");
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.branch-mismatch");
      expect(severitiesOf(result)).toContain("high");
      expect(findViolation(result, "worktree.branch-mismatch")?.message).toContain("feature/x");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("precomputed branchOf opt skips the git probe (purity)", () => {
    const result = assertBranchAlignment("/any/path", "feature/z", { branchOf: () => "feature/z" });
    expect(result.ok).toBe(true);
    const mismatch = assertBranchAlignment("/any/path", "feature/z", { branchOf: () => "feature/w" });
    expect(codesOf(mismatch)).toContain("worktree.branch-mismatch");
  });

  test("non-repo dir probe fails closed → worktree.branch-probe-failed", () => {
    const root = tmpRoot("worktree-align-probe-");
    try {
      const dir = join(root, "not-a-repo");
      mkdirSync(dir);
      const result = assertBranchAlignment(dir, "feature/x");
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toContain("worktree.branch-probe-failed");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a detached HEAD is on no expected branch → worktree.branch-mismatch", () => {
    const root = tmpRoot("worktree-align-detached-");
    try {
      const repo = join(root, "repo");
      mkdirSync(repo);
      git(["init", "-q"], repo);
      git(["config", "user.email", "worktree-test@example.com"], repo);
      git(["config", "user.name", "Worktree Test"], repo);
      writeFileSync(join(repo, "README.md"), "fixture\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "initial"], repo);
      const path = detachedWorktree(repo, root);
      const result = assertBranchAlignment(path, "feature/x");
      expect(codesOf(result)).toContain("worktree.branch-mismatch");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("assertQcAlignment — byte-identical plan_id + Review range + Diff basis across tri + QA", () => {
  const TRI_QA = [
    { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD" },
    { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD" },
    { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD" },
    { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD" },
  ] as const;

  test("four identical assignments (tri + QA) → ok", () => {
    const result = assertQcAlignment([...TRI_QA]);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("plan_id differs in one assignment → qc.alignment.mismatch (high) naming plan_id", () => {
    const result = assertQcAlignment([
      ...TRI_QA.slice(0, 3),
      { planId: "20260808-p2", reviewRange: "merge-base: main", diffBasis: "tip: HEAD" },
    ]);
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toEqual(["qc.alignment.mismatch"]);
    expect(severitiesOf(result)).toEqual(["high"]);
    expect(result.violations[0]!.message).toContain("plan_id");
  });

  test("Review range differs → qc.alignment.mismatch naming Review range", () => {
    const result = assertQcAlignment([
      ...TRI_QA.slice(0, 3),
      { planId: "20260808-p1", reviewRange: "rev-range: abc..def", diffBasis: "tip: HEAD" },
    ]);
    expect(codesOf(result)).toEqual(["qc.alignment.mismatch"]);
    expect(result.violations[0]!.message).toContain("Review range");
  });

  test("Diff basis differs → qc.alignment.mismatch naming Diff basis", () => {
    const result = assertQcAlignment([
      ...TRI_QA.slice(0, 3),
      { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD~1" },
    ]);
    expect(codesOf(result)).toEqual(["qc.alignment.mismatch"]);
    expect(result.violations[0]!.message).toContain("Diff basis");
  });

  test("byte-identical is strict — trailing whitespace counts as mismatch", () => {
    const result = assertQcAlignment([
      ...TRI_QA.slice(0, 3),
      { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD " },
    ]);
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toContain("qc.alignment.mismatch");
  });

  test("two differing fields → one violation per field", () => {
    const result = assertQcAlignment([
      ...TRI_QA.slice(0, 2),
      { planId: "20260808-p2", reviewRange: "merge-base: develop", diffBasis: "tip: HEAD" },
      { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD" },
    ]);
    expect(result.ok).toBe(false);
    expect(result.violations.filter((v) => v.code === "qc.alignment.mismatch")).toHaveLength(2);
  });

  test("single assignment and empty set are trivially aligned", () => {
    expect(assertQcAlignment([TRI_QA[0]!]).ok).toBe(true);
    expect(assertQcAlignment([]).ok).toBe(true);
  });
});

describe("singleReviewSnapshot — one review snapshot precondition (派 QC 前置条件)", () => {
  const BASE = { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD" };

  test("same precomputed head across assignments → ok", () => {
    const result = singleReviewSnapshot([
      { ...BASE, head: "a".repeat(40) },
      { ...BASE, head: "a".repeat(40) },
      { ...BASE, head: "a".repeat(40) },
    ]);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("different heads → qc.alignment.single-snapshot (high)", () => {
    const result = singleReviewSnapshot([
      { ...BASE, head: "a".repeat(40) },
      { ...BASE, head: "b".repeat(40) },
    ]);
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toEqual(["qc.alignment.single-snapshot"]);
    expect(severitiesOf(result)).toEqual(["high"]);
  });

  test("missing precomputed head → qc.alignment.snapshot-missing", () => {
    const result = singleReviewSnapshot([
      { ...BASE, head: "a".repeat(40) },
      { ...BASE },
      { ...BASE, head: "a".repeat(40) },
    ]);
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toContain("qc.alignment.snapshot-missing");
  });

  test("empty-string head counts as missing", () => {
    const result = singleReviewSnapshot([{ ...BASE, head: "" }]);
    expect(codesOf(result)).toContain("qc.alignment.snapshot-missing");
  });

  test("empty set → ok", () => {
    expect(singleReviewSnapshot([]).ok).toBe(true);
  });
});

describe("git probe timeout — bounded probes fail closed ", () => {
  /**
 * A deliberately slow fake `git` executable: sleeps far beyond the probe
 * timeout so the probe must be killed by the engine's bounded timeout.
 */
  function slowGitFixture(fn: (gitPath: string, lease: string) => void): void {
    const root = tmpRoot("worktree-probe-timeout-");
    try {
      const gitPath = join(root, "fake-git");
      writeFileSync(gitPath, "#!/bin/sh\nsleep 30\nexit 0\n", { mode: 0o755 });
      chmodSync(gitPath, 0o755);
      const lease = join(root, "lease");
      mkdirSync(lease);
      const control = join(root, "control");
      mkdirSync(control);
      fn(gitPath, lease);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  test("per-call timeoutMs bounds the probe → checkout-probe-failed + branch-probe-failed with timeout detail", () => {
    slowGitFixture((gitPath, lease) => {
      const result = l1PreDispatchCheck(
        {
          workflowType: "plan",
          deliveryWorktreePath: "",
          mainWorktree: { root: join(lease, "..", "control"), branch: "main" },
          expectedMainBranch: "main",
          lifecycleBranches: [],
          rowWorktreePath: lease,
          rowWorkingBranch: "feature/a",
          planId: "p-1",
        },
        { gitPath, timeoutMs: 300 },
      );
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toEqual(["worktree.l1.checkout-probe-failed", "worktree.l1.branch-probe-failed"]);
      expect(findViolation(result, "worktree.l1.checkout-probe-failed")?.message).toMatch(/timed out after 300ms/);
      expect(findViolation(result, "worktree.l1.branch-probe-failed")?.message).toMatch(/timed out after 300ms/);
    });
  });

  test("env override MSTAR_GIT_PROBE_TIMEOUT_MS bounds the probe", () => {
    const previous = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
    try {
      process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = "300";
      slowGitFixture((gitPath, lease) => {
        const result = l1PreDispatchCheck(
          {
            workflowType: "plan",
            deliveryWorktreePath: "",
            mainWorktree: { root: join(lease, "..", "control"), branch: "main" },
            expectedMainBranch: "main",
            lifecycleBranches: [],
            rowWorktreePath: lease,
            rowWorkingBranch: "feature/a",
            planId: "p-1",
          },
          { gitPath },
        );
        expect(codesOf(result)).toEqual(["worktree.l1.checkout-probe-failed", "worktree.l1.branch-probe-failed"]);
        expect(findViolation(result, "worktree.l1.checkout-probe-failed")?.message).toMatch(/timed out after 300ms/);
        expect(findViolation(result, "worktree.l1.branch-probe-failed")?.message).toMatch(/timed out after 300ms/);
      });
    } finally {
      if (previous === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previous;
    }
  });

  test("invalid env value falls back to the default timeout (fast git still probes fine)", () => {
    const previous = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
    try {
      process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = "not-a-number";
      const root = tmpRoot("worktree-probe-default-");
      try {
        const wts = worktreeFixture(root, ["feature/x"]);
        const repo = join(root, "repo");
        const main = mainInfo(repo);
        const result = l1PreDispatchCheck({
          workflowType: "plan",
          deliveryWorktreePath: "",
          mainWorktree: main,
          expectedMainBranch: main.branch,
          lifecycleBranches: ownerEntries("feature/x"),
          rowWorktreePath: wts.get("feature/x")!,
          rowWorkingBranch: "feature/x",
          planId: "p-1",
        });
        expect(result.ok).toBe(true);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    } finally {
      if (previous === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previous;
    }
  });
});


test("L1 identity probes are once per checkout per invocation, never cached across checks", () => {
  const root = tmpRoot("wt-probe-memo-");
  try {
    const wts = worktreeFixture(root, ["iteration/a", "feature/a"]);
    const repo = join(root, "repo");
    git(["-C", wts.get("iteration/a")!, "checkout", "-q", "--detach"], repo);
    const main = mainInfo(repo);
    const log = join(root, "calls");
    const shim = join(root, "git-shim");
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    writeFileSync(shim, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
    const input = { workflowType: "iteration" as const, deliveryWorktreePath: wts.get("iteration/a")!, mainWorktree: main, expectedMainBranch: main.branch, lifecycleBranches: ownerEntries("iteration/a", "feature/a"), rowWorktreePath: wts.get("feature/a")!, rowWorkingBranch: "feature/a", planId: "plan-a" };
    expect(l1PreDispatchCheck(input, { gitPath: shim }).ok).toBe(true);
    expect(readFileSync(log, "utf8").split("\n").filter((line) => line.endsWith("rev-parse --git-dir"))).toHaveLength(3);
    expect(l1PreDispatchCheck(input, { gitPath: shim }).ok).toBe(true);
    expect(readFileSync(log, "utf8").split("\n").filter((line) => line.endsWith("rev-parse --git-dir"))).toHaveLength(6);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
describe("workflowEntryPreDispatchCheck", () => {
  test("passes with complete branch metadata, resident main, clean integration checkout, and unclaimed lease", () => {
    const root = tmpRoot("wt-entry-ok-");
    try {
      const checkouts = worktreeFixture(root, ["integration"]);
      const repo = join(root, "repo");
      git(["-C", checkouts.get("integration")!, "checkout", "-q", "--detach"], repo);
      const main = mainInfo(repo);
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf",
        workflowType: "iteration",
        branch: { base: main.branch, target: "release" },
        expectedMainBranch: main.branch,
        deliveryWorktreePath: checkouts.get("integration")!,
        mainWorktree: main,
        lifecycleBranches: [],
      });
      expect(result.ok).toBe(true);
      expect(result.lease).toEqual({ claimed: false });
      expect(result.scope).toContain("engine-enforced");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("reports incomplete branch metadata, a branch-attached checkout, a dirty checkout, and an invalid lease", () => {
    const root = tmpRoot("wt-entry-invalid-");
    try {
      const checkouts = worktreeFixture(root, ["integration"]);
      const repo = join(root, "repo");
      const delivery = checkouts.get("integration")!;
      writeFileSync(join(delivery, "dirty.txt"), "dirty\n");
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf",
        workflowType: "iteration",
        branch: { base: "main", target: "" },
        expectedMainBranch: "main",
        deliveryWorktreePath: delivery,
        mainWorktree: mainInfo(repo),
        lifecycleBranches: [],
        integrationLease: {},
      });
      const codes = result.violations.map((entry) => entry.code);
      expect(codes).toContain("worktree.entry.branch-target-missing");
      expect(codes).toContain("worktree.entry.delivery-branch-attached");
      expect(codes).toContain("worktree.entry.delivery-dirty");
      expect(codes).toContain("lease.merge-lease.missing-holder");
      expect(result.lease).toEqual({ claimed: true, lease: {} });
      // An iteration's `target` is repairable on the running workflow, so this
      // recovery must not send the operator to a replacement lifecycle (issue
      // #499 review F1).
      const branchRecovery = result.violations.find((entry) => entry.code === "worktree.entry.branch-target-missing")?.fix ?? "";
      expect(branchRecovery).toContain("mstar workflow config");
      expect(branchRecovery).toContain("--branch-target <branch>");
      expect(branchRecovery).toContain("rerun mstar worktree verify --workflow wf --entry");
      expect(branchRecovery).not.toContain("replacement");
      expect(branchRecovery).not.toContain("new-id");
      const attached = result.violations.find((entry) => entry.code === "worktree.entry.delivery-branch-attached");
      expect(attached?.fix).toContain(`git -C '${delivery}' checkout --detach <delivery-start-commit>`);
      expect(attached?.fix).not.toContain(`git worktree add --detach '${delivery}'`);
      expect(attached?.fix).toContain("never add a worktree over the existing path");
      expect(attached?.fix).toContain("advances through completion, not anchor repair");
      const dirtyFix = result.violations.find((entry) => entry.code === "worktree.entry.delivery-dirty")?.fix ?? "";
      expect(dirtyFix).toContain(`git -C '${delivery}' status --short`);
      expect(dirtyFix).toContain("Do not use git clean or reset");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("reports a missing recorded delivery worktree", () => {
    const result = workflowEntryPreDispatchCheck({
      workflowId: "wf",
      workflowType: "iteration",
      branch: { base: "main", target: "release" },
      expectedMainBranch: "main",
      deliveryWorktreePath: "/missing/delivery",
      mainWorktree: null,
      lifecycleBranches: [],
    });
    expect(result.violations.map((entry) => entry.code)).toContain("worktree.entry.delivery-missing");
    expect(result.violations.map((entry) => entry.code)).toContain("worktree.main.unresolved");
    const missingFix = result.violations.find((entry) => entry.code === "worktree.entry.delivery-missing")?.fix ?? "";
    expect(missingFix).toContain("git worktree add --detach '/missing/delivery' <delivery-start-commit>");
    expect(missingFix).toContain("<delivery-start-commit> is the pinned delivery.base_sha");
    expect(missingFix).toContain("mstar worktree register --workflow 'wf' --path '/missing/delivery' --delivery --reason <text>");
    expect(missingFix).not.toContain(".workflowId)}");
    expect(missingFix).not.toContain("--purpose");
    expect(result.violations.find((entry) => entry.code === "worktree.main.unresolved")?.fix).toContain("git worktree list --porcelain");
    const withHead = workflowEntryPreDispatchCheck({
      workflowId: "wf",
      workflowType: "iteration",
      branch: { base: "main", target: "release" },
      expectedMainBranch: "main",
      deliveryWorktreePath: "/missing/delivery",
      deliveryHeadRef: "iteration-stack/wf/s1",
      mainWorktree: null,
      lifecycleBranches: [],
    });
    expect(withHead.violations.find((entry) => entry.code === "worktree.entry.delivery-missing")?.fix)
      .toContain(`git worktree add --detach '/missing/delivery' "iteration-stack/wf/s1"`);
  });

  test("refuses a detached delivery checkout that is not on the recorded head ref", () => {
    const root = tmpRoot("wt-entry-head-");
    try {
      const checkouts = worktreeFixture(root, ["integration"]);
      const repo = join(root, "repo");
      const delivery = checkouts.get("integration")!;
      git(["-C", delivery, "checkout", "-q", "--detach"], repo);
      writeFileSync(join(repo, "layer.txt"), "layer\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "layer"], repo);
      git(["branch", "iteration-stack/wf/s01"], repo);
      const input = {
        workflowId: "wf",
        workflowType: "iteration" as const,
        branch: { base: mainInfo(repo).branch, target: "release" },
        expectedMainBranch: mainInfo(repo).branch,
        deliveryWorktreePath: delivery,
        deliveryHeadRef: "iteration-stack/wf/s01",
        mainWorktree: mainInfo(repo),
        lifecycleBranches: [],
      };
      const mismatched = workflowEntryPreDispatchCheck(input);
      expect(mismatched.violations.map((entry) => entry.code)).toContain("worktree.entry.delivery-head-mismatch");
      git(["-C", delivery, "checkout", "-q", "--detach", "iteration-stack/wf/s01"], repo);
      expect(workflowEntryPreDispatchCheck(input).ok).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("fails closed when the recorded delivery head ref does not resolve", () => {
    const root = tmpRoot("wt-entry-head-unresolved-");
    try {
      const checkouts = worktreeFixture(root, ["integration"]);
      const repo = join(root, "repo");
      git(["-C", checkouts.get("integration")!, "checkout", "-q", "--detach"], repo);
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf",
        workflowType: "iteration",
        branch: { base: mainInfo(repo).branch, target: "release" },
        expectedMainBranch: mainInfo(repo).branch,
        deliveryWorktreePath: checkouts.get("integration")!,
        deliveryHeadRef: "iteration-stack/wf/s99",
        mainWorktree: mainInfo(repo),
        lifecycleBranches: [],
      });
      expect(result.violations.map((entry) => entry.code)).toContain("worktree.entry.delivery-head-unverified");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("reports an untracked file even when the checkout hides untracked files", () => {
    const root = tmpRoot("wt-entry-untracked-");
    try {
      const checkouts = worktreeFixture(root, ["integration"]);
      const repo = join(root, "repo");
      const delivery = checkouts.get("integration")!;
      git(["-C", delivery, "checkout", "-q", "--detach"], repo);
      git(["branch", "iteration-stack/wf/s01"], repo);
      git(["-C", delivery, "config", "status.showUntrackedFiles", "no"], repo);
      writeFileSync(join(delivery, "untracked.txt"), "new file\n");
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf",
        workflowType: "iteration",
        branch: { base: mainInfo(repo).branch, target: "release" },
        expectedMainBranch: mainInfo(repo).branch,
        deliveryWorktreePath: delivery,
        deliveryHeadRef: "iteration-stack/wf/s01",
        mainWorktree: mainInfo(repo),
        lifecycleBranches: [],
      });
      expect(result.violations.map((entry) => entry.code)).toContain("worktree.entry.delivery-dirty");
      expect(result.ok).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("refuses a delivery worktree that is the main checkout", () => {
    const root = tmpRoot("wt-entry-equals-main-");
    try {
      const repo = gitRepo(root);
      const main = mainInfo(repo);
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf",
        workflowType: "iteration",
        branch: { base: main.branch, target: "release" },
        expectedMainBranch: main.branch,
        deliveryWorktreePath: repo,
        mainWorktree: main,
        lifecycleBranches: [],
      });
      expect(result.violations.map((entry) => entry.code)).toContain("worktree.entry.delivery-equals-main");
      expect(result.violations.find((entry) => entry.code === "worktree.entry.delivery-equals-main")?.severity).toBe("critical");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("passes a normally registered standalone plan using source/target anchors without integration", () => {
    const root = tmpRoot("wt-entry-standalone-");
    try {
      worktreeFixture(root, []);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf-plan",
        workflowType: "plan",
        branch: { work: "feature/plan", target: main.branch },
        expectedMainBranch: main.branch,
        mainWorktree: main,
        lifecycleBranches: [],
      });
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("passes a standalone plan registered after the rename using work/target anchors", () => {
    const root = tmpRoot("wt-entry-standalone-work-");
    try {
      worktreeFixture(root, []);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf-plan",
        workflowType: "plan",
        branch: { base: main.branch, work: "feature/plan", target: main.branch },
        expectedMainBranch: main.branch,
        mainWorktree: main,
        lifecycleBranches: [],
      });
      expect(result.violations).toEqual([]);
      expect(result.ok).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("refuses a standalone plan that records its delivery anchor in neither spelling", () => {
    const result = workflowEntryPreDispatchCheck({
      workflowId: "wf-plan",
      workflowType: "plan",
      branch: { target: "main" },
      expectedMainBranch: "main",
      mainWorktree: { root: "/repo/main", branch: "main" },
      lifecycleBranches: [],
    });
    expect(result.ok).toBe(false);
    expect(result.violations.map((entry) => entry.code)).toContain("worktree.entry.branch-work-missing");
    const missing = result.violations.find((entry) => entry.code === "worktree.entry.branch-work-missing");
    expect(missing?.fix).toContain("mstar workflow config");
    expect(missing?.fix).toContain("--branch-work <branch>");
    expect(missing?.fix).not.toContain("replacement");
  });


  // Issue #499 review F1, iteration side: the `base` anchor is repairable, so
  // see packages/engine/src/domains/workflow/worktree.ts - residency expectation names the recorded plan-header declaration.
  test("points an iteration missing its base anchor at the repair and names the plan-header expectation", () => {
    const result = workflowEntryPreDispatchCheck({
      workflowId: "wf-iteration",
      workflowType: "iteration",
      branch: { target: "release" },
      deliveryWorktreePath: "/missing/delivery",
      mainWorktree: { root: "/repo/main", branch: "main" },
      lifecycleBranches: [],
    });
    const fixOf = (code: string): string => result.violations.find((entry) => entry.code === code)?.fix ?? "";
    expect(result.violations.map((entry) => entry.code)).toEqual([
      "worktree.entry.branch-base-missing",
      "worktree.main.expected-branch-missing",
      "worktree.entry.delivery-missing",
    ]);
    expect(fixOf("worktree.entry.branch-base-missing")).toContain("mstar workflow config");
    expect(fixOf("worktree.entry.branch-base-missing")).toContain("--branch-base <branch>");
    expect(fixOf("worktree.main.expected-branch-missing")).toContain("main_worktree_branch");
    expect(fixOf("worktree.main.expected-branch-missing")).not.toContain("mstar workflow config");
    expect(fixOf("worktree.main.expected-branch-missing")).not.toContain("delivery-anchors");
    expect(fixOf("worktree.entry.branch-base-missing")).not.toContain("replacement");
    expect(fixOf("worktree.main.expected-branch-missing")).not.toContain("replacement");
  });

  test("passes with an origin/main base anchor and a recorded main branch resident on main", () => {
    const root = tmpRoot("wt-entry-origin-main-");
    try {
      const checkouts = worktreeFixture(root, ["integration"]);
      const repo = join(root, "repo");
      git(["-C", checkouts.get("integration")!, "checkout", "-q", "--detach"], repo);
      const main = mainInfo(repo);
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf",
        workflowType: "iteration",
        branch: { base: "origin/main", target: "main" },
        expectedMainBranch: main.branch,
        deliveryWorktreePath: checkouts.get("integration")!,
        mainWorktree: main,
        lifecycleBranches: [],
      });
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("refuses a switched or detached main checkout even when the recorded branch matches branch.target", () => {
    const root = tmpRoot("wt-entry-switched-");
    try {
      const repo = gitRepo(root);
      git(["checkout", "-q", "-b", "switched"], repo);
      const input = {
        workflowId: "wf",
        workflowType: "iteration" as const,
        branch: { base: "origin/main", target: "main" },
        expectedMainBranch: "main",
        mainWorktree: mainInfo(repo),
        lifecycleBranches: [],
      };
      const switched = workflowEntryPreDispatchCheck(input);
      expect(switched.violations.map((entry) => entry.code)).toContain("worktree.main.residency-switched");
      git(["checkout", "-q", "--detach"], repo);
      const detached = workflowEntryPreDispatchCheck({ ...input, mainWorktree: mainInfo(repo) });
      expect(detached.violations.map((entry) => entry.code)).toContain("worktree.main.residency-switched");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("refuses missing or blank recorded main-branch expectations without falling back to branch anchors", () => {
    for (const expectedMainBranch of [undefined, "", "   "]) {
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf",
        workflowType: "iteration",
        branch: { base: "origin/main", target: "main" },
        expectedMainBranch,
        mainWorktree: { root: "/repo/main", branch: "main" },
        lifecycleBranches: [],
      });
      const codes = result.violations.map((entry) => entry.code);
      expect(result.ok).toBe(false);
      expect(codes).toContain("worktree.main.expected-branch-missing");
      expect(codes).not.toContain("worktree.main.residency-switched");
      const missing = result.violations.find((entry) => entry.code === "worktree.main.expected-branch-missing");
      expect(missing?.fix).toContain("main_worktree_branch");
      expect(missing?.fix).not.toContain("delivery-anchors");
    }
  });

  test("uses the recorded main branch for standalone plans and refuses without it", () => {
    const main = { root: "/repo/main", branch: "main" };
    const withExpectation = workflowEntryPreDispatchCheck({
      workflowId: "wf-plan",
      workflowType: "plan",
      branch: { work: "feature/plan", target: "release" },
      expectedMainBranch: "main",
      mainWorktree: main,
      lifecycleBranches: [],
    });
    expect(withExpectation.ok).toBe(true);
    const withoutExpectation = workflowEntryPreDispatchCheck({
      workflowId: "wf-plan",
      workflowType: "plan",
      branch: { work: "feature/plan", target: "release" },
      mainWorktree: main,
      lifecycleBranches: [],
    });
    expect(withoutExpectation.violations.map((entry) => entry.code)).toEqual(["worktree.main.expected-branch-missing"]);
  });
});
test("workflow entry recovery identifies the owner before switching main", () => {
  const result = workflowEntryPreDispatchCheck({
    workflowId: "wf-current",
    workflowType: "iteration",
    branch: { base: "main", target: "release" },
    expectedMainBranch: "main",
    deliveryWorktreePath: "/missing/delivery",
    mainWorktree: { root: "/repo/main", branch: "integration/wf-owner" },
    lifecycleBranches: [{ branch: "integration/wf-owner", workflowId: "wf-owner", planId: "plan-owner" }],
  });
  const recovery = result.violations.find((item) => item.message.includes("owned by workflow wf-owner"))?.fix ?? "";
  expect(recovery).toContain("mstar workflow close --workflow wf-owner");
  expect(recovery).toContain("mstar status validate");
  expect(recovery).toContain("checkout 'main'");
});

/**
 * invariant: harness presence is the fixed `<main worktree>/.mstar` root —
 * a `.mstarc` `harness_dir` declaration refuses instead of declaring, a
 * legacy `.agents/` layout no longer counts, and a real `.mstar` counts
 * without `status.json` or Git worktree-list facts beyond the checkout.
 */
describe("hasHarnessRoot — harness presence follows the {HARNESS_DIR} chain", () => {
  test("a fixed .mstar declares a harness; a legacy .agents/ or an empty checkout does not", () => {
    const root = tmpRoot("has-harness-");
    try {
      const repo = gitRepo(root);
      expect(hasHarnessRoot(repo)).toBe(false);
      mkdirSync(join(repo, ".agents", "specs"), { recursive: true });
      expect(hasHarnessRoot(repo)).toBe(false);
      mkdirSync(join(repo, ".mstar"), { recursive: true });
      expect(hasHarnessRoot(repo)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a .mstarc harness_dir declaration does not declare a harness", () => {
    const root = tmpRoot("has-harness-mstarc-");
    try {
      const repo = gitRepo(root);
      writeFileSync(join(repo, ".mstarc"), "[config]\nharness_dir=.harness\n");
      // why: The retired key is ignored; only the fixed `.mstar` declares a harness.
      expect(hasHarnessRoot(repo)).toBe(false);
      mkdirSync(join(repo, ".mstar"), { recursive: true });
      expect(hasHarnessRoot(repo)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/**
 * invariant: a writable dispatch may not run while the
 * checkout that carries the process SSOT has committable changes (they belong to
 * the checkout carrying the target branch). The verdict is Git state only:
 * `git status --porcelain` empty means clean, and ignored paths never appear.
 */
describe("assertControlClean — control root tracked-change gate", () => {
  test("a clean control root passes", () => {
    expect(assertControlClean({ controlRoot: { root: "/repo/main", branch: "main" }, status: "" }).ok).toBe(true);
    expect(assertControlClean({ controlRoot: { root: "/repo/main", branch: "main" } }, { statusOf: () => "" }).ok).toBe(true);
  });

  test("one modified tracked file refuses with worktree.main.tracked-changes", () => {
    const result = assertControlClean({
      controlRoot: { root: "/repo/main", branch: "main" },
      status: " M packages/engine/src/worktree.ts\n",
    });
    expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.main.tracked-changes"]);
    const [entry] = result.violations;
    expect(entry?.severity).toBe("high");
    expect(entry?.message).toContain("packages/engine/src/worktree.ts");
    expect(entry?.fix).toContain("checkout that carries the target branch");
  });

  test("an untracked non-ignored file refuses through a real git probe", () => {
    const root = tmpRoot("control-clean-untracked-");
    try {
      const repo = gitRepo(root);
      writeFileSync(join(repo, "untracked.ts"), "export {};\n");
      const result = assertControlClean({ controlRoot: mainInfo(repo) });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.main.tracked-changes"]);
      expect(result.violations[0]?.message).toContain("untracked.ts");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("ignored harness state is not a tracked change", () => {
    const root = tmpRoot("control-clean-ignored-");
    try {
      const repo = gitRepo(root);
      writeFileSync(join(repo, ".gitignore"), ".mstar/\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "ignore harness"], repo);
      mkdirSync(join(repo, ".mstar"));
      writeFileSync(join(repo, ".mstar", "status.json"), "{}\n");
      expect(assertControlClean({ controlRoot: mainInfo(repo) }).ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an unresolved control root refuses instead of passing", () => {
    const result = assertControlClean({ controlRoot: null });
    expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.main.unresolved"]);
  });

  test("a failed status probe refuses as worktree.main.unresolved, never as clean", () => {
    const root = tmpRoot("control-clean-probe-");
    try {
      const repo = gitRepo(root);
      // why: an unusable git executable proves the probe failed — a failure is not a
      // clean verdict, so the gate must fail closed with its recovery.
      const result = assertControlClean({ controlRoot: mainInfo(repo) }, { gitPath: "/nonexistent/git-binary" });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.main.unresolved"]);
      expect(result.violations[0]?.fix).toContain("status --porcelain");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("a checkout configured to hide untracked files still reports them", () => {
    const root = tmpRoot("control-clean-untracked-hidden-");
    try {
      const repo = gitRepo(root);
      // why: `status.showUntrackedFiles=no` would answer "clean" for a tree that
      // still holds committable new files.
      git(["config", "status.showUntrackedFiles", "no"], repo);
      writeFileSync(join(repo, "untracked.ts"), "export {};\n");
      const result = assertControlClean({ controlRoot: mainInfo(repo) });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.main.tracked-changes"]);
      expect(result.violations[0]?.message).toContain("untracked.ts");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("names at most 20 changed paths, then summarizes the rest", () => {
    const status = Array.from({ length: 25 }, (_, index) => ` M file-${index + 1}.ts`).join("\n");
    const result = assertControlClean({ controlRoot: { root: "/repo/main", branch: "main" }, status });
    const message = result.violations[0]?.message ?? "";
    expect(message).toContain("file-20.ts");
    expect(message).not.toContain("file-21.ts");
    expect(message).toContain("\u2026and 5 more");
  });
});

