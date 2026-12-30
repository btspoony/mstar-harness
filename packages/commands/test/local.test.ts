import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveHarnessDir, resolveRunsDir } from "@mstar-harness/engine/kernel";
import { getLocalCommandDefinitions, joinWithinRoot, resolveCliPath } from "../src/index.js";
import { linkedWorktreeOf } from "../src/families/local.js";
import { wrapCommandNavigation } from "../src/navigation-coverage.js";
import type { InvocationContext } from "../src/types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const previousProjectRoot = process.env.MSTAR_CLI_PROJECT_ROOT;
const fixtures: string[] = [];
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

function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, "-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function tempRepo(prefix = "mstar-local-"): string {
  const root = realpathSync(fixture(prefix));
  gitIn(root, "init", "-q", "-b", "main");
  gitIn(root, "commit", "-q", "--allow-empty", "-m", "init");
  return root;
}

function makeMainAndLinkedRepo(opts: {
  branch?: string;
  nested?: boolean;
  harness?: boolean;
  files?: Record<string, string>;
  tracked?: boolean;
} = {}) {
  const root = realpathSync(fixture());
  const main = path.join(root, "main");
  const linked = opts.nested ? path.join(main, ".worktrees", "feat") : path.join(root, "linked");
  mkdirSync(main, { recursive: true });
  gitIn(main, "init", "--quiet");
  writeText(main, "README.md", "fixture\n");
  for (const [rel, content] of Object.entries(opts.files ?? {})) writeText(main, rel, content);
  if (opts.harness !== false) mkdirSync(path.join(main, ".mstar"), { recursive: true });
  gitIn(main, "add", ...(opts.tracked === false ? ["README.md"] : ["-A"]));
  gitIn(main, "commit", "--quiet", "-m", "fixture");
  gitIn(main, "worktree", "add", "--quiet", "-b", opts.branch ?? "linked-fixture", linked);
  return { root, main, linked: realpathSync(linked), controlHarness: path.join(main, ".mstar"), ctx: context(main) };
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
  test("every outcome has an explicit wrapped peer-owned classification and host.detect ok is classified", async () => {
    assertFamilyInventory(navIds);
    for (const id of navIds) assertWrapperOutcome(id);
    const result = await executeLocalCommand("host.detect", { signals: "subagent" }, context());
    expect(result.status).toBe("ok");
    assertClassifiedEnvelope(result);
  });
});

