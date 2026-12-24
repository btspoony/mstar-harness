import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFileSync, chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  compareSemver,
  dshFallbacksSpec,
  dshFallbacksVersion,
  diagnoseZcodeHost,
  HARNESS_MARKERS,
  diagnoseCodexHost,
  diagnoseCursorHost,
  diagnoseDshHost,
  diagnoseKimiHost,
  diagnoseOmpHost,
  detectCodexPluginVersion,
  detectCursorPluginVersionForScope,
  detectKimiPluginVersion,
  detectOpencodePluginVersion,
  detectZcodePluginVersion,
  formatPluginVersionDoctorNote,
  globalInstallPath,
  isCodexAvailable,
  isDshAvailable,
  joinWithinRoot,
  kimiManagedRoot,
  LEGACY_PROJECT_COMMAND_NAMES,
  legacyCodexMarketplaceNote,
  parseCodexInstalledEntries,
  parseCodexMarketplaceNames,
  parseDshLoaderEntries,
  PROJECT_COMMAND_NAMES,
  projectInstallPath,
  readInstalledFallbacksVersion,
  resolveCliPath,
  resolveDshProfileDir,
  validateAgentPlugin,
  validateProjectCommandSkillLinks,
} from "../src/index.js";
import { detectHost, resolveHarnessDir, resolveWorkflowDir } from "@mstar-harness/engine/kernel";
import { getLocalCommandDefinitions } from "../src/index.js";
import { linkedWorktreeOf } from "../src/families/local.js";

const previousProjectRoot = process.env.MSTAR_CLI_PROJECT_ROOT;
const fixtures: string[] = [];
// why: Every path.resolve case here probes from a start directory. The retired
// MSTAR_HARNESS_DIR is ignored by the engine, but clearing it keeps the
// fixture independent of a caller shell that still exports it.
let previousHarnessDir: string | undefined;

beforeEach(() => {
  previousHarnessDir = process.env.MSTAR_HARNESS_DIR;
  delete process.env.MSTAR_HARNESS_DIR;
});

afterEach(() => {
  if (previousHarnessDir === undefined) delete process.env.MSTAR_HARNESS_DIR;
  else process.env.MSTAR_HARNESS_DIR = previousHarnessDir;
  if (previousProjectRoot === undefined) delete process.env.MSTAR_CLI_PROJECT_ROOT;
  else process.env.MSTAR_CLI_PROJECT_ROOT = previousProjectRoot;
  for (const fixture of fixtures.splice(0)) rmSync(fixture, { recursive: true, force: true });
});

function fixture(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "commands-host-health-"));
  fixtures.push(root);
  return root;
}

function writeJson(root: string, relative: string, value: unknown): void {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}
function writeText(root: string, relative: string, value: string): void {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, value);
}
function writeOmpPluginTree(
  root: string,
  options: { identityExtension?: boolean; registerIdentityExtension?: boolean } = {},
): void {
  writeJson(root, "plugin.json", { name: "@mstar-harness/omp" });
  for (const skill of ["mstar-host", "mstar-harness-core", "orche", "mgr", "pm", "pm-iteration", "drt", "mstar-delivery"]) writeText(root, `skills/${skill}/SKILL.md`, "synthetic skill");
  for (const command of ["amazing-audit", "codebase-comment-cleanup"]) writeText(root, `commands/${command}.md`, "synthetic command");
  writeText(root, "skills/mstar-host/references/hosts/omp.md", "synthetic host reference");
  if (options.identityExtension !== false) writeText(root, "extensions/mcp-identity.js", "synthetic identity extension");
  writeJson(root, "package.json", { omp: { extensions: options.registerIdentityExtension === false ? [] : ["./extensions/mcp-identity.js"] } });
}


