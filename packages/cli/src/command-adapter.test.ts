import { encodeExecutionSessionRef, serializeExecutionValue, type ExecutionIdentity } from "@mstar-harness/engine";
import { executeCommand, getCommandDefinitions, getCommandSchemas, type InvocationContext } from "@mstar-harness/commands";
import { mapParserError, mintedIdentityScopeProblem, readStdinPayload, registerCliCommands, renderCommandContract, resolveCliSessionIdentity } from "./command-adapter";
import { PassThrough } from "node:stream";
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

test("CLI scope gate constrains a minted identity to the scope it declares", () => {
  const identity = mintedIdentity();
  // The same workflow as a sessionRef, an active bind and an active token route
  // is accepted; only a genuinely different declared scope is refused.
  const sameWorkflowRef = encodeExecutionSessionRef({
    storeId: "stores/scope", epoch: 1, workflowId: identity.workflowId, role: "coordinator", sessionId: "s",
  });
  expect(mintedIdentityScopeProblem(identity, { sessionRef: sameWorkflowRef, operation: "op" }, "plan.progress")).toBeUndefined();
  expect(mintedIdentityScopeProblem(identity, { execution: true, workflow: identity.workflowId, coordinator: true }, "plan.bind")).toBeUndefined();
  expect(mintedIdentityScopeProblem(identity, { workflow: identity.workflowId, expect: "exec-v1:plan:x:1:k:1" }, "workflow.register")).toBeUndefined();
  // An ambient identity that addresses nothing derivable is never constrained.
  expect(mintedIdentityScopeProblem(undefined, { workflow: "wf-other" }, "workflow.register")).toBeUndefined();

  // A reference whose declared workflow differs is refused, and so is an active
  // bind to another workflow — the refusal is a presence, not a prose match.
  const otherRef = encodeExecutionSessionRef({
    storeId: "stores/scope", epoch: 1, workflowId: "wf-elsewhere", role: "coordinator", sessionId: "s",
  });
  expect(mintedIdentityScopeProblem(identity, { sessionRef: otherRef }, "plan.progress")).toBeDefined();
  expect(mintedIdentityScopeProblem(identity, { execution: true, workflow: "wf-elsewhere", coordinator: true }, "plan.bind")).toBeDefined();

  // A coordinator-seat registration addresses the coordinator seat regardless of
  // its registered plan selector: the registered plan is a row, not the caller
  // seat, so a selector the identity does not declare is never reinterpreted.
  expect(mintedIdentityScopeProblem(identity, { workflow: identity.workflowId, planId: "plan-registered", expect: "exec-v1:plan:x:1:k:1" }, "workflow.register")).toBeUndefined();
  // An active bind to another workflow states a seat the identity does not declare.
  expect(mintedIdentityScopeProblem(identity, {
    execution: true, workflow: "wf-elsewhere", coordinator: true,
  }, "plan.bind")).toBeDefined();

  // `plan.bind` is keyed on its command id: the short form (the ceremony flags
  // are no-ops) still states the workflow it binds, so an absent `--execution`
  // never bypasses the scope check.
  // see packages/cli/src/command-adapter.ts (mintedIdentityScopeProblem)
  expect(mintedIdentityScopeProblem(identity, { workflow: identity.workflowId }, "plan.bind")).toBeUndefined();
  expect(mintedIdentityScopeProblem(identity, { workflow: "wf-elsewhere" }, "plan.bind")).toBeDefined();
  expect(mintedIdentityScopeProblem(identity, { coordinator: true, workflow: "wf-elsewhere" }, "plan.bind")).toBeDefined();
  // `session.run` states the coordinator seat it launches: an inherited identity
  // minted for another workflow never re-targets it, and its own launches.
  expect(mintedIdentityScopeProblem(identity, { workflow: identity.workflowId, role: "coordinator" }, "session.run")).toBeUndefined();
  expect(mintedIdentityScopeProblem(identity, { workflow: "wf-elsewhere", role: "coordinator" }, "session.run")).toBeDefined();
  // A malformed reference stays the family's own typed refusal.
  expect(mintedIdentityScopeProblem(identity, { sessionRef: "not-a-wire", operation: "op" }, "plan.progress")).toBeUndefined();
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
    process.exitCode = previousExitCode;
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
    const usage = mapParserError(caught, ["node", "mstar", ...argv]);
    if (usage !== null) process.exitCode = usage.exitCode;
    lines.push(JSON.stringify(usage ?? {}));
  } finally {
    console.log = log;
    process.exitCode = previousExitCode;
  }
  return JSON.parse(lines.join("")) as Record<string, unknown>;
}

