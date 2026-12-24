import { encodeExecutionSessionRef } from "@mstar-harness/engine/workflow";
import { serializeExecutionValue, type ExecutionIdentity } from "@mstar-harness/engine/kernel";
import { executeCommand, getCommandDefinitions, getCommandSchemas, type CommandEnvelope, type InvocationContext } from "@mstar-harness/commands";
import { mapParserError, mintedIdentityScopeProblem, readStdinPayload, registerCliCommands, renderCommandContract, resolveCliSessionIdentity } from "./command-adapter";
import { cliStatusForEnvelope, type RexStatusUpdate } from "./rex-status";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { Command } from "commander";
test("issue payload help uses registry field requiredness", () => {
  const definitions = getCommandDefinitions();
  const close = definitions.find((definition) => definition.id === "issue.close");
  const reopen = definitions.find((definition) => definition.id === "issue.reopen");
  if (close === undefined || reopen === undefined) throw new Error("issue definitions missing");
  const closeHelp = renderCommandContract(close, "cli");
  expect(closeHelp).toContain("reason (required) (string)");
  expect(closeHelp).toContain("references (requiredWhen: resolved or obsolete) (string[])");
  expect(closeHelp).toContain("alignmentRef (requiredWhen: resolved or waived) (string)");
  expect(renderCommandContract(reopen, "cli")).toContain("reason (required) (string)");
});

const originalSessionId = process.env.MSTAR_HOST_SESSION_ID;
const originalMinted = process.env.MSTAR_EXECUTION_IDENTITY;
const originalDsh = process.env.DSH_SESSION_ID;
const originalLeafDsh = process.env.DSH_MSTAR_LEAF_SEAT;
const originalLeafMstar = process.env.MSTAR_LEAF_SEAT;