describe("shared host-health helpers", () => {
  test("shared path helpers resolve relative paths and reject lexical root escapes", () => {
    const root = fixture();
    process.env.MSTAR_CLI_PROJECT_ROOT = root;
    expect(resolveCliPath("docs/spec.md")).toBe(path.join(root, "docs/spec.md"));
    expect(joinWithinRoot(root, "child", "file.json")).toBe(path.join(root, "child", "file.json"));
    expect(() => joinWithinRoot(root, "..", "outside")).toThrow(`path escapes ${root}`);
  });

  test("path resolve reports reviewDir, honoring a .mstarc review_dir override outside the harness", async () => {
    // why: The harness root is fixed at the Git main worktree's `.mstar`, so the
    // fixture is a real repo; `.mstarc` keeps only the review_dir override
    // (`harness_dir` is retired) and realpath keeps the /private/var spelling.
    const root = realpathSync(fixture());
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    writeText(root, ".mstarc", "[config]\nreview_dir=process/reviews\n");
    mkdirSync(path.join(root, ".mstar"), { recursive: true });
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    // No control root, so the start directory is an explicit input: the
    // invocation cwd is then the host's launch directory, never a default.
    const result = await definition.execute({ path: root }, {
      cwd: root,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    });
    expect(result).toMatchObject({
      status: "ok",
      data: {
        harnessDir: path.join(root, ".mstar"),
        // Undeclared: the tracked corpus default is the repository's own
        // `.agents/specs/`, never a sibling of the harness (issue #714).
        specsDir: path.join(root, ".agents", "specs"),
        workflowDir: path.join(root, ".mstar", "workflows"),
        notesDir: path.join(root, ".mstar", "notes"),
        // The override points outside the harness: the default would be
        // <root>/.mstar/reviews, so this proves the declaration is honored.
        reviewDir: path.join(root, "process", "reviews"),
      },
    });
  });

  test("path resolve splits process state (control harness) from tracked results (caller checkout)", async () => {
    // Real path: mkdtemp answers a /var path on macOS and the Git-derived
    // control root is its /private/var twin, so comparing raw strings would
    // fail on the symlink alone.
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const linked = path.join(root, "linked");
    mkdirSync(main, { recursive: true });
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", main, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    git("init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    git("add", "README.md");
    git("commit", "--quiet", "-m", "fixture");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    // A tracked config: the main worktree is the single config source, and
    // the declared paths are committable in the caller's checkout.
    writeText(main, ".mstarc", "[config]\nknowledge_dir=docs/knowledge\nspecs_dir=docs/specs\nadr_dir=docs/adr\n");
    git("add", ".mstarc");
    git("commit", "--quiet", "-m", "config");
    git("worktree", "add", "--quiet", "-b", "linked-fixture", linked);
    // A tracked plugin directory, not a harness: the live shape of this
    // repository's worktrees.
    mkdirSync(path.join(linked, ".agents", "plugins"), { recursive: true });
    const controlHarness = path.join(main, ".mstar");
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    const context = {
      cwd: main,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    };

    const fromLinked = await definition.execute({ path: linked }, context);
    expect(fromLinked).toMatchObject({
      status: "ok",
      data: {
        // `harnessDir` is the process root: a reader appending `plans/` lands
        // at the process documents. Tracked results follow the checkout that
        // carries the branch, so they are answered from the worktree's own
        // harness (the rule `path check` enforces).
        harnessDir: controlHarness,
        controlRoot: main,
        controlHarnessDir: controlHarness,
        linkedWorktree: true,
        specsDir: path.join(realpathSync(linked), "docs", "specs"),
        knowledgeDir: path.join(realpathSync(linked), "docs", "knowledge"),
        adrDir: path.join(realpathSync(linked), "docs", "adr"),
        workflowDir: path.join(controlHarness, "workflows"),
        notesDir: path.join(controlHarness, "notes"),
        reviewDir: path.join(controlHarness, "reviews"),
        // why: The linked checkout carries `.agents/plugins/` only: `.agents/` is a
        // retired harness candidate, so its own probe resolves no harness.
        local: { harnessDir: null },
      },
    });

    const fromMain = await definition.execute({ path: main }, context);
    expect(fromMain.status).toBe("ok");
    if (fromMain.status !== "ok") return;
    const data = fromMain.data as Record<string, unknown>;
    expect(data).toMatchObject({
      harnessDir: controlHarness,
      // The same tracked declarations apply to the main checkout.
      specsDir: path.join(main, "docs", "specs"),
      knowledgeDir: path.join(main, "docs", "knowledge"),
      adrDir: path.join(main, "docs", "adr"),
      workflowDir: path.join(controlHarness, "workflows"),
      notesDir: path.join(controlHarness, "notes"),
      reviewDir: path.join(controlHarness, "reviews"),
      controlRoot: main,
      controlHarnessDir: controlHarness,
      linkedWorktree: false,
    });
    expect(data.local).toBeUndefined();
  });

  test("path resolve discloses collaboration selection for main and linked checkouts", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const linked = path.join(root, "linked");
    mkdirSync(main, { recursive: true });
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", main, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    git("init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    git("add", "README.md");
    git("commit", "--quiet", "-m", "fixture");
    git("remote", "add", "origin", "https://github.com/Acme/Repo.git");
    const emptyOrigin = path.join(root, "empty-origin.git");
    execFileSync("git", ["init", "--quiet", "--bare", emptyOrigin], { stdio: ["ignore", "pipe", "pipe"] });
    git("config", `url.${emptyOrigin}.insteadOf`, "https://github.com/Acme/Repo.git");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    writeText(main, ".mstarc", "[collaboration]\nmode=local\n");
    git("worktree", "add", "--quiet", "-b", "linked-fixture", linked);
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    const context = {
      cwd: main,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    };
    const expected = {
      repoKey: "github.com/acme/repo",
      mode: "local",
      dbPath: path.join(os.homedir(), ".mstar", "repos", "github.com", "acme", "repo", "collaboration.db"),
    };

    const fromMain = await definition.execute({ path: main }, context);
    expect(fromMain).toMatchObject({
      status: "ok",
      data: { harnessDir: path.join(main, ".mstar"), collaboration: expected },
    });

    const fromLinked = await definition.execute({ path: linked }, context);
    expect(fromLinked).toMatchObject({
      status: "ok",
      data: { linkedWorktree: true, harnessDir: path.join(main, ".mstar"), collaboration: expected },
    });

    writeText(main, ".mstarc", "[config]\nreview_dir=process/reviews\n");
    const withoutMode = await definition.execute({ path: main }, context);
    expect(withoutMode).toMatchObject({ status: "ok", data: { collaboration: expected } });
  });

  test("path resolve treats a nested worktree as a linked checkout", async () => {
    // `git worktree add` is legal inside the main checkout's directory tree;
    // its path prefix must not make it look like part of the main worktree.
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const nested = path.join(main, ".worktrees", "feat");
    mkdirSync(main, { recursive: true });
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", main, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    git("init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    writeText(main, ".gitignore", ".mstar/\n");
    git("add", "README.md", ".gitignore");
    git("commit", "--quiet", "-m", "fixture");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    git("worktree", "add", "--quiet", "-b", "nested-fixture", nested);
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    const result = await definition.execute({ path: nested }, {
      cwd: main,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    });
    expect(result).toMatchObject({
      status: "ok",
      data: {
        harnessDir: path.join(main, ".mstar"),
        controlRoot: main,
        controlHarnessDir: path.join(main, ".mstar"),
        linkedWorktree: true,
        // Undeclared, and `.agents/` is not gitignored, so the default
        // tracked corpus is committable and follows the caller's checkout.
        specsDir: path.join(nested, ".agents", "specs"),
        // The nested checkout carries no harness of its own, so its probe
        // stays null while the top-level answers come from the control root.
        local: { harnessDir: null },
      },
    });
  });

  test("path resolve keeps a gitignored declaration on the main checkout", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const linked = path.join(root, "linked");
    mkdirSync(main, { recursive: true });
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", main, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    git("init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    writeText(main, ".gitignore", ".mstar/\n");
    writeText(main, ".mstarc", "[config]\nknowledge_dir=.mstar/knowledge\n");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    git("add", "README.md", ".gitignore", ".mstarc");
    git("commit", "--quiet", "-m", "fixture");
    git("worktree", "add", "--quiet", "-b", "linked-fixture", linked);
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    const result = await definition.execute({ path: linked }, {
      cwd: main,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    });
    // The declaration targets a gitignored path: it stays on the control root.
    expect(result).toMatchObject({
      status: "ok",
      data: { knowledgeDir: path.join(main, ".mstar", "knowledge") },
    });
  });

  test("path resolve relocates an undeclared tracked result dir to the caller checkout", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const linked = path.join(root, "linked");
    mkdirSync(main, { recursive: true });
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", main, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    git("init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    writeText(main, "docs/specs/README.md", "specs\n");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    git("add", "README.md", "docs/specs/README.md");
    git("commit", "--quiet", "-m", "fixture");
    git("worktree", "add", "--quiet", "-b", "linked-fixture", linked);
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    const result = await definition.execute({ path: linked }, {
      cwd: main,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    });
    // No declaration: the candidate chain finds the tracked docs/specs in the
    // main checkout, and the same committable path exists in the worktree.
    expect(result).toMatchObject({
      status: "ok",
      data: { specsDir: path.join(realpathSync(linked), "docs", "specs") },
    });
  });

  test("path resolve keeps a plain subdirectory of the main checkout unlinked", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const nested = path.join(main, "docs");
    mkdirSync(nested, { recursive: true });
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", main, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    git("init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    git("add", "README.md");
    git("commit", "--quiet", "-m", "fixture");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    const result = await definition.execute({ path: nested }, {
      cwd: main,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    });
    expect(result).toMatchObject({
      status: "ok",
      data: {
        harnessDir: path.join(main, ".mstar"),
        controlRoot: main,
        controlHarnessDir: path.join(main, ".mstar"),
        linkedWorktree: false,
      },
    });
    if (result.status !== "ok") return;
    const data = result.data as Record<string, unknown>;
    expect(data.local).toBeUndefined();
  });

  test("path resolve refuses a linked checkout whose main harness is absent", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const linked = path.join(root, "linked");
    mkdirSync(main, { recursive: true });
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", main, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    git("init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    git("add", "README.md");
    git("commit", "--quiet", "-m", "fixture");
    git("worktree", "add", "--quiet", "-b", "linked-no-harness", linked);
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    const result = await definition.execute({ path: linked }, {
      cwd: main,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    });
    expect(result).toMatchObject({
      status: "refused",
      code: "path.harness-not-found",
      // Same code and same `...control` spread as the generic refusal, so the
      // producer's own wording is the only assertion that tells the branches
      // apart; collapsing them must not stay green.
      message: expect.stringContaining("linked checkout"),
      details: { controlRoot: main, controlHarnessDir: null, linkedWorktree: true },
    });
  });

  test("path resolve refuses a linked checkout whose main worktree cannot be read", async () => {
    const orphan = path.join(realpathSync(fixture()), "orphan");
    mkdirSync(orphan, { recursive: true });
    // why: A `.git` FILE is the linked-checkout marker; its gitdir points nowhere,
    // so no main worktree can be read from it. MSTAR_HARNESS_DIR is retired
    // and ignored, so nothing short-circuits the walk.
    writeText(orphan, ".git", "gitdir: /nonexistent/mstar-fixture.git\n");
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    const result = await definition.execute({ path: orphan }, {
      cwd: orphan,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    });
    expect(result).toMatchObject({
      status: "refused",
      code: "coordination.not-in-git",
      message: expect.stringContaining("cannot read its control root"),
      details: { controlRoot: null, controlHarnessDir: null, linkedWorktree: false },
    });
    expect((result.details as Record<string, unknown>).controlUnavailable).toEqual(expect.any(String));
  });

  test("path resolve names the refusal when the checkout cannot be traversed", async () => {
    // Root ignores mode bits, so the fixture cannot express EACCES there.
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const blocked = path.join(realpathSync(fixture()), "blocked");
    const inner = path.join(blocked, "inner");
    mkdirSync(inner, { recursive: true });
    chmodSync(blocked, 0o000);
    try {
      const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
      expect(definition).toBeDefined();
      if (!definition) return;
      const result = await definition.execute({ path: inner }, {
        cwd: inner,
        controlRoot: null,
        versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
        signal: new AbortController().signal,
        effects: {
          readInput: async () => "",
          spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
          startDashboard: async () => ({ url: "", close: async () => {} }),
          startView: async () => ({ url: "", port: 0, close: async () => {} }),
          openBrowser: async () => {},
        },
      });
      // Named refusal with its own code, never `command.internal` and never
      // the Git-verdict code.
      expect(result).toMatchObject({
        status: "refused",
        code: "path.control-root-unreadable",
        details: { controlRoot: null, controlHarnessDir: null, linkedWorktree: false },
      });
      expect((result.details as Record<string, unknown>).controlUnavailable).toEqual(expect.any(String));
    } finally {
      chmodSync(blocked, 0o755);
    }
  });

  test("linkedWorktree treats an unidentifiable start path as linked", () => {
    // Same checkout, a plain subdirectory, a nested worktree, and the
    // fail-safe: no control root means no linked claim at all.
    expect(linkedWorktreeOf("/main", "/main")).toBe(false);
    expect(linkedWorktreeOf("/main", "/main/.worktrees/feat")).toBe(true);
    expect(linkedWorktreeOf("/main", null)).toBe(true);
    expect(linkedWorktreeOf(null, "/elsewhere")).toBe(false);
  });

  test("path resolve still refuses outside git with no harness", async () => {
    const root = fixture();
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.paths");
    expect(definition).toBeDefined();
    if (!definition) return;
    const result = await definition.execute({ path: root }, {
      cwd: root,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    });
    expect(result).toMatchObject({ status: "refused", code: "path.harness-not-found" });
  });

  test("shared semver comparison applies prerelease precedence", () => {
    // Comparator spec vectors: a zero core plus synthetic prerelease
    // identifiers. The bare core is the release counterpart any prerelease
    // sorts below — none of these is a repository version.
    const a = "0.0.0-synthetic-a";
    const a1 = "0.0.0-synthetic-a.1";
    const b = "0.0.0-synthetic-b";
    const release = "0.0.0";
    expect(compareSemver(a, a1)).toBeLessThan(0);
    expect(compareSemver(a1, b)).toBeLessThan(0);
    expect(compareSemver(release, a)).toBeGreaterThan(0);
  });

  test("shared manifest discovery selects the highest installed version and preserves note wording", () => {
    const project = fixture();
    const global = fixture();
    // Synthetic version constants, not release numbers.
    const projectVersion = "0.0.0-synthetic-a";
    const globalVersion = "0.0.0-synthetic-b";
    writeJson(project, ".cursor-plugin/plugin.json", { version: projectVersion });
    writeJson(global, "package.json", { version: globalVersion });
    expect(detectCursorPluginVersionForScope("project", { project, global })).toBe(projectVersion);
    expect(detectCursorPluginVersionForScope("global", { project, global })).toBe(globalVersion);
    expect(formatPluginVersionDoctorNote("cursor", globalVersion, globalVersion))
      .toBe(`Plugin/CLI versions aligned (${globalVersion}).`);
    expect(formatPluginVersionDoctorNote("cursor", globalVersion, null)).toContain("No installed Morning Star plugin found");
  });

  test("shared ZCode discovery tolerates missing manifests and orders cache versions", () => {
    const root = fixture();
    // Synthetic version constants: the cache-dir name is the version candidate.
    const lower = "0.0.0-synthetic-a";
    const higher = "0.0.0-synthetic-b";
    writeJson(root, `marketplace/morning-star-harness/${lower}/.zcode-plugin/plugin.json`, { version: lower });
    mkdirSync(path.join(root, "marketplace", "morning-star-harness", higher), { recursive: true });
    expect(detectZcodePluginVersion(root)).toBe(higher);
    expect(detectZcodePluginVersion(path.join(root, "missing"))).toBeNull();
  });

  test("shared agent-plugin validation reads fixtures and reports schema violations", () => {
    const root = fixture();
    writeJson(root, "plugin.json", {
      "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
      name: "fixture-plugin",
    });
    expect(validateAgentPlugin(root)).toMatchObject({ ok: true, errors: [], warnings: [] });
    writeJson(root, "plugin.json", { name: "Invalid--Name" });
    const invalid = validateAgentPlugin(root);
    expect(invalid.ok).toBe(false);
    expect(invalid.errors).toContain('plugin.json: "$schema" is required and must be the string https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
    expect(invalid.errors.some((error) => error.includes("violates Agent Plugins name rules"))).toBe(true);
  });

  test("shared agent-plugin validation keeps its frontmatter fence rules", () => {
    const root = fixture();
    const validateSkillMd = (skillMd: string) => {
      writeJson(root, "plugin.json", {
        "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        name: "fixture-plugin",
      });
      writeText(root, "skills/demo/SKILL.md", skillMd);
      return validateAgentPlugin(root);
    };

    // CRLF fences and their field lines both parse.
    const crlf = validateSkillMd("---\r\nname: demo\r\ndescription: demo skill\r\n---\r\n\r\nbody\r\n");
    expect(crlf.ok).toBe(true);
    expect(crlf.warnings).toEqual([]);

    // A closing fence at EOF without its newline, and an empty fenced block,
    // are not frontmatter: the skill is skipped with the missing-fence warning.
    for (const skillMd of ["---\nname: demo\ndescription: demo skill\n---", "---\n---\n"]) {
      const result = validateSkillMd(skillMd);
      expect(result.ok).toBe(true);
      expect(result.warnings).toContain(
        "skills: demo/SKILL.md is missing YAML frontmatter (name and description are required; skill skipped)",
      );
    }
  });
});

