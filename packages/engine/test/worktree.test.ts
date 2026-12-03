/**
 * Engine worktree module — main-worktree discovery + residency, L1/L2
 * pre-dispatch checklists, main/integration/feature checkout identity,
 * branch alignment probe, QC/QA field alignment.
 *
 * Spec sources (each test cites the skill/spec section it enforces):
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
 * (逐字相同) across the QC tri + QA assignments; single review snapshot
 * precondition (all reviewable commits on ONE Working branch HEAD before
 * QC tri + QA):
 * SKILL.md § "QC / QA 检出对齐与多 worktree 门禁衔接" § 对齐字段契约 +
 * § "单一待审 Git 快照（派 QC 前置条件）".
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { GateResult } from "../src/core.js";
import {
  assertBranchAlignment,
  assertControlClean,
  assertControlVsFeaturePath,
  assertMainWorktreeResidency,
  assertQcAlignment,
  commitBoundaryCheck,
  hasHarnessRoot,
  l1PreDispatchCheck,
  l2PreDispatchCheck,
  readMainWorktree,
  sanitizeRepositoryLocalGitEnv,
  singleReviewSnapshot,
  workflowEntryPreDispatchCheck,
  type MainWorktreeInfo,
} from "../src/worktree.js";
import { HarnessRootRetiredError } from "../src/index.js";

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
      // The layer ref advances past the detached checkout.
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

describe("commitBoundaryCheck — every commit in base..head must be green on its own", () => {
  function boundaryRepo(root: string): { repo: string; base: string } {
    const repo = gitRepo(root);
    return { repo, base: git(["rev-parse", "HEAD"], repo) };
  }

  function commitStatus(repo: string, text: string, message: string): string {
    writeFileSync(join(repo, "status.txt"), `${text}\n`);
    git(["add", "-A"], repo);
    git(["commit", "-q", "-m", message], repo);
    return git(["rev-parse", "HEAD"], repo);
  }

  function worktreeCount(repo: string): number {
    return git(["worktree", "list", "--porcelain"], repo)
      .split("\n")
      .filter((line) => line.startsWith("worktree ")).length;
  }

  function fakeGitFixture(root: string, body: string): string {
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const path = join(root, "fake-git");
    writeFileSync(path, `#!/bin/sh\nREAL=${JSON.stringify(realGit)}\n${body}\nexec "$REAL" "$@"\n`, { mode: 0o755 });
    chmodSync(path, 0o755);
    return path;
  }

  function gitAt(repo: string, args: string[], isoDate: string): void {
    execFileSync("git", args, {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, GIT_AUTHOR_DATE: isoDate, GIT_COMMITTER_DATE: isoDate },
    });
  }

  test("green isolated commits pass in fresh detached worktrees, oldest to newest, with no leftover worktree", async () => {
    const root = tmpRoot("worktree-boundary-green-");
    try {
      const { repo, base } = boundaryRepo(root);
      const log = join(root, "checked.log");
      writeFileSync(log, "");
      const first = commitStatus(repo, "ready one", "green 1");
      const second = commitStatus(repo, "ready two", "green 2");
      const result = await commitBoundaryCheck({
        repo,
        base,
        head: "HEAD",
        testCommand: `test -z "$(git branch --show-current)" && grep -q '^ready' status.txt && git rev-parse HEAD >> "${log}"`,
      });
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
      expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([first, second]);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("stops at the first red boundary and reports commit, command and exit (interleaved early split is red)", async () => {
    const root = tmpRoot("worktree-boundary-red-");
    try {
      const { repo, base } = boundaryRepo(root);
      const log = join(root, "checked.log");
      writeFileSync(log, "");
      const red = commitStatus(repo, "not-ready", "interleaved red");
      const later = commitStatus(repo, "ready", "interleaved green");
      const result = await commitBoundaryCheck({
        repo,
        base,
        head: "HEAD",
        testCommand: `if [ "$(cat status.txt)" = ready ]; then git rev-parse HEAD >> "${log}"; else echo "status: $(cat status.txt)"; exit 3; fi`,
      });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toEqual(["worktree.commit.failed"]);
      const v = findViolation(result, "worktree.commit.failed")!;
      expect(v.severity).toBe("high");
      expect(v.message).toContain(red.slice(0, 12));
      expect(v.message).toContain("exited 3");
      expect(v.message).toContain("not-ready");
      expect(v.fix ?? "").toContain("testCommand");
      expect(readFileSync(log, "utf8")).not.toContain(later);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("signal-terminated boundary command is red and names the signal (not a timeout)", async () => {
    const root = tmpRoot("worktree-boundary-signal-");
    try {
      const { repo, base } = boundaryRepo(root);
      const sha = commitStatus(repo, "ready", "green 1");
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "kill -TERM $$" });
      expect(codesOf(result)).toEqual(["worktree.commit.failed"]);
      const v = findViolation(result, "worktree.commit.failed")!;
      expect(v.message).toContain(sha.slice(0, 12));
      expect(v.message).toContain("SIGTERM");
      expect(v.message).not.toContain("timed out");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("timeout kills the boundary command inside the bound → worktree.commit.timeout", async () => {
    const root = tmpRoot("worktree-boundary-timeout-");
    try {
      const { repo, base } = boundaryRepo(root);
      const sha = commitStatus(repo, "ready", "green 1");
      const started = Date.now();
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "sleep 30" }, { timeoutMs: 200 });
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(codesOf(result)).toEqual(["worktree.commit.timeout"]);
      const v = findViolation(result, "worktree.commit.timeout")!;
      expect(v.message).toContain(sha.slice(0, 12));
      expect(v.message).toContain("200ms");
      expect(v.fix ?? "").toContain("timeoutMs");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("locked temporary worktree → worktree.commit.cleanup-failed names the leftover", async () => {
    const root = tmpRoot("worktree-boundary-cleanup-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: `git worktree lock "$PWD"` });
      expect(result.ok).toBe(false);
      expect(codesOf(result)).toEqual(["worktree.commit.cleanup-failed"]);
      const v = findViolation(result, "worktree.commit.cleanup-failed")!;
      expect(v.message).toContain("mstar-commit-boundary-");
      expect(v.message).toMatch(/locked/i);
      expect(v.fix ?? "").toContain("worktree prune");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("worktree creation failure is named → worktree.commit.checkout-failed", async () => {
    const root = tmpRoot("worktree-boundary-addfail-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then echo "fatal: worktree add unavailable" >&2; exit 128; fi`,
      );
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
      expect(codesOf(result)).toEqual(["worktree.commit.checkout-failed"]);
      expect(findViolation(result, "worktree.commit.checkout-failed")?.message).toContain("worktree add unavailable");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("relative or non-repo path → worktree.commit.repo-invalid (no git work attempted)", async () => {
    expect(codesOf(await commitBoundaryCheck({ repo: "relative/repo", base: "HEAD", head: "HEAD", testCommand: "true" }))).toEqual([
      "worktree.commit.repo-invalid",
    ]);
    const root = tmpRoot("worktree-boundary-nonrepo-");
    try {
      const dir = join(root, "not-a-repo");
      mkdirSync(dir);
      expect(codesOf(await commitBoundaryCheck({ repo: dir, base: "HEAD", head: "HEAD", testCommand: "true" }))).toEqual([
        "worktree.commit.repo-invalid",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("empty testCommand refuses instead of defaulting a command", async () => {
    const root = tmpRoot("worktree-boundary-nocmd-");
    try {
      const { repo, base } = boundaryRepo(root);
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "   " });
      expect(codesOf(result)).toEqual(["worktree.commit.test-command-missing"]);
      expect(findViolation(result, "worktree.commit.test-command-missing")?.fix ?? "").toContain("scoped test command");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("unresolved, empty, and non-ancestor ranges → worktree.commit.range-invalid", async () => {
    const root = tmpRoot("worktree-boundary-range-");
    try {
      const { repo, base } = boundaryRepo(root);
      const branch = git(["branch", "--show-current"], repo);
      git(["checkout", "-q", "-b", "side"], repo);
      const side = commitStatus(repo, "side", "side commit");
      git(["checkout", "-q", branch], repo);
      const head = commitStatus(repo, "ready", "main commit");

      expect(codesOf(await commitBoundaryCheck({ repo, base: "does-not-exist", head, testCommand: "true" }))).toEqual([
        "worktree.commit.range-invalid",
      ]);
      expect(codesOf(await commitBoundaryCheck({ repo, base: "", head, testCommand: "true" }))).toEqual([
        "worktree.commit.range-invalid",
      ]);
      const diverged = await commitBoundaryCheck({ repo, base: side, head, testCommand: "true" });
      expect(codesOf(diverged)).toEqual(["worktree.commit.range-invalid"]);
      expect(findViolation(diverged, "worktree.commit.range-invalid")?.message).toContain("not an ancestor");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("empty range (base equals head) → worktree.commit.range-empty", async () => {
    const root = tmpRoot("worktree-boundary-empty-");
    try {
      const { repo, base } = boundaryRepo(root);
      const result = await commitBoundaryCheck({ repo, base, head: base, testCommand: "true" });
      expect(codesOf(result)).toEqual(["worktree.commit.range-empty"]);
      expect(findViolation(result, "worktree.commit.range-empty")?.message).toContain("no commits");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("oversized range refuses with the count and the raised bound → worktree.commit.range-too-large", async () => {
    const root = tmpRoot("worktree-boundary-large-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "one", "c1");
      commitStatus(repo, "two", "c2");
      commitStatus(repo, "three", "c3");
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { maxCommits: 2 });
      expect(codesOf(result)).toEqual(["worktree.commit.range-too-large"]);
      const v = findViolation(result, "worktree.commit.range-too-large")!;
      expect(v.message).toContain("3");
      expect(v.fix ?? "").toContain("maxCommits");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("does not mutate an existing linked worktree (dirty file and registration preserved)", async () => {
    const root = tmpRoot("worktree-boundary-nomutate-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const feature = join(root, "wt-feature");
      git(["worktree", "add", "-q", "-b", "feature/a", feature], repo);
      writeFileSync(join(feature, "scratch.txt"), "keep\n");
      const headBefore = git(["rev-parse", "HEAD"], repo);
      const statusBefore = git(["status", "--porcelain"], repo);
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" });
      expect(result.ok).toBe(true);
      expect(git(["rev-parse", "HEAD"], repo)).toBe(headBefore);
      expect(git(["status", "--porcelain"], repo)).toBe(statusBefore);
      expect(readFileSync(join(feature, "scratch.txt"), "utf8")).toBe("keep\n");
      expect(git(["branch", "--show-current"], feature)).toBe("feature/a");
      expect(worktreeCount(repo)).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("timeout kills the whole command tree (SIGTERM-ignoring shell, surviving descendant)", async () => {
    const root = tmpRoot("worktree-boundary-tree-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      for (const testCommand of [`trap '' TERM; sleep 30`, "sleep 30 &"]) {
        const started = Date.now();
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand }, { timeoutMs: 200 });
        expect(Date.now() - started).toBeLessThan(5_000);
        expect(codesOf(result)).toEqual(["worktree.commit.timeout"]);
      }
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("output beyond the bound is red and names the output bound", async () => {
    const root = tmpRoot("worktree-boundary-overflow-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "yes commit-boundary" }, { timeoutMs: 5_000 });
      expect(codesOf(result)).toEqual(["worktree.commit.failed"]);
      expect(findViolation(result, "worktree.commit.failed")?.message).toContain("output bound");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("registration created before a failed add is reconciled (no leftover)", async () => {
    const root = tmpRoot("worktree-boundary-partial-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const gitPath = fakeGitFixture(root, `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then "$REAL" "$@"; exit 1; fi`);
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
      expect(codesOf(result)).toEqual(["worktree.commit.checkout-failed"]);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("failed cleanup of a registration created before a failed add is reported", async () => {
    const root = tmpRoot("worktree-boundary-partial-cleanup-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$3" = "worktree" ]; then case "$4" in add) "$REAL" "$@"; exit 1;; remove) exit 1;; esac; fi`,
      );
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
      expect(codesOf(result)).toEqual(["worktree.commit.checkout-failed", "worktree.commit.cleanup-failed"]);
      expect(findViolation(result, "worktree.commit.cleanup-failed")?.message).toContain("mstar-commit-boundary-");
      expect(worktreeCount(repo)).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("timed-out worktree add is reconciled after registration and returns inside the bound", async () => {
    const root = tmpRoot("worktree-boundary-add-timeout-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const pidFile = join(root, "sleep.pid");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then "$REAL" "$@"; sleep 30 & echo $! > ${JSON.stringify(pidFile)}; wait; fi`,
      );
      const previous = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = "2000";
      try {
        const started = Date.now();
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
        expect(Date.now() - started).toBeLessThan(6_000);
        expect(codesOf(result)).toEqual(["worktree.commit.checkout-failed"]);
        expect(findViolation(result, "worktree.commit.checkout-failed")?.message).toContain("timed out after 2000ms");
        expect(worktreeCount(repo)).toBe(1);
        const sleepPid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);
        const alive = (): boolean => {
          try {
            process.kill(sleepPid, 0);
            return true;
          } catch {
            return false;
          }
        };
        for (let i = 0; i < 50 && alive(); i++) await new Promise((done) => setTimeout(done, 20));
        expect(alive()).toBe(false);
      } finally {
        if (previous === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
        else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previous;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("temporary directory creation failure returns a named violation", async () => {
    const root = tmpRoot("worktree-boundary-tmpfail-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const previous = process.env.TMPDIR;
      process.env.TMPDIR = join(root, "missing-tmp");
      try {
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" });
        expect(codesOf(result)).toEqual(["worktree.commit.temp-dir-failed"]);
        expect(findViolation(result, "worktree.commit.temp-dir-failed")?.fix ?? "").toContain("TMPDIR");
      } finally {
        if (previous === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previous;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("ordinary success terminates a descendant that closed its pipes and kept running", async () => {
    const root = tmpRoot("worktree-boundary-exit-cleanup-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const pidFile = join(root, "helper.pid");
      const result = await commitBoundaryCheck({
        repo,
        base,
        head: "HEAD",
        testCommand: `sleep 30 >/dev/null 2>&1 & echo $! > ${JSON.stringify(pidFile)}`,
      });
      expect(result.ok).toBe(true);
      const helperPid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);
      const alive = (): boolean => {
        try {
          process.kill(helperPid, 0);
          return true;
        } catch {
          return false;
        }
      };
      for (let i = 0; i < 50 && alive(); i++) await new Promise((done) => setTimeout(done, 20));
      expect(alive()).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("abort during the active boundary terminates the command tree, cleans up and reports cancellation", async () => {
    const root = tmpRoot("worktree-boundary-abort-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 100);
      try {
        const started = Date.now();
        const result = await commitBoundaryCheck(
          { repo, base, head: "HEAD", testCommand: "sleep 30" },
          { timeoutMs: 30_000, signal: controller.signal },
        );
        expect(Date.now() - started).toBeLessThan(5_000);
        expect(codesOf(result)).toEqual(["worktree.commit.cancelled"]);
        expect(findViolation(result, "worktree.commit.cancelled")?.message).toContain("during boundary");
        expect(worktreeCount(repo)).toBe(1);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("pre-aborted signal stops before the first boundary", async () => {
    const root = tmpRoot("worktree-boundary-preabort-");
    try {
      const { repo, base } = boundaryRepo(root);
      const log = join(root, "checked.log");
      writeFileSync(log, "");
      commitStatus(repo, "ready", "green 1");
      const controller = new AbortController();
      controller.abort();
      const result = await commitBoundaryCheck(
        { repo, base, head: "HEAD", testCommand: `git rev-parse HEAD >> "${log}"` },
        { signal: controller.signal },
      );
      expect(codesOf(result)).toEqual(["worktree.commit.cancelled"]);
      expect(readFileSync(log, "utf8")).toBe("");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("command timeout keeps its own 10000 ms default under a Git probe override", async () => {
    const root = tmpRoot("worktree-boundary-default-timeout-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const previous = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = "2000";
      try {
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "sleep 3" });
        expect(result.ok).toBe(true);
      } finally {
        if (previous === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
        else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previous;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("out-of-range timeoutMs and Git probe override are refused by name", async () => {
    const root = tmpRoot("worktree-boundary-timer-range-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const input = { repo, base, head: "HEAD", testCommand: "true" };
      const tooLarge = await commitBoundaryCheck(input, { timeoutMs: 2_147_483_648 });
      expect(codesOf(tooLarge)).toEqual(["worktree.commit.options-invalid"]);
      expect(findViolation(tooLarge, "worktree.commit.options-invalid")?.message).toContain("2147483647");
      const zero = await commitBoundaryCheck(input, { timeoutMs: 0 });
      expect(codesOf(zero)).toEqual(["worktree.commit.options-invalid"]);
      const previous = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = "2147483648";
      try {
        const badGit = await commitBoundaryCheck(input);
        expect(codesOf(badGit)).toEqual(["worktree.commit.options-invalid"]);
        expect(findViolation(badGit, "worktree.commit.options-invalid")?.message).toContain("MSTAR_GIT_PROBE_TIMEOUT_MS");
      } finally {
        if (previous === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
        else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previous;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("admitted maxCommits matches the enumeration budget; above the ceiling is refused", async () => {
    const root = tmpRoot("worktree-boundary-matrix-cap-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const input = { repo, base, head: "HEAD", testCommand: "true" };
      const admitted = await commitBoundaryCheck(input, { maxCommits: 1_500 });
      expect(admitted.ok).toBe(true);
      const refused = await commitBoundaryCheck(input, { maxCommits: 1_501 });
      expect(codesOf(refused)).toEqual(["worktree.commit.options-invalid"]);
      expect(findViolation(refused, "worktree.commit.options-invalid")?.fix ?? "").toContain("split");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("enumerates parent-first topological order on a clock-skewed merge graph", async () => {
    const root = tmpRoot("worktree-boundary-topo-");
    try {
      const repo = gitRepo(root);
      const base = git(["rev-parse", "HEAD"], repo);
      git(["checkout", "-q", "-b", "left"], repo);
      writeFileSync(join(repo, "p.txt"), "p\n");
      git(["add", "-A"], repo);
      gitAt(repo, ["commit", "-q", "-m", "P"], "2000-01-03T00:00:00Z");
      const parent = git(["rev-parse", "HEAD"], repo);
      git(["checkout", "-q", "-b", "right", parent], repo);
      writeFileSync(join(repo, "b.txt"), "b\n");
      git(["add", "-A"], repo);
      gitAt(repo, ["commit", "-q", "-m", "B"], "2000-01-02T00:00:00Z");
      const olderChild = git(["rev-parse", "HEAD"], repo);
      git(["checkout", "-q", "left"], repo);
      writeFileSync(join(repo, "a.txt"), "a\n");
      git(["add", "-A"], repo);
      gitAt(repo, ["commit", "-q", "-m", "A"], "2000-01-04T00:00:00Z");
      const newerChild = git(["rev-parse", "HEAD"], repo);
      gitAt(repo, ["merge", "--no-ff", "-q", "-m", "merge", "right"], "2000-01-05T00:00:00Z");
      const merge = git(["rev-parse", "HEAD"], repo);
      const log = join(root, "order.log");
      writeFileSync(log, "");
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: `git rev-parse HEAD >> "${log}"` });
      expect(result.ok).toBe(true);
      const order = readFileSync(log, "utf8").trim().split("\n");
      expect(order).toHaveLength(4);
      expect(order.indexOf(parent)).toBeGreaterThanOrEqual(0);
      expect(order.indexOf(parent)).toBeLessThan(order.indexOf(olderChild));
      expect(order.indexOf(parent)).toBeLessThan(order.indexOf(newerChild));
      expect(order[order.length - 1]).toBe(merge);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("registration-free leftover directory is reported with directory recovery", async () => {
    const root = tmpRoot("worktree-boundary-dir-leftover-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then "$REAL" "$@"; echo stray > "\${6%/*}/stray.txt"; exit 0; fi`,
      );
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
      expect(codesOf(result)).toEqual(["worktree.commit.cleanup-failed"]);
      const v = findViolation(result, "worktree.commit.cleanup-failed")!;
      expect(v.message).toContain("temporary directory");
      expect(v.fix ?? "").toContain("Git registration is already gone");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("cancel during the checkout terminates the add and still reconciles its registration", async () => {
    const root = tmpRoot("worktree-boundary-cancel-checkout-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const marker = join(root, "add-started");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then "$REAL" "$@"; : > ${JSON.stringify(marker)}; sleep 30; fi`,
      );
      const controller = new AbortController();
      const started = Date.now();
      const watcher = setInterval(() => {
        if (existsSync(marker)) controller.abort();
      }, 20);
      try {
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath, signal: controller.signal });
        expect(Date.now() - started).toBeLessThan(5_000);
        expect(codesOf(result)).toEqual(["worktree.commit.cancelled"]);
        expect(findViolation(result, "worktree.commit.cancelled")?.message).toContain("checkout");
        expect(worktreeCount(repo)).toBe(1);
      } finally {
        clearInterval(watcher);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("cancellation during the final cleanup still reports cancellation, never ok", async () => {
    const root = tmpRoot("worktree-boundary-cancel-cleanup-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const marker = join(root, "cleanup-started");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; sleep 1; fi`,
      );
      const controller = new AbortController();
      const started = Date.now();
      const watcher = setInterval(() => {
        if (existsSync(marker)) controller.abort();
      }, 20);
      try {
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath, signal: controller.signal });
        expect(Date.now() - started).toBeLessThan(5_000);
        expect(codesOf(result)).toEqual(["worktree.commit.cancelled"]);
        expect(findViolation(result, "worktree.commit.cancelled")?.message).toContain("cleanup was attempted");
        expect(worktreeCount(repo)).toBe(1);
      } finally {
        clearInterval(watcher);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an id walk above the Git budget is refused as range-too-large without checkout or command", async () => {
    const root = tmpRoot("worktree-boundary-id-overflow-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const ids = Array.from({ length: 1600 }, (_, index) => index.toString(16).padStart(64, "b"));
      const idsFile = join(root, "overflow-ids.txt");
      writeFileSync(idsFile, `${ids.join("\n")}\n`);
      const gitPath = fakeGitFixture(root, `if [ "$3" = "rev-list" ]; then cat ${JSON.stringify(idsFile)}; exit 0; fi`);
      const marker = join(root, "command-ran");
      const result = await commitBoundaryCheck(
        { repo, base, head: "HEAD", testCommand: `: > ${JSON.stringify(marker)}` },
        { gitPath, maxCommits: 1_500 },
      );
      expect(codesOf(result)).toEqual(["worktree.commit.range-too-large"]);
      const v = findViolation(result, "worktree.commit.range-too-large")!;
      expect(v.message).toContain("id budget");
      expect(v.fix ?? "").not.toContain("maxCommits");
      expect(v.fix ?? "").toContain("split");
      expect(existsSync(marker)).toBe(false);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a count above the 1500 ceiling never suggests raising maxCommits", async () => {
    const root = tmpRoot("worktree-boundary-count-above-ceiling-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const ids = Array.from({ length: 1501 }, (_, index) => index.toString(16).padStart(64, "d"));
      const idsFile = join(root, "above-ceiling-ids.txt");
      writeFileSync(idsFile, `${ids.join("\n")}\n`);
      const gitPath = fakeGitFixture(root, `if [ "$3" = "rev-list" ]; then cat ${JSON.stringify(idsFile)}; exit 0; fi`);
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
      expect(codesOf(result)).toEqual(["worktree.commit.range-too-large"]);
      const v = findViolation(result, "worktree.commit.range-too-large")!;
      expect(v.message).toContain("1501");
      expect(v.fix ?? "").not.toContain("Raise");
      expect(v.fix ?? "").toContain("Narrow");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a SHA-256 id list above 64 KiB is enumerated, not refused as an invalid range", async () => {
    const root = tmpRoot("worktree-boundary-sha256-budget-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const ids = Array.from({ length: 1009 }, (_, index) => index.toString(16).padStart(64, "a"));
      const idsFile = join(root, "ids.txt");
      writeFileSync(idsFile, `${ids.join("\n")}\n`);
      const gitPath = fakeGitFixture(
        root,
        `if [ "$3" = "rev-list" ]; then cat ${JSON.stringify(idsFile)}; exit 0; fi\nif [ "$3" = "worktree" ] && [ "$4" = "add" ]; then echo "fatal: intentional checkout failure" >&2; exit 1; fi`,
      );
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath, maxCommits: 1009 });
      expect(codesOf(result)).toEqual(["worktree.commit.checkout-failed"]);
      const checkout = findViolation(result, "worktree.commit.checkout-failed")!;
      expect(checkout.message).toContain("1/1009");
      expect(checkout.message).toContain("intentional checkout failure");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("cancellation with a failing cleanup reports cancellation and cleanup separately", async () => {
    const root = tmpRoot("worktree-boundary-cancel-cleanup-fail-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const marker = join(root, "cleanup-started");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; sleep 1; echo "fatal: locked" >&2; exit 1; fi`,
      );
      const controller = new AbortController();
      const watcher = setInterval(() => {
        if (existsSync(marker)) controller.abort();
      }, 20);
      try {
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath, signal: controller.signal });
        expect(codesOf(result)).toEqual(["worktree.commit.cancelled", "worktree.commit.cleanup-failed"]);
        const cancelled = findViolation(result, "worktree.commit.cancelled")!;
        expect(cancelled.message).toContain("cleanup was attempted");
        expect(cancelled.message).not.toContain("was cleaned up");
        expect(findViolation(result, "worktree.commit.cleanup-failed")?.message).toContain("was not fully removed");
        expect(worktreeCount(repo)).toBe(2);
      } finally {
        clearInterval(watcher);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a timed-out ancestry check is refused as range-timeout", async () => {
    const root = tmpRoot("worktree-boundary-ancestry-timeout-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const gitPath = fakeGitFixture(root, `if [ "$3" = "merge-base" ]; then sleep 30; fi`);
      const previous = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = "2000";
      try {
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
        expect(codesOf(result)).toEqual(["worktree.commit.range-timeout"]);
        expect(findViolation(result, "worktree.commit.range-timeout")?.message).toContain("ancestry check");
      } finally {
        if (previous === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
        else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previous;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a timed-out commit walk is refused as range-timeout, not range-invalid", async () => {
    const root = tmpRoot("worktree-boundary-range-timeout-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const gitPath = fakeGitFixture(root, `if [ "$3" = "rev-list" ]; then sleep 30; fi`);
      const previous = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = "2000";
      try {
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
        expect(codesOf(result)).toEqual(["worktree.commit.range-timeout"]);
        expect(findViolation(result, "worktree.commit.range-timeout")?.message).toContain("did not finish");
      } finally {
        if (previous === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
        else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previous;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("NUL bytes in repo, base, and head are refused by name", async () => {
    const root = tmpRoot("worktree-boundary-nul-range-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const badRepo = await commitBoundaryCheck({ repo: `${repo}\u0000`, base, head: "HEAD", testCommand: "true" });
      expect(codesOf(badRepo)).toEqual(["worktree.commit.repo-invalid"]);
      const badBase = await commitBoundaryCheck({ repo, base: `${base}\u0000`, head: "HEAD", testCommand: "true" });
      expect(codesOf(badBase)).toEqual(["worktree.commit.range-invalid"]);
      const badHead = await commitBoundaryCheck({ repo, base, head: "HEAD\u0000", testCommand: "true" });
      expect(codesOf(badHead)).toEqual(["worktree.commit.range-invalid"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("repository-local Git env vars neither redirect plumbing nor reach the test shell", async () => {
    const root = tmpRoot("worktree-boundary-git-env-");
    try {
      const { repo, base } = boundaryRepo(root);
      const log = join(root, "checked.log");
      writeFileSync(log, "");
      const first = commitStatus(repo, "ready one", "green 1");
      const second = commitStatus(repo, "ready two", "green 2");
      const other = join(root, "other");
      mkdirSync(other);
      git(["init", "-q"], other);
      git(["config", "user.email", "other@example.com"], other);
      git(["config", "user.name", "Other"], other);
      writeFileSync(join(other, "README.md"), "other\n");
      git(["add", "-A"], other);
      git(["commit", "-q", "-m", "other"], other);
      const previous = {
        GIT_DIR: process.env.GIT_DIR,
        GIT_WORK_TREE: process.env.GIT_WORK_TREE,
        GIT_INDEX_FILE: process.env.GIT_INDEX_FILE,
      };
      process.env.GIT_DIR = join(other, ".git");
      process.env.GIT_WORK_TREE = other;
      process.env.GIT_INDEX_FILE = join(other, ".git", "index");
      try {
        const result = await commitBoundaryCheck({
          repo,
          base,
          head: "HEAD",
          testCommand: `test -z "$GIT_DIR" && test -z "$GIT_WORK_TREE" && test -z "$GIT_INDEX_FILE" && git rev-parse HEAD >> ${JSON.stringify(log)}`,
        });
        expect(result.ok).toBe(true);
        expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([first, second]);
      } finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("every discovered local Git variable is stripped from plumbing and the test shell", async () => {
    const root = tmpRoot("worktree-boundary-local-env-");
    try {
      const { repo, base } = boundaryRepo(root);
      const first = commitStatus(repo, "ready one", "green 1");
      const second = commitStatus(repo, "ready two", "green 2");
      const log = join(root, "checked.log");
      const envFile = join(root, "shell-env.txt");
      writeFileSync(log, "");
      const authoritative = execFileSync("git", ["rev-parse", "--local-env-vars"], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: process.env.HOME },
      })
        .trim()
        .split("\n");
      const other = join(root, "other");
      mkdirSync(other);
      git(["init", "-q"], other);
      const previous: Record<string, string | undefined> = {};
      let counter = 0;
      const inject = (key: string, value: string): void => {
        if (!(key in previous)) previous[key] = process.env[key];
        process.env[key] = value;
      };
      for (const name of authoritative) {
        const template = name.indexOf("<");
        if (template > 0) inject(`${name.slice(0, template)}0`, `injected-${++counter}`);
        else inject(name, `injected-${++counter}`);
      }
      inject("GIT_CONFIG_COUNT", "1");
      inject("GIT_CONFIG_KEY_0", "core.worktree");
      inject("GIT_CONFIG_VALUE_0", other);
      inject("GIT_SHALLOW_FILE", join(other, "shallow"));
      try {
        const result = await commitBoundaryCheck({
          repo,
          base,
          head: "HEAD",
          testCommand: `env > ${JSON.stringify(envFile)} && git rev-parse HEAD >> ${JSON.stringify(log)}`,
        });
        expect(result.ok).toBe(true);
        expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([first, second]);
        const shellEnv = readFileSync(envFile, "utf8").split("\n");
        const checked = [...authoritative, "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0", "GIT_CONFIG_COUNT", "GIT_SHALLOW_FILE"];
        for (const name of checked) {
          const template = name.indexOf("<");
          const token = template > 0 ? name.slice(0, template) : `${name}=`;
          expect(shellEnv.some((line) => line.startsWith(token))).toBe(false);
        }
      } finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a core-only discovery still sanitizes newer baseline variables", async () => {
    const root = tmpRoot("worktree-boundary-core-only-");
    try {
      const { repo, base } = boundaryRepo(root);
      const first = commitStatus(repo, "ready one", "green 1");
      const second = commitStatus(repo, "ready two", "green 2");
      const log = join(root, "checked.log");
      const envFile = join(root, "shell-env.txt");
      writeFileSync(log, "");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then printf 'GIT_DIR\\nGIT_WORK_TREE\\nGIT_INDEX_FILE\\nGIT_OBJECT_DIRECTORY\\nGIT_ALTERNATE_OBJECT_DIRECTORIES\\n'; exit 0; fi`,
      );
      const other = join(root, "other");
      mkdirSync(other);
      git(["init", "-q"], other);
      const injected = {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "core.worktree",
        GIT_CONFIG_VALUE_0: other,
        GIT_SHALLOW_FILE: join(other, "shallow"),
      };
      const previous: Record<string, string | undefined> = {};
      for (const [key, value] of Object.entries(injected)) {
        previous[key] = process.env[key];
        process.env[key] = value;
      }
      try {
        const result = await commitBoundaryCheck(
          { repo, base, head: "HEAD", testCommand: `env > ${JSON.stringify(envFile)} && git rev-parse HEAD >> ${JSON.stringify(log)}` },
          { gitPath },
        );
        expect(result.ok).toBe(true);
        expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([first, second]);
        const shellEnv = readFileSync(envFile, "utf8").split("\n");
        for (const key of Object.keys(injected)) {
          expect(shellEnv.some((line) => line.startsWith(`${key}=`))).toBe(false);
        }
      } finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a partial discovery output is refused before any checkout or test command", async () => {
    const root = tmpRoot("worktree-boundary-env-partial-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const marker = join(root, "command-ran");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then printf 'GIT_DIR\\nGIT_INDEX_FILE\\n'; exit 0; fi`,
      );
      const result = await commitBoundaryCheck(
        { repo, base, head: "HEAD", testCommand: `: > ${JSON.stringify(marker)}` },
        { gitPath },
      );
      expect(codesOf(result)).toEqual(["worktree.commit.env-unresolved"]);
      const v = findViolation(result, "worktree.commit.env-unresolved")!;
      expect(v.message).toContain("incomplete variable set");
      expect(v.message).toContain("GIT_ALTERNATE_OBJECT_DIRECTORIES");
      expect(existsSync(marker)).toBe(false);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a relative gitPath is resolved against the passed repo", async () => {
    const root = tmpRoot("worktree-boundary-relative-git-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      const wrapper = join(repo, "relative-git");
      writeFileSync(wrapper, `#!/bin/sh\nexec ${JSON.stringify(realGit)} "$@"\n`, { mode: 0o755 });
      chmodSync(wrapper, 0o755);
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath: "./relative-git" });
      expect(result.ok).toBe(true);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a stalled local-env discovery is cancelled with the invocation signal", async () => {
    const root = tmpRoot("worktree-boundary-env-abort-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const marker = join(root, "discovery-started");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then : > ${JSON.stringify(marker)}; sleep 30; fi`,
      );
      const controller = new AbortController();
      const watcher = setInterval(() => {
        if (existsSync(marker)) controller.abort();
      }, 20);
      try {
        const started = Date.now();
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath, signal: controller.signal });
        expect(Date.now() - started).toBeLessThan(5_000);
        expect(codesOf(result)).toEqual(["worktree.commit.cancelled"]);
        expect(findViolation(result, "worktree.commit.cancelled")?.message).toContain("repository-local Git environment");
        expect(worktreeCount(repo)).toBe(1);
      } finally {
        clearInterval(watcher);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("empty, malformed, or incomplete discovery output is refused as env-unresolved", async () => {
    const root = tmpRoot("worktree-boundary-env-discovery-output-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const cases = [
        { body: `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then exit 0; fi`, detail: "no variable names" },
        {
          body: `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then echo "not a variable"; exit 0; fi`,
          detail: "malformed",
        },
        {
          body: `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then echo "GIT_DIR"; exit 0; fi`,
          detail: "incomplete",
        },
      ];
      for (const { body, detail } of cases) {
        const gitPath = fakeGitFixture(root, body);
        const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
        expect(codesOf(result)).toEqual(["worktree.commit.env-unresolved"]);
        expect(findViolation(result, "worktree.commit.env-unresolved")?.message).toContain(detail);
        expect(worktreeCount(repo)).toBe(1);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an unavailable local-env discovery is refused by name instead of running with a partial environment", async () => {
    const root = tmpRoot("worktree-boundary-env-discovery-fail-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const gitPath = fakeGitFixture(
        root,
        `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then echo "fatal: discovery unavailable" >&2; exit 1; fi`,
      );
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" }, { gitPath });
      expect(codesOf(result)).toEqual(["worktree.commit.env-unresolved"]);
      expect(findViolation(result, "worktree.commit.env-unresolved")?.message).toContain("discovery unavailable");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a checkout path with a trailing space is used verbatim", async () => {
    const root = tmpRoot("worktree-boundary-trailing-space-");
    try {
      const repo = join(root, "repo ");
      mkdirSync(repo);
      git(["init", "-q"], repo);
      git(["config", "user.email", "space@example.com"], repo);
      git(["config", "user.name", "Space"], repo);
      writeFileSync(join(repo, "README.md"), "fixture\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "initial"], repo);
      const base = git(["rev-parse", "HEAD"], repo);
      writeFileSync(join(repo, "status.txt"), "ready\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "green"], repo);
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true" });
      expect(result.ok).toBe(true);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an unusable repo is reported as repo-invalid before the env discovery", async () => {
    const root = tmpRoot("worktree-boundary-unusable-repo-");
    try {
      const missing = join(root, "missing-repo");
      const missingResult = await commitBoundaryCheck({ repo: missing, base: "HEAD", head: "HEAD", testCommand: "true" });
      expect(codesOf(missingResult)).toEqual(["worktree.commit.repo-invalid"]);
      expect(findViolation(missingResult, "worktree.commit.repo-invalid")?.message).toContain(missing);
      const file = join(root, "file-repo");
      writeFileSync(file, "not a repo\n");
      const fileResult = await commitBoundaryCheck({ repo: file, base: "HEAD", head: "HEAD", testCommand: "true" });
      expect(codesOf(fileResult)).toEqual(["worktree.commit.repo-invalid"]);
      expect(findViolation(fileResult, "worktree.commit.repo-invalid")?.message).toContain("not a directory");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("testCommand with a NUL byte is refused by name", async () => {
    const root = tmpRoot("worktree-boundary-nul-");
    try {
      const { repo, base } = boundaryRepo(root);
      commitStatus(repo, "ready", "green 1");
      const result = await commitBoundaryCheck({ repo, base, head: "HEAD", testCommand: "true\u0000echo" });
      expect(codesOf(result)).toEqual(["worktree.commit.test-command-invalid"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("sanitizeRepositoryLocalGitEnv — platform-aware sanitization", () => {
  test("windows mode removes mixed-case repository-local keys and prefixed families", () => {
    const env = {
      Git_Dir: "a",
      git_work_tree: "/tmp/other",
      Git_Index_File: "b",
      GIT_CONFIG_KEY_0: "core.worktree",
      git_config_value_0: "/tmp/other",
      PATH: "/bin",
    };
    const sanitized = sanitizeRepositoryLocalGitEnv(
      env,
      ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"],
      ["GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"],
      { caseInsensitive: true },
    );
    expect(sanitized).toEqual({ PATH: "/bin" });
  });

  test("posix mode keeps mixed-case variants that are not the exact key", () => {
    const sanitized = sanitizeRepositoryLocalGitEnv({ Git_Dir: "a", GIT_DIR: "b", PATH: "/bin" }, ["GIT_DIR"], []);
    expect(sanitized).toEqual({ Git_Dir: "a", PATH: "/bin" });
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
      expect(branchRecovery).toContain("mstar workflow delivery-anchors --workflow wf --branch-target <branch> --reason");
      expect(branchRecovery).toContain("rerun mstar worktree check --workflow wf --entry");
      expect(branchRecovery).not.toContain("replacement");
      expect(branchRecovery).not.toContain("new-id");
      const attached = result.violations.find((entry) => entry.code === "worktree.entry.delivery-branch-attached");
      // A branch-attached checkout is detached in place: never an add over the
      // path that already holds a checkout, and the commit is ONE token.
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
      deliveryWorktreePath: "/missing/delivery",
      mainWorktree: null,
      lifecycleBranches: [],
    });
    expect(result.violations.map((entry) => entry.code)).toContain("worktree.entry.delivery-missing");
    expect(result.violations.map((entry) => entry.code)).toContain("worktree.main.unresolved");
    const missingFix = result.violations.find((entry) => entry.code === "worktree.entry.delivery-missing")?.fix ?? "";
    expect(missingFix).toContain("git worktree add --detach '/missing/delivery' <delivery-start-commit>");
    // The placeholder is defined once: the pin first, then the registered base.
    expect(missingFix).toContain("<delivery-start-commit> is the pinned delivery.base_sha");
    expect(result.violations.find((entry) => entry.code === "worktree.main.unresolved")?.fix).toContain("git worktree list --porcelain");
    // A recorded layer ref is the check's own commit token, quoted as ONE argument.
    const withHead = workflowEntryPreDispatchCheck({
      workflowId: "wf",
      workflowType: "iteration",
      branch: { base: "main", target: "release" },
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
      // The layer ref moves ahead of the checkout.
      writeFileSync(join(repo, "layer.txt"), "layer\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "layer"], repo);
      git(["branch", "iteration-stack/wf/s01"], repo);
      const input = {
        workflowId: "wf",
        workflowType: "iteration" as const,
        branch: { base: mainInfo(repo).branch, target: "release" },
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
      const checkouts = worktreeFixture(root, []);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf-plan",
        workflowType: "plan",
        branch: { source: "feature/plan", target: main.branch },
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
      const checkouts = worktreeFixture(root, []);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const result = workflowEntryPreDispatchCheck({
        workflowId: "wf-plan",
        workflowType: "plan",
        branch: { base: main.branch, work: "feature/plan", target: main.branch },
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
      mainWorktree: { root: "/repo/main", branch: "main" },
      lifecycleBranches: [],
    });
    expect(result.ok).toBe(false);
    expect(result.violations.map((entry) => entry.code)).toContain("worktree.entry.branch-work-missing");
    const missing = result.violations.find((entry) => entry.code === "worktree.entry.branch-work-missing");
    expect(missing?.fix).toContain("mstar workflow delivery-anchors --workflow wf-plan --branch-work <branch> --reason");
    expect(missing?.fix).not.toContain("replacement");
  });

  // Issue #499 review F1: a standalone plan's `work` and `target` are writable
  // through the guarded anchor member, so a plan missing either is repaired in
  // place. The retired `integration` anchor has no writer on either type.

  // Issue #499 review F1, iteration side: the `base` anchor is repairable, so
  // neither the anchor refusal nor the derived main-branch expectation sends the
  // operator to a replacement iteration.
  test("points an iteration missing its base anchor at the repair", () => {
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
    expect(fixOf("worktree.entry.branch-base-missing")).toContain("mstar workflow delivery-anchors --workflow wf-iteration --branch-base <branch> --reason");
    expect(fixOf("worktree.main.expected-branch-missing")).toContain("mstar workflow delivery-anchors --workflow wf-iteration --branch-base <branch> --reason");
    expect(fixOf("worktree.entry.branch-base-missing")).not.toContain("replacement");
    expect(fixOf("worktree.main.expected-branch-missing")).not.toContain("replacement");
  });
});
test("workflow entry recovery identifies the owner before switching main", () => {
  const result = workflowEntryPreDispatchCheck({
    workflowId: "wf-current",
    workflowType: "iteration",
    branch: { base: "main", target: "release" },
    deliveryWorktreePath: "/missing/delivery",
    mainWorktree: { root: "/repo/main", branch: "integration/wf-owner" },
    lifecycleBranches: [{ branch: "integration/wf-owner", workflowId: "wf-owner", planId: "plan-owner" }],
  });
  const recovery = result.violations.find((item) => item.message.includes("owned by workflow wf-owner"))?.fix ?? "";
  expect(recovery).toContain("mstar status workflow-close --workflow wf-owner");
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

