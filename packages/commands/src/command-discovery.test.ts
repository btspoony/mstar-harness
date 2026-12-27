import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { commandEnvelopeSchema, executeCommand, getCommandDefinitions } from "./definitions.js";
import {
  CommandSchemaSelectionError,
  getSchemaCommandDefinitions,
  selectCommandSchema,
  type CommandSchemaSelection,
} from "./families/schema.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "./types.js";

function context(): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startView: async () => {
        throw new Error("unused in discovery tests");
      },
      openBrowser: async () => {
        throw new Error("unused in discovery tests");
      },
    },
  };
}

function definition(id: string, cliPath: string[], overrides: Partial<CommandDefinition> = {}): CommandDefinition {
  return {
    id,
    cli: { path: cliPath, arguments: [], options: [] },
    input: z.object({}),
    output: commandEnvelopeSchema,
    effects: ["read"],
    description: `synthetic ${id}`,
    async execute() {
      return { version: 1, command: id, status: "ok", code: "command.ok", exitCode: 0, data: null };
    },
    ...overrides,
  };
}

async function okData(envelope: CommandEnvelope): Promise<unknown> {
  if (envelope.status !== "ok") {
    throw new Error(`expected ok envelope, got ${envelope.status}: ${"message" in envelope ? envelope.message : ""}`);
  }
  return envelope.data;
}

async function usageMessage(envelope: CommandEnvelope): Promise<string> {
  if (envelope.status !== "usage") {
    throw new Error(`expected usage envelope, got ${envelope.status}`);
  }
  expect(envelope.exitCode).toBe(2);
  return envelope.message;
}

/**
 * The selection the schema command returns, read from the production union so a
 * newly published selection fact (the maintenance `profile`, a transport) is a
 * type error here instead of a stale local copy the tests silently outlive.
 * see packages/commands/src/families/schema.ts (CommandSchemaSelection)
 */
type SchemaCommandData = CommandSchemaSelection;

