/**
 * see packages/engine/src/application/scaffold.ts — scaffold, gitignore snippet, path
 * safety, byte-parity, and kernel boundary invariant contract tests.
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

describe("scaffoldHarness", () => {
  test("a linked checkout scaffolds the main worktree, never its own tree", async () => {
    const root = tmpRoot("path-scaffold-linked-");
    try {
      gitInit(root);
      git(["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], root);
      const linked = join(root, ".worktree-task");
      git(["worktree", "add", "-q", linked, "-b", "feature/linked-scaffold"], root);
      writeFileSync(join(root, ".mstarc"), "[config]\ndecisions_dir=.agents/decisions\n");
      expect(resolveScaffoldDirs(linked).harnessDir).toBe(join(realpathSync(root), ".mstar"));
      await scaffoldHarness(linked, { decisions: true });
      expect(existsSync(join(root, ".mstar"))).toBe(true);
      expect(existsSync(join(linked, ".mstar"))).toBe(false);
      expect(existsSync(join(linked, ".mstarc"))).toBe(true);
      expect(existsSync(join(linked, ".agents", "decisions"))).toBe(true);
      expect(existsSync(join(root, ".agents", "decisions"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("creates the process dirs, the tracked corpora and the .mstarc declaration without writing status.json", async () => {
    const root = tmpRoot("path-scaffold-");
    try {
      const harnessDir = await scaffoldHarness(root);
      expect(harnessDir).toBe(resolve(root, ".mstar"));
      expect(readdirSync(harnessDir).sort()).toEqual([
        "iterations", "notes", "plans", "reviews", "sdd",
      ]);
      expect(existsSync(join(harnessDir, "notes"))).toBe(true);
      expect(existsSync(join(harnessDir, "projects"))).toBe(false);
      expect(existsSync(join(harnessDir, "status.json"))).toBe(false);
      // see packages/engine/src/application/scaffold.ts — tracked results live outside the process root.
      for (const dir of ["knowledge", "specs", "adr"]) {
        expect(existsSync(join(root, ".agents", dir))).toBe(true);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("writes .mstarc at the repo root declaring only the corpus layout (no harness_dir)", async () => {
    const root = tmpRoot("path-scaffold-mstarc-write-");
    try {
      const harnessDir = await scaffoldHarness(root);
      const text = readFileSync(join(root, ".mstarc"), "utf8");
      const config = parseMstarc(text);
      // see packages/engine/src/application/scaffold.ts — the root is fixed: the retired key is never written (ADR 2026-11-20).
      expect(text).not.toContain("harness_dir");
      expect(config.harnessDir).toBeUndefined();
      expect(config.knowledgeDir).toBe(".agents/knowledge");
      expect(config.specsDir).toBe(".agents/specs");
      expect(config.adrDir).toBe(".agents/adr");
      // see packages/engine/src/application/scaffold.ts — the declaration is authoritative: the resolvers land on `.agents/*`.
      expect(resolveKnowledgeDir(harnessDir, { create: false })).toBe(join(root, ".agents", "knowledge"));
      expect(resolveSpecsDir(harnessDir, { create: false })).toBe(join(root, ".agents", "specs"));
      expect(resolveAdrDir(harnessDir, { create: false })).toBe(join(root, ".agents", "adr"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an options.harnessDir that differs from the fixed root is refused", async () => {
    const root = tmpRoot("path-scaffold-mstarc-mismatch-");
    try {
      const nested = join(root, "runtime", "harness");
      await expect(scaffoldHarness(root, { harnessDir: nested })).rejects.toThrow(HarnessRootRetiredError);
      // see packages/engine/src/application/scaffold.ts — why: Nothing was scaffolded at the refused location.
      expect(existsSync(join(root, "runtime"))).toBe(false);
      // see packages/engine/src/application/scaffold.ts — why: The equal assertion is accepted.
      const harnessDir = await scaffoldHarness(root, { harnessDir: join(root, ".mstar") });
      expect(harnessDir).toBe(join(root, ".mstar"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("resolveScaffoldDirs asserts the fixed root and resolves notes_dir independently", () => {
    withRoot("path-scaffolddirs-", (root) => {
      expect(resolveScaffoldDirs(root)).toEqual({
        harnessDir: join(root, ".mstar"),
        notesDir: join(root, ".mstar", "notes"),
      });
      expect(resolveScaffoldDirs(root, { harnessDir: join(root, ".mstar") }).harnessDir).toBe(join(root, ".mstar"));
      expect(() => resolveScaffoldDirs(root, { harnessDir: join(root, "elsewhere") })).toThrow(HarnessRootRetiredError);
      writeFileSync(join(root, ".mstarc"), "[config]\nnotes_dir=process/notes\n");
      expect(resolveScaffoldDirs(root)).toEqual({
        harnessDir: join(root, ".mstar"),
        notesDir: join(root, "process", "notes"),
      });
      writeFileSync(join(root, ".mstarc"), "[config]\nproject_dir=process/projects\n");
      expect(() => resolveScaffoldDirs(root)).toThrow(HarnessLayoutKeyRetiredError);
    });
  });

  test("a .mstarc declaring harness_dir does not block the scaffold", async () => {
    const root = tmpRoot("path-scaffold-mstarc-retired-");
    try {
      writeFileSync(join(root, ".mstarc"), "[config]\nharness_dir=.custom\n", "utf8");
      const harnessDir = await scaffoldHarness(root);
      expect(harnessDir).toBe(resolve(root, ".mstar"));
      // see packages/engine/src/application/scaffold.ts — why: The retired key is ignored; only the fixed root is created.
      expect(existsSync(join(root, ".mstar"))).toBe(true);
      expect(existsSync(join(root, ".custom"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("MSTAR_HARNESS_DIR does not redirect the scaffold target", async () => {
    const root = tmpRoot("path-scaffold-mstarc-env-");
    try {
      const custom = join(root, "env-harness");
      const previous = process.env[ENV_KEY];
      process.env[ENV_KEY] = custom;
      try {
        const harnessDir = await scaffoldHarness(root);
        expect(harnessDir).toBe(join(root, ".mstar"));
        expect(existsSync(custom)).toBe(false);
      } finally {
        if (previous === undefined) delete process.env[ENV_KEY];
        else process.env[ENV_KEY] = previous;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an existing .mstarc is authoritative and never rewritten", async () => {
    const root = tmpRoot("path-scaffold-mstarc-present-");
    try {
      writeFileSync(join(root, ".mstarc"), "[config]\nadr_dir=docs/adr\n", "utf8");
      await scaffoldHarness(root);
      expect(readFileSync(join(root, ".mstarc"), "utf8")).toBe("[config]\nadr_dir=docs/adr\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  // see packages/engine/src/application/scaffold.ts — bootstrap is greenfield: a legacy `{HARNESS_DIR}/adr/` that merely exists
  // must not be adopted as the declared target — the resolver would pick it
  // and the `.mstarc` would then point at a path a gitignored `.mstar/` cannot
  // carry into a commit, with the templates seeded into it.
  test("never adopts a populated .mstar/adr: declares and seeds .agents/adr instead", async () => {
    const root = tmpRoot("path-scaffold-legacy-adr-");
    try {
      const legacyAdr = join(root, ".mstar", "adr");
      mkdirSync(legacyAdr, { recursive: true });
      writeFileSync(join(legacyAdr, "0001-legacy.md"), "# ADR: legacy\n", "utf8");
      await scaffoldHarness(root);

      const config = parseMstarc(readFileSync(join(root, ".mstarc"), "utf8"));
      expect(config.adrDir).toBe(".agents/adr");
      // see packages/engine/src/application/scaffold.ts — the templates land in the declared dir, not in the legacy one.
      for (const bucket of ["proposed", "implemented"]) {
        expect(existsSync(join(root, ".agents", "adr", bucket, "TEMPLATE.md"))).toBe(true);
      }
      expect(existsSync(join(root, ".agents", "adr", "README.md"))).toBe(true);
      // see packages/engine/src/application/scaffold.ts — the legacy tree is read-only for the scaffold: same entries, same bytes.
      expect(readdirSync(legacyAdr)).toEqual(["0001-legacy.md"]);
      expect(readFileSync(join(legacyAdr, "0001-legacy.md"), "utf8")).toBe("# ADR: legacy\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // see packages/engine/src/application/scaffold.ts — a declared corpus is authoritative: the scaffold seeds where the
  // repository already writes instead of creating a second tree beside it.
  test("seeds a declared adr_dir and never creates the .agents default", async () => {
    const root = tmpRoot("path-scaffold-declared-adr-");
    try {
      const authored = "[config]\nadr_dir=docs/adr\n";
      writeFileSync(join(root, ".mstarc"), authored, "utf8");
      await scaffoldHarness(root);

      for (const bucket of ["proposed", "implemented"]) {
        expect(existsSync(join(root, "docs", "adr", bucket, "TEMPLATE.md"))).toBe(true);
      }
      expect(existsSync(join(root, "docs", "adr", "README.md"))).toBe(true);
      // see packages/engine/src/application/scaffold.ts — the declared path is the only ADR tree the scaffold touches.
      expect(existsSync(join(root, ".agents", "adr"))).toBe(false);
      // see packages/engine/src/application/scaffold.ts — the two undeclared corpora keep the greenfield default.
      expect(existsSync(join(root, ".agents", "knowledge"))).toBe(true);
      expect(existsSync(join(root, ".agents", "specs"))).toBe(true);
      // see packages/engine/src/application/scaffold.ts — the author's declaration is authoritative and never rewritten.
      expect(readFileSync(join(root, ".mstarc"), "utf8")).toBe(authored);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("seeds the ADR tree: README, both templates and the four buckets", async () => {
    const root = tmpRoot("path-scaffold-adr-");
    try {
      await scaffoldHarness(root);
      const adrDir = join(root, ".agents", "adr");
      expect(readdirSync(adrDir).sort()).toEqual(["README.md", "archived", "implemented", "proposed", "rejected"]);
      expect(existsSync(join(adrDir, "proposed", "TEMPLATE.md"))).toBe(true);
      expect(existsSync(join(adrDir, "implemented", "TEMPLATE.md"))).toBe(true);
      const readme = readFileSync(join(adrDir, "README.md"), "utf8");
      for (const bucket of ["proposed/", "implemented/", "rejected/", "archived/"]) {
        expect(readme).toContain(bucket);
      }
      // see packages/engine/src/application/scaffold.ts — class dirs arrive with the first record of that class.
      expect(readdirSync(join(adrDir, "proposed"))).toEqual(["TEMPLATE.md"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // see packages/engine/src/application/scaffold.ts — the embedded skeletons claim to be verbatim copies of this repository's
  // owning templates. The expected bytes come from those files at test time,
  // so an edit to one side alone names the sync duty it broke.
  test("scaffolded ADR templates equal their owning docs/adr/*/TEMPLATE.md", async () => {
    const root = tmpRoot("path-scaffold-adr-template-sync-");
    try {
      await scaffoldHarness(root);
      const repoRoot = findRepoRoot();
      for (const bucket of ["proposed", "implemented"]) {
        expect(readFileSync(join(root, ".agents", "adr", bucket, "TEMPLATE.md"), "utf8")).toBe(
          readFileSync(join(repoRoot, "docs", "adr", bucket, "TEMPLATE.md"), "utf8"),
        );
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("rerun creates nothing and rewrites nothing", async () => {
    const root = tmpRoot("path-scaffold-rerun-");
    try {
      await scaffoldHarness(root);
      const mstarc = readFileSync(join(root, ".mstarc"), "utf8");
      const readme = readFileSync(join(root, ".agents", "adr", "README.md"), "utf8");
      await scaffoldHarness(root);
      expect(readFileSync(join(root, ".mstarc"), "utf8")).toBe(mstarc);
      expect(readFileSync(join(root, ".agents", "adr", "README.md"), "utf8")).toBe(readme);
      expect(readdirSync(join(root, ".agents", "adr")).sort()).toEqual([
        "README.md", "archived", "implemented", "proposed", "rejected",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("prebuilds the notes directory and creates no project directory", async () => {
    const root = tmpRoot("path-scaffold-notes-");
    try {
      const harnessDir = await scaffoldHarness(root);
      const notesDir = join(harnessDir, "notes");
      expect(existsSync(notesDir)).toBe(true);
      expect(readdirSync(notesDir)).toEqual([]);
      expect(existsSync(join(harnessDir, "projects"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a .mstarc harness_dir is ignored when resolving the scaffold target", async () => {
    const root = tmpRoot("path-scaffold-mstarc-harness-");
    try {
      writeFileSync(join(root, ".mstarc"), "[config]\nharness_dir=.custom\n", "utf8");
      expect(resolveScaffoldDirs(root).harnessDir).toBe(join(root, ".mstar"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });


  test("seeds a compact retrieval skill with discovery guidance and no runtime dependency", async () => {
    const root = tmpRoot("path-scaffold-retrieval-skill-");
    try {
      await scaffoldHarness(root);
      const skillPath = join(root, ".agents", "skills", "corpus-discovery", "SKILL.md");
      const body = readFileSync(skillPath, "utf8");

      const { frontmatter, body: prose } = extractFrontmatterAndBody(body);
      const declared = parseDocumentFrontmatter(frontmatter, skillPath);
      expect(declared.name).toBe("corpus-discovery");
      expect(String(declared.description)).toMatch(/knowledge/i);
      expect(String(declared.description)).toMatch(/specs?/i);

      expect(body.split("\n").length).toBeLessThanOrEqual(60);
      expect(body.split("\n").length).toBeGreaterThanOrEqual(40);
      expect(Buffer.byteLength(body, "utf8")).toBeLessThan(2560);

      for (const token of ["knowledge_dir", "specs_dir", "adr_dir", ".agents/specs", "docs/specs", ".agents/adr", "docs/adr", "CONCEPTS.md"]) {
        expect(prose).toContain(token);
      }
      expect(prose).not.toMatch(/\bmstar\s+[a-z-]+/);
      expect(prose).not.toContain("store.db");
      expect(prose).not.toContain("plugin");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the seeded guidance resolves against a declared .mstarc layout", async () => {
    const root = tmpRoot("path-scaffold-skill-mstarc-");
    try {
      writeFileSync(join(root, ".mstarc"), "[config]\nknowledge_dir=docs/notes\nspecs_dir=docs/current\nadr_dir=docs/decisions\n", "utf8");
      await scaffoldHarness(root);

      const prose = readFileSync(join(root, ".agents", "skills", "corpus-discovery", "SKILL.md"), "utf8");
      const harnessDir = join(root, ".mstar");
      expect(resolveKnowledgeDir(harnessDir, { create: false, repoRoot: root })).toBe(join(root, "docs", "notes"));
      expect(resolveSpecsDir(harnessDir, { create: false, repoRoot: root })).toBe(join(root, "docs", "current"));
      expect(resolveAdrDir(harnessDir, { create: false, repoRoot: root })).toBe(join(root, "docs", "decisions"));
      expect(prose).toContain("`.mstarc`");
      for (const key of ["knowledge_dir", "specs_dir", "adr_dir"]) expect(prose).toContain(key);
      expect(existsSync(join(root, ".agents", "skills", "corpus-discovery", "SKILL.md"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // see packages/engine/src/kernel/path.ts trackedDirCandidates — the seed must name every undeclared rung.
  test("the seeded fallback chains name every undeclared candidate the resolvers try", async () => {
    const root = tmpRoot("path-scaffold-skill-chains-");
    // see packages/engine/src/application/scaffold.ts writeBootstrapMstarc — scaffold declares the layout, so a bare fixture is owed.
    const bare = tmpRoot("path-skill-chains-bare-");
    try {
      await scaffoldHarness(root);
      const prose = readFileSync(join(root, ".agents", "skills", "corpus-discovery", "SKILL.md"), "utf8");
      for (const key of ["knowledgeDir", "specsDir", "adrDir"] as const) {
        const { declared, candidates } = trackedDirCandidates(join(bare, ".mstar"), key, bare);
        expect(declared).toBeNull();
        expect(candidates.length).toBeGreaterThan(0);
        for (const candidate of candidates) {
          expect(prose).toContain(`${relative(bare, candidate)}/`);
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(bare, { recursive: true, force: true });
    }
  });

  test("harness init --decisions run from a nested subdirectory backfills the repo-root .mstarc", async () => {
    const root = tmpRoot("path-scaffold-decisions-subdir-");
    try {
      gitRepo(root);
      const subdir = join(root, "packages", "app");
      mkdirSync(subdir, { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\r\nknowledge_dir=docs/knowledge\r\nnotes_dir=local-notes\r\n", "utf8");
      const harnessDir = await scaffoldHarness(subdir, { decisions: true });
      expect(harnessDir).toBe(join(root, ".mstar"));
      const text = readFileSync(join(root, ".mstarc"), "utf8");
      const config = parseMstarc(text);
      expect(config.knowledgeDir).toBe("docs/knowledge");
      expect(config.notesDir).toBe("local-notes");
      expect(config.decisionsDir).toBe(".agents/decisions");
      expect(text).toContain("\r\n");
      expect(resolveDecisionsDir(harnessDir, { create: false, repoRoot: root })).toBe(join(root, ".agents", "decisions"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness init --decisions backfills an effective .mstarc inside the harness dir without creating a root copy", async () => {
    const root = tmpRoot("path-scaffold-decisions-harness-mstarc-");
    try {
      gitRepo(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(join(root, ".mstar", ".mstarc"), "[config]\r\nknowledge_dir=docs/knowledge\r\nnotes_dir=local-notes\r\n", "utf8");
      const harnessDir = await scaffoldHarness(root, { decisions: true });
      expect(existsSync(join(root, ".mstarc"))).toBe(false);
      const effective = readFileSync(join(root, ".mstar", ".mstarc"), "utf8");
      const config = parseMstarc(effective);
      expect(config.knowledgeDir).toBe("docs/knowledge");
      expect(config.notesDir).toBe("local-notes");
      expect(config.decisionsDir).toBe("../.agents/decisions");
      expect(effective).toContain("\r\n");
      expect(resolveDecisionsDir(harnessDir, { create: false, repoRoot: root })).toBe(join(root, ".agents", "decisions"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness init --decisions skips a symlinked .mstarc without writing through the link", async () => {
    const root = tmpRoot("path-scaffold-decisions-symlink-mstarc-");
    try {
      gitRepo(root);
      const target = join(root, "shared-mstarc");
      writeFileSync(target, "[config]\nknowledge_dir=docs/knowledge\n", "utf8");
      symlinkSync(target, join(root, ".mstarc"));
      await scaffoldHarness(root, { decisions: true });
      expect(readFileSync(target, "utf8")).not.toContain("decisions_dir");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a rerun preserves the author's edited retrieval skill", async () => {
    const root = tmpRoot("path-scaffold-skill-rerun-");
    try {
      await scaffoldHarness(root);
      const skillPath = join(root, ".agents", "skills", "corpus-discovery", "SKILL.md");
      const edited = `${readFileSync(skillPath, "utf8")}\n## Local additions\n\nCheck docs/runbooks first.\n`;
      writeFileSync(skillPath, edited, "utf8");

      await scaffoldHarness(root);
      expect(readFileSync(skillPath, "utf8")).toBe(edited);
      expect(readFileSync(skillPath, "utf8")).toContain("Check docs/runbooks first.");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("corpus discovery does not report the seeded skill as a document", async () => {
    const root = tmpRoot("path-scaffold-skill-discovery-");
    try {
      gitRepo(root);
      await scaffoldHarness(root);
      mkdirSync(join(root, ".agents", "knowledge", "patterns"), { recursive: true });
      writeFileSync(join(root, ".agents", "knowledge", "patterns", "note.md"), "# Note\n");

      expect(existsSync(join(root, ".agents", "skills", "corpus-discovery", "SKILL.md"))).toBe(true);
      const context = { harnessDir: join(root, ".mstar") };
      const discovered = listDocuments(context).map((document) => document.path);
      expect(discovered).toContain(".agents/knowledge/patterns/note.md");
      expect(discovered.some((path) => path.includes("corpus-discovery"))).toBe(false);
      expect(discovered.every((path) => !path.startsWith(".agents/skills/"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("preserves historical scaffold-location content and legacy register without adopting them", async () => {
    const root = tmpRoot("path-scaffold-idem-project-");
    try {
      const historicalProjectDir = join(root, ".mstar", "projects", "_default");
      mkdirSync(historicalProjectDir, { recursive: true });
      const roadmapPath = join(historicalProjectDir, "roadmap.md");
      const registerPath = join(historicalProjectDir, "residuals.json");
      const customRoadmap = `---
project_id: _default
title: Historical Roadmap
status: active
created_at: 2026-08-01
---

## Direction

Custom direction.
`;
      const customRegister = '{\n  "entries": {}\n}\n';
      writeFileSync(roadmapPath, customRoadmap);
      writeFileSync(registerPath, customRegister);
      await scaffoldHarness(root);
      await scaffoldHarness(root);
      // see packages/engine/src/application/scaffold.ts — bootstrap retains the author's direction and does not adopt the legacy register.
      expect(readFileSync(roadmapPath, "utf8")).toContain("Custom direction.");
      expect(readJson(registerPath)).toEqual(JSON.parse(customRegister));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
describe("emitGitignoreSnippet / validateGitignore (plan-conventions § Git 跟踪策略)", () => {
  test("emitGitignoreSnippet() emits a .mstar/ harness root declaration", () => {
    const snippet = emitGitignoreSnippet();
    expect(snippet).toContain(".mstar/");
    expect(hasHarnessRootDeclaration(snippet)).toBe(true);
  });

  test("validateGitignore succeeds as author-declared for a .mstar/ declaration", () => {
    withRoot("path-gi-ok-", (root) => {
      writeFileSync(join(root, ".gitignore"), `${CANONICAL_SNIPPET}\nnode_modules\n`);
      const result = validateGitignore(root);
      expect(result.ok).toBe(true);
      expect(result.code).toBe("gitignore.author-declared");
    });
  });

  test("a .agents/ rule does not declare the harness root, so the .mstar/ entry is still reported missing", () => {
    withRoot("path-gi-agents-only-", (root) => {
      writeFileSync(join(root, ".gitignore"), ".agents/**\n!.agents/knowledge/\n");
      const result = validateGitignore(root);
      expect(result.ok).toBe(false);
      expect(result.code).toBe("gitignore.missing-entries");
      expect(result.message).toContain(".mstar/");
    });
  });

  test("validateGitignore recognizes a .mstar/ declaration while a .agents/ corpus exists", () => {
    withRoot("path-gi-mstar-decl-", (root) => {
      mkdirSync(join(root, ".agents", "knowledge"), { recursive: true });
      mkdirSync(join(root, ".mstar"));
      writeFileSync(join(root, ".gitignore"), CANONICAL_SNIPPET);
      const result = validateGitignore(root);
      expect(result.ok).toBe(true);
      expect(result.code).toBe("gitignore.author-declared");
    });
  });

  test("validateGitignore fails when .gitignore is missing", () => {
    withRoot("path-gi-missing-", (root) => {
      const result = validateGitignore(root);
      expect(result.ok).toBe(false);
      expect(result.code).toBe("gitignore.missing");
      expect(result.severity).toBe("medium");
    });
  });

  test("validateGitignore refuses an undeclared file and lists the canonical entries it lacks", () => {
    withRoot("path-gi-undeclared-", (root) => {
      writeFileSync(
        join(root, ".gitignore"),
        "# Morning Star harness (.mstar/)\nnode_modules\ndist/\n",
      );
      const result = validateGitignore(root);
      expect(result.ok).toBe(false);
      expect(result.code).toBe("gitignore.missing-entries");
      expect(result.severity).toBe("medium");
      expect(result.message).toContain(".mstar/");
      expect(emitGitignoreSnippet().split("\n").filter((line) => line.trim() !== "" && !line.startsWith("#")))
        .toEqual([".mstar/"]);
    });
  });
});
describe("assertSafePathComponent / resolveSddDir (path traversal guard(", () => {
  test("safe plan ids pass and compose {HARNESS_DIR}/sdd/<plan-id>", () => {
    expect(resolveSddDir(join("/r", ".mstar"), "20260808-p1")).toBe(join("/r", ".mstar", "sdd", "20260808-p1"));
    for (const safe of ["plan-a", "2026.08.08_x-1", "P1_2.3"]) {
      expect(() => resolveSddDir(join("/r", ".mstar"), safe)).not.toThrow();
    }
  });

  test("traversal attempts are rejected with a clear error", () => {
    for (const bad of ["", ".", "..", "../escape", "a/b", "a\\b", "..%2f", "a/../../tmp/pwn", "a b", "../.."]) {
      expect(() => resolveSddDir(join("/r", ".mstar"), bad)).toThrow(/single safe path component/);
      expect(() => assertSafePathComponent(bad, "planId")).toThrow(/single safe path component/);
    }
  });

  test("the guard message names the value", () => {
    expect(() => assertSafePathComponent("../escape", "planId")).toThrow(/planId/);
    expect(() => assertSafePathComponent("../escape", "planId")).toThrow(/"\.\.\/escape"/);
  });
});
describe("byte-parity with skill SSOT files ", () => {
  const repoRoot = findRepoRoot();

  test("emitGitignoreSnippet() is byte-identical to the plan-conventions .mstar/ fence", () => {
    const skillPath = join(repoRoot, "skills", "mstar-conventions", "references", "git-tracking-and-gitignore.md");
    expect(emitGitignoreSnippet()).toBe(gitignoreFence(skillPath));
  });

});
describe("kernel/path, kernel/contracts, and kernel boundary invariants", () => {
  test("kernel/path resolveProcessHarnessDir resolves main worktree from linked worktree", () => {
    withRoot("kernel-path-proc-", (base) => {
      const repo = join(base, "repo");
      const wt = join(base, "wt");
      mkdirSync(join(repo, ".mstar"), { recursive: true });
      gitRepo(repo);
      git(["worktree", "add", "-b", "wt-branch", wt], repo);

      expect(resolveKernelProcessHarnessDir(wt)).toBe(join(repo, ".mstar"));
    });
  });

  test("kernel/contracts exposes shared contracts and pure helpers without domain imports", () => {
    expect(ISSUE_KINDS).toContain("bug");
    expect(TERMINAL_DISPOSITIONS).toContain("resolved");
    expect(SWITCHED_NOT_PRESENTED_SQL).toContain("issue_moves");
    expect(terminalReopenRoute("ISS-1")).toContain("ISS-1");

    const keyA = computeIdentityKey("src-id", "rc-1", "ac-1");
    const keyB = computeIdentityKey("src-id", "rc-1", "ac-1");
    expect(keyA).toBe(keyB);
    expect(() => requireSemanticKey("rootCauseKey", "unknown")).toThrow();
    expect(() => requireSemanticKey("rootCauseKey", "?")).toThrow();

    expect(classifyReviewOrAuditRound("@code-reviewer (lens)", "logic").roundBounded).toBe(true);
    expect(classifyReviewOrAuditRound("fullstack-dev", "audit").roundBounded).toBe(true);
    expect(classifyReviewOrAuditRound("fullstack-dev", "logic").roundBounded).toBe(false);

    const badResidual = validateResidual({});
    expect(badResidual.ok).toBe(false);
  });

  test("kernel/ has zero outward imports and zero layered SCC cycles", () => {
    const repoRoot = findRepoRoot();
    const report = analyzeEngineDeps(repoRoot);
    const kernelViolations = report.violations.filter(
      (v) => v.kind === "kernel-outward-import" || v.kind === "scc-cycle",
    );
    expect(kernelViolations).toEqual([]);
  });
});
