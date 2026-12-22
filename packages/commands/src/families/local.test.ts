import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getLocalCommandDefinitions } from "./local.js";
import { wrapCommandNavigation } from "../navigation-coverage.js";
import type { InvocationContext } from "../types.js";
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
