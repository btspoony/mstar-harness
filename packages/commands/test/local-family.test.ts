import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getLocalCommandDefinitions } from "../src/families/local.js";
import { wrapCommandNavigation } from "../src/navigation-coverage.js";
import type { InvocationContext } from "../src/types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const localDefinitions = getLocalCommandDefinitions().map((definition) => wrapCommandNavigation(definition));
const ids = localDefinitions
  .filter((definition) => ["harness", "doctor", "plugin", "host"].includes(definition.cli.path[0] ?? ""))
  .map((definition) => definition.id);

async function executeLocalCommand(id: string, input: unknown, ctx: InvocationContext) {
  const definition = localDefinitions.find((entry) => entry.id === id);
  if (definition === undefined) throw new Error(`unknown local command ${id}`);
  return definition.execute(definition.input.parse(input), ctx);
}

function context(cwd: string = process.cwd()): InvocationContext {
  return {
    cwd, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "", spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused"); },
      startView: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

describe("local (peer-owned) family navigation", () => {
  test("every outcome has an explicit wrapped peer-owned classification", () => {
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("host.detect ok carries peer-owned terminal navigation", async () => {
    const result = await executeLocalCommand("host.detect", { signals: "subagent" }, context());
    expect(result.status).toBe("ok");
    assertClassifiedEnvelope(result);
  });

  test("host.detect accepts the claude signal from TOOL_SIGNALS", async () => {
    const result = await executeLocalCommand("host.detect", { signals: "claude" }, context());
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toMatchObject({ host: "claude" });
  });

  test("host.skill-root accepts the claude host from HOST_IDS", async () => {
    const result = await executeLocalCommand("host.skill-root", { host: "claude", skill: "drt" }, context());
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect((result.data as { root: string }).root).toBe("${CLAUDE_SKILL_DIR}/../drt");
  });
});

function tempRepo(prefix: string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["-C", root, "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { stdio: "ignore" });
  return root;
}

describe("harness notes paths", () => {
  test("harness.init creates the notes directory, reports notesDir, and creates no project directory", async () => {
    const root = tempRepo("mstar-local-init-");
    try {
      const result = await executeLocalCommand("harness.init", { path: root }, context(root));
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      const data = result.data as Record<string, unknown>;
      expect(data.notesDir).toBe(join(root, ".mstar", "notes"));
      expect(data).not.toHaveProperty("projectDir");
      expect(existsSync(join(root, ".mstar", "notes"))).toBe(true);
      expect(existsSync(join(root, ".mstar", "projects"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness.paths reports notesDir without projectDir and resolves notes_dir from .mstarc", async () => {
    const root = tempRepo("mstar-local-paths-");
    try {
      mkdirSync(join(root, ".mstar"), { recursive: true });
      const plain = await executeLocalCommand("harness.paths", { path: root }, context(root));
      expect(plain.status).toBe("ok");
      if (plain.status !== "ok") return;
      const data = plain.data as Record<string, unknown>;
      expect(data.notesDir).toBe(join(root, ".mstar", "notes"));
      expect(data).not.toHaveProperty("projectDir");

      writeFileSync(join(root, ".mstarc"), "[config]\nnotes_dir=local/notes\n");
      const declared = await executeLocalCommand("harness.paths", { path: root }, context(root));
      expect(declared.status).toBe("ok");
      if (declared.status !== "ok") return;
      expect((declared.data as Record<string, unknown>).notesDir).toBe(join(root, "local", "notes"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness.paths --check accepts ignored notes and refuses unignored notes with .gitignore/notes_dir recovery", async () => {
    const root = tempRepo("mstar-local-check-");
    try {
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(join(root, ".gitignore"), ".mstar/\n");
      const ignored = await executeLocalCommand("harness.paths", { check: true }, context(root));
      expect(ignored.status).toBe("ok");
      if (ignored.status !== "ok") return;
      const ignoredData = ignored.data as Record<string, unknown>;
      expect(ignoredData.ok).toBe(true);
      expect(ignoredData.notesDir).toBe(join(root, ".mstar", "notes"));
      const checked = ignoredData.checked as Array<{ path: string }>;
      expect(checked.some((target) => target.path === join(root, ".mstar", "notes"))).toBe(true);

      writeFileSync(join(root, ".mstarc"), "[config]\nnotes_dir=custom-notes\n");
      const unignored = await executeLocalCommand("harness.paths", { check: true }, context(root));
      expect(unignored).toMatchObject({ status: "refused", code: "path.notes-not-ignored" });
      if (unignored.status !== "ok" && unignored.status !== "usage") {
        const recovery = typeof unignored.details?.recovery === "string" ? unignored.details.recovery : "";
        expect(recovery).toContain(".gitignore");
        expect(recovery).toContain("notes_dir");
      }

      writeFileSync(join(root, ".gitignore"), ".mstar/\ncustom-notes/\n");
      const fixed = await executeLocalCommand("harness.paths", { check: true }, context(root));
      expect(fixed.status).toBe("ok");
      if (fixed.status !== "ok") return;
      expect((fixed.data as Record<string, unknown>).ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a leftover .mstarc project_dir refuses harness.layout-key-retired", async () => {
    const root = tempRepo("mstar-local-retired-key-");
    try {
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nproject_dir=legacy/projects\n");
      const result = await executeLocalCommand("harness.paths", { path: root }, context(root));
      expect(result.status).not.toBe("ok");
      expect(result).toMatchObject({ code: "harness.layout-key-retired" });
      if (result.status !== "ok" && result.status !== "usage") {
        expect(result.message).toContain("notes_dir");
        expect(result.recovery ?? result.message).toContain("docs/migration-6.0.md");
        expect(result.recovery ?? result.message).not.toContain("6.0.0-rc.");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("shared doctor auto-detect and retired-agent checks", () => {
  test("bare doctor without target refuses doctor.target-undetected when no project marker exists", async () => {
    const root = tempRepo("mstar-local-doctor-none-");
    try {
      const result = await executeLocalCommand("doctor", { scope: "project" }, context(root));
      expect(result).toMatchObject({ status: "refused", code: "doctor.target-undetected", exitCode: 1 });
      if (result.status !== "ok" && result.status !== "usage") {
        expect(result.details?.detectedTargets).toEqual([]);
        expect(String(result.details?.recovery ?? "")).toContain("mstar doctor --target");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bare doctor auto-detects project targets and flags retired codex and agy shells without a CLI wrapper", async () => {
    const root = tempRepo("mstar-local-doctor-retired-");
    const savedPath = process.env.PATH;
    try {
      process.env.PATH = "";
      mkdirSync(join(root, ".codex", "agents"), { recursive: true });
      writeFileSync(
        join(root, ".codex", "agents", "qa-engineer.toml"),
        "name = \"qa-engineer\"\ncustom = true\n",
        "utf8",
      );
      mkdirSync(join(root, ".agents", "agents"), { recursive: true });
      writeFileSync(
        join(root, ".agents", "agents", "qc-specialist-3.md"),
        "---\nname: qc-specialist-3\n---\n\ncustom\n",
        "utf8",
      );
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
        const codexRetired = results.find((entry) => entry.target === "codex")?.result.details?.retiredAgents ?? [];
        const agyRetired = results.find((entry) => entry.target === "agy")?.result.details?.retiredAgents ?? [];
        expect(codexRetired.join("\n")).toContain("qa-engineer.toml");
        expect(agyRetired.join("\n")).toContain("qc-specialist-3.md");
      }

      rmSync(join(root, ".agents"), { recursive: true, force: true });
      const single = await executeLocalCommand("doctor", {}, context(root));
      expect(single).toMatchObject({ status: "refused", code: "doctor.unhealthy", exitCode: 1 });
      if (single.status !== "ok" && single.status !== "usage") {
        expect(single.details?.target).toBe("codex");
        expect(single.details?.scope).toBe("project");
        expect((single.details?.retiredAgents as string[]).join("\n")).toContain("qa-engineer.toml");
      }
    } finally {
      process.env.PATH = savedPath;
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("harness language preferences and config command", () => {
  function withIsolatedHome<T>(fn: (home: string) => Promise<T>): Promise<T> {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "mstar-local-home-")));
    const savedHome = process.env.HOME;
    const savedEnvLang = process.env.MSTAR_PROCESS_LANG;
    process.env.HOME = home;
    delete process.env.MSTAR_PROCESS_LANG;
    return fn(home).finally(() => {
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
      if (savedEnvLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
      else process.env.MSTAR_PROCESS_LANG = savedEnvLang;
      rmSync(home, { recursive: true, force: true });
    });
  }

  test("harness.paths includes resolved language preferences", async () => {
    const root = tempRepo("mstar-local-lang-paths-");
    try {
      await withIsolatedHome(async (home) => {
        mkdirSync(join(root, ".mstar"), { recursive: true });
        writeFileSync(join(root, ".mstarc"), "[language]\ntracked=zh\nprocess=en\n", "utf8");
        mkdirSync(join(home, ".mstar"), { recursive: true });
        writeFileSync(join(home, ".mstar", "config.ini"), "[language]\nprocess=zh\n", "utf8");

        const result = await executeLocalCommand("harness.paths", { path: root }, context(root));
        expect(result.status).toBe("ok");
        if (result.status !== "ok") return;
        const data = result.data as { language?: Record<string, unknown> };
        expect(data.language).toMatchObject({
          tracked: "zh",
          process: "zh",
          sources: { tracked: "mstarc", process: "global-config" },
        });
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness.config reads effective preferences and writes project/global config.ini without touching .mstarc", async () => {
    const root = tempRepo("mstar-local-lang-config-");
    try {
      await withIsolatedHome(async (home) => {
        const harnessDir = join(root, ".mstar");
        const mstarcPath = join(root, ".mstarc");
        const originalMstarc = "[language]\ntracked=en\nprocess=auto\n";
        mkdirSync(harnessDir, { recursive: true });
        writeFileSync(mstarcPath, originalMstarc, "utf8");

        const initialRead = await executeLocalCommand("harness.config", {}, context(root));
        expect(initialRead.status).toBe("ok");
        if (initialRead.status !== "ok") return;
        expect(initialRead.data).toMatchObject({
          scope: "project",
          updated: false,
          targetFile: join(harnessDir, "config.ini"),
          language: { tracked: "en", process: "auto", sources: { tracked: "mstarc", process: "mstarc" } },
        });

        const globalWrite = await executeLocalCommand(
          "harness.config",
          { scope: "global", processLang: "en" },
          context(root),
        );
        expect(globalWrite.status).toBe("ok");
        if (globalWrite.status !== "ok") return;
        const globalConfigPath = join(home, ".mstar", "config.ini");
        expect(globalWrite.data).toMatchObject({
          scope: "global",
          updated: true,
          targetFile: globalConfigPath,
          language: { process: "en", sources: { process: "global-config" } },
        });
        expect(readFileSync(globalConfigPath, "utf8")).toBe("[language]\nprocess=en\n");

        const projectWrite = await executeLocalCommand(
          "harness.config",
          { scope: "project", processLang: "zh" },
          context(root),
        );
        expect(projectWrite.status).toBe("ok");
        if (projectWrite.status !== "ok") return;
        const projectConfigPath = join(harnessDir, "config.ini");
        expect(projectWrite.data).toMatchObject({
          scope: "project",
          updated: true,
          targetFile: projectConfigPath,
          language: { process: "zh", sources: { process: "project-config" } },
        });
        expect(readFileSync(projectConfigPath, "utf8")).toBe("[language]\nprocess=zh\n");
        expect(readFileSync(mstarcPath, "utf8")).toBe(originalMstarc);

        const invalid = await executeLocalCommand(
          "harness.config",
          { scope: "project", processLang: "fr" },
          context(root),
        );
        expect(invalid).toMatchObject({ status: "refused", code: "language.invalid-value", exitCode: 1 });
        if (invalid.status !== "ok" && invalid.status !== "usage") {
          expect(invalid.recovery ?? invalid.message).toContain("auto, zh, en");
        }
        expect(readFileSync(mstarcPath, "utf8")).toBe(originalMstarc);
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness.config refuses project writes when no harness dir exists", async () => {
    const root = tempRepo("mstar-local-lang-noharness-");
    try {
      await withIsolatedHome(async () => {
        const refused = await executeLocalCommand(
          "harness.config",
          { scope: "project", processLang: "zh" },
          context(root),
        );
        expect(refused).toMatchObject({ status: "refused", code: "path.harness-not-found", exitCode: 1 });
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness.config refuses explicit nonexistent --harness directory without creating it", async () => {
    const root = tempRepo("mstar-local-lang-missing-harness-");
    try {
      await withIsolatedHome(async () => {
        const missingHarness = join(root, "does-not-exist");
        const refused = await executeLocalCommand(
          "harness.config",
          { scope: "project", harness: missingHarness, processLang: "zh" },
          context(root),
        );
        expect(refused).toMatchObject({ status: "refused", code: "path.harness-not-found", exitCode: 1 });
        expect(existsSync(missingHarness)).toBe(false);
        if (refused.status !== "ok" && refused.status !== "usage") {
          expect(String(refused.details?.recovery ?? "")).toContain("mstar harness paths");
        }
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness.config validates non-target layers before writing and still repairs a corrupted target file", async () => {
    const root = tempRepo("mstar-local-lang-prewrite-");
    try {
      await withIsolatedHome(async (home) => {
        const harnessDir = join(root, ".mstar");
        const projectConfigPath = join(harnessDir, "config.ini");
        const globalConfigPath = join(home, ".mstar", "config.ini");
        mkdirSync(harnessDir, { recursive: true });
        mkdirSync(join(home, ".mstar"), { recursive: true });
        writeFileSync(projectConfigPath, "[language]\nprocess=en\n", "utf8");
        writeFileSync(globalConfigPath, "[language]\nprocess=broken\n", "utf8");

        const refusedByOtherLayer = await executeLocalCommand(
          "harness.config",
          { scope: "project", processLang: "zh" },
          context(root),
        );
        expect(refusedByOtherLayer).toMatchObject({ status: "refused", code: "language.invalid-value", exitCode: 1 });
        expect(readFileSync(projectConfigPath, "utf8")).toBe("[language]\nprocess=en\n");

        writeFileSync(globalConfigPath, "[language]\nprocess=en\n", "utf8");
        process.env.MSTAR_PROCESS_LANG = "fr";
        const refusedByEnv = await executeLocalCommand(
          "harness.config",
          { scope: "project", processLang: "zh" },
          context(root),
        );
        expect(refusedByEnv).toMatchObject({ status: "refused", code: "language.invalid-value", exitCode: 1 });
        expect(readFileSync(projectConfigPath, "utf8")).toBe("[language]\nprocess=en\n");
        delete process.env.MSTAR_PROCESS_LANG;

        writeFileSync(projectConfigPath, "[language]\nprocess=corrupted\n", "utf8");
        const repaired = await executeLocalCommand(
          "harness.config",
          { scope: "project", processLang: "zh" },
          context(root),
        );
        expect(repaired.status).toBe("ok");
        expect(readFileSync(projectConfigPath, "utf8")).toBe("[language]\nprocess=zh\n");
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness.config refuses an undeclared launch directory for project writes", async () => {
    const root = tempRepo("mstar-local-lang-launch-");
    try {
      await withIsolatedHome(async () => {
        mkdirSync(join(root, ".mstar"), { recursive: true });
        const refused = await executeLocalCommand(
          "harness.config",
          { scope: "project", processLang: "zh" },
          { ...context(root), launchDirectory: true },
        );
        expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness.config refuses symlinked config.ini with scope-specific recovery and targetFile details", async () => {
    const root = tempRepo("mstar-local-lang-symlink-");
    try {
      await withIsolatedHome(async (home) => {
        const harnessDir = join(root, ".mstar");
        const globalDir = join(home, ".mstar");
        mkdirSync(harnessDir, { recursive: true });
        mkdirSync(globalDir, { recursive: true });

        const realTarget = join(root, "real-config.ini");
        writeFileSync(realTarget, "[language]\nprocess=en\n", "utf8");

        const projectConfigPath = join(harnessDir, "config.ini");
        symlinkSync(realTarget, projectConfigPath);
        const projectRefused = await executeLocalCommand(
          "harness.config",
          { scope: "project", processLang: "zh" },
          context(root),
        );
        expect(projectRefused).toMatchObject({ status: "refused", code: "language.symlink-refused", exitCode: 1 });
        if (projectRefused.status !== "ok" && projectRefused.status !== "usage") {
          expect(String(projectRefused.details?.recovery ?? "")).toContain("--scope project");
          expect(projectRefused.details).toMatchObject({ scope: "project", targetFile: projectConfigPath });
        }
        rmSync(projectConfigPath);

        const globalConfigPath = join(globalDir, "config.ini");
        symlinkSync(realTarget, globalConfigPath);
        const globalRefused = await executeLocalCommand(
          "harness.config",
          { scope: "global", processLang: "zh" },
          context(root),
        );
        expect(globalRefused).toMatchObject({ status: "refused", code: "language.symlink-refused", exitCode: 1 });
        if (globalRefused.status !== "ok" && globalRefused.status !== "usage") {
          expect(String(globalRefused.details?.recovery ?? "")).toContain("--scope global");
          expect(globalRefused.details).toMatchObject({ scope: "global", targetFile: globalConfigPath });
        }
        expect(readFileSync(realTarget, "utf8")).toBe("[language]\nprocess=en\n");
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("linked worktree resolves process language from main checkout .mstarc and tracked from linked checkout", async () => {
    const mainRoot = tempRepo("mstar-local-lang-wt-main-");
    const linkedParent = realpathSync(mkdtempSync(join(tmpdir(), "mstar-local-lang-wt-parent-")));
    const linkedRoot = join(linkedParent, "linked");
    try {
      await withIsolatedHome(async () => {
        mkdirSync(join(mainRoot, ".mstar"), { recursive: true });
        writeFileSync(join(mainRoot, ".mstarc"), "[language]\nprocess=zh\ntracked=en\n", "utf8");
        execFileSync("git", ["-C", mainRoot, "worktree", "add", "-q", "-b", "feat/linked-lang", linkedRoot], {
          stdio: "ignore",
        });
        writeFileSync(join(linkedRoot, ".mstarc"), "[language]\nprocess=en\ntracked=zh\n", "utf8");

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
      } catch {
      }
      rmSync(linkedParent, { recursive: true, force: true });
      rmSync(mainRoot, { recursive: true, force: true });
    }
  });
});