afterEach(() => {
  for (const [original, key] of [
    [originalLeafDsh, "DSH_MSTAR_LEAF_SEAT"],
    [originalLeafMstar, "MSTAR_LEAF_SEAT"],
  ] as const) {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
  if (originalSessionId === undefined) delete process.env.MSTAR_HOST_SESSION_ID;
  else process.env.MSTAR_HOST_SESSION_ID = originalSessionId;
  if (originalMinted === undefined) delete process.env.MSTAR_EXECUTION_IDENTITY;
  else process.env.MSTAR_EXECUTION_IDENTITY = originalMinted;
  if (originalDsh === undefined) delete process.env.DSH_SESSION_ID;
  else process.env.DSH_SESSION_ID = originalDsh;
});

/** The canonical tuple a launcher writes, exactly as `session.run` serializes it. */
function mintedIdentity(overrides: Partial<ExecutionIdentity> = {}): ExecutionIdentity {
  return { source: "local", sessionId: "minted-session", workflowId: "wf-launched", role: "coordinator", ...overrides };
}

test("CLI session identity accepts an explicit override without parsing a malformed launched identity", () => {
  process.env.MSTAR_HOST_SESSION_ID = "env-session";
  process.env.MSTAR_EXECUTION_IDENTITY = "not json";
  expect(resolveCliSessionIdentity("flag-session")).toEqual({
    sessionId: "flag-session",
    sessionIdSource: "flag",
  });
});

test("the shell leaf marker attests leafSeat on every identity channel, and only the exact value 1 counts", () => {
  delete process.env.MSTAR_EXECUTION_IDENTITY;
  delete process.env.DSH_SESSION_ID;
  process.env.MSTAR_HOST_SESSION_ID = "env-session";
  process.env.DSH_MSTAR_LEAF_SEAT = "1";
  expect(resolveCliSessionIdentity(undefined)).toEqual({
    sessionId: "env-session",
    sessionIdSource: "env",
    leafSeat: true,
  });
  process.env.DSH_MSTAR_LEAF_SEAT = "true";
  expect(resolveCliSessionIdentity(undefined)).toEqual({ sessionId: "env-session", sessionIdSource: "env", leafSeat: undefined });
  delete process.env.DSH_MSTAR_LEAF_SEAT;
  process.env.MSTAR_LEAF_SEAT = "1";
  expect(resolveCliSessionIdentity(undefined)).toMatchObject({ leafSeat: true });
  const identity = mintedIdentity();
  process.env.MSTAR_EXECUTION_IDENTITY = serializeExecutionValue(identity);
  const resolved = resolveCliSessionIdentity(undefined);
  expect(resolved).toMatchObject({ sessionId: identity.sessionId, sessionIdSource: "env", executionIdentity: identity, leafSeat: true });
  delete process.env.MSTAR_LEAF_SEAT;
  expect(resolveCliSessionIdentity(undefined)).not.toHaveProperty("leafSeat");
  delete process.env.MSTAR_EXECUTION_IDENTITY;
  expect(resolveCliSessionIdentity("flag-session")).not.toHaveProperty("leafSeat");
});

test("CLI session identity consumes the launcher-minted identity ahead of the ambient host value", () => {
  process.env.MSTAR_HOST_SESSION_ID = "env-session";
  const identity = mintedIdentity();
  process.env.MSTAR_EXECUTION_IDENTITY = serializeExecutionValue(identity);
  expect(resolveCliSessionIdentity(undefined)).toEqual({
    sessionId: identity.sessionId,
    sessionIdSource: "env",
    executionIdentity: identity,
  });
});

test("CLI session identity resolves and attributes the environment fallback", () => {
  delete process.env.MSTAR_EXECUTION_IDENTITY;
  delete process.env.DSH_SESSION_ID;
  process.env.MSTAR_HOST_SESSION_ID = "env-session";
  expect(resolveCliSessionIdentity(undefined)).toEqual({
    sessionId: "env-session",
    sessionIdSource: "env",
  });
});
test("CLI session identity treats empty and whitespace environment values as unset", () => {
  delete process.env.MSTAR_EXECUTION_IDENTITY;
  delete process.env.DSH_SESSION_ID;
  for (const value of ["", "   ", "\t\n"]) {
    process.env.MSTAR_HOST_SESSION_ID = value;
    expect(resolveCliSessionIdentity(undefined)).toEqual({});
  }
});


test("CLI session identity omits both value and source when unset", () => {
  delete process.env.MSTAR_HOST_SESSION_ID;
  delete process.env.MSTAR_EXECUTION_IDENTITY;
  delete process.env.DSH_SESSION_ID;
  expect(resolveCliSessionIdentity(undefined)).toEqual({});
});

test("CLI session identity refuses a malformed minted transport instead of downgrading to the ambient value", () => {
  process.env.MSTAR_HOST_SESSION_ID = "env-session";
  for (const malformed of [
    "not json",
    "[]",
    '"scalar"',
    serializeExecutionValue({ source: "local", sessionId: "", workflowId: "wf-launched", role: "coordinator" }),
    serializeExecutionValue({ source: "local", sessionId: "minted", workflowId: "wf-launched", role: "worker" }),
    serializeExecutionValue({ source: "local", sessionId: "../escape", workflowId: "wf-launched", role: "coordinator" }),
  ]) {
    process.env.MSTAR_EXECUTION_IDENTITY = malformed;
    // A broken launch refuses; it never silently binds the ambient host session
    // or a fabricated id.
    expect(() => resolveCliSessionIdentity(undefined)).toThrow();
  }
});

test("CLI scope gate constrains a minted identity to the scope it declares", async () => {
  const identity = mintedIdentity();
  // The same workflow as a sessionRef, an active bind and an active token route
  // is accepted; only a genuinely different declared scope is refused.
  const sameWorkflowRef = encodeExecutionSessionRef({
    storeId: "stores/scope", epoch: 1, workflowId: identity.workflowId, role: "coordinator", sessionId: "s",
  });
  expect(await mintedIdentityScopeProblem(identity, { sessionRef: sameWorkflowRef, operation: "op" }, "plan.progress")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: identity.workflowId }, "workflow.resume")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: identity.workflowId, expect: "exec-v1:plan:x:1:k:1" }, "plan.progress")).toBeUndefined();
  // An ambient identity that addresses nothing derivable is never constrained.
  expect(await mintedIdentityScopeProblem(undefined, { workflow: "wf-other" }, "workflow.resume")).toBeUndefined();

  // A reference whose declared workflow differs is refused, and so is an active
  // bind to another workflow — the refusal is a presence, not a prose match.
  const otherRef = encodeExecutionSessionRef({
    storeId: "stores/scope", epoch: 1, workflowId: "wf-elsewhere", role: "coordinator", sessionId: "s",
  });
  expect(await mintedIdentityScopeProblem(identity, { sessionRef: otherRef }, "plan.progress")).toBeDefined();
  // A bind to another workflow states a seat the identity does not declare.
  // see packages/cli/src/command-adapter.ts (mintedIdentityScopeProblem)
  expect(await mintedIdentityScopeProblem(identity, { workflow: "wf-elsewhere" }, "workflow.resume")).toBeDefined();

  // A registration derives its workflow from the plan document, so its plan
  // selector is a row, not the caller seat: an id the identity does not declare
  // is never reinterpreted as a scope mismatch.
  // see packages/cli/src/command-adapter.ts (mintedIdentityScopeProblem)
  expect(await mintedIdentityScopeProblem(identity, { plan: "plan-registered" }, "plan.run")).toBeUndefined();

  // `workflow resume` is the coordinator bind on its own command id: the short
  // form still states the workflow it binds, so the scope check reads that
  // selector directly.
  // see packages/cli/src/command-adapter.ts (mintedIdentityScopeProblem)
  expect(await mintedIdentityScopeProblem(identity, { workflow: identity.workflowId }, "workflow.resume")).toBeUndefined();
  // `session.run` states the coordinator seat it launches: an inherited identity
  // minted for another workflow never re-targets it, and its own launches.
  expect(await mintedIdentityScopeProblem(identity, { workflow: identity.workflowId, role: "coordinator" }, "session.run")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: "wf-elsewhere", role: "coordinator" }, "session.run")).toBeDefined();
  // see packages/commands/src/coordinator-seat.ts (isCoordinatorSeatCommandId) - sparse coordinator-seat routes derive from the shared rule: a
  // different workflow is refused, while read-only workflow.status stays open.
  expect(await mintedIdentityScopeProblem(identity, { workflow: "wf-elsewhere" }, "workflow.delivery-snapshot")).toBeDefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: identity.workflowId }, "workflow.delivery-snapshot")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: "wf-elsewhere" }, "workflow.status")).toBeUndefined();
  // A malformed reference stays the family's own typed refusal.
  expect(await mintedIdentityScopeProblem(identity, { sessionRef: "not-a-wire", operation: "op" }, "plan.progress")).toBeUndefined();
});
test("registry exposes schema descriptors for supported operations", async () => {
  const definitions = getCommandDefinitions();
  const context: InvocationContext = {
    cwd: process.cwd(),
    controlRoot: process.cwd(),
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 0, signal: null, stdout: "", stderr: "" }; },
      async startDashboard() { throw new Error("unused"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
  for (const definition of definitions) {
    const published = await executeCommand("schema", { command: definition.id }, context);
    expect(published).toMatchObject({ status: "ok", data: { descriptor: { id: definition.id } } });
  }
});

describe("stdin payload reader", () => {
  test("a silent non-interactive stream refuses instead of holding the command open, and detaches its listeners", async () => {
    const stream = new PassThrough();
    await expect(readStdinPayload(stream, 20)).rejects.toMatchObject({ code: "command.stdin-unavailable" });
    // No data/end consumer survives; one no-op handler owns late errors.
    expect(stream.listenerCount("data")).toBe(0);
    expect(stream.listenerCount("end")).toBe(0);
    expect(stream.listenerCount("error")).toBe(1);
    stream.destroy();
  });

  test("a delivered payload resolves and leaves no listener behind", async () => {
    const stream = new PassThrough();
    const read = readStdinPayload(stream, 1_000);
    stream.write("payload\n");
    stream.end();
    await expect(read).resolves.toBe("payload\n");
    expect(stream.listenerCount("data")).toBe(0);
    expect(stream.listenerCount("end")).toBe(0);
    // The one retained handler owns late errors; it never consumes data.
    expect(stream.listenerCount("error")).toBe(1);
  });

  test("a stream error rejects and detaches its listeners like a completed read", async () => {
    const stream = new PassThrough();
    const failure = new Error("stdin read failed");
    const read = readStdinPayload(stream, 1_000);
    stream.emit("error", failure);
    await expect(read).rejects.toBe(failure);
    expect(stream.listenerCount("data")).toBe(0);
    expect(stream.listenerCount("end")).toBe(0);
    // One no-op error handler owns the stream after settle: a late error must
    // not surface as an unhandled 'error' event that tears the process down.
    expect(stream.listenerCount("error")).toBe(1);
    stream.emit("error", new Error("a late stream error"));
  });

  test("a payload that is not valid UTF-8 refuses instead of decoding replacement characters", async () => {
    const stream = new PassThrough();
    const read = readStdinPayload(stream, 1_000);
    stream.write(Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d]));
    stream.end();
    await expect(read).rejects.toMatchObject({ code: "command.stdin-invalid-utf8" });
  });

  test("a payload that begins with a UTF-8 byte-order mark refuses instead of dropping it", async () => {
    const stream = new PassThrough();
    const read = readStdinPayload(stream, 1_000);
    stream.write(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"version":1}')]));
    stream.end();
    await expect(read).rejects.toMatchObject({ code: "command.stdin-bom" });
  });

  test("a settled read never waits: the documented bound holds for non-interactive streams", async () => {
    const stream = new PassThrough();
    stream.end("payload\n");
    await expect(readStdinPayload(stream, 1_000)).resolves.toBe("payload\n");

    // A disabled/absent bound on a non-interactive stream is not an escape: the
    // read still refuses at the bound instead of waiting forever.
    const silent = new PassThrough();
    await expect(readStdinPayload(silent, 0)).rejects.toMatchObject({ code: "command.stdin-unavailable" });
    expect(silent.listenerCount("data")).toBe(0);
    silent.destroy();
  });

  test("an interactive terminal keeps its unbounded read", async () => {
    const stream = Object.assign(new PassThrough(), { isTTY: true });
    const read = readStdinPayload(stream, 20);
    // Well past the bound: an interactive producer is a human, not a silent pipe.
    await Bun.sleep(80);
    stream.write("typed\n");
    stream.end();
    await expect(read).resolves.toBe("typed\n");
  });
});

