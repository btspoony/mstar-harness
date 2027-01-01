/**
 * see packages/engine/src/kernel/path.ts — harness root resolution, harness root declaration,
 * plan-writing path gate, and canonicalization contract tests.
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

describe("resolveHarnessDir — fixed root (ADR 2026-11-20)", () => {
  test("a git checkout resolves <main>/.mstar by dir-existence (empty dir counts)", () => {
    withRoot("path-fixed-mstar-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"));
      expect(resolveHarnessDir(root)).toBe(join(root, ".mstar"));
    });
  });

  test("a linked worktree resolves the MAIN worktree's .mstar, never its own", () => {
    const main = tmpRoot("path-fixed-main-");
    const parent = tmpRoot("path-fixed-parent-");
    try {
      gitRepo(main);
      mkdirSync(join(main, ".mstar"));
      const linked = join(parent, "linked");
      git(["worktree", "add", "-q", linked, "-b", "feature/linked"], main);
      // see packages/engine/src/kernel/path.ts — why: A shadow .mstar inside the linked checkout is never adopted.
      mkdirSync(join(linked, ".mstar"));
      const nested = join(linked, "src", "deep");
      mkdirSync(nested, { recursive: true });
      expect(resolveHarnessDir(linked)).toBe(join(main, ".mstar"));
      expect(resolveHarnessDir(nested)).toBe(join(main, ".mstar"));
    } finally {
      rmSync(main, { recursive: true, force: true });
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test("a linked worktree without a main .mstar resolves null (fail-closed, never local)", () => {
    const main = tmpRoot("path-fixed-mainnone-");
    const parent = tmpRoot("path-fixed-parentnone-");
    try {
      gitRepo(main);
      const linked = join(parent, "linked");
      git(["worktree", "add", "-q", linked, "-b", "feature/linked-none"], main);
      mkdirSync(join(linked, ".mstar"));
      expect(resolveHarnessDir(linked)).toBeNull();
    } finally {
      rmSync(main, { recursive: true, force: true });
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test("a non-git directory resolves null even when a local .mstar exists", () => {
    withRoot("path-fixed-nongit-", (root) => {
      mkdirSync(join(root, ".mstar"));
      expect(resolveHarnessDir(root)).toBeNull();
    });
  });

  test("an existing .mstar beats coexisting legacy layout dirs (no refusal)", () => {
    withRoot("path-fixed-priority-", (root) => {
      gitInit(root);
      for (const dir of [".mstar", ".agents", ".plans", "plans"]) mkdirSync(join(root, dir));
      expect(resolveHarnessDir(root)).toBe(join(root, ".mstar"));
    });
  });

  test("a legacy-only layout resolves no harness and is never adopted", () => {
    for (const legacy of [".agents", ".plans", "plans"]) {
      const root = tmpRoot(`path-fixed-legacy-${legacy.replace(/\W/g, "")}-`);
      try {
        gitInit(root);
        mkdirSync(join(root, legacy));
        writeFileSync(join(root, legacy, "status.json"), "{}");
        expect(resolveHarnessDir(root)).toBeNull();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  test("a .mstarc harness_dir declaration is ignored", () => {
    withRoot("path-fixed-rc-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"));
      mkdirSync(join(root, ".custom"));
      writeFileSync(join(root, ".mstarc"), "[config]\nharness_dir=.custom\n");
      expect(resolveHarnessDir(root)).toBe(join(root, ".mstar"));
    });
  });

  test("a .mstarc without harness_dir does not affect resolution", () => {
    withRoot("path-fixed-rc-clean-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"));
      writeFileSync(join(root, ".mstarc"), "[config]\nnotes_dir=local-notes\n");
      expect(resolveHarnessDir(root)).toBe(join(root, ".mstar"));
    });
  });

  test("a retired declaration committed at main is ignored from the linked worktree too", () => {
    const main = tmpRoot("path-fixed-mainrc-");
    const parent = tmpRoot("path-fixed-parenrc-");
    try {
      gitRepo(main);
      mkdirSync(join(main, ".mstar"));
      writeFileSync(join(main, ".mstarc"), "[config]\nharness_dir=.custom\n");
      git(["add", ".mstarc"], main);
      git(["commit", "-q", "-m", "declare"], main);
      const linked = join(parent, "linked");
      git(["worktree", "add", "-q", linked, "-b", "feature/linked-rc"], main);
      const expected = join(realpathSync(main), ".mstar");
      expect(resolveHarnessDir(linked)).toBe(expected);
      expect(resolveHarnessDir(main)).toBe(expected);
    } finally {
      rmSync(main, { recursive: true, force: true });
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test("non-convention names are never adopted", () => {
    withRoot("path-fixed-custom-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".custom-root"));
      expect(resolveHarnessDir(root)).toBeNull();
    });
  });
});

describe("resolveHarnessDir — opts.harnessDir assertion", () => {
  test("a relative value resolves against startDir, verbatim and without probing", () => {
    withRoot("path-opt-rel-", (root) => {
      expect(resolveHarnessDir(root, { harnessDir: "custom" })).toBe(resolve(root, "custom"));
    });
  });

  test("an absolute value is used as-is even when it does not exist", () => {
    withRoot("path-opt-abs-", (root) => {
      const custom = join(root, "not-yet-created");
      expect(resolveHarnessDir(root, { harnessDir: custom })).toBe(custom);
    });
  });

  test("the assertion short-circuits before the retired-declaration refusal", () => {
    withRoot("path-opt-rc-", (root) => {
      gitInit(root);
      writeFileSync(join(root, ".mstarc"), "[config]\nharness_dir=.custom\n");
      expect(resolveHarnessDir(root, { harnessDir: join(root, ".mstar") })).toBe(join(root, ".mstar"));
    });
  });

  test("MSTAR_HARNESS_DIR is ignored by the engine", () => {
    withRoot("path-opt-env-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"));
      const envDir = join(root, "env-harness");
      withEnv(envDir, () => {
        expect(resolveHarnessDir(root)).toBe(join(root, ".mstar"));
        const optDir = join(root, "opt-harness");
        expect(resolveHarnessDir(root, { harnessDir: optDir })).toBe(optDir);
      });
    });
  });
});

describe("resolveHarnessDir — localProbe boundary (roadmap §7c)", () => {
  test("(a) explicit workspaceRoot: a `.mstar` ABOVE the boundary is never returned", () => {
    withRoot("path-boundary-a-", (root) => {
      // see packages/engine/src/kernel/path.ts — why: "global" fixture: `.mstar` sits above the workspace root, exactly
      // like the `~/.mstar` CLI-install root the defect adopted.
      mkdirSync(join(root, ".mstar"));
      const workspace = join(root, "project");
      const probe = join(workspace, "src", "deep");
      mkdirSync(probe, { recursive: true });
      expect(resolveHarnessDir(probe, { localProbe: true, workspaceRoot: workspace })).toBeNull();
      // see packages/engine/src/kernel/path.ts — why: a harness BELOW the start still wins (never the fixture above).
      mkdirSync(join(workspace, ".mstar"));
      expect(resolveHarnessDir(probe, { localProbe: true, workspaceRoot: workspace })).toBe(resolve(workspace, ".mstar"));
    });
  });

  test("(b) workspaceRoot = probe start (boundary = start, no walk-up): only a `.mstar` above → null", () => {
    withRoot("path-boundary-b-", (root) => {
      mkdirSync(join(root, ".mstar"));
      const probe = join(root, "sub");
      mkdirSync(probe, { recursive: true });
      expect(resolveHarnessDir(probe, { localProbe: true, workspaceRoot: probe })).toBeNull();
    });
  });

  test("(b2) boundary at start still finds a harness AT the start itself", () => {
    withRoot("path-boundary-b2-", (root) => {
      mkdirSync(join(root, ".mstar"));
      const probe = join(root, "sub");
      mkdirSync(join(probe, ".mstar"), { recursive: true });
      expect(resolveHarnessDir(probe, { localProbe: true, workspaceRoot: probe })).toBe(resolve(probe, ".mstar"));
    });
  });

  test("(c) explicit workspaceRoot: subdir probe still finds the repo-root `.mstar`", () => {
    withRoot("path-boundary-c-", (root) => {
      mkdirSync(join(root, ".mstar"));
      const probe = join(root, "src", "deep");
      mkdirSync(probe, { recursive: true });
      expect(resolveHarnessDir(probe, { localProbe: true, workspaceRoot: root })).toBe(resolve(root, ".mstar"));
    });
  });

  test("(c2) default git boundary: a `.git` repo-root harness still resolves from a subdir without explicit workspaceRoot", () => {
    withRoot("path-boundary-c2-", (root) => {
      // see packages/engine/src/kernel/path.ts — why: Real git repo fixture: the default local-probe boundary is `git
      // rev-parse --show-cdup` from the start dir = the repo root.
      gitInit(root);
      mkdirSync(join(root, ".mstar"));
      const probe = join(root, "src", "deep");
      mkdirSync(probe, { recursive: true });
      expect(resolveHarnessDir(probe, { localProbe: true })).toBe(resolve(root, ".mstar"));
    });
  });

  test("(c3) non-git start without workspaceRoot probes only itself (deliberate tightening — no walk-up)", () => {
    withRoot("path-boundary-c3-", (root) => {
      mkdirSync(join(root, ".mstar"));
      const probe = join(root, "sub");
      mkdirSync(probe, { recursive: true });
      // see packages/engine/src/kernel/path.ts — why: tmp root is not a git repo → default boundary = start → null even
      // though `.mstar` exists one level up.
      expect(resolveHarnessDir(probe, { localProbe: true })).toBeNull();
    });
  });

  test("(d) opts.harnessDir still answers verbatim above the boundary", () => {
    withRoot("path-boundary-d-", (root) => {
      const workspace = join(root, "project");
      const probe = join(workspace, "src");
      mkdirSync(probe, { recursive: true });
      const outside = join(root, "outside-harness");
      mkdirSync(outside, { recursive: true });
      expect(resolveHarnessDir(probe, { localProbe: true, workspaceRoot: workspace, harnessDir: outside })).toBe(outside);
    });
  });

  test("(d2) relative workspaceRoot resolves against the start dir", () => {
    withRoot("path-boundary-d2-", (root) => {
      mkdirSync(join(root, ".mstar"));
      const probe = join(root, "sub");
      mkdirSync(probe, { recursive: true });
      // see packages/engine/src/kernel/path.ts — why: ".." = the parent of the start dir — a boundary at the tmp root.
      expect(resolveHarnessDir(probe, { localProbe: true, workspaceRoot: ".." })).toBe(resolve(root, ".mstar"));
    });
  });
});
describe("harness root declaration", () => {
  test("recognizes .mstar harness-root rules, with or without a leading slash", () => {
    for (const line of [".mstar", ".mstar/", ".mstar/**", "/.mstar/", ".mstar/plans/"]) {
      expect(hasHarnessRootDeclaration(line)).toBe(true);
    }
  });

  test("does not treat .agents/ rules as a harness-root declaration", () => {
    for (const line of [".agents", ".agents/", ".agents/**", "/.agents/", ".agents/knowledge/**", "!.agents/knowledge/**"]) {
      expect(hasHarnessRootDeclaration(line)).toBe(false);
    }
  });

  test("recognizes negations of the .mstar/ root", () => {
    for (const line of ["!.mstar/specs/", "!.mstar/specs/**", "!/.mstar/"]) {
      expect(hasHarnessRootDeclaration(line)).toBe(true);
    }
  });

  test("recognizes a partial declaration — canonical completion is intentionally suppressed", () => {
    expect(hasHarnessRootDeclaration(".mstar/**\n")).toBe(true);
    expect(hasHarnessRootDeclaration("!.mstar/specs/\n")).toBe(true);
  });

  test("recognizes a declaration among unrelated rules, blank lines and CRLF (trimmed for recognition only)", () => {
    expect(hasHarnessRootDeclaration("node_modules\r\n\r\n  .mstar/plans/  \r\ndist/\r\n")).toBe(true);
  });

  test("excludes comments, blank content and comment-only files", () => {
    expect(hasHarnessRootDeclaration("")).toBe(false);
    expect(hasHarnessRootDeclaration("\n \r\n\t\n")).toBe(false);
    expect(hasHarnessRootDeclaration("# Morning Star harness (.mstar/)\n# .mstarc\n")).toBe(false);
  });

  test("excludes `.mstarc` alone and unrelated paths", () => {
    expect(hasHarnessRootDeclaration(".mstarc\n")).toBe(false);
    expect(hasHarnessRootDeclaration(".mstarc\nnode_modules\ndist/\n*.log\n")).toBe(false);
    expect(hasHarnessRootDeclaration(".mstarish/\n.mstar-plans/\nagents/\n.agentsx/\n")).toBe(false);
  });

  test("declared-file validation retains authored directives and creates no files", () => {
    withRoot("path-decl-readonly-", (root) => {
      const authored = "# mine\r\nnode_modules\r\n.mstar/**\r\ndist/\r\n.mstar/**\r\n!.mstar/specs/**";
      writeFileSync(join(root, ".gitignore"), authored);
      const result = validateGitignore(root);
      expect(result.ok).toBe(true);
      expect(result.code).toBe("gitignore.author-declared");
      const retained = readFileSync(join(root, ".gitignore"), "utf8");
      expect(retained).toContain("# mine");
      expect(retained).toContain("node_modules");
      expect(retained).toContain("!.mstar/specs/**");
      expect(readdirSync(root)).toEqual([".gitignore"]);
    });
  });
});
describe("assertPlanWritingPath (plan-conventions § Plan-Writing Path Gate)", () => {
  test("accepts plans under {PLAN_DIR} for .mstar and .agents harnesses", () => {
    const result = assertPlanWritingPath(join("/r", ".mstar", "plans", "20260808-x.md"), join("/r", ".mstar"));
    expect(result.ok).toBe(true);
    expect(result.code).toBe("plan-path.ok");
  });

  test("rejects plans in the legacy same-dir layout", () => {
    const result = assertPlanWritingPath(join("/r", ".plans", "20260808-x.md"), join("/r", ".plans"));
    expect(result.ok).toBe(false);
  });

  test("rejects external default plan dirs (repo-root plans/) when .mstar is the harness", () => {
    const result = assertPlanWritingPath(join("/r", "plans", "20260808-x.md"), join("/r", ".mstar"));
    expect(result.ok).toBe(false);
    expect(result.code).toBe("plan-path.outside-plan-dir");
    expect(result.severity).toBe("high");
    expect(result.message).toContain(join("/r", ".mstar", "plans"));
  });

  test("rejects paths sharing only a prefix with {PLAN_DIR}", () => {
    const result = assertPlanWritingPath(join("/r", ".mstar", "plans-other", "x.md"), join("/r", ".mstar"));
    expect(result.ok).toBe(false);
    expect(result.code).toBe("plan-path.outside-plan-dir");
  });

  test("rejects any plan path when no harness dir is resolved", () => {
    const result = assertPlanWritingPath(join("/r", "plans", "20260808-x.md"), null);
    expect(result.ok).toBe(false);
    expect(result.code).toBe("plan-path.no-harness");
    expect(result.severity).toBe("high");
  });

  test("rejects an existing plan symlink whose canonical target escapes {PLAN_DIR}", () => {
    withRoot("path-symlink-escape-", (root) => {
      const harnessDir = join(root, ".mstar");
      const planDir = join(harnessDir, "plans");
      mkdirSync(planDir, { recursive: true });
      const outside = join(root, "outside.txt");
      writeFileSync(outside, "secret");
      symlinkSync(outside, join(planDir, "evil.md"));
      const result = assertPlanWritingPath(join(planDir, "evil.md"), harnessDir);
      expect(result.ok).toBe(false);
      expect(result.code).toBe("plan-path.symlink-escape");
      expect(result.severity).toBe("high");
      expect(result.message).toContain(resolve(outside));
      expect(result.message).toContain(resolve(planDir));
    });
  });

  test("accepts an internal plan symlink whose canonical target stays under {PLAN_DIR}", () => {
    withRoot("path-symlink-internal-", (root) => {
      const harnessDir = join(root, ".mstar");
      const planDir = join(harnessDir, "plans");
      mkdirSync(planDir, { recursive: true });
      writeFileSync(join(planDir, "real.md"), "plan");
      symlinkSync(join(planDir, "real.md"), join(planDir, "alias.md"));
      const result = assertPlanWritingPath(join(planDir, "alias.md"), harnessDir);
      expect(result.ok).toBe(true);
      expect(result.code).toBe("plan-path.ok");
    });
  });

  test("accepts a non-existent plan path (first write) with only the lexical check", () => {
    withRoot("path-symlink-missing-", (root) => {
      const harnessDir = join(root, ".mstar");
      const planDir = join(harnessDir, "plans");
      mkdirSync(planDir, { recursive: true });
      const result = assertPlanWritingPath(join(planDir, "2024-new.md"), harnessDir);
      expect(result.ok).toBe(true);
      expect(result.code).toBe("plan-path.ok");
    });
  });

  test("accepts a whole-dir plans/ symlink to a directory outside the harness", () => {
    withRoot("path-symlink-dir-", (root) => {
      const harnessDir = join(root, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      const sharedPlans = join(root, "shared-plans");
      mkdirSync(sharedPlans, { recursive: true });
      writeFileSync(join(sharedPlans, "x.md"), "plan");
      symlinkSync(sharedPlans, join(harnessDir, "plans"));
      const result = assertPlanWritingPath(join(harnessDir, "plans", "x.md"), harnessDir);
      expect(result.ok).toBe(true);
      expect(result.code).toBe("plan-path.ok");
    });
  });
});
describe("canonicalizeNearestExisting — A3 nonexistent-leaf canonicalization", () => {
  test("an existing path canonicalizes to its realpath (macOS /var → /private/var included)", () => {
    withRoot("path-can-exist-", (root) => {
      mkdirSync(join(root, "dir"));
      const p = join(root, "dir", "file.txt");
      writeFileSync(p, "x\n");
      expect(canonicalizeNearestExisting(p)).toBe(realpathSync(p));
      expect(canonicalizeNearestExisting(join(root, "dir"))).toBe(realpathSync(join(root, "dir")));
    });
  });

  test("a nonexistent leaf canonicalizes through its nearest existing ancestor", () => {
    withRoot("path-can-leaf-", (root) => {
      mkdirSync(join(root, "existing"));
      const missing = join(root, "existing", "a", "b", "new.md");
      expect(canonicalizeNearestExisting(missing)).toBe(join(realpathSync(join(root, "existing")), "a", "b", "new.md"));
    });
  });

  test("`..` segments collapse lexically before the ancestor walk", () => {
    withRoot("path-can-dotdot-", (root) => {
      mkdirSync(join(root, "a"));
      const weird = join(root, "a", "..", "b", "missing.txt");
      expect(canonicalizeNearestExisting(weird)).toBe(join(realpathSync(root), "b", "missing.txt"));
    });
  });

  test("a symlinked ancestor canonicalizes to its target (escape becomes visible)", () => {
    withRoot("path-can-symlink-", (root) => {
      const real = join(root, "real");
      const elsewhere = join(root, "elsewhere");
      mkdirSync(real);
      mkdirSync(elsewhere);
      symlinkSync(elsewhere, join(real, "link"));
      const viaLink = join(real, "link", "sub", "new.md");
      expect(canonicalizeNearestExisting(viaLink)).toBe(join(realpathSync(elsewhere), "sub", "new.md"));
    });
  });

  test("is read-only: the missing intermediate directories are never created", () => {
    withRoot("path-can-readonly-", (root) => {
      const missing = join(root, "x", "y", "z.md");
      expect(canonicalizeNearestExisting(missing)).toBe(join(realpathSync(root), "x", "y", "z.md"));
      expect(existsSync(join(root, "x"))).toBe(false);
    });
  });

  test("a path with no existing ancestor falls back to the lexical resolve", () => {
    const absentRoot = join(realpathSync("/"), "no-such-ancestor-canonicalize-test");
    const p = join(absentRoot, "a", "b.md");
    expect(canonicalizeNearestExisting(p)).toBe(p);
  });
});
