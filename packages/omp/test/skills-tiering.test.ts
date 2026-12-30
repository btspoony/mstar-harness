import { beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const packageRoot = resolve(import.meta.dir, "..");
const repoRoot = resolve(packageRoot, "..", "..");
const repoSkills = join(repoRoot, "skills");
const skillsDir = join(packageRoot, "skills");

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
  test("skills/ exposes every repo skill with a readable SKILL.md", () => {
    const packaged = skillDirs(skillsDir);
    const repo = skillDirs(repoSkills);
    expect(packaged).toEqual(repo);
    for (const name of repo) {
      assertReadableSkill(skillsDir, name);
    }
  });

  test("full and core entries are both bundled in the single skills/ directory", () => {
    const packaged = skillDirs(skillsDir);
    for (const name of ["orche", "pm", "pm-iteration", "mgr", "mstar-harness-core"]) {
      expect(packaged).toContain(name);
    }
    expect(existsSync(join(packageRoot, "skills-full"))).toBe(false);
  });

  test("package manifest ships only the single skills directory", () => {
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { files?: string[] };
    expect(manifest.files).toContain("skills");
    expect(manifest.files).not.toContain("skills-full");
  });
});
