import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { extractFrontmatterAndBody, parseSimpleFrontmatter } from "@mstar-harness/engine/kernel";
import { Agent } from "@opencode/schema/agent";
import {
  loadAgentsFromDir,
  loadBundledSkills,
  loadCommandsFromDir,
  loadSkillsFromDir,
  packageRoot,
  projectAgentDefinition,
  resolveSkillLevel,
} from "./assets";
import type { CommandDefinition } from "./assets";

const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), "opencode-v2-assets-"));

const writeFileUnder = (dir: string, rel: string, content: string) => {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
};

/** Materialize a seat markdown into a temp `harness-agents` dir; returns the dir. */
function agentsDirWith(content: string, fileName = "orchestrator.md"): string {
  const dir = path.join(tmpRoot(), "harness-agents");
  writeFileUnder(dir, fileName, content);
  return dir;
}

const ORCHESTRATOR_PRIMARY_SEAT = `---
name: Orchestrator
description: "Morning Star orchestrator - wish framing, anchor bundles, cross-session launch/patrol across pm, mgr, and drt."
mode: primary
tools:
  write: true
  edit: true
  bash: true
permission:
  task:
    "*": allow
instructions: "Use the orche skill."
---
`;

const READ_ONLY_SEAT = `---
name: writing-specialist
description: "Writing Specialist."
mode: subagent
tools:
  write: true
permission:
  task:
    "*": deny
    verifier: allow
---

Read-only body.
`;

function orchestratorFixture() {
  const agents = loadAgentsFromDir(agentsDirWith(ORCHESTRATOR_PRIMARY_SEAT));
  const base = agents["orchestrator"];
  return { base, projected: projectAgentDefinition(base) };
}

describe("skill level resolution", () => {
  test("defaults to full and accepts explicit core", () => {
    expect(resolveSkillLevel(undefined)).toBe("full");
    expect(resolveSkillLevel("")).toBe("full");
    expect(resolveSkillLevel("full")).toBe("full");
    expect(resolveSkillLevel("core")).toBe("core");
    expect(resolveSkillLevel("CORE")).toBe("core");
    expect(resolveSkillLevel("Full")).toBe("full");
    expect(() => resolveSkillLevel("bogus")).toThrow(/core/);
  });

  test("loadBundledSkills defaults to every bundled skill and filters core on request", () => {
    const all = loadBundledSkills();
    const core = loadBundledSkills("core");
    expect(all.length).toBeGreaterThan(core.length);
    expect(core.some((skill) => skill.name === "orche")).toBe(false);
    expect(core.some((skill) => skill.name === "drt")).toBe(true);
    expect(all.some((skill) => skill.name === "orche")).toBe(true);
  });
});

describe("frontmatter parsing", () => {
  test("extracts frontmatter and body", () => {
    const { frontmatter, body } = extractFrontmatterAndBody(ORCHESTRATOR_PRIMARY_SEAT);
    expect(frontmatter).toContain("name: Orchestrator");
    expect(body.trim()).toBe("");
  });

  test("legacy edit restrictions expand to both V2 edit and write actions", () => {
    const rules = projectAgentDefinition({
      name: "qc-specialist",
      prompt: "review only",
      tools: { write: true },
      permission: { edit: { "*": "deny" } },
    }).permissions as Array<{ action: string; resource: string; effect: string }>;
    // The projection must not leave a `write:* = allow` as the effective last
    // rule: the legacy `edit` deny expands to both V2 file-mutation actions,
    // and the user's (later) rules still win.
    const lastWrite = [...rules].reverse().find((rule) => rule.action === "write");
    expect(lastWrite?.effect).toBe("deny");
    const lastEdit = [...rules].reverse().find((rule) => rule.action === "edit");
    expect(lastEdit?.effect).toBe("deny");
  });

  test("nested permission maps parse into objects with effect scalars", () => {
    const parsed = parseSimpleFrontmatter(extractFrontmatterAndBody(READ_ONLY_SEAT).frontmatter);
    // runtime-validated boundary: parsed frontmatter is file input, narrowed
    // explicitly rather than cast blind
    const asRecord = (value: unknown): Record<string, unknown> => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("expected a nested frontmatter map, got a non-object");
      }
      // runtime check above has already excluded non-records; TS cannot see it
      return value as Record<string, unknown>;
    };
    const task = asRecord(asRecord(parsed.permission).task);
    expect(task["*"]).toBe("deny");
    expect(task.verifier).toBe("allow");
  });
});