describe("command discovery", () => {
  test("publishes repository collaboration bind/show and no retired project family", () => {
    const definitions = getCommandDefinitions();
    expect(definitions.filter((entry) => entry.id.startsWith("project.") || entry.cli.path[0] === "project")).toEqual([]);
    const byId = new Map(definitions.map((entry) => [entry.id, entry]));
    expect(byId.get("store.collaboration.bind")).toMatchObject({
      cli: { path: ["store", "collaboration", "bind"] },
      effects: ["read", "write"],
    });
    expect(byId.get("store.collaboration.show")).toMatchObject({
      cli: { path: ["store", "collaboration", "show"] },
      effects: ["read"],
    });
    expect(() => selectCommandSchema({ command: "project.missing" }, definitions)).toThrow(CommandSchemaSelectionError);
    for (const entry of definitions.filter((definition) => definition.id.startsWith("store."))) {
      expect([entry.id, entry.cli.options.some((option) => option.flags.split(/[ ,|]+/).includes("--project"))]).toEqual([entry.id, false]);
    }
  });

  test("unknown command id returns grouped valid selectors without nested schemas", () => {
    const definitions = [definition("plan.create", ["plan", "create"]), definition("schema", ["schema"])];
    let message = "";
    try {
      selectCommandSchema({ command: "nope" }, definitions);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(CommandSchemaSelectionError);
      message = (error as Error).message;
    }
    expect(message).toContain("nope");
    expect(message).toContain("plan");
    expect(message).toContain("schema");
    expect(message).not.toContain("properties");
    expect(message.length).toBeLessThan(600);
  });

  test("family versus payload selector collision refuses instead of guessing", () => {
    const definitions = [definition("plan.create", ["plan", "create"])];
    try {
      selectCommandSchema({ family: "plan", type: "CaptureInput" }, definitions);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(CommandSchemaSelectionError);
      const message = (error as Error).message;
      expect(message).toContain("family");
      expect(message).toContain("type");
      expect(message).toContain("exactly one");
    }
  });

  test("very large catalog yields compact family output", () => {
    const big = Array.from({ length: 400 }, (_, index) => {
      const family = `f${String(Math.floor(index / 40)).padStart(2, "0")}`;
      return definition(`${family}.cmd${index}`, [family, `cmd${index}`]);
    });
    const selection = selectCommandSchema({ family: "f03" }, big);
    if (selection.kind !== "family") throw new Error(`expected family selection, got ${selection.kind}`);
    expect(selection.family).toBe("f03");
    expect(selection.members).toHaveLength(40);
    for (const member of selection.members) {
      expect(Object.keys(member).sort()).toEqual(["description", "id"]);
    }
    const rendered = JSON.stringify(selection);
    expect(rendered).not.toContain("properties");
    expect(rendered.length).toBeLessThan(40 * 160);
  });

  test("selected leaf contract carries the full bounded descriptor", () => {
    const definitions = [definition("plan.create", ["plan", "create"])];
    const selection = selectCommandSchema({ command: "plan.create" }, definitions);
    if (selection.kind !== "command") throw new Error(`expected command selection, got ${selection.kind}`);
    expect(selection.descriptor.id).toBe("plan.create");
    expect(selection.descriptor.description).toBe("synthetic plan.create");
    expect(selection.descriptor.effects).toEqual(["read"]);
    expect(selection.descriptor.cli.path).toEqual(["plan", "create"]);
    expect(selection.descriptor.requirements).toEqual([]);
    expect(selection.descriptor.payloadSchemas).toEqual({});
  });

  test("explicit requirements override route-derived hints without weakening engine validation", () => {
    const overridden = definition("route.demo", ["route", "demo"], {
      cli: { path: ["route", "demo"], arguments: [{ key: "name", required: true, variadic: false }], options: [] },
      input: z.object({ name: z.string().min(1), note: z.string().optional() }),
      requirements: [{ name: "name", ownership: "derivable", route: "cli", help: "supplied by the route adapter" }],
    });
    const selection = selectCommandSchema({ command: "route.demo" }, [overridden]);
    if (selection.kind !== "command") throw new Error(`expected command selection, got ${selection.kind}`);
    expect(selection.descriptor.requirements).toEqual([
      { name: "name", ownership: "derivable", route: "cli", help: "supplied by the route adapter" },
    ]);
    const hinted = definition("route.hint", ["route", "hint"], {
      cli: { path: ["route", "hint"], arguments: [{ key: "name", required: true, variadic: false }], options: [] },
      input: z.object({ name: z.string().min(1) }),
    });
    const hint = selectCommandSchema({ command: "route.hint" }, [hinted]);
    if (hint.kind !== "command") throw new Error(`expected command selection, got ${hint.kind}`);
    expect(hint.descriptor.requirements).toEqual([{ name: "name", ownership: "caller", route: "cli" }]);
    expect(hint.descriptor.input).toMatchObject({ required: ["name"] });
    expect(overridden.input.safeParse({}).success).toBe(false);
    expect(overridden.input.safeParse({ name: "x" }).success).toBe(true);
  });

  test("session selector publishes caller-supplied route facts", () => {
    const routed = definition("plan.note", ["plan", "note"], {
      cli: {
        path: ["plan", "note"],
        arguments: [{ key: "name", required: true, variadic: false }],
        options: [
          { key: "session", flags: "--session <id>", required: false, context: "sessionId" },
          { key: "title", flags: "--title <title>", required: false },
        ],
      },
      input: z.object({ name: z.string().min(1), title: z.string().optional() }),
    });
    const selection = selectCommandSchema({ command: "plan.note" }, [routed]);
    if (selection.kind !== "command") throw new Error(`expected command selection, got ${selection.kind}`);
    const [name, title, cliSession, mcpSession] = selection.descriptor.requirements;
    expect([name, title, cliSession]).toEqual([
      { name: "name", ownership: "caller", route: "cli" },
      { name: "title", ownership: "caller", route: "cli" },
      { name: "session", ownership: "caller", route: "cli" },
    ]);
    // The MCP entry carries the fact a caller acts on -- the opt-in that
    // publishes it and that the default connection is off -- not the prose that
    // states it: the wording lives in the definition, and pinning it here made
    // one sentence a second source of truth.
    // Structured fact only: the help sentence is owned by the definition, so a
    // copy pin here would only duplicate it and fail on any rewording.
    expect(mcpSession).toMatchObject({ name: "session", ownership: "caller", route: "mcp" });
  });

  test("schema command publishes family and leaf selections through the engine", async () => {
    expect(getCommandDefinitions().some((entry) => entry.id === "schema")).toBe(true);
    const family = await executeCommand("schema", { family: "schema" }, context());
    const familyData = (await okData(family)) as Extract<SchemaCommandData, { kind: "family" }>;
    expect(familyData.kind).toBe("family");
    expect(familyData.members).toEqual([
      { id: "schema", description: getSchemaCommandDefinitions(getCommandDefinitions())[0]!.description },
    ]);

    const leaf = await executeCommand("schema", { command: "schema" }, context());
    const leafData = (await okData(leaf)) as Extract<SchemaCommandData, { kind: "command" }>;
    expect(leafData.kind).toBe("command");
    expect(leafData.descriptor.id).toBe("schema");
    expect(leafData.descriptor.requirements.map((entry) => `${entry.route}:${entry.name}:${entry.ownership}`)).toEqual([
      "cli:type:caller",
      "cli:command:caller",
      "cli:family:caller",
      "mcp:type:caller",
      "mcp:command:caller",
      "mcp:family:caller",
    ]);
    expect(leafData.descriptor.effects).toEqual(["read"]);
    expect(Object.keys(leafData.descriptor.payloadSchemas)).toEqual([]);
  });
  test("schema discovery publishes canonical alternatives and accepted-value facts", async () => {
    const envelope = await executeCommand("schema", { command: "milestone.update" }, context());
    if (envelope.status !== "ok") throw new Error(`expected schema result, got ${envelope.status}`);
    const data = envelope.data as { kind: "command"; descriptor: { input: Record<string, unknown> } };
    const requirements = data.descriptor.input["x-mstar-requirements"] as Array<Record<string, unknown>>;
    expect(requirements.some((row) => String(row.name).includes("arget"))).toBe(false);
    expect(requirements).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: "name",
        alternatives: expect.objectContaining({
          cardinality: "at-least-one",
          members: expect.arrayContaining([expect.objectContaining({ name: "clearEffortSessions", whenTrue: true })]),
        }),
      }),
      expect.objectContaining({
        name: "effortSessions",
        alternatives: expect.objectContaining({ cardinality: "at-most-one" }),
      }),
    ]));
    const seatEnvelope = await executeCommand("schema", { command: "review.seat-prompt" }, context());
    if (seatEnvelope.status !== "ok") throw new Error(`expected schema result, got ${seatEnvelope.status}`);
    const seatData = seatEnvelope.data as { kind: "command"; descriptor: { input: Record<string, unknown> } };
    expect(seatData.descriptor.input["x-mstar-requirements"]).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "stage", allowedValues: ["1", "2"] }),
      expect.objectContaining({ name: "stage", condition: { field: "collectFolded", equals: true }, allowedValues: ["2"] }),
    ]));
  });

  test("plan.done treats its evidence file as optional and still publishes the optional delivery group", async () => {
    const envelope = await executeCommand("schema", { command: "plan.done" }, context());
    if (envelope.status !== "ok") throw new Error(`expected schema result, got ${envelope.status}`);
    const { descriptor } = (envelope.data as { kind: "command"; descriptor: {
      input: Record<string, unknown>;
      cli: { options: readonly { key: string; help?: string }[] };
    } });
    const required = Array.isArray(descriptor.input.required) ? descriptor.input.required : [];
    expect(required).not.toContain("file");
    expect(descriptor.input.dependentRequired).toBeUndefined();
    for (const key of ["deliveryBaseSha", "deliveryResultSha", "deliveryLayerRef"]) {
      expect(descriptor.cli.options.some((option) => option.key === key)).toBe(true);
    }
  });

  test("payload selector stays a distinct supported selector", async () => {
    const payload = await executeCommand("schema", { type: "CaptureInput" }, context());
    const payloadData = (await okData(payload)) as { type: string; fields: readonly { name: string }[] };
    expect(payloadData.type).toBe("CaptureInput");
    expect(payloadData.fields.some((field: { name: string }) => field.name === "title")).toBe(true);

    const unknownType = await executeCommand("schema", { type: "NotAPayload" }, context());
    const message = await usageMessage(unknownType);
    expect(message).toContain("CaptureInput");
  });

  test("selector collisions and empty selectors preserve root-union guidance at execution", async () => {
    for (const input of [
      { command: "schema", family: "schema" },
      {},
    ]) {
      const envelope = await executeCommand("schema", input, context());
      expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      if (envelope.status !== "usage") throw new Error("expected usage envelope");
      const firstLine = envelope.message.split("\n")[0] ?? "";
      expect(firstLine).toContain("supply exactly one");
      expect(firstLine).toContain("command");
      expect(firstLine).toContain("family");
      expect(firstLine).toContain("type");
      expect(firstLine).not.toMatch(/Rejected\s*:/);
      expect(envelope.message).not.toContain("expected valid value");
    }
  });
});