async function runRegisteredCli(argv: readonly string[]): Promise<Record<string, unknown>> {
  const program = new Command();
  program.name("mstar").exitOverride();
  registerCliCommands(program, getCommandDefinitions(), {
    cwd: process.cwd(),
    controlRoot: process.cwd(),
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
  });
  const lines: string[] = [];
  const log = console.log;
  const previousExitCode = process.exitCode;
  console.log = (...values: unknown[]) => { lines.push(values.map(String).join(" ")); };
  process.exitCode = 0;
  try {
    await program.parseAsync(["node", "mstar", ...argv], { from: "node" });
  } finally {
    console.log = log;
    process.exitCode = previousExitCode ?? 0;
  }
  return JSON.parse(lines.join("")) as Record<string, unknown>;
}

describe("the inline CLI progress payload refusal carries the object-shape recovery", () => {
  const recoveryFacts = [
    "JSON progress object (status, summary, evidence_paths)",
    "mstar plan progress --workflow <workflow-id> --plan <plan-id> --progress '<json-progress-object>'",
  ];

  test("a free-text --progress value refuses at payload decode with the recovery", async () => {
    const envelope = await runRegisteredCli(["plan", "progress", "--workflow", "wf-plan", "--plan", "plan-a", "--progress", "started the work"]);
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const recovery = envelope.details !== null && typeof envelope.details === "object" && "recovery" in envelope.details
      ? String(envelope.details.recovery)
      : "";
    for (const fact of recoveryFacts) expect(recovery).toContain(fact);
  });

  test("a JSON-encoded non-object --progress value refuses at shared admission with the same recovery", async () => {
    const envelope = await runRegisteredCli(["plan", "progress", "--workflow", "wf-plan", "--plan", "plan-a", "--progress", '"started the work"']);
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const recovery = envelope.details !== null && typeof envelope.details === "object" && "recovery" in envelope.details
      ? String(envelope.details.recovery)
      : "";
    for (const fact of recoveryFacts) expect(recovery).toContain(fact);
  });
});