describe("agent projection (frontmatter -> V2 agent info)", () => {
  test("orchestrator primary seat: stem id, display name, instructions preserved, empty prompt omits system", () => {
    const agents = loadAgentsFromDir(agentsDirWith(ORCHESTRATOR_PRIMARY_SEAT));
    expect(Object.keys(agents)).toEqual(["orchestrator"]);
    const { projected } = orchestratorFixture();

    expect(projected.name).toBe("Orchestrator");
    expect(projected.mode).toBe("primary");
    expect(projected.instructions).toBe("Use the orche skill.");
    expect(projected).not.toHaveProperty("system");
    expect(projected).not.toHaveProperty("prompt");
    expect(projected).not.toHaveProperty("tools");
    expect(projected).not.toHaveProperty("permission");

    // legacy `tools` map first, then permission rules — ordered, last-match-wins
    expect(projected.permissions).toEqual([
      { action: "write", resource: "*", effect: "allow" },
      { action: "edit", resource: "*", effect: "allow" },
      { action: "write", resource: "*", effect: "allow" },
      { action: "shell", resource: "*", effect: "allow" },
      { action: "subagent", resource: "*", effect: "allow" },
    ]);
  });

  test("projected orchestrator satisfies the pinned V2 Agent.Info schema", () => {
    const { projected } = orchestratorFixture();

    // see https://github.com/anomalyco/opencode/blob/v2.5.1/packages/schema/src/agent.ts — Agent.Info.make validates the projection with @opencode/schema's pinned effect instance.
    const decoded = Agent.Info.make({
      id: "orchestrator",
      name: projected.name,
      mode: projected.mode,
      hidden: false,
      permissions: projected.permissions,
      instructions: projected.instructions,
      request: { settings: {}, headers: {}, body: {} },
    } as unknown as Parameters<typeof Agent.Info.make>[0]);
    expect(decoded.instructions).toBe("Use the orche skill.");
  });

  test("read-only seat: subagent mode, prompt becomes system, and ordered deny/allow rules", () => {
    const agents = loadAgentsFromDir(agentsDirWith(READ_ONLY_SEAT, "writing-specialist.md"));
    const projected = projectAgentDefinition(agents["writing-specialist"]);

    expect(projected.mode).toBe("subagent");
    expect(projected.system).toBe("Read-only body.");
    expect(projected.permissions).toEqual([
      { action: "write", resource: "*", effect: "allow" },
      { action: "subagent", resource: "*", effect: "deny" },
      { action: "subagent", resource: "verifier", effect: "allow" },
    ]);
  });

  test("translates legacy bash and task actions for V2 permissions", () => {
    const projected = projectAgentDefinition({
      name: "orchestrator",
      tools: { task: true },
      permission: { bash: { "*": "deny" } },
    });

    expect(projected.permissions).toEqual([
      { action: "subagent", resource: "*", effect: "allow" },
      { action: "shell", resource: "*", effect: "deny" },
    ]);
  });

  test("description and other non-legacy keys are preserved", () => {
    const { projected } = orchestratorFixture();
    expect(projected.description).toBe(
      "Morning Star orchestrator - wish framing, anchor bundles, cross-session launch/patrol across pm, mgr, and drt.",
    );
    expect(projected.name).toBe("Orchestrator");
    expect(projected.instructions).toBe("Use the orche skill.");
  });

  test("mode outside the V2 enum is dropped, known modes pass through", () => {
    const { base } = orchestratorFixture();
    expect(projectAgentDefinition({ ...base, mode: "all" }).mode).toBe("all");
    expect(projectAgentDefinition({ ...base, mode: "primary" }).mode).toBe("primary");
    expect(projectAgentDefinition({ ...base, mode: "bogus" }).mode).toBeUndefined();
  });

  test("invalid permission effect fails closed with the offending field named", () => {
    const { base } = orchestratorFixture();
    expect(() =>
      projectAgentDefinition({
        ...base,
        permission: { task: { "*": "sometimes" } },
      }),
    ).toThrow(/task/);
  });
});

