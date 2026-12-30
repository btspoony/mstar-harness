import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect } from "effect";
import type { Plugin as EffectPlugin } from "@opencode/plugin/effect";
import type { Context } from "@opencode/plugin/effect/plugin";

import plugin from "./entry";

const tempDirs: string[] = [];
const makeTmpDir = (prefix: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

let previousXdgConfigHome: string | undefined;
let previousOpencodeConfig: string | undefined;
let previousSkillLevel: string | undefined;
let isolatedConfigHome = "";

beforeEach(() => {
  previousXdgConfigHome = process.env.XDG_CONFIG_HOME;
  previousOpencodeConfig = process.env.OPENCODE_CONFIG;
  previousSkillLevel = process.env.MSTAR_SKILL_LEVEL;
  isolatedConfigHome = makeTmpDir("opencode-v2-entry-config-");
  process.env.XDG_CONFIG_HOME = isolatedConfigHome;
  delete process.env.OPENCODE_CONFIG;
  delete process.env.MSTAR_SKILL_LEVEL;
});

afterEach(() => {
  if (previousXdgConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = previousXdgConfigHome;
  if (previousOpencodeConfig === undefined) delete process.env.OPENCODE_CONFIG;
  else process.env.OPENCODE_CONFIG = previousOpencodeConfig;
  if (previousSkillLevel === undefined) delete process.env.MSTAR_SKILL_LEVEL;
  else process.env.MSTAR_SKILL_LEVEL = previousSkillLevel;
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const makeContext = (
  userPreseed: Record<string, Record<string, unknown>> = {},
  options: { projectDir?: string } = {},
) => {
  const projectDir = options.projectDir ?? makeTmpDir("opencode-v2-entry-project-");
  const agents = new Map<string, Record<string, unknown>>([
    ["orchestrator", { name: "Orchestrator", model: "user/provider-model", ...userPreseed["orchestrator"] }],
  ]);
  for (const [id, def] of Object.entries(userPreseed)) {
    if (id !== "orchestrator") agents.set(id, { name: id, ...def });
  }
  const commands = new Map<string, unknown>();
  const skills = new Map<string, unknown>();
  const defaultCalls: Array<string | undefined> = [];
  let agentUpdates = 0;
  let commandAdds = 0;
  let skillAdds = 0;

  return {
    context: {
      location: { directory: projectDir },
      agent: {
        transform: (
          update: (editor: {
            update: (id: string, fn: (agent: Record<string, unknown>) => void) => void;
            default: (id: string | undefined) => void;
          }) => void,
        ) =>
          Effect.sync(() => update({
            update: (id, fn) => {
              agentUpdates += 1;
              const current = agents.get(id) ?? { name: id };
              fn(current);
              agents.set(id, current);
            },
            default: (id) => {
              defaultCalls.push(id);
            },
          })).pipe(Effect.as({ dispose: Effect.void })),
      },
      command: {
        transform: (update: (editor: { add: (definition: { name: string; [key: string]: unknown }) => void }) => void) =>
          Effect.sync(() => update({
            add: (definition) => {
              commandAdds += 1;
              commands.set(definition.name, definition);
            },
          })).pipe(Effect.as({ dispose: Effect.void })),
      },
      skill: {
        transform: (update: (editor: { add: (definition: { name: string; location: string }) => void }) => void) =>
          Effect.sync(() => update({
            add: (definition) => {
              skillAdds += 1;
              skills.set(definition.name, definition);
            },
          })).pipe(Effect.as({ dispose: Effect.void })),
      },
      session: {
        hook: () => Effect.succeed({ dispose: Effect.void }),
      },
      tool: {
        hook: () => Effect.succeed({ dispose: Effect.void }),
      },
    } as unknown as Context,
    projectDir,
    agents,
    commands,
    skills,
    defaultCalls,
    counts: () => ({ agentUpdates, commandAdds, skillAdds }),
  };
};

const runSetup = async (context: Context) => {
  await Effect.runPromise(Effect.scoped((plugin as EffectPlugin).effect(context)));
};

describe("OpenCode V2 native entry registration", () => {
  test("exports the native id and Effect lifecycle without the V1 server key", () => {
    expect(plugin.id).toBe("morning-star-harness");
    expect(typeof plugin.effect).toBe("function");
    expect("server" in plugin).toBe(false);
  });

  test("a preconfigured stricter user permission rule survives registration as the last (winning) rule", async () => {
    const userDeny = { action: "shell", resource: "*", effect: "deny" };
    const fixture = makeContext({
      orchestrator: {
        permissions: [userDeny],
      },
    });
    await runSetup(fixture.context);

    const registered = fixture.agents.get("orchestrator") as {
      permissions?: Array<{ action: string; resource: string; effect: string }>;
    };
    expect(Array.isArray(registered.permissions)).toBe(true);
    const rules = registered.permissions!;
    expect(rules[rules.length - 1]).toEqual(userDeny);
    expect(rules.filter((rule) => rule.effect === "deny" && rule.resource === "*").length).toBeGreaterThanOrEqual(1);
    // Bundled defaults may precede the user rule but must never follow it.
    const userDenyIndex = rules.indexOf(userDeny);
    for (const rule of rules.slice(userDenyIndex + 1)) {
      expect(rule).toEqual(userDeny);
    }
  });

  test("registers bundled assets through editor operations and preserves user agent keys", async () => {
    const fixture = makeContext();
    await runSetup(fixture.context);

    expect(fixture.agents.get("orchestrator")?.model).toBe("user/provider-model");
    expect(fixture.agents.size).toBeGreaterThan(0);
    expect(fixture.commands.size).toBeGreaterThan(0);
    expect(fixture.skills.size).toBeGreaterThan(0);
    expect(fixture.counts().agentUpdates).toBe(fixture.agents.size);
    expect(fixture.counts().commandAdds).toBe(fixture.commands.size);
    expect(fixture.counts().skillAdds).toBe(fixture.skills.size);
    for (const definition of fixture.skills.values()) {
      if (!definition || typeof definition !== "object" || !("path" in definition)) {
        throw new Error("registered skill is missing its package-local path");
      }
      expect(typeof definition.path).toBe("string");
      expect(definition.path).toContain("harness-skills");
    }
  });

  test("default registration exposes full-tier skills while MSTAR_SKILL_LEVEL=core filters to core skills", async () => {
    const fullFixture = makeContext();
    await runSetup(fullFixture.context);
    expect(fullFixture.skills.has("orche")).toBe(true);
    expect(fullFixture.skills.has("pm")).toBe(true);

    process.env.MSTAR_SKILL_LEVEL = "core";
    const coreFixture = makeContext();
    await runSetup(coreFixture.context);
    expect(coreFixture.skills.has("orche")).toBe(false);
    expect(coreFixture.skills.has("pm")).toBe(false);
    expect(coreFixture.skills.has("drt")).toBe(true);
  });

  test("setup replay converges on one registration per stable asset id", async () => {
    const fixture = makeContext();
    await runSetup(fixture.context);
    const firstCounts = fixture.counts();
    await runSetup(fixture.context);

    expect(fixture.agents.size).toBe(firstCounts.agentUpdates);
    expect(fixture.commands.size).toBe(firstCounts.commandAdds);
    expect(fixture.skills.size).toBe(firstCounts.skillAdds);
    expect(fixture.counts().agentUpdates).toBe(firstCounts.agentUpdates * 2);
    expect(fixture.counts().commandAdds).toBe(firstCounts.commandAdds * 2);
    expect(fixture.counts().skillAdds).toBe(firstCounts.skillAdds * 2);
    expect(fixture.agents.get("orchestrator")?.model).toBe("user/provider-model");
  });

  test("selects orchestrator as default when no explicit default_agent is configured", async () => {
    const fixture = makeContext();
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual(["orchestrator"]);
  });

  const explicitConfigCases: Array<[string, (projectDir: string) => { projectDir?: string }]> = [
    ["respects an explicit project default_agent instead of overriding it", (projectDir) => {
      fs.writeFileSync(path.join(projectDir, "opencode.json"), JSON.stringify({ default_agent: "build" }), "utf8");
      return {};
    }],
    ["respects an explicit global default_agent instead of overriding it", () => {
      const globalDir = path.join(isolatedConfigHome, "opencode");
      fs.mkdirSync(globalDir, { recursive: true });
      fs.writeFileSync(path.join(globalDir, "opencode.json"), JSON.stringify({ default_agent: "build" }), "utf8");
      return {};
    }],
    ["respects JSONC comments and trailing commas in project opencode.jsonc", (projectDir) => {
      fs.writeFileSync(
        path.join(projectDir, "opencode.jsonc"),
        `{
          // explicit default agent
          "default_agent": "build", /* block comment */
        }`,
        "utf8",
      );
      return {};
    }],
    ["respects an explicit default_agent in .opencode/opencode.json", (projectDir) => {
      const projectConfigDir = path.join(projectDir, ".opencode");
      fs.mkdirSync(projectConfigDir, { recursive: true });
      fs.writeFileSync(path.join(projectConfigDir, "opencode.json"), JSON.stringify({ default_agent: "build" }), "utf8");
      return {};
    }],
    ["respects an explicit default_agent in an ancestor directory config", () => {
      const outerDir = makeTmpDir("opencode-v2-entry-ancestor-");
      const projectDir = path.join(outerDir, "nested", "project");
      fs.mkdirSync(projectDir, { recursive: true });
      fs.writeFileSync(path.join(outerDir, "opencode.json"), JSON.stringify({ default_agent: "build" }), "utf8");
      return { projectDir };
    }],
    ["respects an explicit global default_agent in opencode.jsonc", () => {
      const globalDir = path.join(isolatedConfigHome, "opencode");
      fs.mkdirSync(globalDir, { recursive: true });
      fs.writeFileSync(
        path.join(globalDir, "opencode.jsonc"),
        `{
          "default_agent": "build", // trailing comma next
        }`,
        "utf8",
      );
      return {};
    }],
    ["respects an explicit default_agent in OPENCODE_CONFIG", () => {
      const configFile = path.join(makeTmpDir("opencode-v2-entry-env-"), "custom-config.jsonc");
      fs.writeFileSync(configFile, `{ "default_agent": "build", }`, "utf8");
      process.env.OPENCODE_CONFIG = configFile;
      return {};
    }],
  ];

  test.each(explicitConfigCases)("%s", async (_name, prepare) => {
    const projectDir = makeTmpDir("opencode-v2-entry-project-");
    const prepared = prepare(projectDir);
    const fixture = makeContext({}, { projectDir: prepared.projectDir ?? projectDir });
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual([]);
  });

  test("treats malformed config without a usable default_agent as unset", async () => {
    const fixture = makeContext();
    fs.writeFileSync(path.join(fixture.projectDir, "opencode.json"), "{not json", "utf8");
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual(["orchestrator"]);
  });

  test("loads workspace .agents/skills without colliding with bundled skills or following symlinks", async () => {
    const projectDir = makeTmpDir("opencode-v2-ws-skills-");
    const outsideDir = makeTmpDir("opencode-v2-ws-outside-");
    const repoSkillDir = path.join(projectDir, ".agents", "skills", "repo-local-guide");
    fs.mkdirSync(repoSkillDir, { recursive: true });
    fs.writeFileSync(
      path.join(repoSkillDir, "SKILL.md"),
      "---\nname: repo-local-guide\ndescription: Repo local guide.\n---\n\n# Repo Local Guide\n",
      "utf8",
    );
    const collidingDir = path.join(projectDir, ".agents", "skills", "mstar-harness-core");
    fs.mkdirSync(collidingDir, { recursive: true });
    fs.writeFileSync(
      path.join(collidingDir, "SKILL.md"),
      "---\nname: mstar-harness-core\ndescription: Colliding copy.\n---\n\n# Colliding Copy\n",
      "utf8",
    );
    const collidingCoreDir = path.join(projectDir, ".agents", "skills", "mstar-coding-behavior");
    fs.mkdirSync(collidingCoreDir, { recursive: true });
    fs.writeFileSync(
      path.join(collidingCoreDir, "SKILL.md"),
      "---\nname: mstar-coding-behavior\ndescription: Colliding core copy.\n---\n\n# Colliding Core Copy\n",
      "utf8",
    );
    const escapedDir = path.join(outsideDir, "escaped");
    fs.mkdirSync(escapedDir, { recursive: true });
    fs.writeFileSync(
      path.join(escapedDir, "SKILL.md"),
      "---\nname: escaped\ndescription: Escaped symlink.\n---\n\n# Escaped\n",
      "utf8",
    );
    fs.symlinkSync(escapedDir, path.join(projectDir, ".agents", "skills", "escaped"));

    const unreadableDir = path.join(projectDir, ".agents", "skills", "unreadable-skill");
    fs.mkdirSync(unreadableDir, { recursive: true });
    const unreadableFile = path.join(unreadableDir, "SKILL.md");
    fs.writeFileSync(unreadableFile, "---\nname: unreadable-skill\ndescription: Unreadable.\n---\n\n# Hidden\n", "utf8");
    const canChmod = typeof process.getuid === "function" && process.getuid() !== 0;
    if (canChmod) fs.chmodSync(unreadableFile, 0o000);

    try {
      const fixture = makeContext({}, { projectDir });
      await runSetup(fixture.context);

      const localSkill = fixture.skills.get("repo-local-guide") as { path?: string; content?: string } | undefined;
      expect(localSkill).toBeDefined();
      expect(localSkill!.path).toBe(path.join(repoSkillDir, "SKILL.md"));
      expect(localSkill!.content).toContain("# Repo Local Guide");

      expect(fixture.skills.has("escaped")).toBe(false);
      if (canChmod) expect(fixture.skills.has("unreadable-skill")).toBe(false);

      const bundledHarnessCore = fixture.skills.get("mstar-harness-core") as { path?: string; content?: string } | undefined;
      expect(bundledHarnessCore).toBeDefined();
      expect(bundledHarnessCore!.path).toContain("harness-skills");
      expect(bundledHarnessCore!.content).not.toContain("# Colliding Copy");

      const bundledCore = fixture.skills.get("mstar-coding-behavior") as { path?: string; content?: string } | undefined;
      expect(bundledCore).toBeDefined();
      expect(bundledCore!.path).toContain("harness-skills");
      expect(bundledCore!.content).not.toContain("# Colliding Core Copy");
    } finally {
      if (canChmod) fs.chmodSync(unreadableFile, 0o644);
    }
  });
});