describe("harness path resolution", () => {
  test("shared path helpers, trusted local probes, linkedWorktreeOf, and ignore policy retention", async () => {
    const root = realpathSync(fixture());
    process.env.MSTAR_CLI_PROJECT_ROOT = root;
    expect(resolveCliPath("docs/spec.md")).toBe(path.join(root, "docs/spec.md"));
    expect(joinWithinRoot(root, "child", "file.json")).toBe(path.join(root, "child", "file.json"));
    expect(() => joinWithinRoot(root, "..", "outside")).toThrow(`path escapes ${root}`);

    expect(linkedWorktreeOf("/main", "/main")).toBe(false);
    expect(linkedWorktreeOf("/main", "/main/.worktrees/feat")).toBe(true);
    expect(linkedWorktreeOf("/main", null)).toBe(true);
    expect(linkedWorktreeOf(null, "/elsewhere")).toBe(false);

    const nested = path.join(root, "nested");
    const harness = path.join(root, ".mstar");
    mkdirSync(nested, { recursive: true });
    mkdirSync(harness);
    expect(resolveHarnessDir(nested, { localProbe: true, workspaceRoot: root })).toBe(harness);
    expect(resolveRunsDir(nested, { localProbe: true, workspaceRoot: root })).toBe(path.join(harness, "runs"));

    const ignoreRoot = fixture();
    const ignore = "# authored policy\n/.mstar/**\n";
    writeText(ignoreRoot, ".gitignore", ignore);
    expect((await executeLocalCommand("harness.init", { path: ignoreRoot }, context(ignoreRoot, ignoreRoot))).status).toBe("ok");
    expect(readFileSync(path.join(ignoreRoot, ".gitignore"), "utf8")).toBe(ignore);
  });

  test("path resolve honors review_dir override and splits control harness from linked checkout", async () => {
    const plain = realpathSync(fixture());
    gitIn(plain, "init", "-q", "-b", "main");
    writeText(plain, ".mstarc", "[config]\nreview_dir=process/reviews\n");
    mkdirSync(path.join(plain, ".mstar"), { recursive: true });
    expect(await executeLocalCommand("harness.paths", { path: plain }, context(plain))).toMatchObject({
      status: "ok",
      data: {
        harnessDir: path.join(plain, ".mstar"), specsDir: path.join(plain, ".agents", "specs"),
        runsDir: path.join(plain, ".mstar", "runs"), notesDir: path.join(plain, ".mstar", "notes"),
        reviewDir: path.join(plain, "process", "reviews"),
      },
    });

    const { main, linked, controlHarness, ctx } = makeMainAndLinkedRepo({
      files: { ".mstarc": "[config]\nknowledge_dir=docs/knowledge\nspecs_dir=docs/specs\nadr_dir=docs/adr\n" },
    });
    mkdirSync(path.join(linked, ".agents", "plugins"), { recursive: true });
    expect(await executeLocalCommand("harness.paths", { path: linked }, ctx)).toMatchObject({
      status: "ok",
      data: {
        harnessDir: controlHarness, controlRoot: main, controlHarnessDir: controlHarness, linkedWorktree: true,
        specsDir: path.join(linked, "docs", "specs"), knowledgeDir: path.join(linked, "docs", "knowledge"), adrDir: path.join(linked, "docs", "adr"),
        runsDir: path.join(controlHarness, "runs"), notesDir: path.join(controlHarness, "notes"), reviewDir: path.join(controlHarness, "reviews"),
        local: { harnessDir: null },
      },
    });

    const fromMain = await executeLocalCommand("harness.paths", { path: main }, ctx);
    expect(fromMain.status).toBe("ok");
    if (fromMain.status !== "ok") return;
    const data = fromMain.data as Record<string, unknown>;
    expect(data).toMatchObject({
      harnessDir: controlHarness, controlRoot: main, controlHarnessDir: controlHarness, linkedWorktree: false,
      specsDir: path.join(main, "docs", "specs"), knowledgeDir: path.join(main, "docs", "knowledge"), adrDir: path.join(main, "docs", "adr"),
      runsDir: path.join(controlHarness, "runs"), notesDir: path.join(controlHarness, "notes"), reviewDir: path.join(controlHarness, "reviews"),
    });
    expect(data.local).toBeUndefined();

    const sub = path.join(main, "docs");
    mkdirSync(sub, { recursive: true });
    const fromSub = await executeLocalCommand("harness.paths", { path: sub }, ctx);
    expect(fromSub).toMatchObject({ status: "ok", data: { harnessDir: controlHarness, controlRoot: main, controlHarnessDir: controlHarness, linkedWorktree: false } });
    if (fromSub.status === "ok") expect((fromSub.data as Record<string, unknown>).local).toBeUndefined();
  }, { timeout: 30_000 });

  test("path resolve discloses collaboration selection for main and linked checkouts", async () => {
    const { root, main, linked, controlHarness, ctx } = makeMainAndLinkedRepo({ files: { ".mstarc": "[collaboration]\nmode=local\n" }, tracked: false });
    gitIn(main, "remote", "add", "origin", "https://github.com/Acme/Repo.git");
    const emptyOrigin = path.join(root, "empty-origin.git");
    execFileSync("git", ["init", "--quiet", "--bare", emptyOrigin], { stdio: ["ignore", "pipe", "pipe"] });
    gitIn(main, "config", `url.${emptyOrigin}.insteadOf`, "https://github.com/Acme/Repo.git");
    const expected = {
      repoKey: "github.com/acme/repo", mode: "local",
      dbPath: path.join(os.homedir(), ".mstar", "repos", "github.com", "acme", "repo", "collaboration.db"),
    };
    expect(await executeLocalCommand("harness.paths", { path: main }, ctx)).toMatchObject({ status: "ok", data: { harnessDir: controlHarness, collaboration: expected } });
    expect(await executeLocalCommand("harness.paths", { path: linked }, ctx)).toMatchObject({ status: "ok", data: { linkedWorktree: true, harnessDir: controlHarness, collaboration: expected } });
    writeText(main, ".mstarc", "[config]\nreview_dir=process/reviews\n");
    expect(await executeLocalCommand("harness.paths", { path: main }, ctx)).toMatchObject({ status: "ok", data: { collaboration: expected } });
  }, { timeout: 30_000 });

  test("path resolve handles nested worktree, gitignored declaration, and undeclared tracked dir relocation", async () => {
    const nested = makeMainAndLinkedRepo({ nested: true, branch: "nested-fixture", files: { ".gitignore": ".mstar/\n" } });
    expect(await executeLocalCommand("harness.paths", { path: nested.linked }, nested.ctx)).toMatchObject({
      status: "ok",
      data: {
        harnessDir: nested.controlHarness, controlRoot: nested.main, controlHarnessDir: nested.controlHarness,
        linkedWorktree: true, specsDir: path.join(nested.linked, ".agents", "specs"), local: { harnessDir: null },
      },
    });

    const ignored = makeMainAndLinkedRepo({ files: { ".gitignore": ".mstar/\n", ".mstarc": "[config]\nknowledge_dir=.mstar/knowledge\n" } });
    expect(await executeLocalCommand("harness.paths", { path: ignored.linked }, ignored.ctx)).toMatchObject({
      status: "ok", data: { knowledgeDir: path.join(ignored.main, ".mstar", "knowledge") },
    });

    const tracked = makeMainAndLinkedRepo({ files: { "docs/specs/README.md": "specs\n" } });
    expect(await executeLocalCommand("harness.paths", { path: tracked.linked }, tracked.ctx)).toMatchObject({
      status: "ok", data: { specsDir: path.join(tracked.linked, "docs", "specs") },
    });
  }, { timeout: 30_000 });

  test("path resolve refuses missing harness, unreadable main worktree, untraversable root, and non-git dir", async () => {
    const noHarness = makeMainAndLinkedRepo({ branch: "linked-no-harness", harness: false });
    expect(await executeLocalCommand("harness.paths", { path: noHarness.linked }, noHarness.ctx)).toMatchObject({
      status: "refused", code: "path.harness-not-found", message: expect.stringContaining("linked checkout"),
      details: { controlRoot: noHarness.main, controlHarnessDir: null, linkedWorktree: true },
    });

    const orphan = path.join(realpathSync(fixture()), "orphan");
    mkdirSync(orphan, { recursive: true });
    writeText(orphan, ".git", "gitdir: /nonexistent/mstar-fixture.git\n");
    const orphanRefused = await executeLocalCommand("harness.paths", { path: orphan }, context(orphan));
    expect(orphanRefused).toMatchObject({
      status: "refused", code: "coordination.not-in-git", message: expect.stringContaining("cannot read its control root"),
      details: { controlRoot: null, controlHarnessDir: null, linkedWorktree: false },
    });
    expect((orphanRefused.details as Record<string, unknown>).controlUnavailable).toEqual(expect.any(String));

    const plain = fixture();
    expect(await executeLocalCommand("harness.paths", { path: plain }, context(plain))).toMatchObject({ status: "refused", code: "path.harness-not-found" });

    if (typeof process.getuid !== "function" || process.getuid() !== 0) {
      const blocked = path.join(realpathSync(fixture()), "blocked");
      const inner = path.join(blocked, "inner");
      mkdirSync(inner, { recursive: true });
      chmodSync(blocked, 0o000);
      try {
        const res = await executeLocalCommand("harness.paths", { path: inner }, context(inner));
        expect(res).toMatchObject({ status: "refused", code: "path.control-root-unreadable", details: { controlRoot: null, controlHarnessDir: null, linkedWorktree: false } });
        expect((res.details as Record<string, unknown>).controlUnavailable).toEqual(expect.any(String));
      } finally {
        chmodSync(blocked, 0o755);
      }
    }
  });
});