describe("codex host health", () => {
  test("discovers Codex diagnostics from a synthetic host root", () => {
    const root = fixture();
    const legacyPath = path.join(root, ".agents", "plugins", "marketplace.json");
    writeJson(root, ".agents/plugins/marketplace.json", {
      plugins: [{ name: "morning-star-harness" }],
    });
    const result = diagnoseCodexHost((args) => {
      // Synthetic probe output; the version is never compared to a real one.
      if (args[0] === "--version") return "codex 0.0.0-synthetic";
      if (args[1] === "marketplace") return JSON.stringify({ marketplaces: [{ name: "mstar-repo" }] });
      return JSON.stringify({ installed: [{ pluginId: "morning-star-harness@mstar-repo" }] });
    }, legacyPath);
    expect(result.errors).toEqual([]);
    expect(result.notes).toEqual([
      `Legacy personal marketplace entry found at ${legacyPath} — the morning-star-harness plugin now installs from the repo marketplace (btspoony/mstar-harness). Remove the entry, then install: codex plugin add morning-star-harness@mstar-repo`,
    ]);
    // Synthetic installed-plugin version, echoed back by the detector.
    const installedVersion = "0.0.0-synthetic";
    expect(detectCodexPluginVersion(() => JSON.stringify({
      installed: [{ pluginId: "morning-star-harness@mstar-repo", version: installedVersion }],
    }))).toBe(installedVersion);
  });

  test("reports unavailable Codex and missing legacy artifacts from a synthetic root", () => {
    const root = fixture();
    const missingPath = path.join(root, ".agents", "plugins", "marketplace.json");
    const result = diagnoseCodexHost(() => {
      throw new Error("codex unavailable");
    }, missingPath);
    expect(result.errors).toEqual([
      "codex CLI not found on PATH. Install the Codex CLI (https://github.com/openai/codex), e.g. `npm install -g @openai/codex`, then re-run init.",
    ]);
    expect(result.notes).toEqual([]);
    expect(isCodexAvailable(() => { throw new Error("codex unavailable"); })).toBe(false);
    expect(() => parseCodexInstalledEntries("{ invalid json")).toThrow();
    expect(parseCodexMarketplaceNames(JSON.stringify({ marketplaces: [{ name: "mstar-repo" }, {}, null] })))
      .toEqual(["mstar-repo"]);
    expect(legacyCodexMarketplaceNote(JSON.stringify({ plugins: [] }), missingPath)).toBeNull();
  });
});
describe("kimi host health", () => {
  test("discovers the Kimi managed root and installed plugin from a synthetic host root", () => {
    const home = fixture();
    const managedRoot = kimiManagedRoot(home);
    // Synthetic version constant, not a release number.
    const installedVersion = "0.0.0-synthetic";
    writeJson(home, "plugins/managed/morning-star-harness/.kimi-plugin/plugin.json", { version: installedVersion });

    expect(managedRoot).toBe(path.join(home, "plugins", "managed"));
    expect(detectKimiPluginVersion(home)).toBe(installedVersion);
    expect(diagnoseKimiHost(home)).toEqual({ location: managedRoot, errors: [], notes: [] });
  });

  test("reports a missing plugin artifact without failing diagnostics", () => {
    const home = fixture();

    expect(detectKimiPluginVersion(home)).toBeNull();
    expect(diagnoseKimiHost(home)).toEqual({
      location: kimiManagedRoot(home),
      errors: [],
      notes: [],
    });
  });
});

