import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { agyAgentsRoot } from "@mstar-harness/commands";
import { getAdapter } from "../src/adapters";
import { SUPPORTED_TARGETS } from "../src/types";

const adapterUrl = new URL("../src/adapters/agy.ts", import.meta.url).href;

async function dryRun(scope: "project" | "global", root: string) {
  const script = `import os from "node:os";
os.homedir = () => process.env.MSTAR_TEST_ROOT;
const { agyAdapter } = await import(${JSON.stringify(adapterUrl)});
console.log(JSON.stringify(await agyAdapter.runInstallInit(${JSON.stringify(scope)}, true)));`;
  const result = Bun.spawnSync([process.execPath, "-e", script], {
    cwd: root,
    env: { ...process.env, MSTAR_TEST_ROOT: root, MSTAR_CLI_PROJECT_ROOT: root },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode).toBe(0);
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString()) as { location: string; notes: string[] };
}

describe("agy target registration", () => {
  test("agy is a supported target and resolves to the install-mode adapter", () => {
    expect(SUPPORTED_TARGETS).toContain("agy");
    const adapter = getAdapter("agy");
    expect(adapter.target).toBe("agy");
    expect(adapter.mode).toBe("install");
    expect(adapter.installsPlugin).toBe(true);
    expect(agyAgentsRoot("/tmp/example-home")).toBe(join("/tmp/example-home", ".gemini", "config", "agents"));
  });
});

describe("agyAdapter dry-run", () => {
  test("project previews plugin install, command-to-skill symlinks, and project agents without writing", async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-agy-dry-"));
    try {
      const { location, notes } = await dryRun("project", root);
      expect(location).toBe(join(root, ".gemini", "config", "plugins", "morning-star-harness"));
      expect(notes.some((n) => n.includes("Would run: agy plugin install"))).toBe(true);
      const source = join(root, ".mstar", "harness", "commands", "iteration-start.md");
      const destination = resolve(root, ".agents", "skills", "iteration-start", "SKILL.md");
      expect(notes).toContain(`Linked ${destination} -> ${source}`);
      expect(notes.some((n) => n.includes(join(root, ".agents", "agents")))).toBe(true);
      expect(readdirSync(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("global skips command links, previews global agents, and emits project-scope notice", async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-agy-dry-"));
    try {
      const { notes } = await dryRun("global", root);
      expect(notes.some((n) => n.startsWith("Linked ") && n.includes("iteration-start"))).toBe(false);
      expect(notes.some((n) => n.includes("--scope project"))).toBe(true);
      expect(notes.some((n) => n.includes(join(root, ".gemini", "config", "agents")))).toBe(true);
      expect(readdirSync(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
