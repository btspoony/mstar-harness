import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { HOOK_ENTRIES } from "./build-zcode-hooks.ts";
import { hookFiles, isQoderSharedFile, packageQoderPlugin } from "./package-qoder-plugin.ts";
import { sourceAgents as dshSourceAgents, sourceCommands as dshSourceCommands, sourceSkills as dshSourceSkills } from "../packages/dsh/scripts/bundle-harness-assets.ts";
import { sourceAgents as ocSourceAgents, sourceCommands as ocSourceCommands, sourceSkills as ocSourceSkills } from "../packages/opencode-v2/scripts/bundle-harness-assets.ts";

const root = resolve(import.meta.dir, "..");
const expectedHooks = [
  ...HOOK_ENTRIES.map((entry) => basename(entry.outfile)),
  "git-guard.mjs",
];

function collectHookBasenames(configPath: string, pattern: RegExp): Set<string> {
  const config = JSON.parse(readFileSync(configPath, "utf8")) as {
    hooks: Record<string, Array<{ hooks: Array<{ command?: string; args?: string[] }> }>>;
  };
  const found = new Set<string>();
  for (const groups of Object.values(config.hooks)) {
    for (const hook of groups.flatMap((group) => group.hooks)) {
      const text = [hook.command ?? "", ...(hook.args ?? [])].join(" ");
      const match = pattern.exec(text);
      if (match?.[1]) found.add(match[1]);
    }
  }
  return found;
}

describe("cross-host packaging completeness", () => {
  test("every tracked canonical SKILL.md is included by Qoder shared-file filtering", () => {
    const trackedSkills = execFileSync("git", ["ls-files", "-z", "--", "skills/*/SKILL.md"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\0")
      .filter(Boolean);
    expect(trackedSkills.length).toBeGreaterThan(0);
    expect(trackedSkills).toContain("skills/orche/SKILL.md");
    for (const skill of trackedSkills) {
      expect(isQoderSharedFile(skill)).toBe(true);
    }
  });

  test("dsh, opencode-v2, and omp bundlers mirror the full repo-root asset trees", () => {
    expect(dshSourceSkills).toBe(join(root, "skills"));
    expect(dshSourceAgents).toBe(join(root, "agents"));
    expect(dshSourceCommands).toBe(join(root, "commands"));

    expect(ocSourceSkills).toBe(join(root, "skills"));
    expect(ocSourceAgents).toBe(join(root, "agents"));
    expect(ocSourceCommands).toBe(join(root, "commands"));

    const ompBundler = readFileSync(join(root, "packages/omp/scripts/bundle-harness-assets.ts"), "utf8");
    expect(ompBundler).toContain('path.join(repoRoot, "skills")');
    expect(ompBundler).toContain('path.join(repoRoot, "commands")');
    expect(ompBundler).toContain('path.join(repoRoot, "agents")');
    expect(ompBundler).toContain("fs.cpSync(from, to, { recursive: true })");
    expect(ompBundler).not.toMatch(/skills\/orche|exclude|allowlist|strip/i);
  });

  test("all built hook entries and git-guard.mjs are wired consistently across host hook configs", () => {
    expect([...hookFiles].sort()).toEqual([...expectedHooks].sort());

    const zcodeHooks = collectHookBasenames(
      join(root, "hooks/hooks.json"),
      /\$\{ZCODE_PLUGIN_ROOT\}\/hooks\/([\w.-]+\.mjs)/,
    );
    const qoderHooks = collectHookBasenames(
      join(root, ".qoder-plugin/hooks.json"),
      /\$\{QODER_PLUGIN_ROOT\}\/\.qoder-plugin\/hooks\/([\w.-]+\.mjs)/,
    );

    for (const file of expectedHooks) {
      expect(zcodeHooks.has(file)).toBe(true);
      expect(qoderHooks.has(file)).toBe(true);
      expect(hookFiles).toContain(file);
      expect(existsSync(join(root, ".qoder-plugin/hooks", file))).toBe(true);
    }
  });

  test("packaged Qoder ZIP ships skills/orche/SKILL.md and every expected hook bundle", () => {
    const temp = mkdtempSync(join(tmpdir(), "mstar-packaging-complete-"));
    try {
      const archive = packageQoderPlugin(temp);
      const entries = new Set(
        execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" }).split("\n").filter(Boolean),
      );
      expect(entries.has("skills/orche/SKILL.md")).toBe(true);
      for (const file of expectedHooks) {
        expect(entries.has(`.qoder-plugin/hooks/${file}`)).toBe(true);
      }
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