describe("host command wrappers", () => {
  test.each([
    ["claude", "claude"], ["run_subagent", "devin"], ["read_subagent", "devin"], ["message_user", "devin"], ["devin_*", "devin"],
    ["qoder,Agent,subagent_type", "qoder"], ["stepcode,subagent,goal", "stepcode"], ["cron_create,subagent,goal", "stepcode"],
    ["subagent,goal", "ambiguous"], ["", null], ["unknown", null],
  ] as const)("host.detect(%j) -> %j", async (signals, host) => {
    const def = localDefinitions.find((entry) => entry.id === "host.detect")!;
    const result = signals === ""
      ? await def.execute({ signals }, context(fixture()))
      : await executeLocalCommand("host.detect", { signals }, context(fixture()));
    if (host === null) expect(result).toMatchObject({ status: "usage" });
    else expect(result).toMatchObject({ status: "ok", data: { host } });
  });

  test.each([
    ["claude", "${CLAUDE_SKILL_DIR}/../drt"], ["devin", "./skills/sample"], ["qoder", "./skills/sample"],
    ["stepcode", "./skills/sample"], ["unknown", null],
  ] as const)("host.skill-root(%j) -> %j", async (host, root) => {
    const result = await executeLocalCommand("host.skill-root", { host, skill: host === "claude" ? "drt" : "sample" }, context(fixture()));
    if (root === null) expect(result).toMatchObject({ status: "usage" });
    else expect(result).toMatchObject({ status: "ok", data: { root } });
  });
});