describe("cursor host health", () => {
  test("discovers and validates a synthetic project plugin checkout", () => {
    const projectRoot = fixture();
    const pluginRoot = projectInstallPath(projectRoot);
    mkdirSync(path.join(pluginRoot, ".git"), { recursive: true });
    // Synthetic version constant, not a release number.
    writeJson(pluginRoot, ".cursor-plugin/plugin.json", { version: "0.0.0-synthetic" });
    for (const agent of ["fullstack-dev", "qc-specialist"]) {
      const file = path.join(pluginRoot, "agents", `${agent}.md`);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `---\nname: ${agent}\ndescription: test\nmodel: test\n---\n`);
    }

    expect(globalInstallPath(projectRoot)).toBe(
      path.join(projectRoot, ".cursor", "plugins", "local", "morning-star-harness"),
    );
    expect(diagnoseCursorHost("project", { project: pluginRoot })).toEqual({
      location: pluginRoot,
      errors: [],
    });
  });

  test("reports a missing Cursor plugin marker from a synthetic root", () => {
    const pluginRoot = fixture();
    mkdirSync(path.join(pluginRoot, ".git"), { recursive: true });
    for (const agent of ["fullstack-dev", "qc-specialist"]) {
      const file = path.join(pluginRoot, "agents", `${agent}.md`);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `---\nname: ${agent}\ndescription: test\nmodel: test\n---\n`);
    }

    expect(diagnoseCursorHost("global", { global: pluginRoot }).errors).toEqual([
      `Missing marker file: ${path.join(pluginRoot, ".cursor-plugin/plugin.json")}`,
    ]);
  });
});
describe("doctor OpenCode scope", () => {
  test("validates the OpenCode config root selected by project or global scope", async () => {
    const home = fixture();
    const projectRoot = fixture();
    const homedir = spyOn(os, "homedir").mockReturnValue(home);
    process.env.MSTAR_CLI_PROJECT_ROOT = projectRoot;
    const config = {
      plugins: ["@mstar-harness/opencode-v2@latest"],
      mcp: {
        servers: {
          "morning-star": { type: "local", command: ["npx", "-y", "@mstar-harness/cli", "mcp"] },
        },
      },
    };
    writeJson(home, path.join(".config", "opencode", "opencode.json"), config);
    writeJson(projectRoot, "opencode.json", config);
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "doctor");
    expect(definition).toBeDefined();
    if (!definition) return;
    const context = {
      cwd: projectRoot,
      controlRoot: projectRoot,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    };
    try {
      const global = await definition.execute({ target: "opencode", scope: "global" }, context);
      const project = await definition.execute({ target: "opencode", scope: "project" }, context);
      expect(global).toMatchObject({
        status: "ok",
        data: { location: path.join(home, ".config", "opencode", "opencode.json") },
      });
      expect(project).toMatchObject({ status: "ok", data: { location: path.join(projectRoot, "opencode.json") } });
    } finally {
      homedir.mockRestore();
    }
  });
  test("checks the project OpenCode MCP row in the project config", async () => {
    const home = fixture();
    const projectRoot = fixture();
    const homedir = spyOn(os, "homedir").mockReturnValue(home);
    process.env.MSTAR_CLI_PROJECT_ROOT = projectRoot;
    const projectConfigPath = "opencode.json";
    const host = { plugins: ["@mstar-harness/opencode-v2@latest"] };
    writeJson(home, path.join(".config", "opencode", "opencode.json"), {
      mcp: { servers: { unrelated: { type: "local", command: ["other"] } } },
    });
    writeJson(projectRoot, projectConfigPath, {
      ...host,
      mcp: {
        servers: {
          "morning-star": { type: "local", command: ["npx", "-y", "@mstar-harness/cli", "mcp"] },
        },
      },
    });
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "doctor");
    expect(definition).toBeDefined();
    if (!definition) return;
    const context = {
      cwd: projectRoot,
      controlRoot: projectRoot,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    };
    try {
      const result = await definition.execute({ target: "opencode", scope: "project" }, context);
      expect(result).toMatchObject({
        status: "ok",
        data: { mcpHealth: { status: "aligned", location: path.join(projectRoot, projectConfigPath) } },
      });
    } finally {
      homedir.mockRestore();
    }
  });
});