/**
 * The same parser-error mapping `src/index.ts` publishes, without the process
 * exit.
 * see packages/cli/src/index.ts (the parseAsync catch)
 */
async function runCliMappingParserErrors(argv: readonly string[]): Promise<Record<string, unknown>> {
  const program = new Command();
  program.name("mstar").exitOverride();
  registerCliCommands(program, getCommandDefinitions(), {
    cwd: process.cwd(),
    controlRoot: process.cwd(),
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
  });
  const lines: string[] = [];
  const log = console.log;
  const previousExitCode = process.exitCode;
  console.log = (...values: unknown[]) => { lines.push(values.map(String).join(" ")); };
  process.exitCode = 0;
  try {
    await program.parseAsync(["node", "mstar", ...argv], { from: "node" });
  } catch (caught) {
    const usage = mapParserError(caught, ["node", "mstar", ...argv], getCommandDefinitions());
    if (usage !== null) process.exitCode = usage.exitCode;
    lines.push(JSON.stringify(usage ?? {}));
  } finally {
    console.log = log;
    process.exitCode = previousExitCode ?? 0;
  }
  return JSON.parse(lines.join("")) as Record<string, unknown>;
}

for (const flag of ["--execution", "--coordinator"] as const) {
  test(`workflow resume refuses the retired ${flag} mode flag as an unknown option`, async () => {
    const envelope = await runCliMappingParserErrors(["workflow", "resume", "--workflow", "wf-plan", flag]);
    expect(envelope).toMatchObject({ command: "workflow.resume", status: "usage", code: "command.invalid-input", exitCode: 2 });
    const details = envelope.details as { diagnostics?: Array<Record<string, unknown>>; helpRoute?: string } | undefined;
    expect(details?.diagnostics).toContainEqual(expect.objectContaining({ expected: "recognized option", received: flag }));
    expect(details?.helpRoute).toBe("mstar workflow resume --help");
  });
}

