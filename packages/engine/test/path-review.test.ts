/**
 * see packages/engine/src/kernel/path.ts — review-run directories, assignment homes,
 * and assignment source homes contract tests.
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import {
  assertPlanWritingPath,
  assertSafePathComponent,
  assignmentSourceHomes,
  canonicalizeNearestExisting,
  emitGitignoreSnippet,
  HarnessRootRetiredError,
  hasHarnessRootDeclaration,
  resolveAdrDir,
  resolveAssignmentDir,
  resolveDecisionsDir,
  resolveHarnessDir,
  resolveIterationDir,
  resolveKnowledgeDir,
  resolveNotesDir,
  resolvePlanDir,
  resolveReviewDir,
  resolveReviewRunDir,
  resolveSddDir,
  resolveScaffoldDirs,
  resolveSpecsDir,
  trackedDirCandidates,
  resolveRunsDir,
  reviewRunDirName,
  validateGitignore,
} from "../src/kernel/path.js";
import type { ReviewRunLevel } from "../src/kernel/path.js";
import { readJson } from "../src/kernel/core.js";
import { analyzeEngineDeps } from "../../../scripts/lint-engine-deps.js";
import { HarnessLayoutKeyRetiredError, parseMstarc } from "../src/kernel/mstarc.js";
import { resolveProcessHarnessDir } from "../src/kernel/path.js";
import { scaffoldHarness } from "../src/application/scaffold.js";
import {
  resolveProcessHarnessDir as resolveKernelProcessHarnessDir,
} from "../src/kernel/path.js";
import {
  ISSUE_KINDS,
  SWITCHED_NOT_PRESENTED_SQL,
  StoreError,
  TERMINAL_DISPOSITIONS,
  classifyReviewOrAuditRound,
  computeIdentityKey,
  requireSemanticKey,
  terminalReopenRoute,
  validateResidual,
} from "../src/kernel/contracts.js";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "../src/kernel/document-frontmatter.js";
import { listDocuments } from "../src/kernel/documents.js";

const ENV_KEY = "MSTAR_HARNESS_DIR";

/** see skills/mstar-conventions/references/git-tracking-and-gitignore.md — canonical snippet text, verbatim from plan-conventions § Git 跟踪策略. */
const CANONICAL_SNIPPET = `# Morning Star harness: the process root stays local.
# Tracked results live under .agents/ and .mstarc declares the layout.
.mstar/
`;