describe("harness notes paths", () => {
  test("init/paths/check enforce notesDir, ignore policy, and retired project_dir refusal", async () => {
    const root = tempRepo("mstar-local-notes-");
    const init = await executeLocalCommand("harness.init", { path: root }, context(root));
    expect(init.status).toBe("ok");
    if (init.status !== "ok") return;
    expect(init.data).toMatchObject({ notesDir: path.join(root, ".mstar", "notes") });
    expect(init.data).not.toHaveProperty("projectDir");
    expect(existsSync(path.join(root, ".mstar", "notes"))).toBe(true);
    expect(existsSync(path.join(root, ".mstar", "projects"))).toBe(false);

    const plain = await executeLocalCommand("harness.paths", { path: root }, context(root));
    expect(plain.status).toBe("ok");
    if (plain.status === "ok") {
      expect((plain.data as Record<string, unknown>).notesDir).toBe(path.join(root, ".mstar", "notes"));
      expect(plain.data).not.toHaveProperty("projectDir");
    }

    writeFileSync(path.join(root, ".gitignore"), ".mstar/\n");
    const ignored = await executeLocalCommand("harness.paths", { check: true }, context(root));
    expect(ignored.status).toBe("ok");
    if (ignored.status === "ok") {
      const data = ignored.data as { ok: boolean; notesDir: string; checked: Array<{ path: string }> };
      expect(data.ok).toBe(true);
      expect(data.notesDir).toBe(path.join(root, ".mstar", "notes"));
      expect(data.checked.some((target) => target.path === path.join(root, ".mstar", "notes"))).toBe(true);
    }

    writeFileSync(path.join(root, ".mstarc"), "[config]\nnotes_dir=custom-notes\n");
    const declared = await executeLocalCommand("harness.paths", { path: root }, context(root));
    expect(declared.status).toBe("ok");
    if (declared.status === "ok") expect((declared.data as Record<string, unknown>).notesDir).toBe(path.join(root, "custom-notes"));
    const unignored = await executeLocalCommand("harness.paths", { check: true }, context(root));
    expect(unignored).toMatchObject({ status: "refused", code: "path.notes-not-ignored" });
    if (unignored.status !== "ok" && unignored.status !== "usage") {
      const recovery = String(unignored.details?.recovery ?? "");
      expect(recovery).toContain(".gitignore");
      expect(recovery).toContain("notes_dir");
    }
    writeFileSync(path.join(root, ".gitignore"), ".mstar/\ncustom-notes/\n");
    expect((await executeLocalCommand("harness.paths", { check: true }, context(root)))).toMatchObject({ status: "ok", data: { ok: true } });

    writeFileSync(path.join(root, ".mstarc"), "[config]\nproject_dir=legacy/projects\n");
    const retired = await executeLocalCommand("harness.paths", { path: root }, context(root));
    expect(retired.status).not.toBe("ok");
    expect(retired).toMatchObject({ code: "harness.layout-key-retired" });
    if (retired.status !== "ok" && retired.status !== "usage") {
      expect(retired.message).toContain("notes_dir");
      expect(retired.recovery ?? retired.message).toContain("docs/migration-6.0.md");
      expect(retired.recovery ?? retired.message).not.toContain("6.0.0-rc.");
    }
  }, { timeout: 30_000 });
});

