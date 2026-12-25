import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

function withRoot<T>(prefix: string, fn: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function gitRepo(root: string, sub = "repo"): string {
  const repo = join(root, sub);
  mkdirSync(repo, { recursive: true });
  git(["init", "-q"], repo);
  git(["config", "user.email", "worktree-test@example.com"], repo);
  git(["config", "user.name", "Worktree Test"], repo);
  writeFileSync(join(repo, "README.md"), "fixture\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "initial"], repo);
  return repo;
}

function mainInfo(repo: string): MainWorktreeInfo {
  return { root: realpathSync(repo), branch: git(["branch", "--show-current"], repo) };
}

function worktreeFixture(root: string, branches: readonly string[]): Map<string, string> {
  const repo = gitRepo(root);
  const paths = new Map<string, string>();
  for (const branch of branches) {
    const wtPath = join(root, `wt-${branch}`);
    git(["worktree", "add", "-q", "-b", branch, wtPath], repo);
    paths.set(branch, wtPath);
  }
  return paths;
}

function nestedWorktreeFixture(root: string, branches: readonly string[]): { repo: string; paths: Map<string, string> } {
  const repo = gitRepo(root);
  const paths = new Map<string, string>();
  for (const branch of branches) {
    const wtPath = join(repo, "nested-checkouts", `wt-${branch.replace(/\//g, "-")}`);
    git(["worktree", "add", "-q", "-b", branch, wtPath], repo);
    paths.set(branch, wtPath);
  }
  return { repo, paths };
}

function detachedWorktree(repo: string, root: string): string {
  const wtPath = join(root, "wt-detached");
  git(["worktree", "add", "-q", "--detach", wtPath, "HEAD"], repo);
  return wtPath;
}

const codesOf = (result: GateResult): string[] => result.violations.map((v) => v.code);
const severitiesOf = (result: GateResult): string[] => result.violations.map((v) => v.severity);
const findViolation = (result: GateResult, code: string) => result.violations.find((v) => v.code === code);
const ownerEntries = (...branches: string[]) => branches.map((branch) => ({ branch, workflowId: "wf-fixture", planId: "plan-fixture" }));

type L1Input = Parameters<typeof l1PreDispatchCheck>[0];
const l1Input = (overrides: Partial<L1Input>): L1Input => ({
  workflowType: "plan",
  deliveryWorktreePath: "",
  mainWorktree: { root: "/repo/main", branch: "main" },
  expectedMainBranch: "main",
  lifecycleBranches: [],
  rowWorktreePath: "/tmp/feature",
  rowWorkingBranch: "feature/a",
  planId: "p-1",
  ...overrides,
});

type EntryInput = Parameters<typeof workflowEntryPreDispatchCheck>[0];
const entryInput = (overrides: Partial<EntryInput>): EntryInput => ({
  workflowId: "wf",
  workflowType: "iteration",
  branch: { base: "main", target: "release" },
  expectedMainBranch: "main",
  mainWorktree: { root: "/repo/main", branch: "main" },
  lifecycleBranches: [],
  ...overrides,
});

function withTimeoutEnv(value: string, fn: () => void): void {
  const previous = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
  process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = value;
  try {
    fn();
  } finally {
    if (previous === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
    else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previous;
  }
}

describe("readMainWorktree — first-record main-worktree discovery", () => {
  test("probes the main worktree (first porcelain record) with refs/heads stripped, from main or linked checkout", () => {
    withRoot("worktree-main-ok-", (root) => {
      const wts = worktreeFixture(root, ["feature/a"]);
      const repo = join(root, "repo");
      const expected = { root: realpathSync(repo), branch: git(["branch", "--show-current"], repo) };
      expect(readMainWorktree(repo)).toEqual(expected);
      expect(readMainWorktree(wts.get("feature/a")!)).toEqual(expected);
    });
  });

  test("paths with spaces survive the porcelain NUL form", () => {
    withRoot("worktree-main-space-", (root) => {
      const repo = gitRepo(root, "my repo/repo");
      expect(readMainWorktree(repo)?.root).toBe(realpathSync(repo));
    });
  });

  test('detached main yields branch "" (residency must fail)', () => {
    withRoot("worktree-main-detached-", (root) => {
      const repo = gitRepo(root);
      git(["checkout", "-q", "--detach"], repo);
      const main = readMainWorktree(repo);
      expect(main).not.toBeNull();
      expect(main!.branch).toBe("");
    });
  });

  test("non-repo directory, bare repository and failed probes yield null (fail closed)", () => {
    withRoot("worktree-main-null-", (root) => {
      const dir = join(root, "not-a-repo");
      mkdirSync(dir);
      expect(readMainWorktree(dir)).toBeNull();
      const bare = join(root, "bare.git");
      mkdirSync(bare);
      git(["init", "-q", "--bare"], bare);
      expect(readMainWorktree(bare)).toBeNull();
      expect(readMainWorktree(join(root, "does-not-exist"))).toBeNull();
    });
  });
});

describe("assertMainWorktreeResidency — recorded-branch equality primitive", () => {
  test("main on the recorded branch passes", () => {
    expect(assertMainWorktreeResidency({ root: "/repo/main", branch: "develop" }, "develop")).toMatchObject({ ok: true, violations: [] });
  });

  test.each([
    { branch: "feature/x", expectedContains: ["feature/x", "main"] },
    { branch: "", expectedContains: [] },
  ])("main on '$branch' rather than 'main' → worktree.main.residency-switched", ({ branch, expectedContains }) => {
    const result = assertMainWorktreeResidency({ root: "/repo/main", branch }, "main");
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toEqual(["worktree.main.residency-switched"]);
    expect(severitiesOf(result)).toEqual(["high"]);
    for (const token of expectedContains) expect(result.violations[0]!.message).toContain(token);
    expect(result.violations[0]!.fix).toContain("checkout 'main'");
  });
});

describe("l1PreDispatchCheck — L1 cross-plan checklist (main / delivery / feature)", () => {
  test("passes for an iteration with distinct main/delivery/feature checkouts and aligned branches", () => {
    withRoot("worktree-l1-ok-", (root) => {
      const wts = worktreeFixture(root, ["iteration/int", "feature/a"]);
      const repo = join(root, "repo");
      git(["-C", wts.get("iteration/int")!, "checkout", "-q", "--detach"], repo);
      const main = mainInfo(repo);
      const result = l1PreDispatchCheck(l1Input({
        workflowType: "iteration",
        deliveryWorktreePath: wts.get("iteration/int")!,
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("iteration/int", "feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
      }));
      expect(result).toMatchObject({ ok: true, violations: [] });
    });
  });

  test("delivery checkout detached off the recorded head ref → worktree.l1.delivery-head-mismatch", () => {
    withRoot("worktree-l1-head-", (root) => {
      const wts = worktreeFixture(root, ["iteration/int", "feature/a"]);
      const repo = join(root, "repo");
      const delivery = wts.get("iteration/int")!;
      git(["-C", delivery, "checkout", "-q", "--detach"], repo);
      writeFileSync(join(repo, "layer.txt"), "layer\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "layer"], repo);
      git(["branch", "iteration-stack/wf/s01"], repo);
      const main = mainInfo(repo);
      const input = l1Input({
        workflowType: "iteration",
        deliveryWorktreePath: delivery,
        deliveryHeadRef: "iteration-stack/wf/s01",
        mainWorktree: main,
        expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("feature/a"),
        rowWorktreePath: wts.get("feature/a")!,
      });
      expect(codesOf(l1PreDispatchCheck(input))).toContain("worktree.l1.delivery-head-mismatch");
      git(["-C", delivery, "checkout", "-q", "--detach", "iteration-stack/wf/s01"], repo);
      expect(l1PreDispatchCheck(input).ok).toBe(true);
    });
  });

  test("passes for a standalone plan with an empty delivery path", () => {
    withRoot("worktree-l1-standalone-", (root) => {
      const wts = worktreeFixture(root, ["feature/a"]);
      const main = mainInfo(join(root, "repo"));
      expect(l1PreDispatchCheck(l1Input({
        mainWorktree: main, expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("feature/a"), rowWorktreePath: wts.get("feature/a")!,
      }))).toMatchObject({ ok: true, violations: [] });
    });
  });

  test.each([
    { name: "iteration without delivery path", input: l1Input({ workflowType: "iteration" }), code: "worktree.l1.delivery-path-missing" },
    { name: "null main discovery", input: l1Input({ mainWorktree: null }), code: "worktree.main.unresolved" },
    { name: "empty expectedMainBranch", input: l1Input({ expectedMainBranch: "" }), code: "worktree.main.expected-branch-missing" },
    { name: "missing row feature path", input: l1Input({ rowWorktreePath: "", workflowId: "wf-1" }), code: "worktree.l1.feature-scope-missing" },
    { name: "missing row working branch", input: l1Input({ rowWorktreePath: "/tmp/lease", rowWorkingBranch: "", workflowId: "wf-1" }), code: "worktree.l1.feature-branch-missing" },
    { name: "missing feature worktree dir", input: l1Input({ rowWorktreePath: "/tmp/does-not-exist" }), code: "worktree.l1.feature-missing" },
  ])("$name → $code", ({ input, code }) => {
    const result = l1PreDispatchCheck(input);
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toContain(code);
    if (code === "worktree.main.expected-branch-missing") {
      expect(codesOf(result)).not.toContain("worktree.main.residency-switched");
      const fix = findViolation(result, code)?.fix ?? "";
      for (const token of ["main_worktree_branch", "--main-branch", "branch.base", "mstar worktree verify"]) expect(fix).toContain(token);
    }
    if (code === "worktree.l1.feature-scope-missing") {
      expect(result.violations[0]?.fix).toContain("plan prepare --workflow wf-1 --plan p-1 --worktree-path <absolute-feature-worktree>");
    }
    if (code === "worktree.l1.feature-branch-missing") {
      expect(result.violations[0]?.fix).toContain('plan prepare --workflow wf-1 --plan p-1 --worktree-path "/tmp/lease" --working-branch');
    }
  });

  test("nonexistent and branch-attached delivery worktrees fail closed", () => {
    withRoot("worktree-l1-delivery-bad-", (root) => {
      const wts = worktreeFixture(root, ["iteration/int", "feature/a"]);
      const main = mainInfo(join(root, "repo"));
      const missing = l1PreDispatchCheck(l1Input({
        workflowType: "iteration", deliveryWorktreePath: join(root, "no-such-integration"),
        mainWorktree: main, expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("iteration/int", "feature/a"), rowWorktreePath: wts.get("feature/a")!,
      }));
      expect(codesOf(missing)).toContain("worktree.l1.delivery-missing");

      const attached = l1PreDispatchCheck(l1Input({
        workflowType: "iteration", deliveryWorktreePath: wts.get("iteration/int")!,
        mainWorktree: main, expectedMainBranch: main.branch,
        lifecycleBranches: ownerEntries("iteration/int", "feature/a"), rowWorktreePath: wts.get("feature/a")!,
      }));
      expect(attached.ok).toBe(false);
      expect(codesOf(attached)).toContain("worktree.branch-attached");
      expect(findViolation(attached, "worktree.branch-attached")?.message).toContain("iteration/int");
    });
  });

  test("main residency checks: switched main, anchor-less sibling, owner identity copy, and expectation mismatch", () => {
    withRoot("worktree-l1-residency-", (root) => {
      const wts = worktreeFixture(root, ["feature/current"]);
      const main = mainInfo(join(root, "repo"));
      const feature = wts.get("feature/current")!;

      expect(codesOf(l1PreDispatchCheck(l1Input({
        mainWorktree: { root: main.root, branch: "release/other" }, expectedMainBranch: "main",
        lifecycleBranches: ownerEntries("feature/current"), rowWorktreePath: feature, rowWorkingBranch: "feature/current",
      })))).toContain("worktree.main.residency-switched");

      const anchorless = l1PreDispatchCheck(l1Input({
        mainWorktree: main, expectedMainBranch: main.branch,
        lifecycleBranches: [{ branch: main.branch, workflowId: "wf-sibling", planId: "plan-main-row" }],
        rowWorktreePath: feature, rowWorkingBranch: "feature/current", planId: "plan-current",
      }));
      expect(anchorless.ok).toBe(true);
      expect(codesOf(anchorless)).not.toContain("worktree.main.residency-switched");

      const owned = l1PreDispatchCheck(l1Input({
        mainWorktree: { ...main, branch: "feature/x" }, expectedMainBranch: "main",
        lifecycleBranches: [{ branch: "feature/x", workflowId: "wf-owner", planId: "plan-owner" }],
        rowWorktreePath: feature, rowWorkingBranch: "feature/current", planId: "plan-current",
      }));
      const ownedMsg = owned.violations.find((entry) => entry.message.includes("workflow wf-owner"));
      expect(ownedMsg?.message).toContain("plan-owner");
      expect(ownedMsg?.fix).toContain("mstar plan prepare");

      const noWfId = l1PreDispatchCheck(l1Input({
        mainWorktree: { ...main, branch: "feature/x" }, expectedMainBranch: "main",
        lifecycleBranches: [{ branch: "feature/x", workflowId: null, planId: "plan-owner" }],
        rowWorktreePath: feature, rowWorkingBranch: "feature/current", planId: "plan-current",
      }));
      const noWfMsg = noWfId.violations.find((entry) => entry.message.includes("owned by"))?.message ?? "";
      expect(noWfMsg).toContain("no recorded workflow id");
      expect(noWfMsg).not.toContain("workflow unknown");

      expect(codesOf(l1PreDispatchCheck(l1Input({
        mainWorktree: main, expectedMainBranch: "feature/other",
        lifecycleBranches: [{ branch: "main", workflowId: "wf-owner", planId: "plan-owner" }],
        rowWorktreePath: feature, rowWorkingBranch: "feature/current", planId: "plan-current",
      })))).toContain("worktree.main.residency-switched");
    });
  });

  test.each([
    { branch: "iteration/owned", owned: true },
    { branch: "develop", owned: false },
  ])("main on expected '$branch' (owned=$owned) passes residency", ({ branch, owned }) => {
    withRoot("worktree-l1-sanctioned-", (root) => {
      const repo = gitRepo(root);
      git(["checkout", "-q", "-b", branch], repo);
      const paths = new Map<string, string>();
      for (const name of ["iteration/int", "feature/a"]) {
        const wtPath = join(root, `wt-${name.replace(/\//g, "-")}`);
        git(["worktree", "add", "-q", "-b", name, wtPath], repo);
        paths.set(name, wtPath);
      }
      git(["-C", paths.get("iteration/int")!, "checkout", "-q", "--detach"], repo);
      const result = l1PreDispatchCheck(l1Input({
        workflowType: "iteration",
        deliveryWorktreePath: paths.get("iteration/int")!,
        mainWorktree: { root: realpathSync(repo), branch },
        expectedMainBranch: branch,
        lifecycleBranches: owned ? [{ branch, workflowId: "wf-own", planId: "plan-own" }] : ownerEntries("iteration/int", "feature/a"),
        rowWorktreePath: paths.get("feature/a")!,
      }));
      expect(result.ok).toBe(true);
      expect(codesOf(result)).not.toContain("worktree.main.residency-switched");
    });
  });

  test("checkout identity collisions (delivery=main, feature=main, feature=delivery, subdir, symlink, normalization)", () => {
    withRoot("worktree-l1-collisions-", (root) => {
      const wts = worktreeFixture(root, ["iteration/int", "feature/a"]);
      const repo = join(root, "repo");
      const main = mainInfo(repo);
      const delivery = wts.get("iteration/int")!;
      const feature = wts.get("feature/a")!;
      const subdir = join(repo, "plain-subdir");
      mkdirSync(subdir);
      const alias = join(root, "integration-alias");
      symlinkSync(delivery, alias);

      const delEqMain = l1PreDispatchCheck(l1Input({ workflowType: "iteration", deliveryWorktreePath: repo, mainWorktree: main, expectedMainBranch: main.branch, lifecycleBranches: ownerEntries("feature/a"), rowWorktreePath: feature }));
      expect(codesOf(delEqMain)).toContain("worktree.l1.delivery-equals-main");
      expect(severitiesOf(delEqMain)).toContain("critical");

      for (const badFeature of [repo, subdir]) {
        const res = l1PreDispatchCheck(l1Input({ mainWorktree: main, expectedMainBranch: main.branch, rowWorktreePath: badFeature, rowWorkingBranch: main.branch }));
        expect(codesOf(res)).toContain("worktree.l1.feature-equals-main");
        expect(severitiesOf(res)).toContain("critical");
      }

      for (const badFeature of [delivery, alias]) {
        const res = l1PreDispatchCheck(l1Input({ workflowType: "iteration", deliveryWorktreePath: delivery, mainWorktree: main, expectedMainBranch: main.branch, lifecycleBranches: ownerEntries("iteration/int"), rowWorktreePath: badFeature, rowWorkingBranch: "iteration/int" }));
        expect(codesOf(res)).toContain("worktree.l1.feature-equals-delivery");
        expect(severitiesOf(res)).toContain("critical");
      }
    });

    for (const alias of ["/a/b/", "/a/b/../b"]) {
      expect(codesOf(l1PreDispatchCheck(l1Input({ mainWorktree: { root: "/a/b", branch: "main" }, rowWorktreePath: alias })))).toContain("worktree.l1.feature-equals-main");
    }
  });

  test("branch mismatch, precomputed branchOf purity, non-repo probe fail-closed, and nested linked worktree", () => {
    withRoot("worktree-l1-misc-", (root) => {
      const wts = worktreeFixture(root, ["feature/a", "feature/b"]);
      const main = mainInfo(join(root, "repo"));
      const base = l1Input({ mainWorktree: main, expectedMainBranch: main.branch, lifecycleBranches: ownerEntries("feature/a", "feature/b"), rowWorktreePath: wts.get("feature/a")!, rowWorkingBranch: "feature/b" });
      const mismatch = l1PreDispatchCheck(base);
      expect(codesOf(mismatch)).toContain("worktree.l1.branch-mismatch");
      expect(findViolation(mismatch, "worktree.l1.branch-mismatch")?.message).toContain("feature/b");
      expect(l1PreDispatchCheck({ ...base, rowWorkingBranch: "feature/a" }, { branchOf: () => "feature/a" }).ok).toBe(true);
      expect(codesOf(l1PreDispatchCheck({ ...base, rowWorkingBranch: "feature/a" }, { branchOf: () => "feature/other" }))).toContain("worktree.l1.branch-mismatch");

      const lease = join(root, "lease");
      const control = join(root, "control");
      mkdirSync(lease);
      mkdirSync(control);
      const nonRepo = l1PreDispatchCheck(l1Input({ mainWorktree: { root: control, branch: "main" }, rowWorktreePath: lease }));
      expect(codesOf(nonRepo)).toEqual(expect.arrayContaining(["worktree.l1.checkout-probe-failed", "worktree.l1.branch-probe-failed"]));
    });

    withRoot("worktree-l1-nested-", (root) => {
      const { repo, paths } = nestedWorktreeFixture(root, ["feature/a"]);
      const main = mainInfo(repo);
      expect(l1PreDispatchCheck(l1Input({ mainWorktree: main, expectedMainBranch: main.branch, lifecycleBranches: ownerEntries("feature/a"), rowWorktreePath: paths.get("feature/a")! }))).toMatchObject({ ok: true, violations: [] });
    });
  });
});

describe("l2PreDispatchCheck — within-plan parallel track checklist", () => {
  test.each([
    { name: "fewer than 1 track → worktree.l2.no-tracks", tracks: [], codes: ["worktree.l2.no-tracks"] },
    { name: "relative track worktreePath → worktree.l2.track-path-relative", tracks: [{ worktreePath: "worktrees/track-a", workingBranch: "track/a" }], codes: ["worktree.l2.track-path-relative"] },
  ])("$name", ({ tracks, codes }) => {
    const result = l2PreDispatchCheck({ tracks });
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toEqual(codes);
  });

  test("normalized-distinct sibling paths do not collide", () => {
    expect(codesOf(l2PreDispatchCheck({ tracks: [{ worktreePath: "/a/b", workingBranch: "track/a" }, { worktreePath: "/a/b/c", workingBranch: "track/b" }] }))).not.toContain("worktree.l2.track-path-collision");
  });

  test("passes, missing dir, branch mismatch, collisions, relative mixed, precomputed branchOf, and detached track", () => {
    withRoot("worktree-l2-matrix-", (root) => {
      const wts = worktreeFixture(root, ["track/a", "track/b"]);
      const a = wts.get("track/a")!;
      const b = wts.get("track/b")!;
      expect(l2PreDispatchCheck({ tracks: [{ worktreePath: a, workingBranch: "track/a" }, { worktreePath: b, workingBranch: "track/b" }] })).toMatchObject({ ok: true, violations: [] });
      expect(codesOf(l2PreDispatchCheck({ tracks: [{ worktreePath: a, workingBranch: "track/a" }, { worktreePath: join(root, "missing"), workingBranch: "track/b" }] }))).toContain("worktree.l2.track-missing");
      expect(l2PreDispatchCheck({ tracks: [{ worktreePath: a, workingBranch: "track/a" }, { worktreePath: b, workingBranch: "track/a" }] }).violations.filter((v) => v.code === "worktree.l2.branch-mismatch")).toHaveLength(1);

      const dotDot = join(a, "..", "..", "wt-track", "a");
      expect(resolve(dotDot)).toBe(resolve(a));
      for (const alias of [a, `${a}/`, dotDot]) {
        const res = l2PreDispatchCheck({ tracks: [{ worktreePath: alias, workingBranch: "track/a" }, { worktreePath: a, workingBranch: "track/a" }] });
        expect(codesOf(res)).toEqual(["worktree.l2.track-path-collision"]);
        expect(severitiesOf(res)).toEqual(["high"]);
      }

      expect(codesOf(l2PreDispatchCheck({ tracks: [{ worktreePath: a, workingBranch: "track/a" }, { worktreePath: "relative/track-b", workingBranch: "track/b" }] }))).toEqual(["worktree.l2.track-path-relative"]);

      const pureA = join(root, "pure-a");
      const pureB = join(root, "pure-b");
      mkdirSync(pureA);
      mkdirSync(pureB);
      expect(l2PreDispatchCheck({ tracks: [{ worktreePath: pureA, workingBranch: "track/a" }, { worktreePath: pureB, workingBranch: "track/b" }] }, { branchOf: (p) => (p === pureA ? "track/a" : p === pureB ? "track/b" : undefined) }).ok).toBe(true);

      const detached = detachedWorktree(join(root, "repo"), root);
      expect(codesOf(l2PreDispatchCheck({ tracks: [{ worktreePath: detached, workingBranch: "track/a" }] }))).toContain("worktree.l2.branch-mismatch");
    });
  });
});

describe("assertControlVsFeaturePath — row metadata worktree must be a distinct Git checkout", () => {
  test("empty path rules", () => {
    expect(codesOf(assertControlVsFeaturePath("", ""))).toContain("worktree.control-feature.same");
    expect(assertControlVsFeaturePath("/repo/control", "").ok).toBe(true);
    expect(assertControlVsFeaturePath("", "/repo/feature").ok).toBe(true);
  });

  test("same, subdir, symlink, normalization, non-repo fail closed; distinct and nested pass", () => {
    withRoot("worktree-cvf-matrix-", (root) => {
      const wts = worktreeFixture(root, ["feature/a"]);
      const repo = join(root, "repo");
      const subdir = join(repo, "plain-subdir");
      mkdirSync(subdir);
      const alias = join(root, "alias");
      symlinkSync(repo, alias);
      const nonRepo = join(root, "not-a-repo");
      mkdirSync(nonRepo);

      const same = assertControlVsFeaturePath(repo, repo);
      expect(codesOf(same)).toContain("worktree.control-feature.same");
      expect(severitiesOf(same)).toContain("critical");
      for (const [c, f] of [[repo, subdir], [repo, alias], [`${repo}/`, repo], [join(repo, "..", "repo"), repo], [nonRepo, join(root, "other")]] as const) {
        expect(codesOf(assertControlVsFeaturePath(c, f))).toContain("worktree.control-feature.same");
      }
      expect(assertControlVsFeaturePath(repo, wts.get("feature/a")!)).toMatchObject({ ok: true, violations: [] });
    });

    withRoot("worktree-cvf-nested-", (root) => {
      const { repo, paths } = nestedWorktreeFixture(root, ["feature/a"]);
      expect(assertControlVsFeaturePath(repo, paths.get("feature/a")!).ok).toBe(true);
    });
  });
});

describe("assertBranchAlignment — git branch probe vs expected Working branch", () => {
  test("matching, mismatch, purity, non-repo probe fail-closed, and detached HEAD", () => {
    expect(assertBranchAlignment("/any/path", "feature/z", { branchOf: () => "feature/z" }).ok).toBe(true);
    expect(codesOf(assertBranchAlignment("/any/path", "feature/z", { branchOf: () => "feature/w" }))).toContain("worktree.branch-mismatch");

    withRoot("worktree-align-matrix-", (root) => {
      const wts = worktreeFixture(root, ["feature/x"]);
      const wtPath = wts.get("feature/x")!;
      expect(assertBranchAlignment(wtPath, "feature/x")).toMatchObject({ ok: true, violations: [] });
      const mismatch = assertBranchAlignment(wtPath, "feature/y");
      expect(codesOf(mismatch)).toContain("worktree.branch-mismatch");
      expect(severitiesOf(mismatch)).toContain("high");
      expect(findViolation(mismatch, "worktree.branch-mismatch")?.message).toContain("feature/x");

      const nonRepo = join(root, "not-a-repo");
      mkdirSync(nonRepo);
      expect(codesOf(assertBranchAlignment(nonRepo, "feature/x"))).toContain("worktree.branch-probe-failed");
      expect(codesOf(assertBranchAlignment(detachedWorktree(join(root, "repo"), root), "feature/x"))).toContain("worktree.branch-mismatch");
    });
  });
});

describe("assertQcAlignment — byte-identical plan_id + Review range + Diff basis across tri + QA", () => {
  const BASE = { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD" };
  const TRI_QA = [BASE, BASE, BASE, BASE] as const;

  test("identical, single, and empty sets pass", () => {
    expect(assertQcAlignment([...TRI_QA])).toMatchObject({ ok: true, violations: [] });
    expect(assertQcAlignment([BASE]).ok).toBe(true);
    expect(assertQcAlignment([]).ok).toBe(true);
  });

  test.each([
    { name: "plan_id differs", override: { planId: "20260808-p2" }, contains: "plan_id" },
    { name: "Review range differs", override: { reviewRange: "rev-range: abc..def" }, contains: "Review range" },
    { name: "Diff basis differs", override: { diffBasis: "tip: HEAD~1" }, contains: "Diff basis" },
    { name: "trailing whitespace mismatch", override: { diffBasis: "tip: HEAD " }, contains: "Diff basis" },
  ])("$name → qc.alignment.mismatch", ({ override, contains }) => {
    const result = assertQcAlignment([...TRI_QA.slice(0, 3), { ...BASE, ...override }]);
    expect(codesOf(result)).toEqual(["qc.alignment.mismatch"]);
    expect(severitiesOf(result)).toEqual(["high"]);
    expect(result.violations[0]!.message).toContain(contains);
  });

  test("two differing fields → one violation per field", () => {
    const result = assertQcAlignment([...TRI_QA.slice(0, 2), { planId: "20260808-p2", reviewRange: "merge-base: develop", diffBasis: "tip: HEAD" }, BASE]);
    expect(result.violations.filter((v) => v.code === "qc.alignment.mismatch")).toHaveLength(2);
  });
});

describe("singleReviewSnapshot — one review snapshot precondition", () => {
  const BASE = { planId: "20260808-p1", reviewRange: "merge-base: main", diffBasis: "tip: HEAD" };

  test("same heads and empty set pass; differing or missing/empty heads refuse", () => {
    expect(singleReviewSnapshot([{ ...BASE, head: "a".repeat(40) }, { ...BASE, head: "a".repeat(40) }])).toMatchObject({ ok: true, violations: [] });
    expect(singleReviewSnapshot([]).ok).toBe(true);
    const diff = singleReviewSnapshot([{ ...BASE, head: "a".repeat(40) }, { ...BASE, head: "b".repeat(40) }]);
    expect(codesOf(diff)).toEqual(["qc.alignment.single-snapshot"]);
    expect(severitiesOf(diff)).toEqual(["high"]);
    expect(codesOf(singleReviewSnapshot([{ ...BASE, head: "a".repeat(40) }, { ...BASE }]))).toContain("qc.alignment.snapshot-missing");
    expect(codesOf(singleReviewSnapshot([{ ...BASE, head: "" }]))).toContain("qc.alignment.snapshot-missing");
  });
});

describe("git probe timeout — bounded probes fail closed", () => {
  function slowGitFixture(fn: (gitPath: string, lease: string) => void): void {
    withRoot("worktree-probe-timeout-", (root) => {
      const gitPath = join(root, "fake-git");
      writeFileSync(gitPath, "#!/bin/sh\nsleep 30\nexit 0\n", { mode: 0o755 });
      chmodSync(gitPath, 0o755);
      const lease = join(root, "lease");
      const control = join(root, "control");
      mkdirSync(lease);
      mkdirSync(control);
      fn(gitPath, lease);
    });
  }

  test("per-call timeoutMs and env MSTAR_GIT_PROBE_TIMEOUT_MS bound probes", () => {
    slowGitFixture((gitPath, lease) => {
      const input = l1Input({ mainWorktree: { root: join(lease, "..", "control"), branch: "main" }, rowWorktreePath: lease });
      const perCall = l1PreDispatchCheck(input, { gitPath, timeoutMs: 300 });
      expect(codesOf(perCall)).toEqual(["worktree.l1.checkout-probe-failed", "worktree.l1.branch-probe-failed"]);
      expect(findViolation(perCall, "worktree.l1.checkout-probe-failed")?.message).toMatch(/timed out after 300ms/);

      withTimeoutEnv("300", () => {
        const fromEnv = l1PreDispatchCheck(input, { gitPath });
        expect(codesOf(fromEnv)).toEqual(["worktree.l1.checkout-probe-failed", "worktree.l1.branch-probe-failed"]);
        expect(findViolation(fromEnv, "worktree.l1.branch-probe-failed")?.message).toMatch(/timed out after 300ms/);
      });
    });
  });

  test("invalid env value falls back to the default timeout", () => {
    withTimeoutEnv("not-a-number", () => {
      withRoot("worktree-probe-default-", (root) => {
        const wts = worktreeFixture(root, ["feature/x"]);
        const main = mainInfo(join(root, "repo"));
        expect(l1PreDispatchCheck(l1Input({ mainWorktree: main, expectedMainBranch: main.branch, lifecycleBranches: ownerEntries("feature/x"), rowWorktreePath: wts.get("feature/x")!, rowWorkingBranch: "feature/x" })).ok).toBe(true);
      });
    });
  });
});

test("L1 identity probes are once per checkout per invocation, never cached across checks", () => {
  withRoot("wt-probe-memo-", (root) => {
    const wts = worktreeFixture(root, ["iteration/a", "feature/a"]);
    const repo = join(root, "repo");
    git(["-C", wts.get("iteration/a")!, "checkout", "-q", "--detach"], repo);
    const main = mainInfo(repo);
    const log = join(root, "calls");
    const shim = join(root, "git-shim");
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    writeFileSync(shim, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
    const input = l1Input({ workflowType: "iteration", deliveryWorktreePath: wts.get("iteration/a")!, mainWorktree: main, expectedMainBranch: main.branch, lifecycleBranches: ownerEntries("iteration/a", "feature/a"), rowWorktreePath: wts.get("feature/a")! });
    expect(l1PreDispatchCheck(input, { gitPath: shim }).ok).toBe(true);
    expect(readFileSync(log, "utf8").split("\n").filter((line) => line.endsWith("rev-parse --git-dir"))).toHaveLength(3);
    expect(l1PreDispatchCheck(input, { gitPath: shim }).ok).toBe(true);
    expect(readFileSync(log, "utf8").split("\n").filter((line) => line.endsWith("rev-parse --git-dir"))).toHaveLength(6);
  });
});

describe("workflowEntryPreDispatchCheck", () => {
  test("passes with complete metadata, resident main, clean detached delivery, origin/main base, and standalone plans", () => {
    withRoot("wt-entry-ok-", (root) => {
      const checkouts = worktreeFixture(root, ["integration"]);
      const repo = join(root, "repo");
      const delivery = checkouts.get("integration")!;
      git(["-C", delivery, "checkout", "-q", "--detach"], repo);
      const main = mainInfo(repo);
      const ok = workflowEntryPreDispatchCheck(entryInput({ expectedMainBranch: main.branch, deliveryWorktreePath: delivery, mainWorktree: main }));
      expect(ok).toMatchObject({ ok: true, lease: { claimed: false } });
      expect(ok.scope).toContain("engine-enforced");
      expect(workflowEntryPreDispatchCheck(entryInput({ branch: { base: "origin/main", target: "main" }, expectedMainBranch: main.branch, deliveryWorktreePath: delivery, mainWorktree: main }))).toMatchObject({ ok: true, violations: [] });
      expect(workflowEntryPreDispatchCheck(entryInput({ workflowId: "wf-plan", workflowType: "plan", branch: { work: "feature/plan", target: main.branch }, expectedMainBranch: main.branch, mainWorktree: main }))).toMatchObject({ ok: true, violations: [] });
      expect(workflowEntryPreDispatchCheck(entryInput({ workflowId: "wf-plan", workflowType: "plan", branch: { base: main.branch, work: "feature/plan", target: main.branch }, expectedMainBranch: main.branch, mainWorktree: main }))).toMatchObject({ ok: true, violations: [] });
    });
  });

  test("reports incomplete metadata, branch-attached/dirty checkout, untracked-hidden dirty checkout, invalid lease, and delivery=main", () => {
    withRoot("wt-entry-invalid-", (root) => {
      const checkouts = worktreeFixture(root, ["integration"]);
      const repo = join(root, "repo");
      const delivery = checkouts.get("integration")!;
      writeFileSync(join(delivery, "dirty.txt"), "dirty\n");
      const main = mainInfo(repo);
      const invalid = workflowEntryPreDispatchCheck(entryInput({ branch: { base: "main", target: "" }, deliveryWorktreePath: delivery, mainWorktree: main, integrationLease: {} }));
      expect(codesOf(invalid)).toEqual(expect.arrayContaining([
        "worktree.entry.branch-target-missing",
        "worktree.entry.delivery-branch-attached",
        "worktree.entry.delivery-dirty",
        "lease.merge-lease.missing-holder",
      ]));
      const branchFix = findViolation(invalid, "worktree.entry.branch-target-missing")?.fix ?? "";
      expect(branchFix).toContain("mstar workflow config");
      expect(branchFix).toContain("--branch-target <branch>");
      expect(branchFix).not.toContain("replacement");
      expect(findViolation(invalid, "worktree.entry.delivery-branch-attached")?.fix).toContain(`git -C '${delivery}' checkout --detach <delivery-start-commit>`);
      expect(findViolation(invalid, "worktree.entry.delivery-dirty")?.fix).toContain("Do not use git clean or reset");

      git(["-C", delivery, "checkout", "-q", "--detach"], repo);
      git(["branch", "iteration-stack/wf/s01"], repo);
      git(["-C", delivery, "config", "status.showUntrackedFiles", "no"], repo);
      const hidden = workflowEntryPreDispatchCheck(entryInput({ branch: { base: main.branch, target: "release" }, expectedMainBranch: main.branch, deliveryWorktreePath: delivery, deliveryHeadRef: "iteration-stack/wf/s01", mainWorktree: main }));
      expect(codesOf(hidden)).toContain("worktree.entry.delivery-dirty");

      const eqMain = workflowEntryPreDispatchCheck(entryInput({ branch: { base: main.branch, target: "release" }, expectedMainBranch: main.branch, deliveryWorktreePath: repo, mainWorktree: main }));
      expect(codesOf(eqMain)).toContain("worktree.entry.delivery-equals-main");
      expect(findViolation(eqMain, "worktree.entry.delivery-equals-main")?.severity).toBe("critical");
    });
  });

  test("delivery head ref mismatch and unresolved head ref fail closed", () => {
    withRoot("wt-entry-head-", (root) => {
      const checkouts = worktreeFixture(root, ["integration"]);
      const repo = join(root, "repo");
      const delivery = checkouts.get("integration")!;
      git(["-C", delivery, "checkout", "-q", "--detach"], repo);
      const main = mainInfo(repo);
      expect(codesOf(workflowEntryPreDispatchCheck(entryInput({ branch: { base: main.branch, target: "release" }, expectedMainBranch: main.branch, deliveryWorktreePath: delivery, deliveryHeadRef: "iteration-stack/wf/s99", mainWorktree: main })))).toContain("worktree.entry.delivery-head-unverified");
      writeFileSync(join(repo, "layer.txt"), "layer\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "layer"], repo);
      git(["branch", "iteration-stack/wf/s01"], repo);
      const input = entryInput({ branch: { base: main.branch, target: "release" }, expectedMainBranch: main.branch, deliveryWorktreePath: delivery, deliveryHeadRef: "iteration-stack/wf/s01", mainWorktree: main });
      expect(codesOf(workflowEntryPreDispatchCheck(input))).toContain("worktree.entry.delivery-head-mismatch");
      git(["-C", delivery, "checkout", "-q", "--detach", "iteration-stack/wf/s01"], repo);
      expect(workflowEntryPreDispatchCheck(input).ok).toBe(true);
    });
  });

  test("missing delivery, missing branch anchors, missing/blank expectations, switched/detached main, and owner recovery", () => {
    const missing = workflowEntryPreDispatchCheck(entryInput({ deliveryWorktreePath: "/missing/delivery", mainWorktree: null }));
    expect(codesOf(missing)).toEqual(expect.arrayContaining(["worktree.entry.delivery-missing", "worktree.main.unresolved"]));
    expect(findViolation(missing, "worktree.entry.delivery-missing")?.fix).toContain("mstar worktree register --workflow 'wf' --path '/missing/delivery' --delivery --reason <text>");
    expect(findViolation(workflowEntryPreDispatchCheck(entryInput({ deliveryWorktreePath: "/missing/delivery", deliveryHeadRef: "iteration-stack/wf/s1", mainWorktree: null })), "worktree.entry.delivery-missing")?.fix).toContain(`git worktree add --detach '/missing/delivery' "iteration-stack/wf/s1"`);

    const noWork = workflowEntryPreDispatchCheck(entryInput({ workflowId: "wf-plan", workflowType: "plan", branch: { target: "main" } }));
    expect(codesOf(noWork)).toContain("worktree.entry.branch-work-missing");
    expect(findViolation(noWork, "worktree.entry.branch-work-missing")?.fix).toContain("--branch-work <branch>");

    const noBase = workflowEntryPreDispatchCheck(entryInput({ workflowId: "wf-iteration", branch: { target: "release" }, deliveryWorktreePath: "/missing/delivery", expectedMainBranch: undefined }));
    expect(codesOf(noBase)).toEqual(["worktree.entry.branch-base-missing", "worktree.main.expected-branch-missing", "worktree.entry.delivery-missing"]);
    expect(findViolation(noBase, "worktree.entry.branch-base-missing")?.fix).toContain("--branch-base <branch>");
    expect(findViolation(noBase, "worktree.main.expected-branch-missing")?.fix).toContain("main_worktree_branch");

    for (const expectedMainBranch of [undefined, "", "   "]) {
      const res = workflowEntryPreDispatchCheck(entryInput({ branch: { base: "origin/main", target: "main" }, expectedMainBranch }));
      expect(codesOf(res)).toContain("worktree.main.expected-branch-missing");
      expect(codesOf(res)).not.toContain("worktree.main.residency-switched");
    }

    const owned = workflowEntryPreDispatchCheck(entryInput({ workflowId: "wf-current", deliveryWorktreePath: "/missing/delivery", mainWorktree: { root: "/repo/main", branch: "integration/wf-owner" }, lifecycleBranches: [{ branch: "integration/wf-owner", workflowId: "wf-owner", planId: "plan-owner" }] }));
    const recovery = owned.violations.find((item) => item.message.includes("owned by workflow wf-owner"))?.fix ?? "";
    expect(recovery).toContain("mstar workflow close --workflow wf-owner");
    expect(recovery).toContain("checkout 'main'");

    withRoot("wt-entry-switched-", (root) => {
      const repo = gitRepo(root);
      git(["checkout", "-q", "-b", "switched"], repo);
      expect(codesOf(workflowEntryPreDispatchCheck(entryInput({ branch: { base: "origin/main", target: "main" }, mainWorktree: mainInfo(repo) })))).toContain("worktree.main.residency-switched");
      git(["checkout", "-q", "--detach"], repo);
      expect(codesOf(workflowEntryPreDispatchCheck(entryInput({ branch: { base: "origin/main", target: "main" }, mainWorktree: mainInfo(repo) })))).toContain("worktree.main.residency-switched");
    });
  });
});

describe("hasHarnessRoot — harness presence follows the {HARNESS_DIR} chain", () => {
  test("only the fixed .mstar declares a harness; .agents/ and retired .mstarc harness_dir do not", () => {
    withRoot("has-harness-", (root) => {
      const repo = gitRepo(root);
      expect(hasHarnessRoot(repo)).toBe(false);
      mkdirSync(join(repo, ".agents", "specs"), { recursive: true });
      writeFileSync(join(repo, ".mstarc"), "[config]\nharness_dir=.harness\n");
      expect(hasHarnessRoot(repo)).toBe(false);
      mkdirSync(join(repo, ".mstar"), { recursive: true });
      expect(hasHarnessRoot(repo)).toBe(true);
    });
  });
});

describe("assertControlClean — control root tracked-change gate", () => {
  test("clean, modified tracked, unresolved control root, and >20 path summary", () => {
    expect(assertControlClean({ controlRoot: { root: "/repo/main", branch: "main" }, status: "" }).ok).toBe(true);
    expect(assertControlClean({ controlRoot: { root: "/repo/main", branch: "main" } }, { statusOf: () => "" }).ok).toBe(true);
    const modified = assertControlClean({ controlRoot: { root: "/repo/main", branch: "main" }, status: " M packages/engine/src/worktree.ts\n" });
    expect(codesOf(modified)).toEqual(["worktree.main.tracked-changes"]);
    expect(modified.violations[0]?.severity).toBe("high");
    expect(modified.violations[0]?.message).toContain("packages/engine/src/worktree.ts");
    expect(codesOf(assertControlClean({ controlRoot: null }))).toEqual(["worktree.main.unresolved"]);
    const status = Array.from({ length: 25 }, (_, i) => ` M file-${i + 1}.ts`).join("\n");
    const capped = assertControlClean({ controlRoot: { root: "/repo/main", branch: "main" }, status }).violations[0]?.message ?? "";
    expect(capped).toContain("file-20.ts");
    expect(capped).not.toContain("file-21.ts");
    expect(capped).toContain("\u2026and 5 more");
  });

  test("real git probe: untracked file, ignored harness state, hidden untracked config, and failed probe", () => {
    withRoot("control-clean-git-", (root) => {
      const repo = gitRepo(root);
      writeFileSync(join(repo, ".gitignore"), ".mstar/\n");
      git(["add", "-A"], repo);
      git(["commit", "-q", "-m", "ignore harness"], repo);
      mkdirSync(join(repo, ".mstar"));
      writeFileSync(join(repo, ".mstar", "status.json"), "{}\n");
      expect(assertControlClean({ controlRoot: mainInfo(repo) }).ok).toBe(true);

      const probeFailed = assertControlClean({ controlRoot: mainInfo(repo) }, { gitPath: "/nonexistent/git-binary" });
      expect(codesOf(probeFailed)).toEqual(["worktree.main.unresolved"]);
      expect(probeFailed.violations[0]?.fix).toContain("status --porcelain");

      writeFileSync(join(repo, "untracked.ts"), "export {};\n");
      expect(codesOf(assertControlClean({ controlRoot: mainInfo(repo) }))).toEqual(["worktree.main.tracked-changes"]);
      git(["config", "status.showUntrackedFiles", "no"], repo);
      const hidden = assertControlClean({ controlRoot: mainInfo(repo) });
      expect(codesOf(hidden)).toEqual(["worktree.main.tracked-changes"]);
      expect(hidden.violations[0]?.message).toContain("untracked.ts");
    });
  });
});