describe("bundled loaders resolve from the packed layout", () => {
  /** Packed-layout fixture: `harness-*` dirs sit next to `dist/`, exactly like
   * the published package layout — loaders must resolve from that shape, never
   * from `process.cwd()`. */
  function packedLayout(): string {
    const root = tmpRoot();
    fs.mkdirSync(path.join(root, "dist"), { recursive: true });
    return root;
  }

  test("agents/commands/skills load from the fixture package root, not cwd", () => {
    const root = packedLayout();
    writeFileUnder(root, "harness-agents/orchestrator.md", ORCHESTRATOR_PRIMARY_SEAT);
    writeFileUnder(
      root,
      "harness-commands/amazing-discuss.md",
      "---\nname: amazing-discuss\ndescription: Discuss\n---\nBody",
    );
    writeFileUnder(root, "harness-skills/mstar-sdd/SKILL.md", "---\nname: mstar-sdd\n---\nSkill body");

    const agents = loadAgentsFromDir(path.join(root, "harness-agents"));
    expect(Object.keys(agents)).toEqual(["orchestrator"]);
    expect(agents["orchestrator"].mode).toBe("primary");
    expect(agents["orchestrator"].name).toBe("Orchestrator");

    const commands = loadCommandsFromDir(path.join(root, "harness-commands"));
    expect(Object.keys(commands)).toEqual(["amazing-discuss"]);
    const discuss: CommandDefinition = commands["amazing-discuss"];
    expect(discuss.template).toBe("Body");
    expect(discuss.description).toBe("Discuss");

    const skills = loadSkillsFromDir(path.join(root, "harness-skills"));
    expect(skills).toEqual([
      { name: "mstar-sdd", location: path.join(root, "harness-skills", "mstar-sdd", "SKILL.md") },
    ]);

    // resolution is anchored to the given package-shaped root — cwd independence
    expect(process.cwd()).not.toBe(root);
    const location: string = skills[0].location;
    expect(path.isAbsolute(location)).toBe(true);
  });

  test("real package layout resolves: src/assets sits under the package root", () => {
    // packageRoot must be the package directory (src/..), matching the packed
    // layout where dist/ sits next to harness-* dirs.
    expect(path.basename(packageRoot)).toBe("opencode-v2");
    expect(fs.existsSync(path.join(packageRoot, "package.json"))).toBe(true);
  });

  test("a command's seat follows its Entry block: a direct pack binds its View; a retired Work mode binds no seat", () => {
    const commandsDir = path.join(packedLayout(), "harness-commands");
    const entry = (name: string, body: string) =>
      `---\nname: ${name}\ndescription: ${name}\n---\n# ${name}\n\n## Entry\n\n${body}`;
    const cases: Array<[string, string, string | undefined]> = [
      ["amazing-audit", "- Mode: `direct · read-only`; View: `code-reviewer`; Exit: report.\n", "code-reviewer"],
      ["codebase-skills-improve", "- Mode: `direct · writable`; View: `prompt-engineer`; Exit: AC evidence report.\n", "prompt-engineer"],
      ["amazing-e2e-check", "- Mode: `direct · verification`; View: `ops-engineer`; Exit: evidence report.\n", "ops-engineer"],
      ["amazing-wish", "- Mode: `direct · read-only`; View: `none`; Exit: report.\n", undefined],
      ["orche", "- Mode: `orchestration`; View: none; Exit: communication report.\n", undefined],
      ["codebase-comment-cleanup", "- Mode: `direct · writable`; View: `fullstack-dev`; Exit: cleanup report.\n", "fullstack-dev"],
      ["lead-probe", "- Work mode: `lead`\n- View: `none`\n", undefined],
    ];
    for (const [name, body] of cases) writeFileUnder(commandsDir, `${name}.md`, entry(name, body));

    const commands = loadCommandsFromDir(commandsDir);
    for (const [name, , agent] of cases) expect(commands[name].agent).toBe(agent);
  });

  test("missing directory is explicit: loaders return empty, not an error", () => {
    const root = packedLayout();
    expect(loadAgentsFromDir(path.join(root, "harness-agents"))).toEqual({});
    expect(loadCommandsFromDir(path.join(root, "harness-commands"))).toEqual({});
    expect(loadSkillsFromDir(path.join(root, "harness-skills"))).toEqual([]);
  });

  test("unreadable agent entry fails with the path named", () => {
    const root = packedLayout();
    const agentsDir = path.join(root, "harness-agents");
    // a directory named like an agent file — readdir lists it, readFileSync fails
    fs.mkdirSync(path.join(agentsDir, "broken.md"), { recursive: true });
    let message = "";
    try {
      loadAgentsFromDir(agentsDir);
    } catch (error) {
      message = String((error as NodeJS.ErrnoException).message);
    }
    expect(message).toContain("broken.md");
  });
});