describe("shared doctor auto-detect and retired-agent checks", () => {
  test("refuses undetected target and flags retired codex/agy shells without CLI wrapper", async () => {
    const empty = tempRepo("mstar-local-doctor-none-");
    const undetected = await executeLocalCommand("doctor", { scope: "project" }, context(empty));
    expect(undetected).toMatchObject({ status: "refused", code: "doctor.target-undetected", exitCode: 1 });
    if (undetected.status !== "ok" && undetected.status !== "usage") {
      expect(undetected.details?.detectedTargets).toEqual([]);
      expect(String(undetected.details?.recovery ?? "")).toContain("mstar doctor --target");
    }

    const root = tempRepo("mstar-local-doctor-retired-");
    const savedPath = process.env.PATH;
    try {
      process.env.PATH = "";
      writeText(root, ".codex/agents/qa-engineer.toml", 'name = "qa-engineer"\ncustom = true\n');
      writeText(root, ".agents/agents/qc-specialist-3.md", "---\nname: qc-specialist-3\n---\n\ncustom\n");
      const multi = await executeLocalCommand("doctor", {}, context(root));
      expect(multi).toMatchObject({ status: "refused", code: "doctor.unhealthy", exitCode: 1 });
      if (multi.status !== "ok" && multi.status !== "usage") {
        const results = multi.details?.results as Array<{ target: string; scope: string; exitCode: number; result: { details?: { retiredAgents?: string[] } } }>;
        expect(results.map((entry) => [entry.target, entry.scope, entry.exitCode])).toEqual([["codex", "project", 1], ["agy", "project", 1]]);
        expect((results.find((entry) => entry.target === "codex")?.result.details?.retiredAgents ?? []).join("\n")).toContain("qa-engineer.toml");
        expect((results.find((entry) => entry.target === "agy")?.result.details?.retiredAgents ?? []).join("\n")).toContain("qc-specialist-3.md");
      }

      rmSync(path.join(root, ".agents"), { recursive: true, force: true });
      const single = await executeLocalCommand("doctor", {}, context(root));
      expect(single).toMatchObject({ status: "refused", code: "doctor.unhealthy", exitCode: 1 });
      if (single.status !== "ok" && single.status !== "usage") {
        expect(single.details).toMatchObject({ target: "codex", scope: "project" });
        expect((single.details?.retiredAgents as string[]).join("\n")).toContain("qa-engineer.toml");
      }
    } finally {
      process.env.PATH = savedPath;
    }
  });

  test("omp doctor defaults to global scope while explicit project scope still refuses", async () => {
    const root = tempRepo("mstar-local-doctor-omp-scope-");
    await withIsolatedHome(async () => {
      const savedPath = process.env.PATH;
      try {
        process.env.PATH = "";
        const implicit = await executeLocalCommand("doctor", { target: "omp" }, context(root));
        expect(implicit.status).not.toBe("ok");
        if (implicit.status !== "ok" && implicit.status !== "usage") {
          expect(implicit.details).toMatchObject({ target: "omp", scope: "global" });
          expect(String(implicit.message ?? "")).not.toContain("project-scoped");
        }
        const explicit = await executeLocalCommand("doctor", { target: "omp", scope: "project" }, context(root));
        expect(explicit.status).not.toBe("ok");
        if (explicit.status !== "ok" && explicit.status !== "usage") {
          expect(explicit.details).toMatchObject({ target: "omp", scope: "project" });
          expect((explicit.details?.errors as string[]).join("\n")).toContain("omp has no project-scoped plugin installation");
        }
      } finally {
        process.env.PATH = savedPath;
      }
    });
  });
});