test("profile availability metadata marks maintenance ids on family and leaf selections", async () => {
  // see packages/commands/src/tool-profiles.ts (MAINTENANCE_TOOL_PROFILE) — a
  // default connection hides these ids, so discovery must state the recovery
  // instead of listing them as if the tool were callable.
  const family = await executeCommand("schema", { family: "iteration" }, context());
  const familyData = (await okData(family)) as Extract<SchemaCommandData, { kind: "family" }>;
  expect(familyData.members.find(({ id }) => id === "iteration.planboard")).toMatchObject({ profile: "full" });

  const leaf = await executeCommand("schema", { command: "iteration.planboard" }, context());
  const leafData = (await okData(leaf)) as Extract<SchemaCommandData, { kind: "command" }>;
  expect(leafData.profile).toBe("full");

  const mixed = await executeCommand("schema", { family: "roles" }, context());
  const mixedData = (await okData(mixed)) as Extract<SchemaCommandData, { kind: "family" }>;
  expect(mixedData.members.length).toBeGreaterThan(0);
  expect(mixedData.members.every((member) => member.profile === "full")).toBe(true);

  // Core control-plane ids stay runtime and carry no full-profile requirement;
  // every other family member is marked full.
  // see packages/commands/src/tool-profiles.ts (RUNTIME_TOOL_PROFILE)
  for (const [command, family] of [["status.validate", "status"], ["plan.prepare", "plan"], ["view.list", "view"]] as const) {
    expect(await okData(await executeCommand("schema", { command }, context()))).not.toHaveProperty("profile");
    const selection = (await okData(await executeCommand("schema", { family }, context()))) as Extract<SchemaCommandData, { kind: "family" }>;
    const member = selection.members.find(({ id }) => id === command);
    expect([command, member?.profile]).toEqual([command, undefined]);
  }
  const lintLeaf = (await okData(await executeCommand("schema", { command: "lint" }, context()))) as Extract<SchemaCommandData, { kind: "command" }>;
  expect(lintLeaf.profile).toBe("full");
  const lintFamily = (await okData(await executeCommand("schema", { family: "lint" }, context()))) as Extract<SchemaCommandData, { kind: "family" }>;
  expect(lintFamily.members.length).toBeGreaterThan(0);
  expect(lintFamily.members.every((member) => member.profile === "full")).toBe(true);
  const sibling = (await okData(await executeCommand("schema", { family: "status" }, context()))) as Extract<SchemaCommandData, { kind: "family" }>;
  expect(Object.fromEntries(sibling.members.map(({ id, ...rest }) => [id, rest.profile]))).toEqual({
    "status.validate": undefined,
    "status.snapshot": undefined,
  });
  const planFamily = (await okData(await executeCommand("schema", { family: "plan" }, context()))) as Extract<SchemaCommandData, { kind: "family" }>;
  expect(planFamily.members.find(({ id }) => id === "plan.findings-cleanup")).toMatchObject({ profile: "full" });
  const issueFamily = (await okData(await executeCommand("schema", { family: "issue" }, context()))) as Extract<SchemaCommandData, { kind: "family" }>;
  expect(issueFamily.members.find(({ id }) => id === "issue.tech-debt")).toMatchObject({ profile: "full" });

  // see packages/commands/src/tool-profiles.ts (RUNTIME_TOOL_PROFILE) — runtime
  // ids carry no profile fact, and a CLI-only id names its own transport.
  const runtime = await executeCommand("schema", { command: "plan.prepare" }, context());
  expect(await okData(runtime)).not.toHaveProperty("profile");
  expect(await okData(runtime)).not.toHaveProperty("transport");
  const cliOnly = await executeCommand("schema", { command: "store.init" }, context());
  expect(await okData(cliOnly)).toMatchObject({ transport: "cli" });
  expect(await okData(cliOnly)).not.toHaveProperty("profile");
  const viewDecideCliOnly = await executeCommand("schema", { command: "view.decide" }, context());
  expect(await okData(viewDecideCliOnly)).toMatchObject({ transport: "cli" });
  expect(await okData(viewDecideCliOnly)).not.toHaveProperty("profile");
});

test("retired workflow verbs are absent from the command registry", () => {
  const ids = Object.fromEntries(getCommandDefinitions().map((entry) => [entry.id, true]));
  for (const id of ["workflow.show-prepare", "workflow.amend-prepare", "workflow.recover-coordinator"]) {
    expect(ids[id]).toBeUndefined();
  }
});