function okEnvelope(command: string): CommandEnvelope {
  return { version: 1, command, status: "ok", code: `${command}.ok`, exitCode: 0, data: {} };
}

function refusedEnvelope(command: string): CommandEnvelope {
  return { version: 1, command, status: "refused", code: `${command}.refused`, exitCode: 2, message: "blocked by policy" };
}

describe("Rex status envelope mapping", () => {
  test("maps successful non-terminal write commands to idle", () => {
    for (const command of ["plan.progress", "workflow.resume", "iteration.run"]) {
      expect(cliStatusForEnvelope(command, okEnvelope(command), ["write"])).toMatchObject({ state: "idle" });
    }
  });

  test("does not emit working for read-only session.origin", () => {
    expect(cliStatusForEnvelope("session.origin", okEnvelope("session.origin"), ["read"])).toBeUndefined();
  });

  test("maps refusal and usage envelopes to blocked", () => {
    for (const status of ["refused", "usage"] as const) {
      const envelope: CommandEnvelope = status === "refused"
        ? refusedEnvelope("plan.progress")
        : { version: 1, command: "plan.progress", status, code: "command.invalid-input", exitCode: 2, message: "invalid input" };
      expect(cliStatusForEnvelope("plan.progress", envelope, ["write"])).toMatchObject({ state: "blocked" });
    }
  });

  test("maps unexpected error envelopes to error", () => {
    const envelope: CommandEnvelope = {
      version: 1, command: "plan.progress", status: "error", code: "command.internal", exitCode: 1, message: "unexpected action failure",
    };
    expect(cliStatusForEnvelope("plan.progress", envelope, ["write"])).toMatchObject({ state: "error" });
  });

  for (const command of ["plan.done", "workflow.close", "iteration.close"]) {
    test(`maps successful ${command} to done`, () => {
      expect(cliStatusForEnvelope(command, okEnvelope(command), ["write"])).toMatchObject({ state: "done" });
    });

    test(`does not map a refused ${command} to done`, () => {
      expect(cliStatusForEnvelope(command, refusedEnvelope(command), ["write"])).toMatchObject({ state: "blocked" });
    });
  }
});

type StatusAdapterResult = {
  name: string;
  command: string;
  updates: RexStatusUpdate[];
  stdout: string;
  thrown?: string;
  exitCode: number | string | null | undefined;
};

