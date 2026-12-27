import { beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const packageRoot = resolve(import.meta.dir, "..");
const repoRoot = resolve(packageRoot, "..", "..");
const repoSkills = join(repoRoot, "skills");

const CORE_ENTRY_SKILLS = [
  "orche",
  "pm",
  "pm-iteration",
  "mgr",
  "drt",
  "mstar-prepare",
  "mstar-verification",
  "mstar-coding-behavior",
  "mstar-harness-core",
];
const COMPANION_SKILLS = [
  "bro",
  "grill-me",
  "ketchup",
  "reframe",
  "sharpen",
  "teach",
  "technical-writing",
  "unslop",
  "why",
];

function skillDirs(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function assertReadableSkill(root: string, name: string) {
  const skillFile = join(root, name, "SKILL.md");
  expect(existsSync(skillFile)).toBe(true);
  expect(statSync(skillFile).size).toBeGreaterThan(0);
  expect(readFileSync(skillFile, "utf8").trim().length).toBeGreaterThan(0);
}

beforeAll(() => {
  execFileSync(process.execPath, ["run", join(packageRoot, "scripts", "bundle-harness-assets.ts")], {
    cwd: packageRoot,
    stdio: "pipe",
  });
});

describe("omp package skill tiering", () => {
  test("default skills/ exposes the 9 core entry skills and all 9 companion skills", () => {
    const coreDir = join(packageRoot, "skills");
    const packaged = skillDirs(coreDir);
    for (const name of [...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS]) {
      expect(packaged).toContain(name);
      assertReadableSkill(coreDir, name);
    }
  });

  test("skills-full/ holds the remaining mstar-* topic skills with readable SKILL.md", () => {
    const fullDir = join(packageRoot, "skills-full");
    const full = skillDirs(fullDir);
    const coreSet = new Set([...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS]);
    const expectedFull = skillDirs(repoSkills).filter((name) => !coreSet.has(name));
    expect(full.length).toBeGreaterThan(0);
    expect(full).toEqual(expectedFull);
    for (const name of full) {
      expect(name.startsWith("mstar-")).toBe(true);
      assertReadableSkill(fullDir, name);
    }
  });

  test("core + full union equals repo skills/ and no companion is missing", () => {
    const core = skillDirs(join(packageRoot, "skills"));
    const full = skillDirs(join(packageRoot, "skills-full"));
    const repo = skillDirs(repoSkills);
    const overlap = core.filter((name) => full.includes(name));
    expect(overlap).toEqual([]);
    expect([...core, ...full].sort()).toEqual(repo);
    for (const name of COMPANION_SKILLS) {
      expect(core).toContain(name);
      expect(full).not.toContain(name);
    }
  });

  test("package manifest ships both skill directories", () => {
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { files?: string[] };
    expect(manifest.files).toContain("skills");
    expect(manifest.files).toContain("skills-full");
  });
});
