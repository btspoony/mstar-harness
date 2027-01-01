/**
 * see packages/engine/src/kernel/path.ts — specs directory resolution and tracked
 * .agents/specs rung contract tests.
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

describe("resolveSpecsDir (plan-conventions § {SPECS_DIR} 解析)", () => {
  test("candidate order: .agents/specs → docs/specs → repo-root specs; legacy {HARNESS_DIR}/specs is ignored", () => {
    withRoot("path-specs-order-", (root) => {
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "specs"), { recursive: true });
      writeFileSync(join(harness, "specs", "spec.md"), "# spec\n");
      // see packages/engine/src/kernel/path.ts — why: the pre-move harness-local specs dir is no longer a read source.
      expect(resolveSpecsDir(harness, { create: false })).toBe(join(root, ".agents", "specs"));

      mkdirSync(join(root, "specs"), { recursive: true });
      writeFileSync(join(root, "specs", "spec.md"), "# spec\n");
      expect(resolveSpecsDir(harness, { create: false })).toBe(join(root, "specs"));

      mkdirSync(join(root, "docs", "specs"), { recursive: true });
      writeFileSync(join(root, "docs", "specs", "spec.md"), "# spec\n");
      expect(resolveSpecsDir(harness, { create: false })).toBe(join(root, "docs", "specs"));

      mkdirSync(join(root, ".agents", "specs"), { recursive: true });
      writeFileSync(join(root, ".agents", "specs", "spec.md"), "# spec\n");
      expect(resolveSpecsDir(harness, { create: false })).toBe(join(root, ".agents", "specs"));
    });
  });

  test("empty {HARNESS_DIR}/specs is treated as absent → docs/specs (legacy dir never wins by existing)", () => {
    withRoot("path-specs-second-", (root) => {
      mkdirSync(join(root, ".mstar", "specs"), { recursive: true });
      mkdirSync(join(root, "docs", "specs"), { recursive: true });
      writeFileSync(join(root, "docs", "specs", "spec.md"), "# spec\n");
      expect(resolveSpecsDir(join(root, ".mstar"))).toBe(join(root, "docs", "specs"));
    });
  });

  test("empty docs/specs too → repo-root specs/", () => {
    withRoot("path-specs-third-", (root) => {
      mkdirSync(join(root, ".mstar", "specs"), { recursive: true });
      mkdirSync(join(root, "docs", "specs"), { recursive: true });
      mkdirSync(join(root, "specs"), { recursive: true });
      writeFileSync(join(root, "specs", "spec.md"), "# spec\n");
      expect(resolveSpecsDir(join(root, ".mstar"))).toBe(join(root, "specs"));
    });
  });

  test("a candidate holding only empty subdirectories counts as absent (empty-dir rule is recursive)", () => {
    withRoot("path-specs-nestedempty-", (root) => {
      mkdirSync(join(root, ".mstar", "specs", "empty-sub"), { recursive: true });
      mkdirSync(join(root, "specs"), { recursive: true });
      writeFileSync(join(root, "specs", "spec.md"), "# spec\n");
      expect(resolveSpecsDir(join(root, ".mstar"))).toBe(join(root, "specs"));
    });
  });

  test("no .mstarc, empty repo → creates <repoRoot>/.agents/specs", () => {
    withRoot("path-specs-default-", (root) => {
      const specsDir = resolveSpecsDir(join(root, ".mstar"));
      expect(specsDir).toBe(join(root, ".agents", "specs"));
      expect(readdirSync(specsDir)).toEqual([]);
    });
  });

  test("create: false performs no filesystem writes", () => {
    withRoot("path-specs-nocreate-", (root) => {
      const specsDir = resolveSpecsDir(join(root, ".mstar"), { create: false });
      expect(specsDir).toBe(join(root, ".agents", "specs"));
      expect(() => readdirSync(specsDir)).toThrow();
      expect(existsSync(join(root, ".agents"))).toBe(false);
    });
  });

  test("legacy designs dirs are never adopted", () => {
    withRoot("path-specs-designs-harness-", (root) => {
      mkdirSync(join(root, ".mstar", "designs"), { recursive: true });
      mkdirSync(join(root, "designs"), { recursive: true });
      writeFileSync(join(root, ".mstar", "designs", "arch.md"), "# arch\n");
      writeFileSync(join(root, "designs", "other.md"), "# other\n");
      expect(resolveSpecsDir(join(root, ".mstar"))).toBe(join(root, ".agents", "specs"));
    });
  });

  test("an empty legacy {HARNESS_DIR}/designs no longer changes the target", () => {
    withRoot("path-specs-designs-skip-", (root) => {
      mkdirSync(join(root, ".mstar", "designs"), { recursive: true });
      mkdirSync(join(root, "designs"), { recursive: true });
      writeFileSync(join(root, "designs", "arch.md"), "# arch\n");
      expect(resolveSpecsDir(join(root, ".mstar"))).toBe(join(root, ".agents", "specs"));
    });
  });

  test("empty legacy repo-root designs/ is skipped → default-creates <repoRoot>/.agents/specs", () => {
    withRoot("path-specs-designs-empty-", (root) => {
      mkdirSync(join(root, ".mstar", "designs"), { recursive: true });
      mkdirSync(join(root, "designs"), { recursive: true });
      const specsDir = resolveSpecsDir(join(root, ".mstar"));
      expect(specsDir).toBe(join(root, ".agents", "specs"));
      expect(readdirSync(specsDir)).toEqual([]);
    });
  });

  test("create: false with empty legacy designs/ keeps the no-side-effect behavior", () => {
    withRoot("path-specs-designs-nocreate-", (root) => {
      mkdirSync(join(root, ".mstar", "designs"), { recursive: true });
      mkdirSync(join(root, "designs"), { recursive: true });
      const specsDir = resolveSpecsDir(join(root, ".mstar"), { create: false });
      expect(specsDir).toBe(join(root, ".agents", "specs"));
      expect(() => readdirSync(specsDir)).toThrow();
    });
  });
});

describe("resolveSpecsDir — tracked `.agents/specs` rung", () => {
  test("empty {HARNESS_DIR}/specs falls through to <repoRoot>/.agents/specs", () => {
    withRoot("path-specs-agents-", (root) => {
      mkdirSync(join(root, ".mstar", "specs"), { recursive: true });
      mkdirSync(join(root, ".agents", "specs"), { recursive: true });
      writeFileSync(join(root, ".agents", "specs", "spec.md"), "# spec\n");
      expect(resolveSpecsDir(join(root, ".mstar"))).toBe(join(root, ".agents", "specs"));
    });
  });

  test("non-empty .agents/specs wins over a non-empty legacy {HARNESS_DIR}/specs", () => {
    withRoot("path-specs-agents-precedence-", (root) => {
      mkdirSync(join(root, ".mstar", "specs"), { recursive: true });
      writeFileSync(join(root, ".mstar", "specs", "spec.md"), "# spec\n");
      mkdirSync(join(root, ".agents", "specs"), { recursive: true });
      writeFileSync(join(root, ".agents", "specs", "other.md"), "# other\n");
      expect(resolveSpecsDir(join(root, ".mstar"))).toBe(join(root, ".agents", "specs"));
    });
  });

  test("a `.agents` harness reaches its own specs dir by the empty-dir rule (candidate dedupe)", () => {
    withRoot("path-specs-agents-harness-", (root) => {
      // see packages/engine/src/kernel/path.ts — `<repo>/.agents/specs` and `{HARNESS_DIR}/specs` are the same directory
      // here; an empty one must still fall through, not be returned twice.
      mkdirSync(join(root, ".agents", "specs"), { recursive: true });
      mkdirSync(join(root, "docs", "specs"), { recursive: true });
      writeFileSync(join(root, "docs", "specs", "spec.md"), "# spec\n");
      expect(resolveSpecsDir(join(root, ".agents"))).toBe(join(root, "docs", "specs"));
    });
  });
});
