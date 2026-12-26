import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  CommandDefinitionError,
  admitCommandInput,
  commandEnvelopeSchema,
  executeCommand,
  getCommandDefinitions,
  getCommandSchemas,
  getPayloadSchema,
  validateCommandDefinitions,
} from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/index.js";
import { CommandSchemaSelectionError, failure as schemaFailure } from "../src/families/schema.js";
import type { CommandDefinition } from "../src/types.js";

function context(): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused in definition tests"); },
      startView: async () => { throw new Error("unused in definition tests"); },
      openBrowser: async () => { throw new Error("unused in definition tests"); },
    },
  };
}

function definition(id: string, cliPath: string[]): CommandDefinition<{ name: string }, { greeting: string }> {
  return {
    id,
    cli: { path: cliPath, arguments: [{ key: "name", required: true, variadic: false }], options: [] },
    input: z.object({ name: z.string().min(1) }),
    output: commandEnvelopeSchema,
    effects: ["read"],
    description: "Greet a user",
    async execute(input) {
      return { version: 1, command: id, status: "ok", code: "command.ok", exitCode: 0, data: { greeting: `Hello ${input.name}` } };
    },
  };
}

describe("command definitions", () => {
  test("schema selector refusal preserves code and verbatim message", () => {
    const result = schemaFailure("schema", new CommandSchemaSelectionError("engine schema selection refusal", ["command", "family"]));
    expect(result.status).toBe("usage");
    expect(result.code).toBe("command.invalid-input");
    expect(result.message.split("\n", 1)[0]).toBe("engine schema selection refusal");
    expect(result.details).toHaveProperty("helpRoute");
  });

  test("distinct families publish distinct tools even when their ids normalize alike", () => {
    expect(() => validateCommandDefinitions([
      definition("plan.issue-add", ["plan", "issue-add"]),
      definition("plan-issue.add", ["plan-issue", "add"]),
    ])).not.toThrow();
  });

  test("rejects CLI syntax whose keys diverge from its input schema and rejects malformed input", () => {
    const valid = definition("greet", ["greet"]);
    const invalid = { ...valid, cli: { ...valid.cli, arguments: [{ ...valid.cli.arguments[0]!, key: "person" }] } };
    expect(() => validateCommandDefinitions([invalid])).toThrow(CommandDefinitionError);
    expect(valid.input.safeParse({ name: "Ada" }).success).toBe(true);
    expect(valid.input.safeParse({ name: "" }).success).toBe(false);
    expect(valid.input.safeParse({ name: 42 }).success).toBe(false);
  });

  test("keeps payload schema query shape and reuses the engine registry for command schemas", () => {
    const payload = getPayloadSchema("CaptureInput");
    expect(payload.type).toBe("CaptureInput");
    expect(payload.fields.find((field) => field.name === "projectId")).toBeUndefined();
    expect(payload.fields.find((field) => field.name === "title")).toMatchObject({ required: true, type: "string" });
    expect(() => getPayloadSchema("NotAPayload")).toThrow("Unknown payload type");
    const commandSchemas = getCommandSchemas([definition("greet", ["greet"])]);
    expect(commandSchemas).toHaveLength(1);
    expect(commandSchemas[0]!.input).toMatchObject({ type: "object", properties: { name: { type: "string" } } });
    expect(commandSchemas[0]!.payloadSchemas).toEqual({});
  });

  test("a blank harness admits like an omitted one in every family", () => {
    const definitions = new Map(getCommandDefinitions().map((entry) => [entry.id, entry]));
    const outcome = (id: string, input: Record<string, unknown>) => {
      const target = definitions.get(id);
      if (target === undefined) throw new Error(`missing ${id}`);
      const admission = admitCommandInput(target, input, getCommandSchemas([target])[0]!);
      return admission.success ? { admitted: true as const, harness: admission.harness } : { admitted: false as const, code: admission.envelope.code };
    };
    const declaredProperties = (input: unknown): Record<string, unknown> => {
      const properties = typeof input === "object" && input !== null ? Object.getOwnPropertyDescriptor(input, "properties")?.value : undefined;
      return typeof properties === "object" && properties !== null && !Array.isArray(properties) ? (properties as Record<string, unknown>) : {};
    };
    const ids = [...definitions.values()]
      .filter((entry) => {
        const contract = getCommandSchemas([entry])[0]!;
        return "harness" in declaredProperties(contract.input) && !contract.required.includes("harness");
      })
      .map((entry) => entry.id);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      expect({ id, ...outcome(id, { harness: "" }) }).toEqual({ id, ...outcome(id, {}) });
      const blank = outcome(id, { harness: "" });
      if (blank.admitted) expect(blank.harness).toBeUndefined();
    }
  });
});

