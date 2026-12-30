import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Extension, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { loadExtensionFromFactory } from "@oh-my-pi/pi-coding-agent/extensibility/extensions";
import { ExtensionRuntime } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/loader";
import { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";

// see packages/omp/test/goal-verification-extension.test.ts — mock.module must register before the extension module loads.
const pluginsModule = await import("@oh-my-pi/pi-coding-agent/extensibility/plugins");
let pluginSettings: unknown = {};
let pluginSettingsUnreadable = false;
mock.module("@oh-my-pi/pi-coding-agent/extensibility/plugins", () => ({
  ...pluginsModule,
  getPluginSettings: async () => {
    if (pluginSettingsUnreadable) throw new Error("plugin settings unreadable");
    return pluginSettings as Record<string, unknown>;
  },
}));
const { default: skillTierFactory, resolveSkillTier } = await import("../src/extensions/skill-tier");

const SCRATCH: string[] = [];
const originalEnv = process.env.MSTAR_SKILL_LEVEL;

afterEach(() => {
  pluginSettings = {};
  pluginSettingsUnreadable = false;
  if (originalEnv === undefined) delete process.env.MSTAR_SKILL_LEVEL;
  else process.env.MSTAR_SKILL_LEVEL = originalEnv;
});

afterAll(() => {
  for (const dir of SCRATCH.splice(0)) rmSync(dir, { recursive: true, force: true });
  mock.module("@oh-my-pi/pi-coding-agent/extensibility/plugins", () => pluginsModule);
});

function scratchDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "omp-skill-tier-"));
  SCRATCH.push(dir);
  return dir;
}

const SKILLS = [
  { name: "drt" },
  { name: "mstar-prepare" },
  { name: "orche" },
  { name: "pm" },
  { name: "mstar-harness-core" },
  { name: "custom-skill" },
];

async function createHarness(): Promise<{
  extension: Extension;
  ctx: ExtensionContext;
  hidden: string[];
  unhidden: string[];
}> {
  const cwd = scratchDir();
  mkdirSync(join(cwd, "sessions"), { recursive: true });
  const extension = await loadExtensionFromFactory(
    skillTierFactory,
    cwd,
    new EventBus(),
    new ExtensionRuntime(),
    "mstar-harness-skill-tier",
  );
  const hidden: string[] = [];
  const unhidden: string[] = [];
  const ctx = {
    cwd,
    skills: SKILLS,
    hideSkill: async (name: string) => {
      hidden.push(name);
    },
    unhideSkill: async (name: string) => {
      unhidden.push(name);
    },
  } as unknown as ExtensionContext;
  return { extension, ctx, hidden, unhidden };
}

async function emit(extension: Extension, event: "session_start" | "session_switch", ctx: ExtensionContext): Promise<void> {
  const handlers = extension.handlers.get(event) ?? [];
  expect(handlers.length).toBeGreaterThan(0);
  for (const handler of handlers) {
    await handler(event === "session_start" ? { type: "session_start" } : { type: "session_switch", reason: "new", previousSessionFile: undefined }, ctx);
  }
}

describe("omp skill-tier extension", () => {
  test("default full hides nothing", async () => {
    const { extension, ctx, hidden, unhidden } = await createHarness();
    await emit(extension, "session_start", ctx);
    expect(hidden).toEqual([]);
    expect(unhidden).toEqual([]);
  });

  test("plugin setting core hides non-core mstar skills and keeps core and custom skills", async () => {
    pluginSettings = { skillTier: "core" };
    const { extension, ctx, hidden } = await createHarness();
    await emit(extension, "session_start", ctx);
    expect(hidden.sort()).toEqual(["mstar-harness-core", "orche", "pm"]);
  });

  test("env fallback core applies when the plugin setting is absent", async () => {
    process.env.MSTAR_SKILL_LEVEL = "core";
    const { extension, ctx, hidden } = await createHarness();
    await emit(extension, "session_start", ctx);
    expect(hidden.sort()).toEqual(["mstar-harness-core", "orche", "pm"]);
  });

  test("unreadable settings fall back to the env value", async () => {
    pluginSettingsUnreadable = true;
    process.env.MSTAR_SKILL_LEVEL = "core";
    const { extension, ctx, hidden } = await createHarness();
    await emit(extension, "session_start", ctx);
    expect(hidden.sort()).toEqual(["mstar-harness-core", "orche", "pm"]);
  });

  test("unknown values fall back safely to full", async () => {
    pluginSettings = { skillTier: "bogus" };
    process.env.MSTAR_SKILL_LEVEL = "bogus";
    const { extension, ctx, hidden } = await createHarness();
    await emit(extension, "session_start", ctx);
    expect(hidden).toEqual([]);
    expect(resolveSkillTier(" CORE ")).toBe("core");
    expect(resolveSkillTier("CORE")).toBe("core");
    expect(resolveSkillTier("Full")).toBe("full");
    expect(resolveSkillTier("bogus")).toBe("full");
    expect(resolveSkillTier(undefined)).toBe("full");
  });

  test("session_switch from core back to full unhides previously hidden skills", async () => {
    pluginSettings = { skillTier: "core" };
    const { extension, ctx, hidden, unhidden } = await createHarness();
    await emit(extension, "session_start", ctx);
    expect(hidden.sort()).toEqual(["mstar-harness-core", "orche", "pm"]);
    pluginSettings = { skillTier: "full" };
    await emit(extension, "session_switch", ctx);
    expect(unhidden.sort()).toEqual(["mstar-harness-core", "orche", "pm"]);
  });
});
