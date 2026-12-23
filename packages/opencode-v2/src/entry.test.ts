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
let isolatedConfigHome = "";

beforeEach(() => {
  previousXdgConfigHome = process.env.XDG_CONFIG_HOME;
  previousOpencodeConfig = process.env.OPENCODE_CONFIG;
  isolatedConfigHome = makeTmpDir("opencode-v2-entry-config-");
  process.env.XDG_CONFIG_HOME = isolatedConfigHome;
  delete process.env.OPENCODE_CONFIG;
});

afterEach(() => {
  if (previousXdgConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = previousXdgConfigHome;
  if (previousOpencodeConfig === undefined) delete process.env.OPENCODE_CONFIG;
  else process.env.OPENCODE_CONFIG = previousOpencodeConfig;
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

  test("respects an explicit project default_agent instead of overriding it", async () => {
    const fixture = makeContext();
    fs.writeFileSync(
      path.join(fixture.projectDir, "opencode.json"),
      JSON.stringify({ default_agent: "build" }),
      "utf8",
    );
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual([]);
  });

  test("respects an explicit global default_agent instead of overriding it", async () => {
    const globalDir = path.join(isolatedConfigHome, "opencode");
    fs.mkdirSync(globalDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalDir, "opencode.json"),
      JSON.stringify({ default_agent: "build" }),
      "utf8",
    );
    const fixture = makeContext();
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual([]);
  });

  test("respects JSONC comments and trailing commas in project opencode.jsonc", async () => {
    const fixture = makeContext();
    fs.writeFileSync(
      path.join(fixture.projectDir, "opencode.jsonc"),
      `{
        // explicit default agent
        "default_agent": "build", /* block comment */
      }`,
      "utf8",
    );
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual([]);
  });

  test("respects an explicit default_agent in .opencode/opencode.json", async () => {
    const fixture = makeContext();
    const projectConfigDir = path.join(fixture.projectDir, ".opencode");
    fs.mkdirSync(projectConfigDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectConfigDir, "opencode.json"),
      JSON.stringify({ default_agent: "build" }),
      "utf8",
    );
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual([]);
  });

  test("respects an explicit default_agent in an ancestor directory config", async () => {
    const outerDir = makeTmpDir("opencode-v2-entry-ancestor-");
    const projectDir = path.join(outerDir, "nested", "project");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(outerDir, "opencode.json"),
      JSON.stringify({ default_agent: "build" }),
      "utf8",
    );
    const fixture = makeContext({}, { projectDir });
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual([]);
  });

  test("respects an explicit global default_agent in opencode.jsonc", async () => {
    const globalDir = path.join(isolatedConfigHome, "opencode");
    fs.mkdirSync(globalDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalDir, "opencode.jsonc"),
      `{
        "default_agent": "build", // trailing comma next
      }`,
      "utf8",
    );
    const fixture = makeContext();
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual([]);
  });

  test("respects an explicit default_agent in OPENCODE_CONFIG", async () => {
    const configFile = path.join(makeTmpDir("opencode-v2-entry-env-"), "custom-config.jsonc");
    fs.writeFileSync(configFile, `{ "default_agent": "build", }`, "utf8");
    process.env.OPENCODE_CONFIG = configFile;
    const fixture = makeContext();
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual([]);
  });

  test("treats malformed config without a usable default_agent as unset", async () => {
    const fixture = makeContext();
    fs.writeFileSync(path.join(fixture.projectDir, "opencode.json"), "{not json", "utf8");
    await runSetup(fixture.context);
    expect(fixture.defaultCalls).toEqual(["orchestrator"]);
  });
});