describe("admitted execution capability", () => {
  function tracked(
    id: string,
    calls: { count: number },
    minName = 1,
  ): CommandDefinition<{ name: string; sessionId?: string }, { id: string; sessionId: string; keys: string[] }> {
    return {
      id,
      cli: {
        path: [id], arguments: [{ key: "name", required: true, variadic: false }],
        options: [{ key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" }],
      },
      input: z.object({ name: z.string().min(minName), sessionId: z.string().optional() }),
      output: commandEnvelopeSchema,
      effects: ["read"],
      description: `${id} handler`,
      async execute(input, invocation) {
        calls.count += 1;
        return {
          version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0,
          data: { id, sessionId: invocation.sessionId ?? "none", keys: Object.keys(input).sort() },
        };
      },
    };
  }

  function privateDataFixture(id: string, observed: unknown[], withSessionId: boolean) {
    const schemaShape = {
      name: z.string().min(1),
      ...(withSessionId ? { sessionId: z.string().optional() } : {}),
      payload: z.object({ numbers: z.array(z.number().int().min(0)).min(1) }).optional(),
    };
    const def: CommandDefinition<{ name: string; sessionId?: string; payload?: { numbers: number[] } }, { greeting: string; keys: string[]; total: number }> = {
      id,
      cli: {
        path: id.split("."),
        arguments: [{ key: "name", required: true, variadic: false }],
        options: withSessionId ? [{ key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" }] : [],
      },
      input: z.object(schemaShape),
      output: commandEnvelopeSchema,
      effects: ["read"],
      description: `${id} fixture`,
      async execute(input) {
        observed.push(input);
        const total = input.payload!.numbers.reduce((sum, number) => sum + number, 0);
        return {
          version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0,
          data: { greeting: `Hello ${input.name}`, keys: Object.keys(input).sort(), total },
        };
      },
    };
    return def;
  }

  const admit = (def: CommandDefinition, input: unknown) => admitCommandInput(def, input, getCommandSchemas([def])[0]!);

  const mutateLegacyAlias = (capability: Record<string, unknown>, key: "input" | "data", pushNegative: boolean) => {
    const alias = capability[key];
    if (alias === null || typeof alias !== "object") return;
    if ("name" in alias) alias.name = "";
    if ("payload" in alias && alias.payload !== null && typeof alias.payload === "object" && "numbers" in alias.payload && Array.isArray(alias.payload.numbers)) {
      if (pushNegative) alias.payload.numbers.length = 0;
      alias.payload.numbers.push(-5);
    }
  };

  test("runs the admitted definition once with the schema-parsed value and the admitted selector", async () => {
    const alphaCalls = { count: 0 };
    const alpha = tracked("fixture.alpha", alphaCalls);
    const admitted = admit(alpha, { name: "Ada", sessionId: "seat-1" });
    if (!admitted.success) throw new Error("expected admission to succeed");
    const refused = admit(alpha, { name: "Ada", sessionId: "seat-1", extra: "dropped" });
    expect(refused.success).toBe(false);
    if (!refused.success) {
      expect(refused.envelope.code).toBe("command.invalid-input");
      expect(refused.envelope.details?.diagnostics).toContainEqual(expect.objectContaining({ code: "unrecognized_keys" }));
    }
    expect(alphaCalls.count).toBe(0);
    const callerContext = context();
    expect(await admitted.execute(callerContext)).toMatchObject({
      status: "ok", command: "fixture.alpha", data: { id: "fixture.alpha", sessionId: "seat-1", keys: ["name", "sessionId"] },
    });
    expect(alphaCalls.count).toBe(1);
    expect(callerContext.sessionId).toBeUndefined();
  });

  test("a composed schema keeps the sessionId it declares", async () => {
    const composed: CommandDefinition = {
      id: "fixture.composed",
      cli: {
        path: ["fixture", "composed"],
        arguments: [{ key: "name", required: true, variadic: false }],
        options: [{ key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" }],
      },
      input: z.object({ name: z.string().min(1), sessionId: z.string() }).readonly(),
      output: commandEnvelopeSchema,
      effects: ["read"],
      description: "composed input fixture",
      async execute(input, invocation) {
        return {
          version: 1, command: "fixture.composed", status: "ok", code: "fixture.composed.ok", exitCode: 0,
          data: { keys: Object.keys(input as Record<string, unknown>).sort(), sessionId: invocation.sessionId ?? "none" },
        };
      },
    };
    const admitted = admit(composed, { name: "Ada", sessionId: "seat-1" });
    if (!admitted.success) throw new Error(`expected admission to succeed: ${JSON.stringify(admitted.envelope)}`);
    expect(await admitted.execute(context())).toMatchObject({ status: "ok", data: { keys: ["name", "sessionId"], sessionId: "seat-1" } });
  });

  test("an admission for another definition cannot run the definition a caller names, and a success shape is not an admission", async () => {
    const alphaCalls = { count: 0 };
    const betaCalls = { count: 0 };
    const alpha = tracked("fixture.alpha", alphaCalls);
    const beta = tracked("fixture.beta", betaCalls, 4);
    const admittedAlpha = admit(alpha, { name: "Ada" });
    expect(admittedAlpha.success).toBe(true);
    expect(admit(beta, { name: "Ada" })).toMatchObject({ success: false, envelope: { status: "usage", code: "command.invalid-input" } });
    if (!admittedAlpha.success) throw new Error("expected admission to succeed");
    await admittedAlpha.execute(context());
    expect(alphaCalls.count).toBe(1);
    expect(betaCalls.count).toBe(0);

    const forged = await executeCommand("schema", { success: true, command: "fixture.beta", data: { id: "fixture.beta" }, required: [] }, context());
    expect(forged).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(alphaCalls.count).toBe(1);
    expect(betaCalls.count).toBe(0);
  });

  test("genuine admission keeps validated value private and transport projection cannot be replaced afterwards", async () => {
    const privateObserved: Array<{ name: string; payload: { numbers: number[] } }> = [];
    const priv = privateDataFixture("fixture.private-data", privateObserved, false);
    const privAdmitted = admit(priv, { name: "Ada", payload: { numbers: [2, 3] } });
    if (!privAdmitted.success) throw new Error("expected admission to succeed");
    const privCap = { ...privAdmitted } as Record<string, unknown>;
    mutateLegacyAlias(privCap, "input", false);
    mutateLegacyAlias(privCap, "data", false);
    expect(await privAdmitted.execute(context())).toMatchObject({ status: "ok", data: { greeting: "Hello Ada", total: 5 } });
    expect(privateObserved).toEqual([{ name: "Ada", payload: { numbers: [2, 3] } }]);
    expect(await privAdmitted.execute(context())).toMatchObject({ data: { greeting: "Hello Ada", total: 5 } });

    const projObserved: unknown[] = [];
    const proj = privateDataFixture("fixture.projected", projObserved, true);
    const original = { name: "Ada", sessionId: "seat-1", payload: { numbers: [2, 3] } };
    const projAdmitted = admitCommandInput(proj, original, getCommandSchemas([proj])[0]!, undefined, (data) => {
      const record = { ...(data as Record<string, unknown>) };
      delete record.sessionId;
      return record;
    });
    if (!projAdmitted.success) throw new Error("expected admission to succeed");
    expect(projAdmitted.sessionId).toBe("seat-1");
    mutateLegacyAlias({ ...projAdmitted } as Record<string, unknown>, "data", true);
    original.name = "";
    original.payload.numbers.length = 0;
    expect(await projAdmitted.execute(context())).toMatchObject({ status: "ok", data: { keys: ["name", "payload"], total: 5 } });
    expect(projObserved).toEqual([{ name: "Ada", payload: { numbers: [2, 3] } }]);
  });

  test("retains the definition's output validation, cancellation and thrown-error outcomes", async () => {
    const fixture: CommandDefinition<{ name: string }, unknown> = {
      id: "fixture.outcomes",
      cli: { path: ["fixture", "outcomes"], arguments: [{ key: "name", required: true, variadic: false }], options: [] },
      input: z.object({ name: z.string().min(1) }),
      output: commandEnvelopeSchema,
      effects: ["read"],
      description: "outcome fixture",
      async execute(input, invocation) {
        if (invocation.signal.aborted) throw new Error("cancelled before work");
        if (input.name === "boom") throw new Error("handler exploded");
        if (input.name === "invalid-output") {
          return { version: 1, command: "fixture.outcomes", status: "ok", code: "ok", exitCode: 7, data: null } as unknown as CommandEnvelope;
        }
        return { version: 1, command: "fixture.outcomes", status: "ok", code: "fixture.outcomes.ok", exitCode: 0, data: { name: input.name } };
      },
    };
    const run = async (name: string): Promise<CommandEnvelope> => {
      const admitted = admit(fixture, { name });
      if (!admitted.success) throw new Error("expected admission to succeed");
      return admitted.execute(context());
    };
    expect(await run("Ada")).toMatchObject({ status: "ok", data: { name: "Ada" } });
    expect(await run("invalid-output")).toMatchObject({ status: "error", code: "command.output-invalid", exitCode: 1 });
    expect(await run("boom")).toMatchObject({
      status: "error", code: "command.internal", message: "handler exploded",
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false, diagnosticId: expect.any(String),
    });

    const thrown = Object.assign(new Error("substrate unavailable"), {
      category: "unavailable", cause: "network.down", commitState: "none", retryable: true, diagnosticId: "diagnostic-fixed",
    });
    const classifiedAdmission = admit({ ...definition("fixture.classified", ["fixture", "classified"]), async execute() { throw thrown; } }, { name: "Ada" });
    if (!classifiedAdmission.success) throw new Error("expected admission to succeed");
    expect(await classifiedAdmission.execute(context())).toMatchObject({
      status: "error", code: "command.internal", exitCode: 1, message: "substrate unavailable",
      category: "unavailable", cause: "network.down", commitState: "none", retryable: true, diagnosticId: "diagnostic-fixed",
    });

    const cancelled = new AbortController();
    const admitted = admit(fixture, { name: "Ada" });
    if (!admitted.success) throw new Error("expected admission to succeed");
    cancelled.abort();
    expect(await admitted.execute({ ...context(), signal: cancelled.signal })).toMatchObject({
      status: "error", code: "command.cancelled", exitCode: 1, message: "cancelled",
      category: "state", cause: "command.cancelled", retryable: false, commitState: "unknown", diagnosticId: expect.any(String),
    });

    const carriedCancel = new AbortController();
    const cancelling = admit({ ...fixture, async execute() { throw Object.assign(new Error("cancelled mid-write"), { commitState: "partial" }); } }, { name: "Ada" });
    if (!cancelling.success) throw new Error("expected admission to succeed");
    carriedCancel.abort();
    expect(await cancelling.execute({ ...context(), signal: carriedCancel.signal })).toMatchObject({
      status: "error", code: "command.cancelled", commitState: "partial",
    });

    const emptyCause = admit({ ...fixture, async execute() { throw Object.assign(new Error("boom"), { cause: "" }); } }, { name: "Ada" });
    if (!emptyCause.success) throw new Error("expected admission to succeed");
    expect(await emptyCause.execute(context())).toMatchObject({
      status: "error", code: "command.internal", cause: "", diagnosticId: expect.any(String),
    });
  });
});

describe("family handler failures", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
  const tempDir = () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "commands-handler-"));
    roots.push(root);
    return root;
  };
  const tempRepo = () => {
    const root = tempDir();
    execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
    return root;
  };
  const contextWithStdinFailure = (cwd: string): InvocationContext => {
    const base = context();
    return { ...base, cwd, effects: { ...base.effects, readInput: async () => { throw new Error("stdin exploded"); } } };
  };

  test.each([
    ["issue.batch", () => ({ file: "-", actor: "fixture-actor", operationId: "fixture-operation" })],
    ["store.collaboration.remote.bind", (root: string) => ({ harness: path.join(root, ".mstar"), input: "-" })],
    ["store.collaboration.remote.outbox-receipt", (root: string) => ({ harness: path.join(root, ".mstar"), input: "-" })],
  ] as const)("%s classifies an unexpected stdin failure", async (id, input) => {
    const root = tempDir();
    const envelope = await executeCommand(id, input(root), contextWithStdinFailure(root));
    expect(envelope).toMatchObject({
      version: 1, command: id, status: "error", message: "stdin exploded",
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect((envelope as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

  test("issue.add keeps a known input error on its refusal branch", async () => {
    const envelope = await executeCommand(
      "issue.add",
      { file: "relative.json", actor: "fixture-actor", operationId: "fixture-operation" },
      context(),
    );
    expect(envelope).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["file"] } });
    expect(envelope.details?.recovery).toEqual(expect.stringContaining("mstar schema"));
    expect((envelope as Record<string, unknown>).diagnosticId).toBeUndefined();
  });

  test.each([
    ["store.init", "store.already-exists", (repo: string) => {
      const harness = path.join(repo, ".mstar");
      mkdirSync(path.join(harness, "store.db"), { recursive: true });
      return { harness };
    }],
    ["store.collaboration.show", "collaboration.repo-identity-unresolved", (repo: string) => ({ harness: path.join(repo, ".mstar") })],
    ["milestone.list", "collaboration.repo-identity-unresolved", () => ({})],
    ["issue-sync.pending", "linear.binding-absent", () => ({})],
  ] as const)("%s keeps its typed refusal code and recovery", async (id, code, makeInput) => {
    const repo = tempRepo();
    const envelope = await executeCommand(id, makeInput(repo), { ...context(), cwd: repo });
    expect(envelope).toMatchObject({ status: "refused", code });
    expect(envelope.details?.recovery).toEqual(expect.any(String));
    expect((envelope as Record<string, unknown>).category).toBeUndefined();
    expect((envelope as Record<string, unknown>).diagnosticId).toBeUndefined();
  });
});
