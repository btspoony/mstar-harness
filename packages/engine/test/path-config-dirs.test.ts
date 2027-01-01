/**
 * see packages/engine/src/kernel/path.ts — plan/sdd/iteration, .mstarc config-dir,
 * runs/notes, knowledge/decisions/adr, and repoRoot-anchored resolution contract tests.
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

describe("resolvePlanDir / resolveSddDir / resolveIterationDir (plan-conventions § 路径符号)", () => {
  test("resolvePlanDir composes {HARNESS_DIR}/plans for .mstar and .agents", () => {
    expect(resolvePlanDir(join("/r", ".mstar"))).toBe(join("/r", ".mstar", "plans"));
    expect(resolvePlanDir(join("/r", ".agents"))).toBe(join("/r", ".agents", "plans"));
  });

  test("resolvePlanDir always composes <harness>/plans", () => {
    expect(resolvePlanDir(join("/r", ".plans"))).toBe(join("/r", ".plans", "plans"));
    expect(resolvePlanDir(join("/r", ".mstar"))).toBe(join("/r", ".mstar", "plans"));
  });

  test("resolveSddDir composes {HARNESS_DIR}/sdd/<plan-id>", () => {
    expect(resolveSddDir(join("/r", ".mstar"), "20260808-p1")).toBe(join("/r", ".mstar", "sdd", "20260808-p1"));
  });

  test("resolveIterationDir composes {HARNESS_DIR}/iterations", () => {
    expect(resolveIterationDir(join("/r", ".mstar"))).toBe(join("/r", ".mstar", "iterations"));
  });
});

describe("resolveXDir — `.mstarc` [config] sub-directory keys (plan-conventions § 路径符号 / `.mstarc` 格式)", () => {
  test("plan_dir / sdd_dir / iteration_dir / knowledge_dir overrides from a repo-root .mstarc", () => {
    withRoot("path-rc-dirs-", (root) => {
      writeFileSync(
        join(root, ".mstarc"),
        "[config]\nplan_dir=planning\nsdd_dir=process/sdd\niteration_dir=process/iterations\nknowledge_dir=knowledge\n",
      );
      expect(resolvePlanDir(join(root, ".mstar"))).toBe(join(root, "planning"));
      expect(resolveSddDir(join(root, ".mstar"), "20260808-p1")).toBe(join(root, "process", "sdd", "20260808-p1"));
      expect(resolveIterationDir(join(root, ".mstar"))).toBe(join(root, "process", "iterations"));
      expect(resolveKnowledgeDir(join(root, ".mstar"))).toBe(join(root, "knowledge"));
    });
  });

  test("an absolute sub-dir declaration is used as-is", () => {
    withRoot("path-rc-dirs-abs-", (root) => {
      const custom = join(root, "absolute-plans");
      writeFileSync(join(root, ".mstarc"), `[config]\nplan_dir=${custom}\n`);
      expect(resolvePlanDir(join(root, ".mstar"))).toBe(custom);
    });
  });

  test("specs_dir declaration is authoritative — skips the candidate chain and create-on-miss", () => {
    withRoot("path-rc-dirs-specs-", (root) => {
      mkdirSync(join(root, ".mstar", "specs"), { recursive: true });
      writeFileSync(join(root, ".mstar", "specs", "spec.md"), "# spec\n");
      mkdirSync(join(root, "docs", "specs"), { recursive: true });
      writeFileSync(join(root, "docs", "specs", "spec.md"), "# spec\n");
      writeFileSync(join(root, ".mstarc"), "[config]\nspecs_dir=specs/custom\n");
 // see packages/engine/src/kernel/path.ts — the declared dir wins even though other candidates are non-empty.
      expect(resolveSpecsDir(join(root, ".mstar"))).toBe(join(root, "specs", "custom"));
 // see skills/mstar-conventions/references/path-resolution.md § Specs directory — a default call creates the declared dir.
      expect(existsSync(join(root, "specs", "custom"))).toBe(true);
 // see packages/engine/src/kernel/path.ts — create: false still returns the declared dir (no candidate fallback).
      expect(resolveSpecsDir(join(root, ".mstar"), { create: false })).toBe(join(root, "specs", "custom"));
    });
  });

  test("a .mstarc inside the harness dir also applies (find from harness dir)", () => {
    withRoot("path-rc-dirs-inner-", (root) => {
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(join(root, ".mstar", ".mstarc"), "[config]\nplan_dir=inner-plans\n");
      expect(resolvePlanDir(join(root, ".mstar"))).toBe(join(root, ".mstar", "inner-plans"));
    });
  });

  test("no declaration → default composition (no .mstarc, or [config] without keys)", () => {
    withRoot("path-rc-dirs-none-", (root) => {
      expect(resolvePlanDir(join(root, ".mstar"))).toBe(join(root, ".mstar", "plans"));
      writeFileSync(join(root, ".mstarc"), "# no dirs\n");
      expect(resolveIterationDir(join(root, ".mstar"))).toBe(join(root, ".mstar", "iterations"));
      expect(resolveKnowledgeDir(join(root, ".mstar"), { create: false })).toBe(join(root, ".agents", "knowledge"));
    });
  });

  test("a .mstarc above the repo root is never adopted for sub-directory keys", () => {
    withRoot("path-rc-dirs-above-", (root) => {
      mkdirSync(join(root, "proj"), { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nplan_dir=outer-plans\n");
 // see packages/engine/src/kernel/path.ts — harness under proj/.mstar: the walk from proj/.mstar stops at the
 // repo root (proj), so the outer config does not apply.
      expect(resolvePlanDir(join(root, "proj", ".mstar"))).toBe(join(root, "proj", ".mstar", "plans"));
    });
  });
});

describe("resolveRunsDir / resolveNotesDir (v3 workflow lifecycle layout and dated notes)", () => {
  test("default composition: {HARNESS_DIR}/workflows and {HARNESS_DIR}/notes without creating it", () => {
    withRoot("path-wf-default-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      expect(resolveRunsDir(root)).toBe(join(root, ".mstar", "runs"));
      expect(resolveNotesDir(root)).toBe(join(root, ".mstar", "notes"));
      expect(existsSync(join(root, ".mstar", "notes"))).toBe(false);
    });
  });

  test("runs_dir / notes_dir overrides from a repo-root .mstarc, resolved against the config dir", () => {
    withRoot("path-wf-rc-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(
        join(root, ".mstarc"),
        "[config]\nruns_dir=process/workflows\nnotes_dir=runtime/notes\n",
      );
      expect(resolveRunsDir(root)).toBe(join(root, "process", "workflows"));
      expect(resolveNotesDir(root)).toBe(join(root, "runtime", "notes"));
      expect(existsSync(join(root, "runtime"))).toBe(false);
    });
  });

  test("an absolute runs_dir declaration is used as-is", () => {
    withRoot("path-wf-abs-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      const custom = join(root, "absolute-workflows");
      writeFileSync(join(root, ".mstarc"), `[config]\nruns_dir=${custom}\n`);
      expect(resolveRunsDir(root)).toBe(custom);
    });
  });

  test("a .mstarc inside the harness dir also applies", () => {
    withRoot("path-wf-inner-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(join(root, ".mstar", ".mstarc"), "[config]\nruns_dir=inner-wf\nnotes_dir=inner-notes\n");
      expect(resolveRunsDir(root)).toBe(join(root, ".mstar", "inner-wf"));
      expect(resolveNotesDir(root)).toBe(join(root, ".mstar", "inner-notes"));
    });
  });

  test("a .mstarc above the repo root is never adopted", () => {
    withRoot("path-wf-above-", (root) => {
      mkdirSync(join(root, "proj", ".mstar"), { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nruns_dir=outer-wf\n");
      // see packages/engine/src/kernel/path.ts — why: The override walk stops at the harness dir's parent, so the
      // outer config does not apply.
      expect(resolveRunsDir(join(root, "proj"), { harnessDir: join(root, "proj", ".mstar") })).toBe(
        join(root, "proj", ".mstar", "runs"),
      );
    });
  });

  test("opts.harnessDir assertion: overrides resolve against the config", () => {
    withRoot("path-wf-opt-", (root) => {
      mkdirSync(join(root, "custom-harness"), { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nruns_dir=runtime/wf\nnotes_dir=store/notes\n");
      const opts = { harnessDir: join(root, "custom-harness") };
      expect(resolveRunsDir(root, opts)).toBe(join(root, "runtime", "wf"));
      expect(resolveNotesDir(root, opts)).toBe(join(root, "store", "notes"));
      // see packages/engine/src/kernel/path.ts — why: No declaration: defaults compose under the asserted harness dir.
      writeFileSync(join(root, ".mstarc"), "[config]\n");
      expect(resolveRunsDir(root, opts)).toBe(join(root, "custom-harness", "runs"));
      expect(resolveNotesDir(root, opts)).toBe(join(root, "custom-harness", "notes"));
    });
  });

  test("MSTAR_HARNESS_DIR is ignored by the engine", () => {
    withRoot("path-wf-env-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nruns_dir=runtime/wf\nnotes_dir=store/notes\n");
      withEnv(join(root, "custom-harness"), () => {
        // see packages/engine/src/kernel/path.ts — why: The env pin must not redirect the fixed root.
        expect(resolveRunsDir(root)).toBe(join(root, "runtime", "wf"));
        expect(resolveNotesDir(root)).toBe(join(root, "store", "notes"));
        writeFileSync(join(root, ".mstarc"), "[config]\n");
        expect(resolveRunsDir(root)).toBe(join(root, ".mstar", "runs"));
        expect(resolveNotesDir(root)).toBe(join(root, ".mstar", "notes"));
      });
    });
  });
  test("no harness dir → throws (fail closed, no silent default)", () => {
    withRoot("path-wf-none-", (root) => {
      gitInit(root);
      expect(() => resolveRunsDir(root)).toThrow(/harness dir not found/);
      expect(() => resolveNotesDir(root)).toThrow(/harness dir not found/);
    });
  });

  test("a leftover project_dir refuses harness.layout-key-retired naming notes_dir and the rc.1 bridge", () => {
    withRoot("path-wf-project-dir-", (root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nproject_dir=old/projects\n");
      let caught: unknown;
      try {
        resolveNotesDir(root);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(HarnessLayoutKeyRetiredError);
      expect((caught as HarnessLayoutKeyRetiredError).code).toBe("harness.layout-key-retired");
      expect((caught as Error).message).toContain("notes_dir");
      expect((caught as Error).message).toContain("docs/migration-6.0.md");
    });
  });
});
describe("resolveKnowledgeDir (plan-conventions § 路径符号 / tracked-results chain)", () => {
  test("no .mstarc, empty repo → creates <repoRoot>/.agents/knowledge", () => {
    withRoot("path-knowledge-default-", (root) => {
      const dir = resolveKnowledgeDir(join(root, ".mstar"));
      expect(dir).toBe(join(root, ".agents", "knowledge"));
      expect(existsSync(dir)).toBe(true);
    });
  });

  test("non-empty .agents/knowledge wins over a non-empty legacy {HARNESS_DIR}/knowledge", () => {
    withRoot("path-knowledge-first-", (root) => {
      mkdirSync(join(root, ".mstar", "knowledge"), { recursive: true });
      writeFileSync(join(root, ".mstar", "knowledge", "kb.md"), "# kb\n");
      mkdirSync(join(root, ".agents", "knowledge"), { recursive: true });
      writeFileSync(join(root, ".agents", "knowledge", "tracked.md"), "# tracked\n");
      expect(resolveKnowledgeDir(join(root, ".mstar"))).toBe(join(root, ".agents", "knowledge"));
    });
  });

  test("legacy {HARNESS_DIR}/knowledge is never adopted", () => {
    withRoot("path-knowledge-legacy-", (root) => {
      const legacy = join(root, ".mstar", "knowledge");
      mkdirSync(legacy, { recursive: true });
      writeFileSync(join(legacy, "kb.md"), "# kb\n");
      expect(resolveKnowledgeDir(join(root, ".mstar"), { create: false })).toBe(join(root, ".agents", "knowledge"));
      expect(existsSync(join(root, ".agents"))).toBe(false);
    });
  });

  test("create: false performs no filesystem writes", () => {
    withRoot("path-knowledge-nocreate-", (root) => {
      const dir = resolveKnowledgeDir(join(root, ".mstar"), { create: false });
      expect(dir).toBe(join(root, ".agents", "knowledge"));
      expect(existsSync(join(root, ".agents"))).toBe(false);
    });
  });

  test("`.mstarc knowledge_dir` stays authoritative over a non-empty `.agents/knowledge`", () => {
    withRoot("path-knowledge-declared-", (root) => {
      writeFileSync(join(root, ".mstarc"), "[config]\nknowledge_dir=docs/knowledge\n");
      mkdirSync(join(root, ".agents", "knowledge"), { recursive: true });
      writeFileSync(join(root, ".agents", "knowledge", "tracked.md"), "# tracked\n");
      expect(resolveKnowledgeDir(join(root, ".mstar"), { create: false })).toBe(join(root, "docs", "knowledge"));
    });
  });
  test("`.mstarc knowledge_dir` — a default call creates nothing and never throws", () => {
    withRoot("path-knowledge-declared-default-", (root) => {
      writeFileSync(join(root, ".mstarc"), "[config]\nknowledge_dir=docs/knowledge\n");
      expect(resolveKnowledgeDir(join(root, ".mstar"))).toBe(join(root, "docs", "knowledge"));
      expect(existsSync(join(root, "docs", "knowledge"))).toBe(false);
      // see skills/mstar-conventions/references/path-resolution.md § Knowledge and ADR directories — a file at the declared path must not make resolution throw.
      mkdirSync(join(root, "docs"), { recursive: true });
      writeFileSync(join(root, "docs", "knowledge"), "not a directory\n");
      expect(resolveKnowledgeDir(join(root, ".mstar"))).toBe(join(root, "docs", "knowledge"));
    });
  });
});

describe("resolveDecisionsDir (tracked-results chain)", () => {
  test("declared decisions_dir is authoritative and fallback chain is .agents/decisions then docs/decisions", () => {
    withRoot("path-decisions-chain-", (root) => {
      const harness = join(root, ".mstar");
      mkdirSync(join(root, "docs", "decisions"), { recursive: true });
      writeFileSync(join(root, "docs", "decisions", "principles.md"), "# principles\n");
      expect(resolveDecisionsDir(harness, { create: false })).toBe(join(root, "docs", "decisions"));
      expect(trackedDirCandidates(harness, "decisionsDir", root).candidates).toEqual([
        join(root, ".agents", "decisions"),
        join(root, "docs", "decisions"),
      ]);

      mkdirSync(join(root, ".agents", "decisions"), { recursive: true });
      writeFileSync(join(root, ".agents", "decisions", "principles.md"), "# principles\n");
      expect(resolveDecisionsDir(harness, { create: false })).toBe(join(root, ".agents", "decisions"));

      writeFileSync(join(root, ".mstarc"), "[config]\ndecisions_dir=custom/decisions\n", "utf8");
      expect(trackedDirCandidates(harness, "decisionsDir", root).declared).toBe(join(root, "custom", "decisions"));
      expect(trackedDirCandidates(harness, "decisionsDir", root).candidates).toEqual([join(root, "custom", "decisions")]);
      expect(resolveDecisionsDir(harness, { create: false })).toBe(join(root, "custom", "decisions"));
    });
  });
});

describe("resolveAdrDir (tracked-results chain)", () => {
  test("candidate order: .agents/adr → docs/adr → legacy {HARNESS_DIR}/adr", () => {
    withRoot("path-adr-chain-", (root) => {
      const harness = join(root, ".mstar");
      mkdirSync(join(root, "docs", "adr"), { recursive: true });
      writeFileSync(join(root, "docs", "adr", "0001.md"), "# adr\n");
      expect(resolveAdrDir(harness, { create: false })).toBe(join(root, "docs", "adr"));

      mkdirSync(join(root, ".agents", "adr"), { recursive: true });
      writeFileSync(join(root, ".agents", "adr", "0002.md"), "# adr\n");
      expect(resolveAdrDir(harness, { create: false })).toBe(join(root, ".agents", "adr"));

      rmSync(join(root, ".agents", "adr"), { recursive: true, force: true });
      expect(resolveAdrDir(harness, { create: false })).toBe(join(root, "docs", "adr"));

      rmSync(join(root, "docs", "adr"), { recursive: true, force: true });
      mkdirSync(join(harness, "adr"), { recursive: true });
      writeFileSync(join(harness, "adr", "0003.md"), "# adr\n");
      // see packages/engine/src/kernel/path.ts — why: the harness-local adr dir is no longer a read source.
      expect(resolveAdrDir(harness, { create: false })).toBe(join(root, ".agents", "adr"));
    });
  });

  test("non-empty .agents/adr beats a non-empty docs/adr", () => {
    withRoot("path-adr-agents-first-", (root) => {
      mkdirSync(join(root, ".agents", "adr"), { recursive: true });
      writeFileSync(join(root, ".agents", "adr", "0001.md"), "# adr\n");
      mkdirSync(join(root, "docs", "adr"), { recursive: true });
      writeFileSync(join(root, "docs", "adr", "0002.md"), "# adr\n");
      expect(resolveAdrDir(join(root, ".mstar"), { create: false })).toBe(join(root, ".agents", "adr"));
    });
  });

  test("an empty candidate counts as absent (empty-dir rule)", () => {
    withRoot("path-adr-empty-", (root) => {
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "adr", "empty-sub"), { recursive: true });
      mkdirSync(join(root, "docs", "adr"), { recursive: true });
      writeFileSync(join(root, "docs", "adr", "0001.md"), "# adr\n");
      expect(resolveAdrDir(harness, { create: false })).toBe(join(root, "docs", "adr"));
    });
  });

  test("all candidates absent → creates <repoRoot>/.agents/adr; create: false writes nothing", () => {
    withRoot("path-adr-fallback-", (root) => {
      const dir = resolveAdrDir(join(root, ".mstar"));
      expect(dir).toBe(join(root, ".agents", "adr"));
      expect(existsSync(dir)).toBe(true);
      expect(resolveAdrDir(join(root, ".mstar"), { create: false })).toBe(dir);
      expect(existsSync(join(root, ".mstar", "adr"))).toBe(false);
    });
  });

  test("create: false performs no filesystem writes", () => {
    withRoot("path-adr-nocreate-", (root) => {
      const dir = resolveAdrDir(join(root, ".mstar"), { create: false });
      expect(dir).toBe(join(root, ".agents", "adr"));
      expect(existsSync(join(root, ".agents"))).toBe(false);
    });
  });

  test("`.mstarc adr_dir` is authoritative", () => {
    withRoot("path-adr-declared-", (root) => {
      writeFileSync(join(root, ".mstarc"), "[config]\nadr_dir=docs/decisions\n");
      mkdirSync(join(root, "docs", "adr"), { recursive: true });
      writeFileSync(join(root, "docs", "adr", "0001.md"), "# adr\n");
      expect(resolveAdrDir(join(root, ".mstar"), { create: false })).toBe(join(root, "docs", "decisions"));
    });
  });

  test("`.mstarc adr_dir` — a default call creates nothing and never throws", () => {
    withRoot("path-adr-declared-default-", (root) => {
      writeFileSync(join(root, ".mstarc"), "[config]\nadr_dir=docs/decisions\n");
      expect(resolveAdrDir(join(root, ".mstar"))).toBe(join(root, "docs", "decisions"));
      expect(existsSync(join(root, "docs", "decisions"))).toBe(false);
      // see skills/mstar-conventions/references/path-resolution.md § Knowledge and ADR directories — a file at the declared path must not make resolution throw.
      mkdirSync(join(root, "docs"), { recursive: true });
      writeFileSync(join(root, "docs", "decisions"), "not a directory\n");
      expect(resolveAdrDir(join(root, ".mstar"))).toBe(join(root, "docs", "decisions"));
    });
  });
});

describe("resolvers — `repoRoot` anchors the `.agents/` default to a checkout", () => {
  test("a harness outside the checkout keeps the created corpus inside it, not beside the harness", () => {
    withRoot("path-repo-root-anchor-", (root) => {
      const checkout = join(root, "checkout");
      const harness = join(root, "state", "harness");
      mkdirSync(checkout, { recursive: true });
      expect(resolveSpecsDir(harness, { repoRoot: checkout })).toBe(join(checkout, ".agents", "specs"));
      expect(existsSync(join(checkout, ".agents", "specs"))).toBe(true);
      expect(resolveKnowledgeDir(harness, { repoRoot: checkout })).toBe(join(checkout, ".agents", "knowledge"));
      expect(resolveAdrDir(harness, { repoRoot: checkout })).toBe(join(checkout, ".agents", "adr"));
      // see packages/engine/src/kernel/path.ts — nothing is created beside the harness: that directory is not a checkout.
      expect(existsSync(join(root, "state", ".agents"))).toBe(false);
    });
  });

  test("`repoRoot` also anchors the candidate chain, so a checkout's docs/specs wins", () => {
    withRoot("path-repo-root-chain-", (root) => {
      const checkout = join(root, "checkout");
      const harness = join(root, "state", "harness");
      mkdirSync(join(checkout, "docs", "specs"), { recursive: true });
      writeFileSync(join(checkout, "docs", "specs", "spec.md"), "# spec\n");
      // see packages/engine/src/kernel/path.ts — without an anchor the chain looks beside the harness and creates a
      // default there; the anchor must make the checkout's own rung win.
      expect(resolveSpecsDir(harness, { create: false, repoRoot: checkout })).toBe(join(checkout, "docs", "specs"));
      expect(existsSync(join(root, "state", ".agents"))).toBe(false);
    });
  });

  test("`repoRoot` anchors the reported chain, so a harness-parent candidate never wins", () => {
    // see packages/engine/src/kernel/path.ts trackedDirCandidates — the anchored fact is
    // what both the resolvers and a refusal read; a chain computed from
    // `dirname(harnessDir)` would pick the harness parent here.
    withRoot("path-repo-root-candidates-", (root) => {
      const checkout = join(root, "checkout");
      const harness = join(root, "state", "harness");
      for (const dir of [join(root, "state", "docs", "specs"), join(checkout, "docs", "specs")]) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "spec.md"), "# spec\n");
      }
      const anchored = trackedDirCandidates(harness, "specsDir", checkout);
      expect(anchored.declared).toBeNull();
      expect(anchored.candidates).toEqual([join(checkout, ".agents", "specs"), join(checkout, "docs", "specs"), join(checkout, "specs")]);
      expect(resolveSpecsDir(harness, { create: false, repoRoot: checkout })).toBe(join(checkout, "docs", "specs"));
    });
  });

  test("a default-location candidate that exists as a FILE is still reported and skipped", () => {
    // see packages/engine/src/kernel/path.ts trackedDirCandidates — the list is what was
    // tried even when a rung exists as a non-directory: the resolver skips it and
    // the caller reports every path.
    withRoot("path-repo-root-file-candidate-", (root) => {
      const harness = join(root, ".mstar");
      mkdirSync(join(root, ".agents"), { recursive: true });
      writeFileSync(join(root, ".agents", "specs"), "a file, not a corpus\n");
      const fact = trackedDirCandidates(harness, "specsDir");
      expect(fact.declared).toBeNull();
      expect(fact.candidates).toEqual([join(root, ".agents", "specs"), join(root, "docs", "specs"), join(root, "specs")]);
      // see packages/engine/src/kernel/path.ts trackedDirCandidates — a file is never a
      // corpus rung, so resolution falls through to the default.
      expect(resolveSpecsDir(harness, { create: false })).toBe(join(root, ".agents", "specs"));
    });
  });

  test("an omitted `repoRoot` keeps the harness dir's parent as the anchor", () => {
    withRoot("path-repo-root-omitted-", (root) => {
      const harness = join(root, ".mstar");
      expect(resolveSpecsDir(harness, { create: false })).toBe(join(root, ".agents", "specs"));
    });
  });

  test("`.mstarc` stays authoritative when a `repoRoot` is passed", () => {
    withRoot("path-repo-root-declared-", (root) => {
      const checkout = join(root, "checkout");
      const harness = join(root, ".mstar");
      mkdirSync(checkout, { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nspecs_dir=docs/specs\n");
      expect(resolveSpecsDir(harness, { create: false, repoRoot: checkout })).toBe(join(root, "docs", "specs"));
    });
  });

  test("a supplied fact is the resolution, so `.mstarc` is not read a second time", () => {
    // see packages/engine/src/kernel/path.ts resolveTrackedDirFact — the caller's
    // read is authoritative: resolving from a fresh read would follow the
    // `.mstarc` declaration here instead of the fact the run already reported.
    withRoot("path-supplied-fact-", (root) => {
      const harness = join(root, ".mstar");
      mkdirSync(join(root, ".agents", "specs"), { recursive: true });
      writeFileSync(join(root, ".agents", "specs", "spec.md"), "# spec\n");
      writeFileSync(join(root, ".mstarc"), "[config]\nspecs_dir=docs/specs\n");
      const fact = { declared: null, candidates: [join(root, ".agents", "specs")] };
      expect(resolveSpecsDir(harness, { create: false, repoRoot: root, fact })).toBe(join(root, ".agents", "specs"));
      const declaredFact = { declared: join(root, "docs", "knowledge"), candidates: [join(root, "docs", "knowledge")] };
      expect(resolveKnowledgeDir(harness, { create: false, fact: declaredFact })).toBe(join(root, "docs", "knowledge"));
    });
  });
});
