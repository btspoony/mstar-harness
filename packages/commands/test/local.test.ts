import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveHarnessDir, resolveWorkflowDir } from "@mstar-harness/engine/kernel";
import { getLocalCommandDefinitions, joinWithinRoot, resolveCliPath } from "../src/index.js";
import { linkedWorktreeOf } from "../src/families/local.js";
import { wrapCommandNavigation } from "../src/navigation-coverage.js";
import type { InvocationContext } from "../src/types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const previousProjectRoot = process.env.MSTAR_CLI_PROJECT_ROOT;
const fixtures: string[] = [];
// why: Every path.resolve case here probes from a start directory. The retired
// MSTAR_HARNESS_DIR is ignored by the engine, but clearing it keeps the
// fixture independent of a caller shell that still exports it.
let previousHarnessDir: string | undefined;

const localDefinitions = getLocalCommandDefinitions().map((definition) => wrapCommandNavigation(definition));
const navIds = localDefinitions
  .filter((definition) => ["harness", "doctor", "plugin", "host"].includes(definition.cli.path[0] ?? ""))
  .map((definition) => definition.id);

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

function fixture(prefix = "commands-local-"): string {
  const root = mkdtempSync(path.join(os.tmpdir(), prefix));
  fixtures.push(root);
  return root;
}

function writeText(root: string, relative: string, value: string): void {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, value);
}