function tmpRoot(prefix: string): string {
  // see packages/engine/src/kernel/path.ts — why: Git answers with the real path (macOS /var → /private/var), so fixture
  // roots are canonicalized up front: a `resolve()` of a raw tmpdir path
  // would compare unequal to the worktree-list record.
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

function withRoot<T>(prefix: string, fn: (root: string) => T): T {
  const root = tmpRoot(prefix);
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** see packages/engine/src/kernel/path.ts — why: Run git inside a fixture repo; trimmed stdout. */
function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/** see packages/engine/src/kernel/path.ts — why: Real git repo with one commit (worktree-add requires a HEAD). */
function gitRepo(root: string): void {
  git(["init", "-q"], root);
  git(["config", "user.email", "path-test@example.com"], root);
  git(["config", "user.name", "Path Test"], root);
  git(["commit", "-q", "--allow-empty", "-m", "init"], root);
}

/**
 * see packages/engine/src/kernel/path.ts — Minimal valid git work tree (no `git init` subprocess): the engine's
 * default boundary runs `git rev-parse --show-cdup`, which only needs a
 * valid `.git` layout (HEAD + config + objects/ + refs/) — no commits.
 */
function gitInit(root: string): void {
  mkdirSync(join(root, ".git", "objects"), { recursive: true });
  mkdirSync(join(root, ".git", "refs"), { recursive: true });
  writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(root, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n");
}

/**
 * see packages/engine/src/kernel/path.ts — Monorepo root (walk up from this test dir to the nearest ancestor holding
 * `skills/`), for byte-parity tests against the skill SSOT files. */
function findRepoRoot(): string {
  let dir = import.meta.dir;
  for (;;) {
    if (existsSync(join(dir, "skills")) && existsSync(join(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error("could not locate the monorepo root from the test dir");
    dir = parent;
  }
}

function gitignoreFence(skillPath: string): string {
  const content = readFileSync(skillPath, "utf8");
  const block = /```gitignore\n([\s\S]*?)```/.exec(content);
  if (block === null) throw new Error(`no gitignore fence in ${skillPath}`);
  return block[1];
}

function withEnv(value: string | undefined, fn: () => void): void {
  const previous = process.env[ENV_KEY];
  if (value === undefined) delete process.env[ENV_KEY];
  else process.env[ENV_KEY] = value;
  try {
    fn();
  } finally {
    if (previous === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = previous;
  }
}

describe("resolveReviewDir / review-run dir names ({REVIEW_DIR}, review-report contract §1/§2)", () => {
  test("defaults to {HARNESS_DIR}/reviews; a .mstarc review_dir wins (relative and absolute)", () => {
    withRoot("path-review-dir-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      expect(resolveReviewDir(root)).toBe(join(root, ".mstar", "reviews"));

      writeFileSync(join(root, ".mstarc"), "[config]\nreview_dir=process/reviews\n");
      expect(resolveReviewDir(root)).toBe(join(root, "process", "reviews"));

      const absolute = join(root, "elsewhere", "reviews");
      writeFileSync(join(root, ".mstarc"), `[config]\nreview_dir=${absolute}\n`);
      expect(resolveReviewDir(root)).toBe(absolute);
    });
  });

  test("no harness dir → throws (fail closed, no silent default)", () => {
    withRoot("path-review-none-", (root) => {
      gitInit(root);
      expect(() => resolveReviewDir(root)).toThrow(/harness dir not found/);
    });
  });

  test("reviewRunDirName shapes every variant (date, level, round, slug, short sha)", () => {
    expect(reviewRunDirName("2026-08-24", { kind: "codebase", level: "standard", round: 2 })).toBe(
      "2026-08-24-codebase-standard-2",
    );
    expect(reviewRunDirName("2026-08-24", { kind: "pr", n: 134 })).toBe("2026-08-24-pr134");
    expect(reviewRunDirName("2026-08-24", { kind: "branch", slug: "feat-x" })).toBe("2026-08-24-branch-feat-x");
    expect(reviewRunDirName("2026-08-24", { kind: "diff", headSha: "abc1234def5678" })).toBe("2026-08-24-diff-abc1234");
 // see packages/engine/src/kernel/path.ts — absent OR empty headSha => the bare `-diff` name; never fabricated.
    expect(reviewRunDirName("2026-08-24", { kind: "diff" })).toBe("2026-08-24-diff");
    expect(reviewRunDirName("2026-08-24", { kind: "diff", headSha: "" })).toBe("2026-08-24-diff");
  });

  test("reviewRunDirName rejects an invalid date, level, round, pr n and unsafe slug", () => {
    for (const date of ["20260824", "2026-8-24", ""]) {
      expect(() => reviewRunDirName(date, { kind: "pr", n: 1 })).toThrow(/YYYY-MM-DD/);
    }
    expect(() =>
      reviewRunDirName("2026-08-24", { kind: "codebase", level: "shallow" as unknown as ReviewRunLevel, round: 1 }),
    ).toThrow(/quick \| standard \| deep/);
    for (const round of [0, -1, 1.5]) {
      expect(() => reviewRunDirName("2026-08-24", { kind: "codebase", level: "quick", round })).toThrow(/positive integer/);
    }
    for (const n of [0, -2, 1.5]) {
      expect(() => reviewRunDirName("2026-08-24", { kind: "pr", n })).toThrow(/positive integer/);
    }
    for (const slug of ["", "..", "a/b", "a\\b"]) {
      expect(() => reviewRunDirName("2026-08-24", { kind: "branch", slug })).toThrow(/single safe path component/);
    }
  });

  test("resolveReviewRunDir allocates the next codebase round and never creates anything", () => {
    withRoot("path-review-run-", (root) => {
      const reviews = join(root, "reviews");
 // see packages/engine/src/kernel/path.ts — no reviews dir yet: round 1 — and no listing read creates it.
      expect(
        resolveReviewRunDir({ reviewsDir: reviews, date: "2026-08-24", spec: { kind: "codebase", level: "standard" } }),
      ).toBe(join(reviews, "2026-08-24-codebase-standard-1"));
      expect(existsSync(reviews)).toBe(false);

      mkdirSync(join(reviews, "2026-08-24-codebase-standard-1"), { recursive: true });
      mkdirSync(join(reviews, "2026-08-24-codebase-standard-3"), { recursive: true });
 // see packages/engine/src/kernel/path.ts — a gap is never filled: the highest round present + 1.
      expect(
        resolveReviewRunDir({ reviewsDir: reviews, date: "2026-08-24", spec: { kind: "codebase", level: "standard" } }),
      ).toBe(join(reviews, "2026-08-24-codebase-standard-4"));
 // see packages/engine/src/kernel/path.ts — an explicit round is that exact directory (a session reusing its own run).
      expect(
        resolveReviewRunDir({ reviewsDir: reviews, date: "2026-08-24", spec: { kind: "codebase", level: "standard", round: 2 } }),
      ).toBe(join(reviews, "2026-08-24-codebase-standard-2"));
 // see packages/engine/src/kernel/path.ts — levels allocate on their own ladder.
      expect(
        resolveReviewRunDir({ reviewsDir: reviews, date: "2026-08-24", spec: { kind: "codebase", level: "deep" } }),
      ).toBe(join(reviews, "2026-08-24-codebase-deep-1"));
    });
  });

  test("resolveReviewRunDir is deterministic + idempotent for pr/branch/diff, and defaults the date locally", () => {
    withRoot("path-review-deterministic-", (root) => {
      const reviews = join(root, "reviews");
      expect(resolveReviewRunDir({ reviewsDir: reviews, date: "2026-08-24", spec: { kind: "pr", n: 7 } })).toBe(
        join(reviews, "2026-08-24-pr7"),
      );
      expect(resolveReviewRunDir({ reviewsDir: reviews, date: "2026-08-24", spec: { kind: "branch", slug: "topic" } })).toBe(
        join(reviews, "2026-08-24-branch-topic"),
      );
      expect(resolveReviewRunDir({ reviewsDir: reviews, date: "2026-08-24", spec: { kind: "diff", headSha: "deadbee1234" } })).toBe(
        join(reviews, "2026-08-24-diff-deadbee"),
      );

      const today = new Date();
      const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      expect(resolveReviewRunDir({ reviewsDir: reviews, spec: { kind: "pr", n: 1 } })).toBe(join(reviews, `${local}-pr1`));
    });
  });
});
describe("resolveAssignmentDir (assignment homes — compass D6/D14)", () => {
  function withHarness(fn: (ctx: { root: string; harnessDir: string }) => void, mstarc?: string): void {
    withRoot("path-assign-", (root) => {
      const harnessDir = join(root, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      if (mstarc !== undefined) writeFileSync(join(root, ".mstarc"), mstarc);
      fn({ root, harnessDir });
    });
  }

  test("planId composes `{SDD_DIR}/assignments`", () => {
    withHarness(({ harnessDir }) => {
      expect(resolveAssignmentDir({ harnessDir, planId: "plan-a" })).toBe(join(resolveSddDir(harnessDir, "plan-a"), "assignments"));
    });
  });

  test("iterationId only composes `{ITERATION_DIR}/<id>/assignments`", () => {
    withHarness(({ harnessDir }) => {
      expect(resolveAssignmentDir({ harnessDir, iterationId: "iter-1" })).toBe(
        join(resolveIterationDir(harnessDir), "iter-1", "assignments"),
      );
    });
  });

  test("runId only composes `{RUNS_DIR}/<id>/assignments`", () => {
    withHarness(({ harnessDir }) => {
      expect(resolveAssignmentDir({ harnessDir, runId: "wf-1" })).toBe(
        join(resolve(harnessDir), "runs", "wf-1", "assignments"),
      );
    });
  });

  test("no identity returns null", () => {
    withHarness(({ harnessDir }) => {
      expect(resolveAssignmentDir({ harnessDir })).toBeNull();
    });
  });

  test("plan wins over iteration, iteration over run", () => {
    withHarness(({ harnessDir }) => {
      expect(resolveAssignmentDir({ harnessDir, planId: "p", iterationId: "i", runId: "w" })).toBe(
        join(resolveSddDir(harnessDir, "p"), "assignments"),
      );
      expect(resolveAssignmentDir({ harnessDir, iterationId: "i", runId: "w" })).toBe(
        join(resolveIterationDir(harnessDir), "i", "assignments"),
      );
    });
  });

  test("a `.mstarc` override moves the base but keeps the assignments segment", () => {
    withHarness(({ harnessDir }) => {
      const root = resolve(harnessDir, "..");
      expect(resolveAssignmentDir({ harnessDir, planId: "plan-a" })).toBe(join(root, "moved-sdd", "plan-a", "assignments"));
      expect(resolveAssignmentDir({ harnessDir, iterationId: "iter-1" })).toBe(join(root, "moved-iter", "iter-1", "assignments"));
      expect(resolveAssignmentDir({ harnessDir, runId: "wf-1" })).toBe(join(root, "moved-runs", "wf-1", "assignments"));
    }, "[config]\nsdd_dir=moved-sdd\niteration_dir=moved-iter\nruns_dir=moved-runs\n");
  });

  test("identity ids are traversal-guarded", () => {
    withHarness(({ harnessDir }) => {
      expect(() => resolveAssignmentDir({ harnessDir, iterationId: "../escape" })).toThrow();
    });
  });
  test("a write home colliding with the read-only flat home is rejected (sdd_dir=. + planId .mstar)", () => {
    withHarness(({ harnessDir }) => {
      expect(() => resolveAssignmentDir({ harnessDir, planId: ".mstar" })).toThrow(/alias the read-only flat source/);
    }, "[config]\nsdd_dir=.\n");
  });

  test("iteration and workflow base collisions with the flat home are rejected", () => {
    withHarness(({ harnessDir }) => {
      expect(() => resolveAssignmentDir({ harnessDir, iterationId: ".mstar" })).toThrow(/alias the read-only flat source/);
      expect(() => resolveAssignmentDir({ harnessDir, runId: ".mstar" })).toThrow(/alias the read-only flat source/);
    }, "[config]\niteration_dir=.\nruns_dir=.\n");
  });

  test("a valid external override still resolves", () => {
    withHarness(({ root, harnessDir }) => {
      expect(resolveAssignmentDir({ harnessDir, planId: "plan-a" })).toBe(
        join(resolve(root, ".."), "external-sdd", "plan-a", "assignments"),
      );
    }, "[config]\nsdd_dir=../external-sdd\n");
  });

});

describe("assignmentSourceHomes (compass D14)", () => {
  test("names the three write homes plus the read-only fourth source", () => {
    withRoot("path-assign-homes-", (root) => {
      const harnessDir = join(root, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      expect(assignmentSourceHomes(harnessDir)).toEqual([
        { name: "sdd", root: join(resolve(harnessDir), "sdd"), write: true },
        { name: "iteration", root: join(resolve(harnessDir), "iterations"), write: true },
        { name: "run", root: join(resolve(harnessDir), "runs"), write: true },
        { name: "harness", root: join(resolve(harnessDir), "assignments"), write: false },
      ]);
    });
  });

  test("`.mstarc` overrides move the write homes; the fourth source stays at the harness dir", () => {
    withRoot("path-assign-homes-", (root) => {
      const harnessDir = join(root, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nsdd_dir=moved-sdd\niteration_dir=moved-iter\nruns_dir=moved-runs\n");
      expect(assignmentSourceHomes(harnessDir)).toEqual([
        { name: "sdd", root: join(root, "moved-sdd"), write: true },
        { name: "iteration", root: join(root, "moved-iter"), write: true },
        { name: "run", root: join(root, "moved-runs"), write: true },
        { name: "harness", root: join(resolve(harnessDir), "assignments"), write: false },
      ]);
    });
  });

  test("the write homes agree with the per-key resolvers for the same harness dir", () => {
    withRoot("path-assign-homes-", (root) => {
      const harnessDir = join(root, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      const homes = assignmentSourceHomes(harnessDir);
      expect(homes[1]!.root).toBe(resolveIterationDir(harnessDir));
      expect(homes[2]!.root).toBe(resolveRunsDir(harnessDir, { harnessDir }));
      expect(homes[0]!.root).toBe(join(resolve(harnessDir), "sdd"));
    });
  });
});
