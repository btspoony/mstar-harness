import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, resolve, join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { Tool } from "@opencode/schema/tool";
import type { Context } from "@opencode/plugin/effect/plugin";
import type { SessionContext } from "@opencode/plugin/effect/session";
import type { ToolHooks } from "@opencode/plugin/effect/tool";
import plugin from "../dist/mstar.js";

type ContextMessage = SessionContext["messages"][number];
type ContextEvent = Pick<SessionContext, "messages" | "system">;
type ExecuteBeforeEvent = ToolHooks["execute.before"];
type ToolHook = (event: ExecuteBeforeEvent) => Effect.Effect<void, Tool.Error>;
type HostCommand = {
  name: string;
  execute: (input: {
    sessionID: string;
    prompt: { text: string; files: unknown[]; agents: unknown[]; skills: unknown[] };
    delivery: string;
  }) => Effect.Effect<void>;
};

const message = (role: ContextMessage["role"], text = "hello"): ContextMessage => ({
  role,
  content: [{ type: "text", text }],
});

const tempDirs: string[] = [];
const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function hostFixture() {
  const agents: Record<string, Record<string, unknown>> = {};
  const commands: Record<string, HostCommand> = {};
  const skills: Record<string, { id: string; name: string; path: string; content: string }> = {};
  const sessionHooks: Record<string, (event: ContextEvent) => Effect.Effect<void>> = {};
  const toolHooks: Array<{ kind: string; handler: ToolHook }> = [];
  const registrations: Array<{ dispose: Effect.Effect<void> }> = [];
  const prompts: Array<Record<string, unknown>> = [];
  const defaultCalls: Array<string | undefined> = [];
  const projectDir = makeTempDir("opencode-v2-integration-project-");
  const configHome = makeTempDir("opencode-v2-integration-config-");
  const context = {
    location: { directory: projectDir },
    agent: { transform: (edit: (editor: {
      update: (id: string, update: (current: Record<string, unknown>) => void) => void;
      default: (id: string | undefined) => void;
    }) => void) =>
      Effect.sync(() => edit({
        update: (id, update) => {
          const current = agents[id] ?? {};
          update(current);
          agents[id] = current;
        },
        default: (id) => {
          defaultCalls.push(id);
        },
      })) },
    command: { transform: (edit: (editor: { add: (command: HostCommand) => void }) => void) =>
      Effect.sync(() => edit({ add: (command) => { commands[command.name] = command; } })) },
    skill: { transform: (edit: (editor: { add: (skill: (typeof skills)[string]) => void }) => void) =>
      Effect.sync(() => edit({ add: (skill) => { skills[skill.id] = skill; } })) },
    session: {
      hook: (kind: string, handler: (event: ContextEvent) => Effect.Effect<void>) =>
        Effect.sync(() => {
          sessionHooks[kind] = handler;
          const registration = {
            dispose: Effect.sync(() => {
              if (sessionHooks[kind] === handler) delete sessionHooks[kind];
            }),
          };
          registrations.push(registration);
          return registration;
        }),
      prompt: (input: Record<string, unknown>) => Effect.sync(() => { prompts.push(input); }),
    },
    tool: { hook: (kind: string, handler: ToolHook) =>
      Effect.sync(() => {
        const entry = { kind, handler };
        toolHooks.push(entry);
        const registration = {
          dispose: Effect.sync(() => {
            const index = toolHooks.indexOf(entry);
            if (index >= 0) toolHooks.splice(index, 1);
          }),
        };
        registrations.push(registration);
        return registration;
      }) },
  } as unknown as Context;
  return { context, agents, commands, skills, sessionHooks, toolHooks, prompts, registrations, defaultCalls, projectDir, configHome };
}