/**
 * Both no-op flags render value-less, so a `=false` value reaches the parser as
 * an unknown option; the caller must still get the family's own refusal naming
 * the flag as a no-op, plus a retry that keeps the caller's own route.
 * see packages/commands/src/families/plan.ts (BIND_NOOP_VALUE_REFUSALS)
 */
describe("an explicit false on a plan bind no-op flag refuses with the omit recovery", () => {
  for (const flag of ["execution", "coordinator"] as const) {
    test(`--${flag}=false refuses with the same command minus that token`, async () => {
      const envelope = await runCliMappingParserErrors([
        "plan", "bind", "--workflow", "wf-bind", "--session-id", "walk",
        "--harness", "/tmp/walk-harness", `--${flag}=false`,
      ]);
      expect(envelope).toMatchObject({ command: "plan.bind", status: "usage", code: "command.invalid-input", exitCode: 2 });
      expect(String(envelope.message)).toContain(`omit --${flag}`);
      const details = envelope.details as { recovery?: string; diagnostics?: Array<Record<string, unknown>> } | undefined;
      expect(details?.recovery).toContain("mstar plan bind --workflow wf-bind --session-id walk --harness /tmp/walk-harness");
      expect(String(details?.recovery).split(": ")[1]).not.toContain("=false");
      expect(details?.diagnostics?.[0]).toMatchObject({ flag: `--${flag}`, token: `--${flag}=false` });
    });
  }

  test("a retry keeps a spaced option value as one argument", async () => {
    const envelope = await runCliMappingParserErrors([
      "plan", "bind", "--workflow", "wf-bind",
      "--harness", "/tmp/work tree/.mstar", "--execution=false",
    ]);
    const details = envelope.details as { recovery?: string } | undefined;
    // A verbatim copy of the published block must be the exact argv: the last
    // token keeps its closing quote and takes no sentence punctuation.
    // see packages/cli/src/command-adapter.ts (bindNoopValueRefusal)
    const retry = /`([^`]+)`/.exec(String(details?.recovery))?.[1];
    expect(retry).toBe("mstar plan bind --workflow wf-bind --harness '/tmp/work tree/.mstar'");
  });

  test("a token after `--` is not remapped to the no-op refusal", async () => {
    const envelope = await runCliMappingParserErrors(["plan", "bind", "--workflow", "wf-bind", "--", "--execution=false"]);
    const details = envelope.details as { recovery?: string; diagnostics?: Array<Record<string, unknown>> } | undefined;
    expect(details?.diagnostics?.[0]).toMatchObject({ code: "commander.excessArguments" });
    expect(details?.recovery).not.toContain("with only");
  });

  test("a flag-like value of another option is not the token the parser named", async () => {
    const envelope = await runCliMappingParserErrors(["plan", "bind", "--workflow", "--execution=false", "--execution=false"]);
    const details = envelope.details as { recovery?: string; diagnostics?: Array<Record<string, unknown>> } | undefined;
    expect(details?.diagnostics?.[0]).toMatchObject({ flag: "--execution", token: "--execution=false", argvIndex: 6 });
    expect(details?.recovery).toContain("mstar plan bind --workflow --execution=false");
  });
});