describe("omp host health", () => {
  test.each([["1.0.0", "2.0.0-alpha.0"], ["2.0.0-alpha.0", "1.0.0"]])("rejects plugin %s with CLI %s", (version, cliVersion) => {
    const root = fixture();
    writeOmpPluginTree(root);
    const result = diagnoseOmpHost({ harnessRepoPath: root, scope: "global", ompAvailable: true, cliVersion,
      installedPlugins: [{ name: "@mstar-harness/omp", path: root, version }],
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain(`@mstar-harness/cli@${cliVersion} init --target omp`);
  });
  test("validates the selected installed omp plugin tree", () => {
    const harnessRepo = fixture();
    const installedRoot = path.join(harnessRepo, "installed-omp");
    writeOmpPluginTree(installedRoot);
    expect(diagnoseOmpHost({
      harnessRepoPath: harnessRepo,
      scope: "global",
      ompAvailable: true,
      installedPlugins: [{ name: "@mstar-harness/omp", path: installedRoot, enabled: true }],
      cliVersion: null,
    })).toEqual({ location: installedRoot, errors: [] });
  });

  test("a missing plugin reports the supported install route, not a checkout dependency", () => {
    const harnessRepo = fixture();
    const result = diagnoseOmpHost({
      harnessRepoPath: harnessRepo,
      scope: "global",
      ompAvailable: true,
      installedPlugins: [],
      cliVersion: null,
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("init --target omp --scope global");
  });

  test("reports a missing session identity extension in the installed omp plugin", () => {
    const harnessRepo = fixture();
    const installedRoot = path.join(harnessRepo, "installed-omp");
    writeOmpPluginTree(installedRoot, { identityExtension: false });
    const result = diagnoseOmpHost({
      harnessRepoPath: harnessRepo,
      scope: "global",
      ompAvailable: true,
      installedPlugins: [{ name: "@mstar-harness/omp", path: installedRoot, enabled: true }],
      cliVersion: null,
    });
    expect(result.errors).toContain(
      `Missing omp MCP session identity injection extension: ${path.join(installedRoot, "extensions", "mcp-identity.js")}. Update @mstar-harness/omp and enable its mcp-identity extension; ACTIVE workflow registration requires the host to supply sessionId on each MCP call.`,
    );
  });

  test("reports when the installed omp manifest omits identity extension registration", () => {
    const harnessRepo = fixture();
    const installedRoot = path.join(harnessRepo, "installed-omp");
    writeOmpPluginTree(installedRoot, { registerIdentityExtension: false });
    const result = diagnoseOmpHost({
      harnessRepoPath: harnessRepo,
      scope: "global",
      ompAvailable: true,
      installedPlugins: [{ name: "@mstar-harness/omp", path: installedRoot, enabled: true }],
      cliVersion: null,
    });
    expect(result.errors).toContain(
      `omp MCP session identity injection is not registered in ${path.join(installedRoot, "package.json")}. Update @mstar-harness/omp so its mcp-identity extension supplies sessionId for ACTIVE workflow registration.`,
    );
  });

  test("reports missing orchestrator, manager, and delivery skills in the installed omp plugin", () => {
    const harnessRepo = fixture();
    const installedRoot = path.join(harnessRepo, "installed-omp");
    writeOmpPluginTree(installedRoot);
    for (const skill of ["orche", "mgr", "mstar-delivery"]) {
      rmSync(path.join(installedRoot, "skills", skill), { recursive: true, force: true });
    }
    const result = diagnoseOmpHost({
      harnessRepoPath: harnessRepo,
      scope: "global",
      ompAvailable: true,
      installedPlugins: [{ name: "@mstar-harness/omp", path: installedRoot, enabled: true }],
      cliVersion: null,
    });
    for (const skill of ["orche", "mgr", "mstar-delivery"]) {
      expect(result.errors).toContain(`Missing skill: ${path.join(installedRoot, "skills", skill, "SKILL.md")}`);
    }
  });
});

const DSH_DUMP_BOTH = [
  "# == @mstar-harness/dsh",
  "- id: mstar",
  "  name: '@mstar-harness/dsh'",
  "  config: {}",
  "# == dsh-llm-fallbacks",
  "- id: llm-fallbacks",
  "  name: dsh-llm-fallbacks",
  "  config: {}",
  "",
].join("\n");

const DSH_DUMP_FALLBACKS_DISABLED = [
  "# == @mstar-harness/dsh",
  "- id: mstar",
  "  name: '@mstar-harness/dsh'",
  "# == dsh-llm-fallbacks",
  "- id: llm-fallbacks",
  "  name: dsh-llm-fallbacks",
  "  enabled: false",
  "",
].join("\n");

function dshProbe(dump: string): (args: string[]) => string {
  return (args) => {
    // Synthetic probe output; the version is never compared to a real one.
    if (args[0] === "--version") return "dsh 0.0.0-synthetic";
    if (args.includes("--dump-config")) return dump;
    throw new Error(`unexpected dsh args: ${args.join(" ")}`);
  };
}

describe("dsh host health", () => {
  test("discovers dsh diagnostics from a synthetic host root", () => {
    const root = fixture();
    writeJson(root, "profiles/web/node_modules/dsh-llm-fallbacks/package.json", {
      version: dshFallbacksVersion(),
    });
    const profileDir = resolveDshProfileDir(root);
    expect(profileDir).toBe(path.join(root, "profiles", "web"));

    const mounted = diagnoseDshHost(dshProbe(DSH_DUMP_BOTH), { dshHome: root });
    expect(mounted.location).toBe(profileDir);
    expect(mounted.errors).toEqual([]);
    expect(mounted.notes).toEqual([
      "@mstar-harness/dsh: mounted",
      `${dshFallbacksSpec()}: mounted`,
    ]);

    const disabled = diagnoseDshHost(dshProbe(DSH_DUMP_FALLBACKS_DISABLED), { dshHome: root });
    expect(disabled.notes).toEqual([
      "@mstar-harness/dsh: mounted",
      `${dshFallbacksSpec()}: disabled`,
    ]);
    expect(disabled.errors).toEqual([
      `${dshFallbacksSpec()} is disabled. Enable it (e.g. remove the disable entry from cordis.patch.yml) and re-run doctor.`,
    ]);
    expect(parseDshLoaderEntries(DSH_DUMP_FALLBACKS_DISABLED)?.find((entry) => entry.name === "dsh-llm-fallbacks")?.enabled)
      .toBe(false);
  });

  test("reports a missing dsh artifact from a synthetic root", () => {
    const root = fixture();
    const profileDir = resolveDshProfileDir(root);
    expect(readInstalledFallbacksVersion(profileDir)).toBeNull();

    const missing = diagnoseDshHost(dshProbe(DSH_DUMP_BOTH), { dshHome: root });
    expect(missing.location).toBe(profileDir);
    expect(missing.notes).toEqual([
      "@mstar-harness/dsh: mounted",
      `${dshFallbacksSpec()}: drifted (installed unknown, pinned ${dshFallbacksVersion()})`,
    ]);
    expect(missing.errors).toEqual([
      `${dshFallbacksSpec()} is drifted (profile has unknown, harness pins ${dshFallbacksVersion()}). Run: mstar init --target dsh`,
    ]);

    const unavailable = diagnoseDshHost(() => {
      throw new Error("dsh unavailable");
    }, { dshHome: root });
    expect(unavailable.location).toBe(profileDir);
    expect(unavailable.notes).toEqual([]);
    expect(unavailable.errors).toEqual([
      "dsh CLI not found on PATH. Install the DeepSeek Harness CLI (@deepseek-ai/dsh), e.g. `pnpm add -g @deepseek-ai/dsh` or `npm install -g @deepseek-ai/dsh`, then re-run init.",
    ]);
    expect(isDshAvailable(() => {
      throw new Error("dsh unavailable");
    })).toBe(false);
    expect(parseDshLoaderEntries("not a loader dump")).toBeNull();
  });
});

describe("zcode host health", () => {
  test("discovers ZCode diagnostics from synthetic host roots", () => {
    const root = fixture();
    const pluginsRoot = path.join(root, "plugins");
    const harnessRepoPath = path.join(root, "harness");
    mkdirSync(path.join(harnessRepoPath, ".zcode-plugin"), { recursive: true });
    writeJson(harnessRepoPath, ".zcode-plugin/plugin.json", { name: "morning-star-harness" });
    writeJson(pluginsRoot, "known_marketplaces.json", {
      marketplaces: [{ id: "mstar-local", source: { source: "github", repo: "btspoony/mstar-harness" } }],
    });
    writeJson(pluginsRoot, "marketplaces/mstar-local/marketplace.json", {
      name: "mstar-local",
      plugins: [{ name: "morning-star-harness", source: { source: "github", repo: "btspoony/mstar-harness" } }],
    });
    for (const agent of ["fullstack-dev", "qc-specialist"]) {
      writeText(harnessRepoPath, `agents/${agent}.md`, `agent: ${agent}`);
    }

    expect(diagnoseZcodeHost("global", { pluginsRoot, harnessRepoPath })).toEqual({
      location: path.join(pluginsRoot, "known_marketplaces.json"),
      errors: [],
    });
  });

  test("reports missing ZCode marketplace and agent artifacts", () => {
    const root = fixture();
    const pluginsRoot = path.join(root, "plugins");
    const harnessRepoPath = path.join(root, "harness");
    mkdirSync(path.join(harnessRepoPath, ".zcode-plugin"), { recursive: true });
    writeJson(harnessRepoPath, ".zcode-plugin/plugin.json", { name: "morning-star-harness" });
    writeJson(pluginsRoot, "known_marketplaces.json", {
      marketplaces: [{ id: "mstar-local", source: { source: "github", repo: "btspoony/mstar-harness" } }],
    });

    expect(diagnoseZcodeHost("global", { pluginsRoot, harnessRepoPath }).errors).toEqual([
      `Missing plugin agents directory: ${path.join(harnessRepoPath, "agents")}`,
      `Missing ZCode marketplace: ${path.join(pluginsRoot, "marketplaces", "mstar-local", "marketplace.json")}`,
    ]);
  });

  test("accepts a harness checkout that carries any one shared plugin marker", () => {
    const root = fixture();
    const pluginsRoot = path.join(root, "plugins");
    const harnessRepoPath = path.join(root, "harness");
    mkdirSync(path.join(harnessRepoPath, "agents"), { recursive: true });
    for (const agent of ["fullstack-dev", "qc-specialist"]) {
      writeText(harnessRepoPath, `agents/${agent}.md`, `agent: ${agent}`);
    }
    writeJson(pluginsRoot, "known_marketplaces.json", {
      marketplaces: [{ id: "mstar-local", source: { source: "github", repo: "btspoony/mstar-harness" } }],
    });
    writeJson(pluginsRoot, "marketplaces/mstar-local/marketplace.json", {
      name: "mstar-local",
      plugins: [{ name: "morning-star-harness", source: { source: "github", repo: "btspoony/mstar-harness" } }],
    });

    expect(HARNESS_MARKERS.length).toBeGreaterThan(0);
    for (const marker of HARNESS_MARKERS) {
      const markerPath = path.join(harnessRepoPath, marker);
      mkdirSync(path.dirname(markerPath), { recursive: true });
      writeFileSync(markerPath, "{}");
      expect(diagnoseZcodeHost("global", { pluginsRoot, harnessRepoPath }).errors).toEqual([]);
      rmSync(markerPath);
    }

    const missing = diagnoseZcodeHost("global", { pluginsRoot, harnessRepoPath }).errors;
    expect(missing).toHaveLength(1);
    for (const marker of HARNESS_MARKERS) expect(missing[0]).toContain(marker);
  });

  test("reports --target zcode recovery when the project checkout path is a symlink", () => {
    const root = fixture();
    const pluginsRoot = path.join(root, "plugins");
    const harnessRepoPath = path.join(root, "harness");
    const projectRoot = path.join(root, "project");
    const linkTarget = path.join(root, "elsewhere");
    mkdirSync(linkTarget, { recursive: true });
    mkdirSync(path.join(projectRoot, ".zcode"), { recursive: true });
    symlinkSync(linkTarget, path.join(projectRoot, ".zcode", "plugin-checkout"));
    mkdirSync(path.join(harnessRepoPath, ".zcode-plugin"), { recursive: true });
    writeJson(harnessRepoPath, ".zcode-plugin/plugin.json", { name: "morning-star-harness" });
    writeJson(pluginsRoot, "known_marketplaces.json", {
      marketplaces: [{ id: "mstar-local", source: { source: "github", repo: "btspoony/mstar-harness" } }],
    });
    writeJson(pluginsRoot, "marketplaces/mstar-local/marketplace.json", {
      name: "mstar-local",
      plugins: [{ name: "morning-star-harness", source: { source: "github", repo: "btspoony/mstar-harness" } }],
    });

    const errors = diagnoseZcodeHost("project", { pluginsRoot, projectRoot, harnessRepoPath }).errors;
    expect(errors.some((error) => error.includes("mstar init --target zcode") && !error.includes("--target cursor"))).toBe(true);
  });
});

describe("opencode-v2 plugin version detection and project command skill links", () => {
  test("detectOpencodePluginVersion reads @mstar-harness/opencode-v2 and ignores retired v1 package", () => {
    const packagesRoot = fixture();
    writeJson(
      packagesRoot,
      path.join("@mstar-harness", "opencode@latest", "node_modules", "@mstar-harness", "opencode", "package.json"),
      { version: "9.9.9" },
    );
    expect(detectOpencodePluginVersion(packagesRoot)).toBeNull();

    writeJson(
      packagesRoot,
      path.join("@mstar-harness", "opencode-v2@latest", "node_modules", "@mstar-harness", "opencode-v2", "package.json"),
      { version: "6.1.0" },
    );
    expect(detectOpencodePluginVersion(packagesRoot)).toBe("6.1.0");
    expect(formatPluginVersionDoctorNote("opencode", "6.2.0", "6.1.0")).toContain("@mstar-harness/opencode-v2");
    expect(formatPluginVersionDoctorNote("opencode", "6.2.0", null)).toContain("@mstar-harness/opencode-v2");
  });

  test("validateProjectCommandSkillLinks accepts valid symlinks and rejects regular files, wrong targets, dangling links, and managed legacy links", () => {
    const root = fixture();
    const projectRoot = path.join(root, "project");
    const harnessRepoPath = path.join(root, "harness");
    for (const name of PROJECT_COMMAND_NAMES) {
      const source = path.join(harnessRepoPath, "commands", `${name}.md`);
      writeText(harnessRepoPath, `commands/${name}.md`, `# ${name}`);
      const link = path.join(projectRoot, ".agents", "skills", name, "SKILL.md");
      mkdirSync(path.dirname(link), { recursive: true });
      symlinkSync(source, link);
    }
    const userLegacy = path.join(projectRoot, ".agents", "skills", LEGACY_PROJECT_COMMAND_NAMES[0], "SKILL.md");
    writeText(projectRoot, `.agents/skills/${LEGACY_PROJECT_COMMAND_NAMES[0]}/SKILL.md`, "user-owned file");
    expect(validateProjectCommandSkillLinks(projectRoot, harnessRepoPath, "codex")).toEqual([]);

    const firstName = PROJECT_COMMAND_NAMES[0];
    const firstLink = path.join(projectRoot, ".agents", "skills", firstName, "SKILL.md");
    rmSync(firstLink);
    writeText(projectRoot, `.agents/skills/${firstName}/SKILL.md`, "copied regular file");

    const secondName = PROJECT_COMMAND_NAMES[1];
    const secondLink = path.join(projectRoot, ".agents", "skills", secondName, "SKILL.md");
    rmSync(secondLink);
    symlinkSync(path.join(root, "missing-target.md"), secondLink);

    const managedLegacy = path.join(projectRoot, ".agents", "skills", LEGACY_PROJECT_COMMAND_NAMES[1], "SKILL.md");
    mkdirSync(path.dirname(managedLegacy), { recursive: true });
    symlinkSync(path.join(harnessRepoPath, "commands", `${LEGACY_PROJECT_COMMAND_NAMES[1]}.md`), managedLegacy);

    const errors = validateProjectCommandSkillLinks(projectRoot, harnessRepoPath, "codex");
    expect(errors.some((error) => error.includes("must be a symlink") && error.includes(firstLink))).toBe(true);
    expect(errors.some((error) => error.includes("Could not resolve project command skill symlink") && error.includes(secondLink))).toBe(true);
    expect(errors.some((error) => error.includes("Stale legacy command skill link") && error.includes(managedLegacy) && error.includes("--target codex"))).toBe(true);
    expect(errors.some((error) => error.includes(userLegacy))).toBe(false);
  });
});
describe("trusted root, author.declared ignore, and host capability", () => {
  test("trusted root path reads resolve without Git root discovery", () => {
    // why: localProbe is the caller's own checkout probe: it reads only the fixed
    // `.mstar` candidate inside the supplied boundary and never calls Git.
    const root = realpathSync(fixture());
    const nested = path.join(root, "nested");
    const harness = path.join(root, ".mstar");
    mkdirSync(nested, { recursive: true });
    mkdirSync(harness);
    expect(resolveHarnessDir(nested, { localProbe: true, workspaceRoot: root })).toBe(harness);
    expect(resolveWorkflowDir(nested, { localProbe: true, workspaceRoot: root })).toBe(path.join(harness, "workflows"));
  });

  test("author.declared ignore policy is retained during scaffold", async () => {
    const root = fixture();
    const ignore = "# authored policy\n/.mstar/**\n";
    writeText(root, ".gitignore", ignore);
    const definition = getLocalCommandDefinitions().find(({ id }) => id === "harness.init");
    expect(definition).toBeDefined();
    if (!definition) return;
    const context = {
      cwd: root, controlRoot: root,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    };
    const result = await definition.execute({ path: root }, context);
    expect(result.status).toBe("ok");
    expect(readFileSync(path.join(root, ".gitignore"), "utf8")).toBe(ignore);
  });

  test("host capability signals are explicit and resolve correctly", () => {
    expect(detectHost(["task_agent_batch"])).toBe("omp");
  });

  test("host commands accept Devin signals and plugin roots, rejecting unknown inputs", async () => {
    const root = fixture();
    const context = {
      cwd: root, controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => ({ url: "", close: async () => {} }),
        startView: async () => ({ url: "", port: 0, close: async () => {} }),
        openBrowser: async () => {},
      },
    };
    const detect = getLocalCommandDefinitions().find(({ id }) => id === "host.detect")!;
    const skillRoot = getLocalCommandDefinitions().find(({ id }) => id === "host.skill-root")!;
    for (const signals of ["run_subagent", "read_subagent", "message_user", "devin_*"]) {
      expect(await detect.execute({ signals }, context)).toMatchObject({ status: "ok", data: { host: "devin" } });
    }
    expect(await skillRoot.execute({ host: "devin", skill: "sample" }, context)).toMatchObject({
      status: "ok", data: { root: "./skills/sample" },
    });
    expect(await detect.execute({ signals: "qoder,Agent,subagent_type" }, context)).toMatchObject({
      status: "ok", data: { host: "qoder" },
    });
    expect(await skillRoot.execute({ host: "qoder", skill: "sample" }, context)).toMatchObject({
      status: "ok", data: { root: "./skills/sample" },
    });
    expect(await detect.execute({ signals: "stepcode,subagent,goal" }, context)).toMatchObject({
      status: "ok", data: { host: "stepcode" },
    });
    expect(await detect.execute({ signals: "cron_create,subagent,goal" }, context)).toMatchObject({
      status: "ok", data: { host: "stepcode" },
    });
    expect(await detect.execute({ signals: "subagent,goal" }, context)).toMatchObject({
      status: "ok", data: { host: "ambiguous" },
    });
    expect(await skillRoot.execute({ host: "stepcode", skill: "sample" }, context)).toMatchObject({
      status: "ok", data: { root: "./skills/sample" },
    });
    for (const signals of ["", "unknown"]) {
      expect(await detect.execute({ signals }, context)).toMatchObject({ status: "usage" });
    }
    expect(await skillRoot.execute({ host: "unknown", skill: "sample" }, context)).toMatchObject({ status: "usage" });
  });
});