async function setup(fixture: ReturnType<typeof hostFixture>) {
  for (const registration of fixture.registrations.splice(0)) {
    await Effect.runPromise(registration.dispose);
  }
  const previousConfigHome = process.env.XDG_CONFIG_HOME;
  const previousConfig = process.env.OPENCODE_CONFIG;
  process.env.XDG_CONFIG_HOME = fixture.configHome;
  delete process.env.OPENCODE_CONFIG;
  try {
    await Effect.runPromise(Effect.scoped(plugin.effect(fixture.context)));
  } finally {
    if (previousConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousConfigHome;
    if (previousConfig === undefined) delete process.env.OPENCODE_CONFIG;
    else process.env.OPENCODE_CONFIG = previousConfig;
  }
}

const validAssignment = [
  "---",
  "enforcement: hard",
  "execute_as: fullstack-dev",
  "delegation: forbidden",
  "task_category: logic",
  "task_budget: one implementer round",
  "working_branch: feature/integration-fixture",
  "---",
  "",
  "## Assignment",
  "",
  "Do the thing, evidence-first.",
].join("\n");

const dispatchEvent = (caller: string, target: string, prompt: unknown, id = "call-1"): ExecuteBeforeEvent => ({
  tool: "subagent",
  sessionID: "session-1" as ExecuteBeforeEvent["sessionID"],
  agent: caller as ExecuteBeforeEvent["agent"],
  messageID: "message-1" as ExecuteBeforeEvent["messageID"],
  id: id as ExecuteBeforeEvent["id"],
  input: { agent: target, description: "dispatch", prompt },
});

describe("built OpenCode V2 package integration", () => {
  test("registers orchestrator primary overlay and spawnable leaf role", async () => {
    const fixture = hostFixture();
    await setup(fixture);
    expect(plugin.id).toBe("morning-star-harness");
    expect(fixture.agents["orchestrator"]).toMatchObject({ mode: "primary", name: "Orchestrator" });
    expect(fixture.agents["fullstack-dev"]).toMatchObject({ mode: "subagent" });
    expect(fixture.agents["project-manager"]).toBeUndefined();
    expect(fixture.agents["drt"]).toBeUndefined();
    expect(fixture.defaultCalls).toEqual(["orchestrator"]);
  });

  test("default full exposes drt, pm, and pm-iteration", async () => {
    const fixture = hostFixture();
    await setup(fixture);
    expect(fixture.agents["orchestrator"]).toMatchObject({ mode: "primary", name: "Orchestrator" });
    expect(fixture.skills.drt).toBeDefined();
    expect(fixture.skills.pm).toBeDefined();
    expect(fixture.skills["pm-iteration"]).toBeDefined();
    expect(fixture.agents["project-manager"]).toBeUndefined();
  });

  test("MSTAR_SKILL_LEVEL=core filters pm/pm-iteration while keeping drt", async () => {
    const previousLevel = process.env.MSTAR_SKILL_LEVEL;
    process.env.MSTAR_SKILL_LEVEL = "core";
    try {
      const fixture = hostFixture();
      await setup(fixture);
      expect(fixture.skills.drt).toBeDefined();
      expect(fixture.skills.pm).toBeUndefined();
      expect(fixture.skills["pm-iteration"]).toBeUndefined();
    } finally {
      if (previousLevel === undefined) delete process.env.MSTAR_SKILL_LEVEL;
      else process.env.MSTAR_SKILL_LEVEL = previousLevel;
    }
  });

  test("registers a bundled command with its template through the built entry", async () => {
    const fixture = hostFixture();
    await setup(fixture);
    const command = fixture.commands["amazing-audit"];
    expect(command).toBeDefined();
    if (!command) return;
    await Effect.runPromise(command.execute({
      sessionID: "session-1",
      prompt: { text: "audit this repository", files: [], agents: [], skills: [] },
      delivery: "default",
    }));
    const text = fixture.prompts[0]?.text;
    expect(typeof text).toBe("string");
    if (typeof text !== "string") return;
    const userPrompt = "audit this repository";
    expect(text.length).toBeGreaterThan(userPrompt.length);
    expect(text.endsWith(`\n\n${userPrompt}`)).toBe(true);
    expect(fixture.prompts[0]?.agents).toEqual([{ name: "code-reviewer" }]);
  });

  test("no iteration-* command ships alongside the registered skills", async () => {
    const fixture = hostFixture();
    await setup(fixture);
    expect(fixture.commands["iteration-start"]).toBeUndefined();
    expect(fixture.commands["iteration-drive"]).toBeUndefined();
    expect(fixture.commands["iteration-loop"]).toBeUndefined();
  });

  test("resolves and reads nested role references from the registered skill location", async () => {
    const fixture = hostFixture();
    await setup(fixture);
    const skill = fixture.skills["mstar-verification"];
    expect(skill).toBeDefined();
    if (!skill) return;

    const skillSource = readFileSync(skill.path, "utf8");
    // Only a reference this skill owns: a path preceded by another skill's name
    // (`mstar-harness-core/references/…`) is a cross-skill citation and does not
    // resolve under this skill's directory.
    // see skills/mstar-verification/SKILL.md
    const reference = [...skillSource.matchAll(/(?:^|[^/\w-])(references\/[\w./-]+\.md)/gm)]
      .map((match) => match[1]!)
      .find((candidate) => existsSync(resolve(dirname(skill.path), candidate)));
    expect(reference).toBeDefined();
    if (!reference) return;

    const previousCwd = process.cwd();
    const consumerCwd = mkdtempSync(join(tmpdir(), "opencode-v2-consumer-"));
    try {
      const decoy = join(consumerCwd, reference);
      mkdirSync(dirname(decoy), { recursive: true });
      writeFileSync(decoy, "consumer cwd decoy");
      process.chdir(consumerCwd);

      expect(isAbsolute(skill.path)).toBe(true);
      const packageReference = resolve(dirname(skill.path), reference);
      const nestedContent = readFileSync(packageReference, "utf8");
      expect(nestedContent).not.toBe("consumer cwd decoy");
      expect(nestedContent.length).toBeGreaterThan(0);
    } finally {
      process.chdir(previousCwd);
      rmSync(consumerCwd, { recursive: true, force: true });
    }
  });

  test("registers bootstrap alongside editors and injects it once", async () => {
    const fixture = hostFixture();
    await setup(fixture);
    const event: ContextEvent = { messages: [message("user")], system: [] };
    await Effect.runPromise(fixture.sessionHooks.context!(event));
    await Effect.runPromise(fixture.sessionHooks.context!(event));
    expect(event.messages[0]?.content.filter((part) =>
      part.type === "text" && part.text.includes("<IMPORTANT_FOR_HARNESS>"),
    )).toHaveLength(1);
    expect(fixture.sessionHooks.context).toBeDefined();
  });

  test("refuses recursive dispatch and authority writes while admitted paths remain usable", async () => {
    const fixture = hostFixture();
    const previousCwd = process.cwd();
    const root = mkdtempSync(join(tmpdir(), "opencode-v2-integration-"));
    try {
      mkdirSync(join(root, ".mstar", "projects", "_default"), { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
      writeFileSync(join(root, ".gitignore"), ".mstar/\n");
      writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=hard\n");
      execFileSync("git", ["add", ".gitignore", ".mstarc"], { cwd: root });
      execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "-m", "init"], { cwd: root });
      writeFileSync(join(root, ".mstar", "status.json"), JSON.stringify({ version: 2, updated_at: "2026-10-10", workflows: [] }));
      writeFileSync(join(root, ".mstar", "store.db"), "fixture");
      process.chdir(root);
      await setup(fixture);
      const [dispatchGate, writeGate] = fixture.toolHooks.map(({ handler }) => handler);
      expect(dispatchGate).toBeDefined();
      expect(writeGate).toBeDefined();
      await Effect.runPromise(dispatchGate!(dispatchEvent("orchestrator", "fullstack-dev", validAssignment)));
      expect(fixture.agents["fullstack-dev"]).toBeDefined();
      await expect(Effect.runPromise(dispatchGate!(dispatchEvent("fullstack-dev", "architect", validAssignment))))
        .rejects.toMatchObject({ _tag: "Tool.Error" });
      const refusedWrite: ExecuteBeforeEvent = {
        tool: "write",
        sessionID: "session-1" as ExecuteBeforeEvent["sessionID"],
        agent: "orchestrator" as ExecuteBeforeEvent["agent"],
        messageID: "message-2" as ExecuteBeforeEvent["messageID"],
        id: "call-2" as ExecuteBeforeEvent["id"],
        input: { path: resolve(root, ".mstar/store.db"), content: "unauthorized" },
      };
      await expect(Effect.runPromise(writeGate!(refusedWrite))).rejects.toMatchObject({ _tag: "Tool.Error" });
      const admittedEdit: ExecuteBeforeEvent = {
        ...refusedWrite,
        tool: "edit",
        id: "call-3" as ExecuteBeforeEvent["id"],
        input: { path: join(root, "admitted.md"), oldString: "before", newString: "after" },
      };
      await expect(Effect.runPromise(writeGate!(admittedEdit))).resolves.toBeUndefined();

      const command = fixture.commands["amazing-audit"];
      expect(command).toBeDefined();
      if (!command) return;
      await Effect.runPromise(command.execute({
        sessionID: "session-1",
        prompt: { text: "post-refusal audit", files: [], agents: [], skills: [] },
        delivery: "default",
      }));
      const commandText = fixture.prompts.at(-1)?.text;
      expect(typeof commandText).toBe("string");
      if (typeof commandText !== "string") return;
      expect(commandText.endsWith("\n\npost-refusal audit")).toBe(true);

      const drtSkill = fixture.skills.drt;
      expect(drtSkill).toBeDefined();
      if (!drtSkill) return;
      const drtSource = readFileSync(drtSkill.path, "utf8");
      expect(drtSource).toContain("name: drt");
    } finally {
      process.chdir(previousCwd);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("replaying setup converges assets and hook registrations", async () => {
    const fixture = hostFixture();
    await setup(fixture);
    const first = {
      agentIds: Object.keys(fixture.agents).sort(),
      commandNames: Object.keys(fixture.commands).sort(),
      skillIds: Object.keys(fixture.skills).sort(),
      sessionHookNames: Object.keys(fixture.sessionHooks).sort(),
      toolHookCount: fixture.toolHooks.length,
    };
    await setup(fixture);
    expect({
      agentIds: Object.keys(fixture.agents).sort(),
      commandNames: Object.keys(fixture.commands).sort(),
      skillIds: Object.keys(fixture.skills).sort(),
      sessionHookNames: Object.keys(fixture.sessionHooks).sort(),
      toolHookCount: fixture.toolHooks.length,
    }).toEqual(first);
  });
});
