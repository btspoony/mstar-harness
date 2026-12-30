import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { COMPANION_SKILLS, CORE_ENTRY_SKILLS, isCoreTierSkill } from "@mstar-harness/engine/kernel";
import { Effect } from "effect";
import type { Plugin as EffectPlugin } from "@opencode/plugin/effect";
import type { Context } from "@opencode/plugin/effect/plugin";
import plugin from "../src/entry";

const packageRoot = resolve(import.meta.dir, "..");
const repoRoot = resolve(packageRoot, "..", "..");
const repoSkills = join(repoRoot, "skills");
const skillsDir = join(packageRoot, "harness-skills");
const CORE_SKILL_SET = new Set<string>([...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS]);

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
  test("default registration exposes every bundled skill", async () => {
    const skills = await registerWithLevel(undefined);
    const ids = [...skills.keys()].sort();
    expect(ids).toEqual(skillDirs(repoSkills));
    for (const skill of skills.values()) {
      expect(skill.path.startsWith(skillsDir)).toBe(true);
      expect(readFileSync(skill.path, "utf8").trim().length).toBeGreaterThan(0);
    }
    for (const name of ["orche", "pm", "pm-iteration", "mgr", "mstar-harness-core"]) {
      expect(skills.has(name)).toBe(true);
    }
  });

  test("explicit core selection registers only core entry and companion skills", async () => {
    const skills = await registerWithLevel("core");
    const ids = [...skills.keys()].sort();
    expect(ids).toEqual([...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS].sort());
    const fullOnly = skillDirs(repoSkills).filter((name) => !isCoreTierSkill(name));
    expect(fullOnly.length).toBeGreaterThan(0);
    for (const name of fullOnly) {
      expect(skills.has(name)).toBe(false);
    }
    for (const skill of skills.values()) {
      expect(skill.path.startsWith(skillsDir)).toBe(true);
      expect(readFileSync(skill.path, "utf8").trim().length).toBeGreaterThan(0);
    }
  });

  test("invalid MSTAR_SKILL_LEVEL fails closed naming core and full", async () => {
    await expect(registerWithLevel("bogus")).rejects.toThrow(/core.*full/);
  });

  test("packaged tree is a single harness-skills/ directory with every repo skill", () => {
    const repo = skillDirs(repoSkills);
    const packaged = skillDirs(skillsDir);
    expect(packaged).toEqual(repo);
    expect(existsSync(join(packageRoot, "harness-skills-full"))).toBe(false);
    for (const name of repo) {
      assertReadableSkill(skillsDir, name);
    }
    for (const name of ["orche", "pm", "pm-iteration", "mgr", "mstar-harness-core"]) {
      expect(packaged).toContain(name);
    }
    for (const name of COMPANION_SKILLS) {
      expect(packaged).toContain(name);
    }
    expect(CORE_SKILL_SET.size).toBeGreaterThan(0);
  });

  test("package manifest ships only the single skill directory", () => {
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { files?: string[] };
    expect(manifest.files).toContain("harness-skills");
    expect(manifest.files).not.toContain("harness-skills-full");
  });
});