function tempRepo(prefix = "mstar-local-"): string {
  const root = realpathSync(fixture(prefix));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["-C", root, "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { stdio: "ignore" });
  return root;
}

function context(cwd: string = process.cwd(), controlRoot: string | null = null): InvocationContext {
  return {
    cwd,
    controlRoot,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 0, signal: null, stdout: "", stderr: "" }; },
      async startDashboard() { throw new Error("unused"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}

async function executeLocalCommand(id: string, input: unknown, ctx: InvocationContext) {
  const definition = localDefinitions.find((entry) => entry.id === id);
  if (definition === undefined) throw new Error(`unknown local command ${id}`);
  return definition.execute(definition.input.parse(input), ctx);
}

function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function withIsolatedHome<T>(fn: (home: string) => Promise<T>): Promise<T> {
  const home = realpathSync(fixture("mstar-local-home-"));
  const savedHome = process.env.HOME;
  const savedEnvLang = process.env.MSTAR_PROCESS_LANG;
  process.env.HOME = home;
  delete process.env.MSTAR_PROCESS_LANG;
  return fn(home).finally(() => {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    if (savedEnvLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
    else process.env.MSTAR_PROCESS_LANG = savedEnvLang;
  });
}

describe("local (peer-owned) family navigation", () => {
  test("every outcome has an explicit wrapped peer-owned classification", () => {
    assertFamilyInventory(navIds);
    for (const id of navIds) assertWrapperOutcome(id);
  });

  test("host.detect ok carries peer-owned terminal navigation", async () => {
    const result = await executeLocalCommand("host.detect", { signals: "subagent" }, context());
    expect(result.status).toBe("ok");
    assertClassifiedEnvelope(result);
  });
});

describe("harness path resolution", () => {
  test("shared path helpers resolve relative paths and reject lexical root escapes", () => {
    const root = fixture();
    process.env.MSTAR_CLI_PROJECT_ROOT = root;
    expect(resolveCliPath("docs/spec.md")).toBe(path.join(root, "docs/spec.md"));
    expect(joinWithinRoot(root, "child", "file.json")).toBe(path.join(root, "child", "file.json"));
    expect(() => joinWithinRoot(root, "..", "outside")).toThrow(`path escapes ${root}`);
  });

  test("path resolve reports reviewDir, honoring a .mstarc review_dir override outside the harness", async () => {
    const root = realpathSync(fixture());
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    writeText(root, ".mstarc", "[config]\nreview_dir=process/reviews\n");
    mkdirSync(path.join(root, ".mstar"), { recursive: true });
    const result = await executeLocalCommand("harness.paths", { path: root }, context(root));
    expect(result).toMatchObject({
      status: "ok",
      data: {
        harnessDir: path.join(root, ".mstar"),
        specsDir: path.join(root, ".agents", "specs"),
        workflowDir: path.join(root, ".mstar", "workflows"),
        notesDir: path.join(root, ".mstar", "notes"),
        reviewDir: path.join(root, "process", "reviews"),
      },
    });
  });

  test("path resolve splits process state (control harness) from tracked results (caller checkout)", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const linked = path.join(root, "linked");
    mkdirSync(main, { recursive: true });
    gitIn(main, "init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    gitIn(main, "add", "README.md");
    gitIn(main, "commit", "--quiet", "-m", "fixture");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    writeText(main, ".mstarc", "[config]\nknowledge_dir=docs/knowledge\nspecs_dir=docs/specs\nadr_dir=docs/adr\n");
    gitIn(main, "add", ".mstarc");
    gitIn(main, "commit", "--quiet", "-m", "config");
    gitIn(main, "worktree", "add", "--quiet", "-b", "linked-fixture", linked);
    mkdirSync(path.join(linked, ".agents", "plugins"), { recursive: true });
    const controlHarness = path.join(main, ".mstar");
    const ctx = context(main);

    const fromLinked = await executeLocalCommand("harness.paths", { path: linked }, ctx);
    expect(fromLinked).toMatchObject({
      status: "ok",
      data: {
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
        local: { harnessDir: null },
      },
    });

    const fromMain = await executeLocalCommand("harness.paths", { path: main }, ctx);
    expect(fromMain.status).toBe("ok");
    if (fromMain.status !== "ok") return;
    const data = fromMain.data as Record<string, unknown>;
    expect(data).toMatchObject({
      harnessDir: controlHarness,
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
    gitIn(main, "init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    gitIn(main, "add", "README.md");
    gitIn(main, "commit", "--quiet", "-m", "fixture");
    gitIn(main, "remote", "add", "origin", "https://github.com/Acme/Repo.git");
    const emptyOrigin = path.join(root, "empty-origin.git");
    execFileSync("git", ["init", "--quiet", "--bare", emptyOrigin], { stdio: ["ignore", "pipe", "pipe"] });
    gitIn(main, "config", `url.${emptyOrigin}.insteadOf`, "https://github.com/Acme/Repo.git");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    writeText(main, ".mstarc", "[collaboration]\nmode=local\n");
    gitIn(main, "worktree", "add", "--quiet", "-b", "linked-fixture", linked);
    const ctx = context(main);
    const expected = {
      repoKey: "github.com/acme/repo",
      mode: "local",
      dbPath: path.join(os.homedir(), ".mstar", "repos", "github.com", "acme", "repo", "collaboration.db"),
    };

    expect(await executeLocalCommand("harness.paths", { path: main }, ctx)).toMatchObject({
      status: "ok",
      data: { harnessDir: path.join(main, ".mstar"), collaboration: expected },
    });
    expect(await executeLocalCommand("harness.paths", { path: linked }, ctx)).toMatchObject({
      status: "ok",
      data: { linkedWorktree: true, harnessDir: path.join(main, ".mstar"), collaboration: expected },
    });
    writeText(main, ".mstarc", "[config]\nreview_dir=process/reviews\n");
    expect(await executeLocalCommand("harness.paths", { path: main }, ctx)).toMatchObject({
      status: "ok",
      data: { collaboration: expected },
    });
  });

  test("path resolve treats a nested worktree as a linked checkout", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const nested = path.join(main, ".worktrees", "feat");
    mkdirSync(main, { recursive: true });
    gitIn(main, "init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    writeText(main, ".gitignore", ".mstar/\n");
    gitIn(main, "add", "README.md", ".gitignore");
    gitIn(main, "commit", "--quiet", "-m", "fixture");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    gitIn(main, "worktree", "add", "--quiet", "-b", "nested-fixture", nested);
    expect(await executeLocalCommand("harness.paths", { path: nested }, context(main))).toMatchObject({
      status: "ok",
      data: {
        harnessDir: path.join(main, ".mstar"),
        controlRoot: main,
        controlHarnessDir: path.join(main, ".mstar"),
        linkedWorktree: true,
        specsDir: path.join(nested, ".agents", "specs"),
        local: { harnessDir: null },
      },
    });
  });

  test("path resolve keeps a gitignored declaration on the main checkout", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const linked = path.join(root, "linked");
    mkdirSync(main, { recursive: true });
    gitIn(main, "init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    writeText(main, ".gitignore", ".mstar/\n");
    writeText(main, ".mstarc", "[config]\nknowledge_dir=.mstar/knowledge\n");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    gitIn(main, "add", "README.md", ".gitignore", ".mstarc");
    gitIn(main, "commit", "--quiet", "-m", "fixture");
    gitIn(main, "worktree", "add", "--quiet", "-b", "linked-fixture", linked);
    expect(await executeLocalCommand("harness.paths", { path: linked }, context(main))).toMatchObject({
      status: "ok",
      data: { knowledgeDir: path.join(main, ".mstar", "knowledge") },
    });
  });

  test("path resolve relocates an undeclared tracked result dir to the caller checkout", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const linked = path.join(root, "linked");
    mkdirSync(main, { recursive: true });
    gitIn(main, "init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    writeText(main, "docs/specs/README.md", "specs\n");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    gitIn(main, "add", "README.md", "docs/specs/README.md");
    gitIn(main, "commit", "--quiet", "-m", "fixture");
    gitIn(main, "worktree", "add", "--quiet", "-b", "linked-fixture", linked);
    expect(await executeLocalCommand("harness.paths", { path: linked }, context(main))).toMatchObject({
      status: "ok",
      data: { specsDir: path.join(realpathSync(linked), "docs", "specs") },
    });
  });

  test("path resolve keeps a plain subdirectory of the main checkout unlinked", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const nested = path.join(main, "docs");
    mkdirSync(nested, { recursive: true });
    gitIn(main, "init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    gitIn(main, "add", "README.md");
    gitIn(main, "commit", "--quiet", "-m", "fixture");
    mkdirSync(path.join(main, ".mstar"), { recursive: true });
    const result = await executeLocalCommand("harness.paths", { path: nested }, context(main));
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
    expect((result.data as Record<string, unknown>).local).toBeUndefined();
  });

  test("path resolve refuses a linked checkout whose main harness is absent", async () => {
    const root = realpathSync(fixture());
    const main = path.join(root, "main");
    const linked = path.join(root, "linked");
    mkdirSync(main, { recursive: true });
    gitIn(main, "init", "--quiet");
    writeText(main, "README.md", "fixture\n");
    gitIn(main, "add", "README.md");
    gitIn(main, "commit", "--quiet", "-m", "fixture");
    gitIn(main, "worktree", "add", "--quiet", "-b", "linked-no-harness", linked);
    expect(await executeLocalCommand("harness.paths", { path: linked }, context(main))).toMatchObject({
      status: "refused",
      code: "path.harness-not-found",
      message: expect.stringContaining("linked checkout"),
      details: { controlRoot: main, controlHarnessDir: null, linkedWorktree: true },
    });
  });

  test("path resolve refuses a linked checkout whose main worktree cannot be read", async () => {
    const orphan = path.join(realpathSync(fixture()), "orphan");
    mkdirSync(orphan, { recursive: true });
    writeText(orphan, ".git", "gitdir: /nonexistent/mstar-fixture.git\n");
    const result = await executeLocalCommand("harness.paths", { path: orphan }, context(orphan));
    expect(result).toMatchObject({
      status: "refused",
      code: "coordination.not-in-git",
      message: expect.stringContaining("cannot read its control root"),
      details: { controlRoot: null, controlHarnessDir: null, linkedWorktree: false },
    });
    expect((result.details as Record<string, unknown>).controlUnavailable).toEqual(expect.any(String));
  });

  test("path resolve names the refusal when the checkout cannot be traversed", async () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const blocked = path.join(realpathSync(fixture()), "blocked");
    const inner = path.join(blocked, "inner");
    mkdirSync(inner, { recursive: true });
    chmodSync(blocked, 0o000);
    try {
      const result = await executeLocalCommand("harness.paths", { path: inner }, context(inner));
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
    expect(linkedWorktreeOf("/main", "/main")).toBe(false);
    expect(linkedWorktreeOf("/main", "/main/.worktrees/feat")).toBe(true);
    expect(linkedWorktreeOf("/main", null)).toBe(true);
    expect(linkedWorktreeOf(null, "/elsewhere")).toBe(false);
  });

  test("path resolve still refuses outside git with no harness", async () => {
    const root = fixture();
    expect(await executeLocalCommand("harness.paths", { path: root }, context(root))).toMatchObject({
      status: "refused",
      code: "path.harness-not-found",
    });
  });

  test("trusted root path reads resolve without Git root discovery", () => {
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
    const result = await executeLocalCommand("harness.init", { path: root }, context(root, root));
    expect(result.status).toBe("ok");
    expect(readFileSync(path.join(root, ".gitignore"), "utf8")).toBe(ignore);
  });
});

describe("host command wrappers", () => {
  const detectCases: Array<[string, string | null]> = [
    ["claude", "claude"],
    ["run_subagent", "devin"],
    ["read_subagent", "devin"],
    ["message_user", "devin"],
    ["devin_*", "devin"],
    ["qoder,Agent,subagent_type", "qoder"],
    ["stepcode,subagent,goal", "stepcode"],
    ["cron_create,subagent,goal", "stepcode"],
    ["subagent,goal", "ambiguous"],
    ["", null],
    ["unknown", null],
  ];

  test.each(detectCases)("host.detect(%j) -> %j", async (signals, host) => {
    const def = localDefinitions.find((entry) => entry.id === "host.detect")!;
    const result = signals === ""
      ? await def.execute({ signals }, context(fixture()))
      : await executeLocalCommand("host.detect", { signals }, context(fixture()));
    if (host === null) expect(result).toMatchObject({ status: "usage" });
    else expect(result).toMatchObject({ status: "ok", data: { host } });
  });

  const skillRootCases: Array<[string, string | null]> = [
    ["claude", "${CLAUDE_SKILL_DIR}/../drt"],
    ["devin", "./skills/sample"],
    ["qoder", "./skills/sample"],
    ["stepcode", "./skills/sample"],
    ["unknown", null],
  ];

  test.each(skillRootCases)("host.skill-root(%j) -> %j", async (host, root) => {
    const skill = host === "claude" ? "drt" : "sample";
    const result = await executeLocalCommand("host.skill-root", { host, skill }, context(fixture()));
    if (root === null) expect(result).toMatchObject({ status: "usage" });
    else expect(result).toMatchObject({ status: "ok", data: { root } });
  });
});

describe("harness notes paths", () => {
  test("harness.init creates the notes directory, reports notesDir, and creates no project directory", async () => {
    const root = tempRepo("mstar-local-init-");
    const result = await executeLocalCommand("harness.init", { path: root }, context(root));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const data = result.data as Record<string, unknown>;
    expect(data.notesDir).toBe(path.join(root, ".mstar", "notes"));
    expect(data).not.toHaveProperty("projectDir");
    expect(existsSync(path.join(root, ".mstar", "notes"))).toBe(true);
    expect(existsSync(path.join(root, ".mstar", "projects"))).toBe(false);
  });

  test("harness.paths reports notesDir without projectDir and resolves notes_dir from .mstarc", async () => {
    const root = tempRepo("mstar-local-paths-");
    mkdirSync(path.join(root, ".mstar"), { recursive: true });
    const plain = await executeLocalCommand("harness.paths", { path: root }, context(root));
    expect(plain.status).toBe("ok");
    if (plain.status !== "ok") return;
    const data = plain.data as Record<string, unknown>;
    expect(data.notesDir).toBe(path.join(root, ".mstar", "notes"));
    expect(data).not.toHaveProperty("projectDir");

    writeFileSync(path.join(root, ".mstarc"), "[config]\nnotes_dir=local/notes\n");
    const declared = await executeLocalCommand("harness.paths", { path: root }, context(root));
    expect(declared.status).toBe("ok");
    if (declared.status !== "ok") return;
    expect((declared.data as Record<string, unknown>).notesDir).toBe(path.join(root, "local", "notes"));
  });

  test("harness.paths --check accepts ignored notes and refuses unignored notes with .gitignore/notes_dir recovery", async () => {
    const root = tempRepo("mstar-local-check-");
    mkdirSync(path.join(root, ".mstar"), { recursive: true });
    writeFileSync(path.join(root, ".gitignore"), ".mstar/\n");
    const ignored = await executeLocalCommand("harness.paths", { check: true }, context(root));
    expect(ignored.status).toBe("ok");
    if (ignored.status !== "ok") return;
    const ignoredData = ignored.data as Record<string, unknown>;
    expect(ignoredData.ok).toBe(true);
    expect(ignoredData.notesDir).toBe(path.join(root, ".mstar", "notes"));
    const checked = ignoredData.checked as Array<{ path: string }>;
    expect(checked.some((target) => target.path === path.join(root, ".mstar", "notes"))).toBe(true);

    writeFileSync(path.join(root, ".mstarc"), "[config]\nnotes_dir=custom-notes\n");
    const unignored = await executeLocalCommand("harness.paths", { check: true }, context(root));
    expect(unignored).toMatchObject({ status: "refused", code: "path.notes-not-ignored" });
    if (unignored.status !== "ok" && unignored.status !== "usage") {
      const recovery = typeof unignored.details?.recovery === "string" ? unignored.details.recovery : "";
      expect(recovery).toContain(".gitignore");
      expect(recovery).toContain("notes_dir");
    }

    writeFileSync(path.join(root, ".gitignore"), ".mstar/\ncustom-notes/\n");
    const fixed = await executeLocalCommand("harness.paths", { check: true }, context(root));
    expect(fixed.status).toBe("ok");
    if (fixed.status !== "ok") return;
    expect((fixed.data as Record<string, unknown>).ok).toBe(true);
  });

  test("a leftover .mstarc project_dir refuses harness.layout-key-retired", async () => {
    const root = tempRepo("mstar-local-retired-key-");
    mkdirSync(path.join(root, ".mstar"), { recursive: true });
    writeFileSync(path.join(root, ".mstarc"), "[config]\nproject_dir=legacy/projects\n");
    const result = await executeLocalCommand("harness.paths", { path: root }, context(root));
    expect(result.status).not.toBe("ok");
    expect(result).toMatchObject({ code: "harness.layout-key-retired" });
    if (result.status !== "ok" && result.status !== "usage") {
      expect(result.message).toContain("notes_dir");
      expect(result.recovery ?? result.message).toContain("docs/migration-6.0.md");
      expect(result.recovery ?? result.message).not.toContain("6.0.0-rc.");
    }
  });
});

describe("shared doctor auto-detect and retired-agent checks", () => {
  test("bare doctor without target refuses doctor.target-undetected when no project marker exists", async () => {
    const root = tempRepo("mstar-local-doctor-none-");
    const result = await executeLocalCommand("doctor", { scope: "project" }, context(root));
    expect(result).toMatchObject({ status: "refused", code: "doctor.target-undetected", exitCode: 1 });
    if (result.status !== "ok" && result.status !== "usage") {
      expect(result.details?.detectedTargets).toEqual([]);
      expect(String(result.details?.recovery ?? "")).toContain("mstar doctor --target");
    }
  });

  test("bare doctor auto-detects project targets and flags retired codex and agy shells without a CLI wrapper", async () => {
    const root = tempRepo("mstar-local-doctor-retired-");
    const savedPath = process.env.PATH;
    try {
      process.env.PATH = "";
      writeText(root, ".codex/agents/qa-engineer.toml", 'name = "qa-engineer"\ncustom = true\n');
      writeText(root, ".agents/agents/qc-specialist-3.md", "---\nname: qc-specialist-3\n---\n\ncustom\n");
      const multi = await executeLocalCommand("doctor", {}, context(root));
      expect(multi).toMatchObject({ status: "refused", code: "doctor.unhealthy", exitCode: 1 });
      if (multi.status !== "ok" && multi.status !== "usage") {
        const results = multi.details?.results as Array<{
          target: string;
          scope: string;
          exitCode: number;
          result: { details?: { retiredAgents?: string[] } };
        }>;
        expect(results.map((entry) => [entry.target, entry.scope, entry.exitCode])).toEqual([
          ["codex", "project", 1],
          ["agy", "project", 1],
        ]);
        expect((results.find((entry) => entry.target === "codex")?.result.details?.retiredAgents ?? []).join("\n")).toContain("qa-engineer.toml");
        expect((results.find((entry) => entry.target === "agy")?.result.details?.retiredAgents ?? []).join("\n")).toContain("qc-specialist-3.md");
      }

      rmSync(path.join(root, ".agents"), { recursive: true, force: true });
      const single = await executeLocalCommand("doctor", {}, context(root));
      expect(single).toMatchObject({ status: "refused", code: "doctor.unhealthy", exitCode: 1 });
      if (single.status !== "ok" && single.status !== "usage") {
        expect(single.details?.target).toBe("codex");
        expect(single.details?.scope).toBe("project");
        expect((single.details?.retiredAgents as string[]).join("\n")).toContain("qa-engineer.toml");
      }
    } finally {
      process.env.PATH = savedPath;
    }
  });
});

describe("harness language preferences and config command", () => {
  test("harness.paths includes resolved language preferences", async () => {
    const root = tempRepo("mstar-local-lang-paths-");
    await withIsolatedHome(async (home) => {
      mkdirSync(path.join(root, ".mstar"), { recursive: true });
      writeFileSync(path.join(root, ".mstarc"), "[language]\ntracked=zh\nprocess=en\n", "utf8");
      writeText(home, ".mstar/config.ini", "[language]\nprocess=zh\n");

      const result = await executeLocalCommand("harness.paths", { path: root }, context(root));
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect((result.data as { language?: Record<string, unknown> }).language).toMatchObject({
        tracked: "zh",
        process: "zh",
        sources: { tracked: "mstarc", process: "global-config" },
      });
    });
  });

  test("harness.config reads effective preferences and writes project/global config.ini without touching .mstarc", async () => {
    const root = tempRepo("mstar-local-lang-config-");
    await withIsolatedHome(async (home) => {
      const harnessDir = path.join(root, ".mstar");
      const mstarcPath = path.join(root, ".mstarc");
      const originalMstarc = "[language]\ntracked=en\nprocess=auto\n";
      mkdirSync(harnessDir, { recursive: true });
      writeFileSync(mstarcPath, originalMstarc, "utf8");

      const initialRead = await executeLocalCommand("harness.config", {}, context(root));
      expect(initialRead.status).toBe("ok");
      if (initialRead.status !== "ok") return;
      expect(initialRead.data).toMatchObject({
        scope: "project",
        updated: false,
        targetFile: path.join(harnessDir, "config.ini"),
        language: { tracked: "en", process: "auto", sources: { tracked: "mstarc", process: "mstarc" } },
      });

      const globalWrite = await executeLocalCommand("harness.config", { scope: "global", processLang: "en" }, context(root));
      expect(globalWrite.status).toBe("ok");
      if (globalWrite.status !== "ok") return;
      const globalConfigPath = path.join(home, ".mstar", "config.ini");
      expect(globalWrite.data).toMatchObject({
        scope: "global",
        updated: true,
        targetFile: globalConfigPath,
        language: { process: "en", sources: { process: "global-config" } },
      });
      expect(readFileSync(globalConfigPath, "utf8")).toBe("[language]\nprocess=en\n");

      const projectWrite = await executeLocalCommand("harness.config", { scope: "project", processLang: "zh" }, context(root));
      expect(projectWrite.status).toBe("ok");
      if (projectWrite.status !== "ok") return;
      const projectConfigPath = path.join(harnessDir, "config.ini");
      expect(projectWrite.data).toMatchObject({
        scope: "project",
        updated: true,
        targetFile: projectConfigPath,
        language: { process: "zh", sources: { process: "project-config" } },
      });
      expect(readFileSync(projectConfigPath, "utf8")).toBe("[language]\nprocess=zh\n");
      expect(readFileSync(mstarcPath, "utf8")).toBe(originalMstarc);

      const invalid = await executeLocalCommand("harness.config", { scope: "project", processLang: "fr" }, context(root));
      expect(invalid).toMatchObject({ status: "refused", code: "language.invalid-value", exitCode: 1 });
      if (invalid.status !== "ok" && invalid.status !== "usage") {
        expect(invalid.recovery ?? invalid.message).toContain("auto, zh, en");
      }
      expect(readFileSync(mstarcPath, "utf8")).toBe(originalMstarc);
    });
  });

  test("harness.config refuses project writes when no harness dir exists", async () => {
    const root = tempRepo("mstar-local-lang-noharness-");
    await withIsolatedHome(async () => {
      expect(await executeLocalCommand("harness.config", { scope: "project", processLang: "zh" }, context(root)))
        .toMatchObject({ status: "refused", code: "path.harness-not-found", exitCode: 1 });
    });
  });

  test("harness.config refuses explicit nonexistent --harness directory without creating it", async () => {
    const root = tempRepo("mstar-local-lang-missing-harness-");
    await withIsolatedHome(async () => {
      const missingHarness = path.join(root, "does-not-exist");
      const refused = await executeLocalCommand("harness.config", { scope: "project", harness: missingHarness, processLang: "zh" }, context(root));
      expect(refused).toMatchObject({ status: "refused", code: "path.harness-not-found", exitCode: 1 });
      expect(existsSync(missingHarness)).toBe(false);
      if (refused.status !== "ok" && refused.status !== "usage") {
        expect(String(refused.details?.recovery ?? "")).toContain("mstar harness paths");
      }
    });
  });

  test("harness.config validates non-target layers before writing and still repairs a corrupted target file", async () => {
    const root = tempRepo("mstar-local-lang-prewrite-");
    await withIsolatedHome(async (home) => {
      const harnessDir = path.join(root, ".mstar");
      const projectConfigPath = path.join(harnessDir, "config.ini");
      const globalConfigPath = path.join(home, ".mstar", "config.ini");
      mkdirSync(harnessDir, { recursive: true });
      mkdirSync(path.join(home, ".mstar"), { recursive: true });
      writeFileSync(projectConfigPath, "[language]\nprocess=en\n", "utf8");
      writeFileSync(globalConfigPath, "[language]\nprocess=broken\n", "utf8");

      expect(await executeLocalCommand("harness.config", { scope: "project", processLang: "zh" }, context(root)))
        .toMatchObject({ status: "refused", code: "language.invalid-value", exitCode: 1 });
      expect(readFileSync(projectConfigPath, "utf8")).toBe("[language]\nprocess=en\n");

      writeFileSync(globalConfigPath, "[language]\nprocess=en\n", "utf8");
      process.env.MSTAR_PROCESS_LANG = "fr";
      expect(await executeLocalCommand("harness.config", { scope: "project", processLang: "zh" }, context(root)))
        .toMatchObject({ status: "refused", code: "language.invalid-value", exitCode: 1 });
      expect(readFileSync(projectConfigPath, "utf8")).toBe("[language]\nprocess=en\n");
      delete process.env.MSTAR_PROCESS_LANG;

      writeFileSync(projectConfigPath, "[language]\nprocess=corrupted\n", "utf8");
      expect((await executeLocalCommand("harness.config", { scope: "project", processLang: "zh" }, context(root))).status).toBe("ok");
      expect(readFileSync(projectConfigPath, "utf8")).toBe("[language]\nprocess=zh\n");
    });
  });

  test("harness.config refuses an undeclared launch directory for project writes", async () => {
    const root = tempRepo("mstar-local-lang-launch-");
    await withIsolatedHome(async () => {
      mkdirSync(path.join(root, ".mstar"), { recursive: true });
      expect(await executeLocalCommand(
        "harness.config",
        { scope: "project", processLang: "zh" },
        { ...context(root), launchDirectory: true },
      )).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    });
  });

  test("harness.config refuses symlinked config.ini with scope-specific recovery and targetFile details", async () => {
    const root = tempRepo("mstar-local-lang-symlink-");
    await withIsolatedHome(async (home) => {
      const harnessDir = path.join(root, ".mstar");
      const globalDir = path.join(home, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      mkdirSync(globalDir, { recursive: true });
      const realTarget = path.join(root, "real-config.ini");
      writeFileSync(realTarget, "[language]\nprocess=en\n", "utf8");

      const projectConfigPath = path.join(harnessDir, "config.ini");
      symlinkSync(realTarget, projectConfigPath);
      const projectRefused = await executeLocalCommand("harness.config", { scope: "project", processLang: "zh" }, context(root));
      expect(projectRefused).toMatchObject({ status: "refused", code: "language.symlink-refused", exitCode: 1 });
      if (projectRefused.status !== "ok" && projectRefused.status !== "usage") {
        expect(String(projectRefused.details?.recovery ?? "")).toContain("--scope project");
        expect(projectRefused.details).toMatchObject({ scope: "project", targetFile: projectConfigPath });
      }
      rmSync(projectConfigPath);

      const globalConfigPath = path.join(globalDir, "config.ini");
      symlinkSync(realTarget, globalConfigPath);
      const globalRefused = await executeLocalCommand("harness.config", { scope: "global", processLang: "zh" }, context(root));
      expect(globalRefused).toMatchObject({ status: "refused", code: "language.symlink-refused", exitCode: 1 });
      if (globalRefused.status !== "ok" && globalRefused.status !== "usage") {
        expect(String(globalRefused.details?.recovery ?? "")).toContain("--scope global");
        expect(globalRefused.details).toMatchObject({ scope: "global", targetFile: globalConfigPath });
      }
      expect(readFileSync(realTarget, "utf8")).toBe("[language]\nprocess=en\n");
    });
  });

  test("linked worktree resolves process language from main checkout .mstarc and tracked from linked checkout", async () => {
    const mainRoot = tempRepo("mstar-local-lang-wt-main-");
    const linkedParent = realpathSync(fixture("mstar-local-lang-wt-parent-"));
    const linkedRoot = path.join(linkedParent, "linked");
    try {
      await withIsolatedHome(async () => {
        mkdirSync(path.join(mainRoot, ".mstar"), { recursive: true });
        writeFileSync(path.join(mainRoot, ".mstarc"), "[language]\nprocess=zh\ntracked=en\n", "utf8");
        execFileSync("git", ["-C", mainRoot, "worktree", "add", "-q", "-b", "feat/linked-lang", linkedRoot], { stdio: "ignore" });
        writeFileSync(path.join(linkedRoot, ".mstarc"), "[language]\nprocess=en\ntracked=zh\n", "utf8");

        const pathsResult = await executeLocalCommand("harness.paths", {}, context(linkedRoot));
        expect(pathsResult.status).toBe("ok");
        if (pathsResult.status === "ok") {
          expect((pathsResult.data as { language?: Record<string, unknown> }).language).toMatchObject({
            process: "zh",
            tracked: "zh",
            sources: { process: "mstarc", tracked: "mstarc" },
          });
        }

        const configResult = await executeLocalCommand("harness.config", {}, context(linkedRoot));
        expect(configResult.status).toBe("ok");
        if (configResult.status === "ok") {
          expect((configResult.data as { language?: Record<string, unknown> }).language).toMatchObject({
            process: "zh",
            tracked: "zh",
            sources: { process: "mstarc", tracked: "mstarc" },
          });
        }
      });
    } finally {
      try {
        execFileSync("git", ["-C", mainRoot, "worktree", "remove", "--force", linkedRoot], { stdio: "ignore" });
      } catch {}
    }
  });
});