function runRegisteredStatusCases(): StatusAdapterResult[] {
  const cases = [
    { name: "idle", command: "plan.progress", effects: ["write"], envelope: okEnvelope("plan.progress") },
    { name: "blocked", command: "plan.progress", effects: ["write"], envelope: refusedEnvelope("plan.progress") },
    { name: "error", command: "plan.progress", effects: ["write"], throws: true },
    { name: "plan.done", command: "plan.done", effects: ["write"], envelope: okEnvelope("plan.done") },
    { name: "workflow.close", command: "workflow.close", effects: ["write"], envelope: okEnvelope("workflow.close") },
    { name: "iteration.close", command: "iteration.close", effects: ["write"], envelope: okEnvelope("iteration.close") },
    { name: "readonly", command: "session.origin", effects: ["read"], envelope: okEnvelope("session.origin"), raw: "raw-command-output" },
    { name: "admission-refusal", command: "plan.progress", effects: ["write"], requiresInput: true },
    { name: "raw", command: "status.raw", effects: ["write"], envelope: okEnvelope("status.raw"), raw: "raw-command-output" },
    { name: "decode-error", command: "plan.progress", effects: ["write"], decodeThrows: true },
  ];
  const script = `
    import { mock } from "bun:test";
    import { Command } from "commander";
    import { z } from "zod";
    const statusPath = ${JSON.stringify(join(import.meta.dir, "rex-status.ts"))};
    const actual = await import(statusPath);
    const updates = [];
    mock.module(statusPath, () => ({
      ...actual,
      emitRexStatus(update) { updates.push(update); },
    }));
    const { registerCliCommands } = await import(${JSON.stringify(join(import.meta.dir, "command-adapter.ts"))});
    const results = [];
    for (const entry of ${JSON.stringify(cases)}) {
      const definition = {
        id: entry.command,
        cli: { path: ["status-test"], arguments: [], options: [] },
        input: entry.requiresInput ? z.object({ required: z.string() }) : z.object({}),
        output: z.any(),
        effects: entry.effects,
        description: "status acceptance fixture",
        decodeCliInput(input) {
          if (entry.decodeThrows) throw new Error("unexpected decode failure");
          return input;
        },
        renderCliOutput() { return entry.raw; },
        async execute() {
          if (entry.throws) throw new Error("unexpected action failure");
          return entry.envelope;
        },
      };
      const program = new Command();
      program.name("mstar").exitOverride();
      registerCliCommands(program, [definition], {
        cwd: process.cwd(),
        controlRoot: process.cwd(),
        versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      });
      const lines = [];
      const log = console.log;
      console.log = (...values) => { lines.push(values.map(String).join(" ")); };
      process.exitCode = 0;
      let thrown;
      try {
        await program.parseAsync(["node", "mstar", "status-test"], { from: "node" });
      } catch (error) {
        thrown = error instanceof Error ? error.message : String(error);
      } finally {
        console.log = log;
      }
      results.push({ name: entry.name, command: entry.command, updates: [...updates], stdout: lines.join(""), thrown, exitCode: process.exitCode });
      updates.length = 0;
      process.exitCode = 0;
    }
    console.log(JSON.stringify(results));
  `;
  const result = Bun.spawnSync([process.execPath, "--eval", script], {
    cwd: import.meta.dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(`status adapter child failed: ${new TextDecoder().decode(result.stderr)}`);
  }
  return JSON.parse(new TextDecoder().decode(result.stdout)) as StatusAdapterResult[];
}

test("the registered CLI emits lifecycle updates while preserving JSON and raw stdout contracts", () => {
  const results = runRegisteredStatusCases();
  const expectedStates: Record<string, string> = {
    idle: "idle",
    blocked: "blocked",
    error: "error",
    "plan.done": "done",
    "workflow.close": "done",
    "iteration.close": "done",
    "admission-refusal": "blocked",
    raw: "idle",
    "decode-error": "error",
  };
  for (const result of results) {
    if (result.name === "readonly") {
      expect(result.updates).toEqual([]);
    } else {
      if (result.name !== "admission-refusal" && result.name !== "decode-error") {
        expect(result.updates.some((update) => update.state === "working")).toBe(true);
      }
      expect(result.updates.at(-1)).toMatchObject({ state: expectedStates[result.name] });
    }

    if (result.name === "error") {
      expect(result.updates.map((update) => update.state)).toEqual(["working", "error"]);
      const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(envelope).toMatchObject({ command: result.command, status: "error", code: "command.internal", exitCode: 1 });
      expect(result.exitCode).toBe(1);
      expect(result.thrown).toBeUndefined();
      continue;
    }
    if (result.name === "decode-error") {
      expect(result.updates.map((update) => update.state)).toEqual(["error"]);
      expect(result.stdout).toBe("");
      expect(result.thrown).toBe("unexpected decode failure");
      continue;
    }
    if (result.name === "readonly" || result.name === "raw") {
      expect(result.stdout).toBe("raw-command-output");
      expect(result.exitCode).toBe(0);
      continue;
    }

    const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
    if (result.name === "admission-refusal") {
      expect(result.updates.some((update) => update.state === "working")).toBe(false);
      expect(envelope).toMatchObject({ command: result.command, status: "usage", exitCode: 2 });
      expect(result.exitCode).toBe(2);
    } else if (result.name === "blocked") {
      expect(envelope).toMatchObject({ command: result.command, status: "refused", exitCode: 2 });
      expect(result.exitCode).toBe(2);
    } else {
      expect(envelope).toMatchObject({ command: result.command, status: "ok", exitCode: 0 });
      expect(result.exitCode).toBe(0);
    }
  }
});