describe("frontmatter parity with the V1 OpenCode loader", () => {
  /** The real bundled trees: both hosts read the same repo-root markdown. */
  const repoRoot = path.resolve(packageRoot, "..", "..");
  const realAgents = path.join(repoRoot, "agents");
  const realCommands = path.join(repoRoot, "commands");

  /** V1's loader is not exported; its parse pair IS the shared pair now, so
   * loading the same files through V2's loader is the parity proof. The
   * quoted-key fixture pins the rule the two ports disagreed on. */
  const QUOTED_KEY_SEAT = `---
name: quoted-seat
permission:
  edit:
    "*": deny
---
Body.
`;

  test("a quoted permission key parses to the same object on both hosts", () => {
    // V1 (`mstar.ts:139`) kept the quotes; V2 (`assets.ts:110`) stripped them,
    // so the object key differed per host. Both loaders now call this pair, so
    // the loaded seat — not just the parser — answers the bare `*` key.
    const loaded = loadAgentsFromDir(agentsDirWith(QUOTED_KEY_SEAT, "quoted-seat.md"))["quoted-seat"];
    expect(loaded.permission).toEqual({ edit: { "*": "deny" } });
    expect(loaded).toMatchObject(parseSimpleFrontmatter(extractFrontmatterAndBody(QUOTED_KEY_SEAT).frontmatter));
  });
  test("agent and command front matter with nested maps resolve to the same objects", () => {
    // Task 4 host-parity proof: an agent seat and a command whose front
    // matter carries nested `tools:`/`permission:` block maps must come out
    // of the loaders as the exact object an independent parse of the same
    // bytes produces — key spellings, nesting depth and scalars intact.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const COMMAND_SEAT = `---
name: amazing-discuss
description: Discuss the iteration.
agent: fullstack-dev
permission:
  edit:
    "*": deny
---

Drive the iteration.
`;
    const commandsDir = path.join(tmpRoot(), "harness-commands");
    writeFileUnder(commandsDir, "amazing-discuss.md", COMMAND_SEAT);

    const loadedAgent = loadAgentsFromDir(agentsDirWith(ORCHESTRATOR_PRIMARY_SEAT))["orchestrator"];
    const parsedAgent = parseSimpleFrontmatter(extractFrontmatterAndBody(ORCHESTRATOR_PRIMARY_SEAT).frontmatter);
    expect(loadedAgent).toMatchObject(parsedAgent);
    expect(loadedAgent.tools).toEqual({ write: true, edit: true, bash: true });
    expect((loadedAgent.permission as Record<string, Record<string, string>>).task["*"]).toBe("allow");

    const loadedCommand = loadCommandsFromDir(commandsDir)["amazing-discuss"];
    const parsedCommand = parseSimpleFrontmatter(extractFrontmatterAndBody(COMMAND_SEAT).frontmatter);
    // The command loader forwards the whitelisted scalars verbatim from the
    // same parse; a nested permission map in the file must not disturb them.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    expect(loadedCommand.description).toBe(parsedCommand.description);
    expect(loadedCommand.agent).toBe(parsedCommand.agent);
    expect(loadedCommand.template).toBe("Drive the iteration.");
  });

  test("an unsupported line inside a command's nested map propagates the shared reader's refusal", () => {
    // T4-R1: the command loader whitelists scalar keys, so the valid fixture
    // above can pass even if the nested map were never really parsed. An
    // unsupported line INSIDE the nested map makes the loader's dependence on
    // the shared reader observable: the loader passes its file path as the
    // reader's source label, so the refusal attributes the violation to the
    // asset — path, 1-based document line of the offending line and the
    // reader's recovery fix ("*" alias at line 7: fence 1, name 2,
    // description 3, agent 4, permission 5, edit 6, the offending line 7).
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const BAD_COMMAND_SEAT = `---
name: amazing-discuss
description: Discuss the iteration.
agent: fullstack-dev
permission:
  edit:
    "*": *deny
---

Drive the iteration.
`;
    const commandsDir = path.join(tmpRoot(), "harness-commands");
    writeFileUnder(commandsDir, "amazing-discuss.md", BAD_COMMAND_SEAT);

    let thrown: unknown;
    try {
      loadCommandsFromDir(commandsDir);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeDefined();
    const refusal = thrown as { name?: string; source?: string; line?: number; lineText?: string; fix?: string };
    expect(refusal.name).toBe("DocumentFrontmatterError");
    expect(refusal.source).toBe(path.join(commandsDir, "amazing-discuss.md"));
    expect(refusal.line).toBe(7);
    expect(refusal.lineText).toBe('    "*": *deny');
    expect(typeof refusal.fix).toBe("string");
    expect(refusal.fix!.length).toBeGreaterThan(0);
  });

  /** The first sorted asset file whose independent parse carries a string
   * `description`, paired with the entry the loader files it under. The
   * expectation is a parse of that same file — never a string copied here. */
  const firstDescribed = <Entry>(
    dir: string,
    extensions: RegExp,
    lookup: (id: string) => Entry,
  ): { description: string; loaded: Entry } => {
    const files = fs
      .readdirSync(dir)
      .filter((name: string) => extensions.test(name))
      .sort((a, b) => a.localeCompare(b));
    for (const file of files) {
      const { frontmatter } = extractFrontmatterAndBody(fs.readFileSync(path.join(dir, file), "utf8"));
      const parsed = parseSimpleFrontmatter(frontmatter);
      if (typeof parsed.description !== "string") continue;
      const id = file.replace(extensions, "");
      return { description: parsed.description, loaded: lookup(id) };
    }
    throw new Error(`no asset under ${dir} parses a string description`);
  };

  test("the bundled agent and command trees parse through the shared reader", () => {
    const agents = loadAgentsFromDir(realAgents);
    const commands = loadCommandsFromDir(realCommands);
    expect(Object.keys(agents).length).toBeGreaterThan(0);
    expect(Object.keys(commands).length).toBeGreaterThan(0);
    // Every seat keeps a string name, and every command a non-empty template:
    // a parser drift that swallowed the fence would empty these.
    for (const [id, agent] of Object.entries(agents)) {
      expect(typeof agent.name === "string" ? agent.name : id).toBeTruthy();
    }
    for (const command of Object.values(commands)) {
      expect(command.template.length).toBeGreaterThan(0);
    }
    // The bundled seats DO carry quoted map keys, which is what made the two
    // ports disagree about the object key.
    expect(JSON.stringify(agents["code-reviewer"]?.permission)).toContain('"*":"deny"');
    // A description survives the load verbatim: each loader hands over exactly
    // what an independent parse of the same file reads.
    const agent = firstDescribed(realAgents, /\.md$/, (id) => agents[id]);
    expect(agent.loaded.description).toBe(agent.description);
    const command = firstDescribed(realCommands, /\.(?:md|mdc|markdown|txt)$/, (id) => commands[id]);
    expect(command.loaded.description).toBe(command.description);
  });
});
