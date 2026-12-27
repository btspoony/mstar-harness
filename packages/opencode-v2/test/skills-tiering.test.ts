import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import type { Plugin as EffectPlugin } from "@opencode/plugin/effect";
import type { Context } from "@opencode/plugin/effect/plugin";
import plugin from "../src/entry";

const packageRoot = resolve(import.meta.dir, "..");
const repoRoot = resolve(packageRoot, "..", "..");
const repoSkills = join(repoRoot, "skills");
const coreSkillsDir = join(packageRoot, "harness-skills");
const fullSkillsDir = join(packageRoot, "harness-skills-full");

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
const CORE_SKILL_SET = new Set([...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS]);

function skillDirs(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

const tempDirs: string[] = [];
const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

let previousSkillLevel: string | undefined;
let previousXdgConfigHome: string | undefined;
let previousOpencodeConfig: string | undefined;

function isolateEnv(level: string | undefined) {
  previousSkillLevel = process.env.MSTAR_SKILL_LEVEL;
  previousXdgConfigHome = process.env.XDG_CONFIG_HOME;
  previousOpencodeConfig = process.env.OPENCODE_CONFIG;
  if (level === undefined) delete process.env.MSTAR_SKILL_LEVEL;
  else process.env.MSTAR_SKILL_LEVEL = level;
  process.env.XDG_CONFIG_HOME = makeTempDir("opencode-v2-tiering-config-");
  delete process.env.OPENCODE_CONFIG;
}

function restoreEnv() {
  if (previousSkillLevel === undefined) delete process.env.MSTAR_SKILL_LEVEL;
  else process.env.MSTAR_SKILL_LEVEL = previousSkillLevel;
  if (previousXdgConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = previousXdgConfigHome;
  if (previousOpencodeConfig === undefined) delete process.env.OPENCODE_CONFIG;
  else process.env.OPENCODE_CONFIG = previousOpencodeConfig;
}

afterEach(() => {
  restoreEnv();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

beforeAll(() => {
  execFileSync(process.execPath, ["run", join(packageRoot, "scripts", "bundle-harness-assets.ts")], {
    cwd: packageRoot,
    stdio: "pipe",
  });
});

type RegisteredSkill = { id: string; name: string; path: string; content: string };

async function registerWithLevel(level: string | undefined): Promise<Map<string, RegisteredSkill>> {
  isolateEnv(level);
  const skills = new Map<string, RegisteredSkill>();
  const context = {
    location: { directory: makeTempDir("opencode-v2-tiering-project-") },
    agent: {
      transform: (edit: (editor: {
        update: (id: string, fn: (current: Record<string, unknown>) => void) => void;
        default: (id: string | undefined) => void;
      }) => void) => Effect.sync(() => edit({ update: () => {}, default: () => {} })),
    },
    command: {
      transform: (edit: (editor: { add: (command: { name: string }) => void }) => void) =>
        Effect.sync(() => edit({ add: () => {} })),
    },
    skill: {
      transform: (edit: (editor: { add: (skill: RegisteredSkill) => void }) => void) =>
        Effect.sync(() => edit({ add: (skill) => { skills.set(skill.id, skill); } })),
    },
    session: { hook: () => Effect.succeed({ dispose: Effect.void }) },
    tool: { hook: () => Effect.succeed({ dispose: Effect.void }) },
  } as unknown as Context;
  await Effect.runPromise(Effect.scoped((plugin as EffectPlugin).effect(context)));
  return skills;
}

function assertReadableSkill(root: string, name: string) {
  const skillFile = join(root, name, "SKILL.md");
  expect(existsSync(skillFile)).toBe(true);
  expect(statSync(skillFile).size).toBeGreaterThan(0);
  expect(readFileSync(skillFile, "utf8").trim().length).toBeGreaterThan(0);
}

describe("opencode-v2 package skill tiering", () => {
  test("default registration exposes the 9 core entry and 9 companion skills only", async () => {
    const skills = await registerWithLevel(undefined);
    const ids = [...skills.keys()].sort();
    expect(ids).toEqual([...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS].sort());
    const fullOnly = skillDirs(repoSkills).filter((name) => !CORE_SKILL_SET.has(name));
    for (const name of fullOnly) {
      expect(skills.has(name)).toBe(false);
    }
    for (const skill of skills.values()) {
      expect(skill.path.startsWith(coreSkillsDir)).toBe(true);
      expect(readFileSync(skill.path, "utf8").trim().length).toBeGreaterThan(0);
    }
  });

  test("explicit full selection registers every bundled skill and keeps companions", async () => {
    const skills = await registerWithLevel("full");
    const ids = [...skills.keys()].sort();
    const repo = skillDirs(repoSkills);
    expect(ids).toEqual(repo);
    for (const name of COMPANION_SKILLS) {
      expect(skills.has(name)).toBe(true);
    }
    const fullOnly = repo.filter((name) => !CORE_SKILL_SET.has(name));
    expect(fullOnly.length).toBeGreaterThan(0);
    for (const name of fullOnly) {
      const skill = skills.get(name);
      expect(skill).toBeDefined();
      if (!skill) continue;
      expect(skill.path.startsWith(fullSkillsDir)).toBe(true);
      expect(readFileSync(skill.path, "utf8").trim().length).toBeGreaterThan(0);
    }
  });

  test("full-only skill files stay packaged and readable by path", () => {
    const repo = skillDirs(repoSkills);
    const fullOnly = repo.filter((name) => !CORE_SKILL_SET.has(name));
    const packagedCore = skillDirs(coreSkillsDir);
    const packagedFull = skillDirs(fullSkillsDir);
    expect(packagedFull).toEqual(fullOnly);
    for (const name of fullOnly) {
      expect(packagedCore).not.toContain(name);
      expect(name.startsWith("mstar-")).toBe(true);
      assertReadableSkill(fullSkillsDir, name);
    }
    for (const name of COMPANION_SKILLS) {
      expect(packagedCore).toContain(name);
      expect(packagedFull).not.toContain(name);
      assertReadableSkill(coreSkillsDir, name);
    }
    expect([...packagedCore, ...packagedFull].sort()).toEqual(repo);
  });

  test("package manifest ships both skill directories", () => {
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { files?: string[] };
    expect(manifest.files).toContain("harness-skills");
    expect(manifest.files).toContain("harness-skills-full");
  });
});