describe("harness language preferences and config command", () => {
  test("harness.paths resolves language preferences and harness.config reads/writes without touching .mstarc", async () => {
    const root = tempRepo("mstar-local-lang-config-");
    await withIsolatedHome(async (home) => {
      const harnessDir = path.join(root, ".mstar");
      const mstarcPath = path.join(root, ".mstarc");
      const originalMstarc = "[language]\ntracked=en\nprocess=auto\n";
      mkdirSync(harnessDir, { recursive: true });
      writeFileSync(mstarcPath, originalMstarc, "utf8");

      const initialRead = await executeLocalCommand("harness.config", {}, context(root));
      expect(initialRead).toMatchObject({
        status: "ok",
        data: { scope: "project", updated: false, targetFile: path.join(harnessDir, "config.ini"), language: { tracked: "en", process: "auto", sources: { tracked: "mstarc", process: "mstarc" } } },
      });

      const globalConfigPath = path.join(home, ".mstar", "config.ini");
      expect(await executeLocalCommand("harness.config", { scope: "global", processLang: "en" }, context(root))).toMatchObject({
        status: "ok",
        data: { scope: "global", updated: true, targetFile: globalConfigPath, language: { process: "en", sources: { process: "global-config" } } },
      });
      expect(readFileSync(globalConfigPath, "utf8")).toBe("[language]\nprocess=en\n");

      const projectConfigPath = path.join(harnessDir, "config.ini");
      expect(await executeLocalCommand("harness.config", { scope: "project", processLang: "zh" }, context(root))).toMatchObject({
        status: "ok",
        data: { scope: "project", updated: true, targetFile: projectConfigPath, language: { process: "zh", sources: { process: "project-config" } } },
      });
      expect(readFileSync(projectConfigPath, "utf8")).toBe("[language]\nprocess=zh\n");
      expect(readFileSync(mstarcPath, "utf8")).toBe(originalMstarc);

      const invalid = await executeLocalCommand("harness.config", { scope: "project", processLang: "fr" }, context(root));
      expect(invalid).toMatchObject({ status: "refused", code: "language.invalid-value", exitCode: 1 });
      if (invalid.status !== "ok" && invalid.status !== "usage") expect(invalid.recovery ?? invalid.message).toContain("auto, zh, en");
      expect(readFileSync(mstarcPath, "utf8")).toBe(originalMstarc);

      writeFileSync(mstarcPath, "[language]\ntracked=zh\nprocess=en\n", "utf8");
      writeText(home, ".mstar/config.ini", "[language]\nprocess=zh\n");
      rmSync(projectConfigPath);
      const pathsRes = await executeLocalCommand("harness.paths", { path: root }, context(root));
      expect(pathsRes.status).toBe("ok");
      if (pathsRes.status === "ok") {
        expect((pathsRes.data as { language?: Record<string, unknown> }).language)
          .toMatchObject({ tracked: "zh", process: "zh", sources: { tracked: "mstarc", process: "global-config" } });
        expect((pathsRes.data as { decisionsDir?: string }).decisionsDir).toBe(path.join(root, ".agents", "decisions"));
      }
    });
  }, { timeout: 30_000 });

  test("harness.config refuses missing harness, pre-write invalid layers, and symlinks; repairs corrupted target", async () => {
    const noHarness = tempRepo("mstar-local-lang-noharness-");
    await withIsolatedHome(async () => {
      expect(await executeLocalCommand("harness.config", { scope: "project", processLang: "zh" }, context(noHarness)))
        .toMatchObject({ status: "refused", code: "path.harness-not-found", exitCode: 1 });
      const missingHarness = path.join(noHarness, "does-not-exist");
      const refused = await executeLocalCommand("harness.config", { scope: "project", harness: missingHarness, processLang: "zh" }, context(noHarness));
      expect(refused).toMatchObject({ status: "refused", code: "path.harness-not-found", exitCode: 1 });
      expect(existsSync(missingHarness)).toBe(false);
      if (refused.status !== "ok" && refused.status !== "usage") expect(String(refused.details?.recovery ?? "")).toContain("mstar harness paths");
    });

    const root = tempRepo("mstar-local-lang-prewrite-");
    await withIsolatedHome(async (home) => {
      const harnessDir = path.join(root, ".mstar");
      const globalDir = path.join(home, ".mstar");
      const projectConfigPath = path.join(harnessDir, "config.ini");
      const globalConfigPath = path.join(globalDir, "config.ini");
      mkdirSync(harnessDir, { recursive: true });
      mkdirSync(globalDir, { recursive: true });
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

      const realTarget = path.join(root, "real-config.ini");
      writeFileSync(realTarget, "[language]\nprocess=en\n", "utf8");
      for (const [scope, targetFile] of [["project", projectConfigPath], ["global", globalConfigPath]] as const) {
        rmSync(targetFile, { force: true });
        symlinkSync(realTarget, targetFile);
        const symRefused = await executeLocalCommand("harness.config", { scope, processLang: "zh" }, context(root));
        expect(symRefused).toMatchObject({ status: "refused", code: "language.symlink-refused", exitCode: 1 });
        if (symRefused.status !== "ok" && symRefused.status !== "usage") {
          expect(String(symRefused.details?.recovery ?? "")).toContain(`--scope ${scope}`);
          expect(symRefused.details).toMatchObject({ scope, targetFile });
        }
        rmSync(targetFile);
      }
      expect(readFileSync(realTarget, "utf8")).toBe("[language]\nprocess=en\n");
    });
  }, { timeout: 30_000 });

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

  test("linked worktree resolves process language from main checkout .mstarc and tracked from linked checkout", async () => {
    const { linked } = makeMainAndLinkedRepo({ branch: "feat/linked-lang", files: { ".mstarc": "[language]\nprocess=zh\ntracked=en\n" } });
    await withIsolatedHome(async () => {
      writeFileSync(path.join(linked, ".mstarc"), "[language]\nprocess=en\ntracked=zh\n", "utf8");
      for (const [id, input] of [["harness.paths", {}], ["harness.config", {}]] as const) {
        const res = await executeLocalCommand(id, input, context(linked));
        expect(res.status).toBe("ok");
        if (res.status === "ok") {
          expect((res.data as { language?: Record<string, unknown> }).language)
            .toMatchObject({ process: "zh", tracked: "zh", sources: { process: "mstarc", tracked: "mstarc" } });
        }
      }
    });
  }, { timeout: 30_000 });
});
