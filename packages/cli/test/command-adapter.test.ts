// Build prerequisite: run `bun run --cwd packages/commands build` before this package test.
// These adapter tests load @mstar-harness/commands through its generated package entry.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Command, CommanderError } from "commander";
import { executeCommand, getCommandDefinitions } from "@mstar-harness/commands";
import { bindExecutionSession, createExecutionWorkflow, encodeExecutionSessionRef, executionContextFor, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore, openStore, serializeExecutionValue, type ExecutionIdentity, type ExecutionSessionRef, type ExecutionToken } from "@mstar-harness/engine/kernel";
import { registerMcpCommand } from "../src/mcp/command";
import { readHarnessVersion } from "../src/utils";
import { decodePayloadInputs, mapParserError, mintedIdentityScopeProblem, readStdinPayload, registerCliCommands, renderCommandContract, resolveCliSessionIdentity } from "../src/command-adapter";
import { cliStatusForEnvelope, type RexStatusUpdate } from "../src/rex-status";

/** see packages/cli/src/command-adapter.ts (mapParserError): the catalogue-backed mapping. */
const catalogue = getCommandDefinitions();
function parserError(error: unknown, argv: readonly string[]) {
  return mapParserError(error, argv, catalogue);
}
import { clearIdentityChannels, IDENTITY_CHANNELS, restoreIdentityChannels, writeFixtureRepoId } from "./harness";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "@mstar-harness/commands";

// why: Every case here runs in-process, so an ambient leaf-seat or session marker
// exported by the invoking shell would authorize/refuse the call instead of the
// state the case sets. Clear them per case and restore the shell's after.
beforeEach(clearIdentityChannels);
afterEach(restoreIdentityChannels);


function context(): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("unused"); },
      async startDashboard() { throw new Error("unused"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}

/** why: One isolated issue harness with an initialized store whose writer is sealed
 * (the sibling fixture pattern): the registered CLI opens the store read-only,
 * and a just-closed writer's deferred cleanup can otherwise race that open.
 * The checkout is a real Git main worktree: the fixed harness root is derived
 * from it, never from an env pin.
 */
async function cliHarness(): Promise<{ root: string; harness: string; invocation: InvocationContext }> {
  const root = mkdtempSync(path.join(os.tmpdir(), "cli-adapter-issue-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  execFileSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harness = path.join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  (await initializeStore({ harnessDir: harness })).close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  (await openStore({ harnessDir: harness }, "read")).close();
  return { root, harness, invocation: { ...context(), cwd: root, controlRoot: root } };
}

async function run(
  args: string[],
  definitions: readonly CommandDefinition[] = getCommandDefinitions(),
  includeMcp = false,
  invocation: InvocationContext = context(),
): Promise<{ status: number; stdout: string; stderr: string }> {
  const program = new Command();
  program.name("mstar").exitOverride();
  registerCliCommands(program, definitions, invocation);
  if (includeMcp) registerMcpCommand(program);
  const stdout: string[] = [];
  const stderr: string[] = [];
  const writeOut = process.stdout.write.bind(process.stdout);
  const writeErr = process.stderr.write.bind(process.stderr);
  const log = console.log;
  const errorLog = console.error;
  console.log = (...values: unknown[]) => { stdout.push(values.map(String).join(" ")); };
  console.error = (...values: unknown[]) => { stderr.push(values.map(String).join(" ")); };
  process.stdout.write = ((chunk: string | Uint8Array) => { stdout.push(String(chunk)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { stderr.push(String(chunk)); return true; }) as typeof process.stderr.write;
  let status = 0;
  try {
    await program.parseAsync(["node", "mstar", ...args], { from: "node" });
    status = process.exitCode ?? 0;
  } catch (caught) {
    const usage = parserError(caught, ["node", "mstar", ...args]);
    if (usage !== null) {
      stdout.push(JSON.stringify(usage));
      status = usage.exitCode;
    } else if (caught instanceof CommanderError) status = caught.exitCode;
    else status = 1;
  } finally {
    console.log = log;
    console.error = errorLog;
    process.stdout.write = writeOut;
    process.stderr.write = writeErr;
    process.exitCode = 0;
  }
  return { status, stdout: stdout.join(""), stderr: stderr.join("") };
}
test("mcp is a top-level CLI command and documents its stdio server purpose", async () => {
  const result = await run(["mcp", "--help"], undefined, true);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("Usage: mstar mcp");
  expect(result.stdout).toContain("Run the Morning Star MCP server over stdio");
  // why: The connection carries no harness root: the root is fixed at
  // `<git main worktree>/.mstar` and each relevant call passes `harness`.
  expect(result.stdout).not.toContain("--harness <path>");
  expect(result.stdout).not.toContain("MSTAR_HARNESS_DIR");
  expect(result.stdout).toContain("--workspace <path>");
  // see packages/commands/src/tool-profiles.ts (TOOL_PROFILES) — the tool
  // profile is a launch fact: the default runtime surface and the full
  // inventory that recovers a withheld action.
  expect(result.stdout).toContain("--profile <profile>");
  expect(result.stdout).toContain("runtime");
  // The shared connection has no identity channel: the retired flag must not
  // be advertised anywhere.
  expect(result.stdout).not.toContain("--identity-env");
});

test("mcp refuses an unknown tool profile by name, before serving", async () => {
  // see packages/commands/src/tool-profiles.ts (TOOL_PROFILES) — an unknown
  // value would publish a surface the launcher never asked for, so the refusal
  // names both supported profiles instead of defaulting.
  const result = await run(["mcp", "--profile", "bogus"], undefined, true);
  expect(result.status).toBe(2);
  expect(result.stdout).toContain("--profile must be one of runtime, full");
});

/**
 * The native dsh shell injects `DSH_SESSION_ID` per execution, so the resolver
 * must rank it below the launcher-minted tuple and above the legacy ambient
 * host value. Each case starts from a scrubbed identity environment and
 * restores every source it touched, matching the suite's isolation pattern.
 */
describe("CLI session identity — native DSH source", () => {
  const sources = ["MSTAR_EXECUTION_IDENTITY", "DSH_SESSION_ID", "MSTAR_HOST_SESSION_ID", ...IDENTITY_CHANNELS] as const;
  function scrubbed(): () => void {
    const saved = sources.map((key) => [key, process.env[key]] as const);
    for (const key of sources) delete process.env[key];
    return () => {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    };
  }

  test("DSH_SESSION_ID alone resolves as the environment source without an execution tuple", () => {
    const restore = scrubbed();
    try {
      process.env.DSH_SESSION_ID = "dsh-presentation-session";
      expect(resolveCliSessionIdentity(undefined)).toEqual({
        sessionId: "dsh-presentation-session",
        sessionIdSource: "env",
      });
    } finally {
      restore();
    }
  });

  test("an explicit --session-id outranks the native DSH source", () => {
    const restore = scrubbed();
    try {
      process.env.DSH_SESSION_ID = "dsh-presentation-session";
      expect(resolveCliSessionIdentity("flag-session")).toEqual({
        sessionId: "flag-session",
        sessionIdSource: "flag",
      });
    } finally {
      restore();
    }
  });

  test("the launcher-minted identity outranks the native DSH source", () => {
    const restore = scrubbed();
    try {
      const identity: ExecutionIdentity = { source: "local", sessionId: "minted-dsh", workflowId: "wf-dsh", role: "coordinator" };
      process.env.MSTAR_EXECUTION_IDENTITY = serializeExecutionValue(identity);
      process.env.DSH_SESSION_ID = "dsh-presentation-session";
      expect(resolveCliSessionIdentity(undefined)).toEqual({
        sessionId: identity.sessionId,
        sessionIdSource: "env",
        executionIdentity: identity,
      });
    } finally {
      restore();
    }
  });

  test("the native DSH source outranks the ambient host session", () => {
    const restore = scrubbed();
    try {
      process.env.DSH_SESSION_ID = "dsh-presentation-session";
      process.env.MSTAR_HOST_SESSION_ID = "ambient-host-session";
      expect(resolveCliSessionIdentity(undefined)).toEqual({
        sessionId: "dsh-presentation-session",
        sessionIdSource: "env",
      });
    } finally {
      restore();
    }
  });

  test("blank and whitespace native DSH values fall through to the ambient host session", () => {
    const restore = scrubbed();
    try {
      process.env.MSTAR_HOST_SESSION_ID = "ambient-host-session";
      for (const blank of ["", "   ", "\t\n"]) {
        process.env.DSH_SESSION_ID = blank;
        expect(resolveCliSessionIdentity(undefined)).toEqual({
          sessionId: "ambient-host-session",
          sessionIdSource: "env",
        });
      }
    } finally {
      restore();
    }
  });
});

describe("generated CLI adapter", () => {
  test("plan JSON payload options are decoded before command admission", () => {
    const definition = getCommandDefinitions().find(({ id }) => id === "plan.progress");
    if (definition === undefined) throw new Error("missing plan.progress definition");
    expect(definition.payloads?.progress).toBeDefined();
    const payload = { status: "InProgress", summary: "started", evidence_paths: [] };
    const decoded = decodePayloadInputs(definition, { progress: JSON.stringify(payload) });
    expect(decoded.diagnostics).toEqual([]);
    expect(decoded.input.progress).toEqual(payload);
  });
  test("a plan.progress refusal recovery names the JSON progress object, never a bare status", async () => {
    const fixture = await cliHarness();
    const refused = await run(
      ["plan", "progress", "--workflow", "wf-absent", "--plan", "p-absent",
        "--progress", JSON.stringify({ status: "InProgress", summary: "started", evidence_paths: [] })],
      getCommandDefinitions(),
      false,
      { ...fixture.invocation, sessionId: "progress-recovery" },
    );
    expect(refused.status).toBe(1);
    const envelope = JSON.parse(refused.stdout) as { details?: { recovery?: string } };
    expect(envelope.details?.recovery).toContain("JSON progress object");
    expect(envelope.details?.recovery).not.toContain("--progress <status>");
  });
  test("registered workflow note accepts acquired CLI context identities and rejects unsafe selectors", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "cli-note-identity-"));
    const harnessDir = path.join(root, ".mstar");
    mkdirSync(harnessDir, { recursive: true });
    const storeContext = { harnessDir };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const workflow = "wf-cli-note-identity";
    const coordinator = "cli-note-coordinator";
    const identity: ExecutionIdentity = { source: "local", sessionId: coordinator, workflowId: workflow, role: "coordinator" };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: workflow, type: "plan", status: "running", started_at: "2026-10-08T00:00:00Z", dir: `workflows/${workflow}` } as never,
      snapshot: {
        schema_version: 1, id: workflow, type: "plan", status: "running",
        started_at: "2026-10-08T00:00:00Z", updated_at: "2026-10-08T00:00:00Z",
        plans: [{ id: "p-1", title: "Plan One", file: "plans/p-1.md", status: "InProgress" }],
      } as never,
      expected: initialized.token,
      operationId: "create-cli-note-workflow",
    });
    const workflowToken = (created.data as unknown as { workflows: Array<{ workflowToken: ExecutionToken }> }).workflows[0]!.workflowToken;
    const bound = await bindExecutionSession(executionContextFor(storeContext, identity), {
      workflowId: workflow, expected: workflowToken, operationId: "bind-cli-note-coordinator",
    });
    const sessionRef = encodeExecutionSessionRef(bound.data as ExecutionSessionRef);
    // Settle the writer-close sidecars before the registered CLI opens its
    // reader, matching the existing fixture seal used by other CLI routes.
    (await openStore({ harnessDir }, "read")).close();
    const priorHost = process.env.MSTAR_HOST_SESSION_ID;
    const priorMinted = process.env.MSTAR_EXECUTION_IDENTITY;
    const priorDsh = process.env.DSH_SESSION_ID;
    const append = (id: string, flags: string[] = []) => run([
      "workflow", "note", "--workflow", workflow, "--session-ref", sessionRef,
      "--id", id, "--text", id, "--harness", harnessDir, ...flags,
    ]);
    try {
      // The native dsh channel outranks the legacy host value, so this case
      // isolates it to exercise the ambient fallback it names.
      delete process.env.DSH_SESSION_ID;
      delete process.env.MSTAR_EXECUTION_IDENTITY;
      process.env.MSTAR_HOST_SESSION_ID = coordinator;
      const ambient = await append("ambient-note");
      expect(ambient.status).toBe(0);
      expect(JSON.parse(ambient.stdout)).toMatchObject({ status: "ok", data: { id: "ambient-note" } });

      delete process.env.MSTAR_HOST_SESSION_ID;
      process.env.MSTAR_EXECUTION_IDENTITY = JSON.stringify(identity);
      const minted = await append("minted-note");
      expect(minted.status).toBe(0);
      expect(JSON.parse(minted.stdout)).toMatchObject({ status: "ok", data: { id: "minted-note" } });

      delete process.env.MSTAR_EXECUTION_IDENTITY;
      const missing = await append("missing-identity");
      expect(missing.status).toBe(2);
      expect(JSON.parse(missing.stdout)).toMatchObject({ status: "usage", code: "command.invalid-input" });

      process.env.MSTAR_HOST_SESSION_ID = coordinator;
      const malformedExplicit = await append("malformed-explicit", ["--session-id", ""]);
      expect(malformedExplicit.status).toBe(2);
      expect(JSON.parse(malformedExplicit.stdout)).toMatchObject({ status: "usage", code: "command.invalid-input" });
    } finally {
      if (priorHost === undefined) delete process.env.MSTAR_HOST_SESSION_ID;
      else process.env.MSTAR_HOST_SESSION_ID = priorHost;
      if (priorMinted === undefined) delete process.env.MSTAR_EXECUTION_IDENTITY;
      else process.env.MSTAR_EXECUTION_IDENTITY = priorMinted;
      if (priorDsh === undefined) delete process.env.DSH_SESSION_ID;
      else process.env.DSH_SESSION_ID = priorDsh;
      rmSync(root, { recursive: true, force: true });
    }
  });


  test("issue show positional parse errors retain their structured attribution", () => {
    const error = new CommanderError(2, "commander.excessArguments", "too many arguments for 'show'. Expected 0 arguments but got 1");
    const envelope = parserError(error, ["node", "mstar", "issue", "show", "BADPOS"]);
    const details = envelope?.details;
    expect(details).toMatchObject({
      diagnostics: [{
        path: "argv[4]",
        argvIndex: 4,
        token: "BADPOS",
        code: "commander.excessArguments",
        message: error.message,
        usage: "Usage: mstar issue show --id <id> --harness <path>",
        helpRoute: "mstar issue show --help",
      }],
    });
  });

  test("excess-argument attribution skips consumed option values and declared positionals", () => {
    const usageError = (args: string[]) => {
      const error = new CommanderError(2, "commander.excessArguments", "too many arguments");
      return parserError(error, ["node", "mstar", ...args])?.details?.diagnostics;
    };
    // A consumed option value is not the excess token; the trailing unknown one is.
    expect(usageError(["issue", "show", "--id", "I-1", "BADPOS"])).toMatchObject([
      { path: "argv[6]", argvIndex: 6, token: "BADPOS" },
    ]);
    // A declared positional is explained by the syntax; only the extra one is.
    expect(usageError(["schema", "family", "extra"])).toMatchObject([
      { path: "argv[4]", argvIndex: 4, token: "extra" },
    ]);
    // Two declared positionals are consumed before the excess is attributed.
    expect(usageError(["sdd", "workspace", "plan-a", "/root", "extra"])).toMatchObject([
      { path: "argv[6]", argvIndex: 6, token: "extra" },
    ]);
  });
  test("excess attribution skips every variadic option value before later options", () => {
    const error = new CommanderError(2, "commander.excessArguments", "too many arguments");
    const envelope = parserError(error, [
      "node", "mstar", "worktree", "cleanup", "--worktree", "/a", "/b", "--apply", "BADPOS",
    ]);
    expect(envelope?.details?.diagnostics).toMatchObject([
      { path: "argv[8]", argvIndex: 8, token: "BADPOS" },
    ]);
  });
  test("excess attribution consumes a flag-looking first variadic value", () => {
    const error = new CommanderError(2, "commander.excessArguments", "too many arguments");
    const envelope = parserError(error, [
      "node", "mstar", "worktree", "cleanup", "--worktree", "-relative", "--apply", "BADPOS",
    ]);
    expect(envelope?.details?.diagnostics).toMatchObject([
      { path: "argv[7]", argvIndex: 7, token: "BADPOS" },
    ]);
  });
  // A value-less option is the defect even when a surplus positional precedes
  // it: the option token, not the positional, is what the caller must repair.
  test("a missing option value names the option token, not a surplus positional", () => {
    const error = new CommanderError(
      2,
      "commander.optionMissingArgument",
      "option '--id <id>' argument missing",
    );
    const envelope = parserError(error, ["node", "mstar", "issue", "show", "BADPOS", "--id"]);
    expect(envelope?.details?.diagnostics).toMatchObject([
      { argvIndex: 5, token: "--id", flag: "--id <id>", expected: "option value", received: "missing value" },
    ]);
  });

  // Both parser diagnostics read one argv scan, so the same argv cannot yield
  // two offending indices: a variadic option's values and a `--` separator are
  // consumed identically on the excess path and on the rejected-token path.
  test("both diagnostics name the same token after a variadic option", () => {
    const argv = ["node", "mstar", "worktree", "cleanup", "--worktree", "/a", "/b", "--apply", "BADPOS"];
    const excess = new CommanderError(2, "commander.excessArguments", "too many arguments");
    const rejected = new CommanderError(2, "commander.unknownOption", "unknown option 'BADPOS'");
    const excessIndex = (parserError(excess, argv)?.details?.diagnostics as Array<{ argvIndex?: number }>)[0]?.argvIndex;
    const rejectedIndex = (parserError(rejected, argv)?.details?.diagnostics as Array<{ argvIndex?: number }>)[0]?.argvIndex;
    expect(excessIndex).toBe(8);
    expect(rejectedIndex).toBe(excessIndex);
  });

  test("both diagnostics name the same token after a -- separator", () => {
    const argv = ["node", "mstar", "worktree", "cleanup", "--worktree", "/a", "--", "BADPOS", "EXTRA"];
    const excess = new CommanderError(2, "commander.excessArguments", "too many arguments");
    const rejected = new CommanderError(2, "commander.unknownOption", "unknown option 'BADPOS'");
    const excessIndex = (parserError(excess, argv)?.details?.diagnostics as Array<{ argvIndex?: number }>)[0]?.argvIndex;
    const rejectedIndex = (parserError(rejected, argv)?.details?.diagnostics as Array<{ argvIndex?: number }>)[0]?.argvIndex;
    expect(excessIndex).toBe(7);
    expect(rejectedIndex).toBe(excessIndex);
  });




  test("an issue --payload is decoded and validated by its own descriptor with pathful diagnostics", async () => {
    const invalid = await run(["issue", "add", "--payload", "{}", "--operation-id", "probe", "--actor", "pm"]);
    const body = JSON.parse(invalid.stdout) as {
      code?: string;
      message?: string;
      details?: { diagnostics?: Array<{ path: string }> };
    };
    // The shared decoder must be the one that rejects it: the descriptor is
    // bound to the `payload` input field, so the refusal carries indexed
    // `payload.<field>` paths rather than falling through to the family parser.
    expect(body.code).toBe("command.invalid-input");
    const paths = (body.details?.diagnostics ?? []).map((entry) => entry.path);
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every((entry) => entry.startsWith("payload."))).toBe(true);
  });

  test("a CLI payload failure and an independent missing requirement are reported together", async () => {
    // The same request over MCP already groups these; the public CLI must not
    // suppress the independently missing `actor`, and nested payload errors
    // must carry expected/received facts — not just a field list.
    const { root, harness, invocation } = await cliHarness();
    try {
      const result = await run(["issue", "add", "--payload", "{}", "--harness", harness], undefined, false, invocation);
      expect(result.status).toBe(2);
      const body = JSON.parse(result.stdout) as {
        status?: string;
        details?: { diagnostics?: Array<{ path: string; code: string; expected?: string; received?: string }> };
      };
      expect(body.status).toBe("usage");
      const diagnostics = body.details?.diagnostics ?? [];
      expect(diagnostics).toContainEqual(expect.objectContaining({
        path: "actor", code: "required", expected: "present", received: "undefined",
      }));
      expect(diagnostics).toContainEqual(expect.objectContaining({
        path: "payload.kind",
        code: "invalid_value",
        expected: "bug | risk | improvement | request | decision | review-obligation",
        received: "undefined",
      }));
      expect(diagnostics.some((entry) => entry.path?.startsWith("payload."))).toBe(true);
      const malformed = await run(["issue", "add", "--payload", "{", "--harness", harness], undefined, false, invocation);
      expect(malformed.status).toBe(2);
      const malformedBody = JSON.parse(malformed.stdout) as {
        status?: string;
        details?: { diagnostics?: Array<{ path: string; code: string }> };
      };
      expect(malformedBody.status).toBe("usage");
      expect(malformedBody.details?.diagnostics).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: "payload", code: "invalid_json" }),
        expect.objectContaining({ path: "actor", code: "required" }),
      ]));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a nested issue payload enum violation carries per-field code/expected/received", async () => {
    const { root, harness, invocation } = await cliHarness();
    try {
      const payload = {
        title: "t", kind: "not-a-kind", severity: "high", impact: "i", acceptance: "a",
        sourceIdentity: "s", rootCauseKey: "r", acceptanceKey: "a", occurrenceKey: "o", sourceKind: "qc",
        location: "l", observedBehavior: "o", evidence: ["e"], discoveredAt: "2026-09-26T10:00:00Z",
      };
      const result = await run(["issue", "add", "--payload", JSON.stringify(payload), "--actor", "pm", "--harness", harness], undefined, false, invocation);
      expect(result.status).toBe(2);
      const body = JSON.parse(result.stdout) as {
        details?: { diagnostics?: Array<{ path: string; code: string; expected?: string; received?: string }> };
      };
      expect(body.details?.diagnostics).toContainEqual(expect.objectContaining({
        path: "payload.kind",
        code: "invalid_value",
        expected: "bug | risk | improvement | request | decision | review-obligation",
        received: "not-a-kind",
      }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a semantic capture failure keeps its typed engine causes on the CLI response", async () => {
    const { root, harness, invocation } = await cliHarness();
    try {
      const payload = {
        title: "t", kind: "bug", severity: "high", impact: "i", acceptance: "a",
        sourceIdentity: "unknown", rootCauseKey: "unknown", acceptanceKey: "?", occurrenceKey: "o", sourceKind: "qc",
        location: "l", observedBehavior: "o", evidence: ["e"], discoveredAt: "2026-09-26T10:00:00Z",
      };
      const result = await run(["issue", "add", "--payload", JSON.stringify(payload), "--actor", "pm", "--harness", harness], undefined, false, invocation);
      expect(result.status).toBe(1);
      const body = JSON.parse(result.stdout) as {
        code?: string;
        details?: { causes?: Array<{ code: string; message: string }> };
      };
      expect(body.code).toBe("issue.ambiguous-identity");
      const causes = body.details?.causes ?? [];
      expect(causes).toHaveLength(2);
      expect(causes.every((cause) => cause.code === "issue.ambiguous-identity")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("report accepts empty input and invokes the bounded canonical handler", async () => {
    const empty = await run(["harness", "report"]);
    expect(empty.status).toBe(0);
    expect(JSON.parse(empty.stdout)).toMatchObject({
      command: "harness.report",
      status: "ok",
      code: "harness.report.ok",
      data: { issueUrl: expect.stringContaining("issues/new"), prompt: expect.stringContaining("Title: \"absent\"") },
    });

    const titled = await run(["harness", "report", "--title", "CLI report", "--exit-status", "2", "--version-overrides", "{\"cli\":\"override\"}"]);
    expect(titled.status).toBe(0);
    expect(JSON.parse(titled.stdout).data.prompt).toContain("Caller-supplied version overrides:");
    const oversized = await run(["harness", "report", "--title", "x".repeat(8193)]);
    expect(oversized.status).toBe(1);
    expect(JSON.parse(oversized.stdout)).toMatchObject({
      command: "harness.report",
      status: "refused",
      code: "harness.report.input-too-large",
      details: { field: "title", limit: 8192 },
    });
    expect(JSON.parse(titled.stdout).data.prompt).toContain("Title: \"CLI report\"");
  });
  test("harness report decodes CLI JSON arguments into the bounded array handler", async () => {
    const result = await run(["harness", "report", "--arguments", '["first","second"]']);
    expect(result.status).toBe(0);
    const envelope = JSON.parse(result.stdout);
    expect(envelope).toMatchObject({ command: "harness.report", status: "ok", code: "harness.report.ok" });
    expect(envelope.data.prompt).toContain('Arguments: ["first","second"]');
    const mcp = await executeCommand("harness.report", { arguments: ["first", "second"] }, context());
    expect(envelope.data.prompt).toBe(mcp.data.prompt);

    const tooLarge = await run(["harness", "report", "--arguments", JSON.stringify(["x".repeat(8193)])]);
    expect(JSON.parse(tooLarge.stdout)).toMatchObject({
      command: "harness.report",
      status: "refused",
      code: "harness.report.input-too-large",
      details: { field: "arguments", limit: 8192 },
    });

    const invalid = await run(["harness", "report", "--arguments", "[not-json"]);
    expect(invalid.status).toBe(2);
    expect(JSON.parse(invalid.stdout)).toMatchObject({
      command: "harness.report",
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
    });
  });

  test("report rejects an empty exit status", async () => {
    const result = await run(["harness", "report", "--exit-status", ""]);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({ command: "harness.report", status: "usage", code: "command.invalid-input" });
  });



  test("report rejects unknown and file options as invalid input", async () => {
    for (const option of ["--unknown", "--file"]) {
      const result = await run(["harness", "report", option]);
      expect(JSON.parse(result.stdout)).toMatchObject({
        command: "harness.report",
        status: "usage",
        code: "command.invalid-input",
        exitCode: 2,
      });
    }
  });

  test("forwards session recovery selectors and refuses the operator-identity gap as usage", async () => {
    // why: The fixed root is derived from the invocation cwd, so this case runs
    // against its own Git main worktree instead of the checkout's state.
    const { invocation } = await cliHarness();
    const args = [
      "workflow", "resume", "--recover",
      "--workflow", "wf-recover-selector",
      "--operation", "recover-op",
      "--reason", "prior coordinator stopped",
      "--attestation", "/tmp/missing-recovery-attestation.json",
      "--prior-session", "prior-coordinator",
    ];
    const recovered = await run([...args, "--session-id", "cli-main-session"], undefined, false, invocation);
    const recoveredEnvelope = JSON.parse(recovered.stdout);
    expect(recoveredEnvelope.status).toBe("refused");
    expect(recoveredEnvelope.code).not.toBe("command.invalid-input");

    const priorIdentity = process.env.MSTAR_HOST_SESSION_ID;
    const priorMinted = process.env.MSTAR_EXECUTION_IDENTITY;
    const priorDsh = process.env.DSH_SESSION_ID;
    delete process.env.MSTAR_HOST_SESSION_ID;
    delete process.env.MSTAR_EXECUTION_IDENTITY;
    delete process.env.DSH_SESSION_ID;
    try {
      const withoutRuntimeIdentity = await run(args, undefined, false, invocation);
      const usageEnvelope = JSON.parse(withoutRuntimeIdentity.stdout);
      expect(usageEnvelope).toMatchObject({ status: "usage" });
      expect(JSON.stringify(usageEnvelope)).toContain("sessionId");
    } finally {
      if (priorIdentity !== undefined) process.env.MSTAR_HOST_SESSION_ID = priorIdentity;
      if (priorMinted !== undefined) process.env.MSTAR_EXECUTION_IDENTITY = priorMinted;
      if (priorDsh !== undefined) process.env.DSH_SESSION_ID = priorDsh;
    }
  });

  test("help is a successful parser outcome, not a usage envelope", async () => {
    const result = await run(["schema", "--help"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage:");
    expect(result.stdout).not.toContain('"status":"usage"');
  });

  test("schema returns the payload field contract", async () => {
    const result = await run(["schema", "CaptureInput"]);
    expect(result.status).toBe(0);
    const envelope = JSON.parse(result.stdout);
    expect(envelope).toMatchObject({ version: 1, command: "schema", status: "ok", exitCode: 0 });
    expect(envelope.data.type).toBe("CaptureInput");
    expect(envelope.data.fields.some((field: { name: string }) => field.name === "title")).toBe(true);
  });

  test("published descriptions label only declared input fields as payloads", () => {
    const persist = getCommandDefinitions().find((definition) => definition.id === "persist.write");
    const worktree = getCommandDefinitions().find((definition) => definition.id === "worktree.verify");
    if (persist === undefined || worktree === undefined) throw new Error("canonical definitions missing");

    const persistCli = renderCommandContract(persist, "cli");
    expect(persistCli).toContain("Payload contracts: review, json (keyed separately from input fields; resolve their shapes through the schema command)");
    expect(persistCli).not.toContain("Payload fields:");
    expect(persistCli).not.toContain("decoded against the declared schema");

    const persistMcp = renderCommandContract(persist, "mcp");
    expect(persistMcp).toContain("Payload contracts:");
    expect(persistMcp).not.toContain("Payload fields:");

    const worktreeCli = renderCommandContract(worktree, "cli");
    const worktreePayloadLine = worktreeCli.split("\n").find((line) => line.startsWith("Payload fields: "));
    expect(worktreePayloadLine).toBeDefined();
    expect(worktreePayloadLine).toContain("tracks");
    expect(worktreePayloadLine).toContain("deliveryCheck");
    expect(worktreeCli).toContain("Payload field values arrive as JSON strings and are decoded against the declared schema.");
    const worktreeMcp = renderCommandContract(worktree, "mcp");
    expect(worktreeMcp).toContain("Payload fields:");
    expect(worktreeMcp).toContain("deliveryCheck");
    expect(worktreeMcp).not.toContain("arrive as JSON strings");
    for (const id of ["issue.close", "issue.reopen"]) {
      const definition = getCommandDefinitions().find((candidate) => candidate.id === id);
      if (definition === undefined) throw new Error(`${id} definition missing`);
      const help = renderCommandContract(definition, "cli");
      expect(help).toContain("reason (required) (string)");
      if (id === "issue.close") {
        expect(help).toContain("references (requiredWhen: resolved or obsolete) (string[])");
        expect(help).toContain("alignmentRef (requiredWhen: resolved or waived) (string)");
      }
    }
  });
  test("host detect is a real read", async () => {
    const result = await run(["host", "detect", "--signals", "question"]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ command: "host.detect", status: "ok", data: { host: "opencode" } });
  });

  test("retired status verb refuses without a mutation", async () => {
    const result = await run(["status", "archive-residuals"]);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "usage", code: "command.invalid-input" });
  });

  test("a foreign flag with a valid selector stays a lone parser refusal", async () => {
    const result = await run(["roles", "direct", "--request-kind", "review", "--branch", "main"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout) as {
      status: string;
      details?: { diagnostics?: Array<{ code: string; path?: string }> };
    };
    expect(envelope.status).toBe("usage");
    expect(envelope.details?.diagnostics).toHaveLength(1);
    expect(envelope.details?.diagnostics?.[0]?.code).toBe("commander.unknownOption");
  });

  test("a no-selector call reports the selector group with the foreign flag", async () => {
    const result = await run(["roles", "direct", "--branch", "main"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout) as {
      status: string;
      details?: { diagnostics?: Array<{ code: string; path?: string }> };
    };
    const paths = (envelope.details?.diagnostics ?? []).map((diagnostic) => diagnostic.path);
    expect(paths).toEqual(expect.arrayContaining(["branch", "facts=true|assignment|role|requestKind"]));
  });

  test("every scanned foreign flag is reported even when admission succeeds", async () => {
    const result = await run(["roles", "direct", "--request-kind", "review", "--branch", "main", "--bogus"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout) as {
      details?: { diagnostics?: Array<{ code: string; path?: string }> };
    };
    const paths = (envelope.details?.diagnostics ?? []).map((diagnostic) => diagnostic.path);
    expect(paths).toEqual(expect.arrayContaining(["branch", "bogus"]));
  });

  test("an empty request kind selects nothing and joins the foreign flag", async () => {
    const result = await run(["roles", "direct", "--request-kind", "", "--branch", "main"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout) as {
      details?: { diagnostics?: Array<{ code: string; path?: string }> };
    };
    const paths = (envelope.details?.diagnostics ?? []).map((diagnostic) => diagnostic.path);
    expect(paths).toEqual(expect.arrayContaining(["branch", "facts=true|assignment|role|requestKind"]));
  });

  test("an Assignment refuses an empty request-kind list as foreign to its mode", async () => {
    const result = await run(["roles", "direct", "--assignment", "/tmp/assignment.md", "--request-kind", ""]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout) as {
      details?: { diagnostics?: Array<{ code: string; path?: string }> };
    };
    const paths = (envelope.details?.diagnostics ?? []).map((diagnostic) => diagnostic.path);
    expect(paths).toContain("assignment|requestKind");
  });

  test("unknown options map to a usage envelope and exit 2", async () => {
    const result = await run(["schema", "CaptureInput", "--nope"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout) as {
      status: string;
      code: string;
      exitCode: number;
      details?: { helpRoute?: string; diagnostics?: Array<{ code: string; path?: string }> };
    };
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(envelope.details?.helpRoute).toBe("mstar schema --help");
    // see packages/cli/src/command-adapter.ts (mapParserError) - a lone unknown flag keeps commander's wording; no schema field is invented.
    expect(envelope.details?.diagnostics?.[0]?.code).toBe("commander.unknownOption");
    expect(envelope.details?.diagnostics?.[0]).not.toHaveProperty("path");
  });

  test("a root unknown option routes recovery to the root help, never a doubled command", async () => {
    const result = await run(["--bogus"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout) as {
      status: string;
      code: string;
      exitCode: number;
      details?: { helpRoute?: string; recovery?: string };
    };
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(envelope.details?.helpRoute).toBe("mstar --help");
    expect(envelope.details?.recovery).toContain("mstar --help");
    expect(JSON.stringify(envelope)).not.toContain("mstar mstar --help");
  });
test("workflow registration discloses missing plan identity and succeeds after the document correction", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "cli-workflow-registration-correction-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  writeFileSync(path.join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-cli-adapter-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  const harness = path.join(root, ".mstar");
  const planFile = path.join(harness, "plans", "plan-public-registration.md");
  mkdirSync(path.dirname(planFile), { recursive: true });
  writeFileSync(planFile, "# Public registration plan\n");
  (await initializeStore({ harnessDir: harness })).close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  // A registered CLI invocation opens the store query-only. On Bun 1.4.0 the
  // just-closed writer's deferred cleanup can still remove the WAL sidecars
  // WHILE that read-only open runs, so its first open intermittently refuses
  // `store.corrupt` (`SQLITE_CANTOPEN`). One read in this process settles the
  // file into its readable shape before the adapter runs — see
  // packages/engine/src/kernel/store-db.ts.
  (await openStore({ harnessDir: harness }, "read")).close();
  const args = [
    "plan", "run",
    "--plan-file", join(harness, "plans", "plan-public-registration.md"),
    "--delivery-kind", "development",
    "--branch-work", "feature/plan-public-registration",
    "--branch-target", "main",
    "--harness", harness,
    "--session-id", "registration-cli-session",
  ];
  try {
    const missing = await run(args);
    expect(missing.status).toBe(1);
    const refusal = JSON.parse(missing.stdout) as { command: string; status: string; code: string; message?: string };
    expect(refusal).toMatchObject({ command: "plan.run", status: "refused" });
    expect(refusal.message).toContain("declares no plan_id in its front matter");
    expect(refusal.message).toContain("Help: mstar plan run --help");

    writeFileSync(planFile, planFrontMatter("plan-public-registration", "# Public registration plan\n"));
    const corrected = await run(args);
    expect(corrected.status).toBe(0);
    expect(JSON.parse(corrected.stdout)).toMatchObject({
      command: "plan.run", status: "ok", code: "plan.run.ok",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

  test("an unknown command routes recovery to the root help, never an invented leaf route", async () => {
    const result = await run(["definitely-not-a-command"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout) as {
      status: string;
      code: string;
      exitCode: number;
      details?: { helpRoute?: string; recovery?: string };
    };
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(envelope.details?.helpRoute).toBe("mstar --help");
    expect(envelope.details?.recovery).toContain("mstar --help");
    expect(JSON.stringify(envelope)).not.toContain("mstar definitely-not-a-command --help");
  });

  test("an unknown command refuses even when --help follows it", async () => {
    const result = await run(["definitely-not-a-command", "--help"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout) as { status: string; code: string; exitCode: number; message: string };
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(envelope.message).toContain("unknown command 'definitely-not-a-command'");
    expect(result.stderr).toBe("");
  });

  test("help stays reachable for a registered command", async () => {
    const result = await run(["store", "--help"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("store.upgrade");
  });
});

describe("schema selector routes", () => {
  test("CLI --command returns the selected leaf contract with the typed tracks schema", async () => {
    const result = await run(["schema", "--command", "worktree.verify"]);
    expect(result.status).toBe(0);
    const envelope = JSON.parse(result.stdout);
    expect(envelope).toMatchObject({ version: 1, command: "schema", status: "ok", exitCode: 0 });
    expect(envelope.data.kind).toBe("command");
    expect(envelope.data.descriptor.id).toBe("worktree.verify");
    // The discovery route publishes the same contract the runtime enforces:
    // tracks is the typed array, not an opaque placeholder.
    expect(envelope.data.descriptor.input.properties.tracks).toMatchObject({ type: "array" });
    expect(envelope.data.descriptor.input.properties.deliveryCheck).toMatchObject({ type: "object" });
    expect(envelope.data.descriptor.payloadSchemas.deliveryCheck).toMatchObject({
      properties: { timeoutMs: { minimum: 1, maximum: 2_147_483_647 } },
    });
    expect(envelope.data.descriptor.description).toContain("intermediate commits are not publication gates");
    expect(envelope.data.descriptor.payloadSchemas).toHaveProperty("tracks");
    expect(envelope.data.descriptor.payloadSchemas).toHaveProperty("deliveryCheck");
  });

  test("plan.progress publishes the PlanProgress payload and its help names the JSON object", async () => {
    const result = await run(["schema", "--command", "plan.progress"]);
    expect(result.status).toBe(0);
    const envelope = JSON.parse(result.stdout) as {
      data: { descriptor: { payloadFields: Record<string, Array<{ name: string }>> } };
    };
    // The published contract is the engine's accepted shape, named once.
    expect(envelope.data.descriptor.payloadFields.progress?.map((field) => field.name))
      .toEqual(expect.arrayContaining(["status", "summary", "evidence_paths"]));

    const help = await run(["plan", "progress", "--help"]);
    expect(help.status).toBe(0);
    // commander wraps option help at the terminal width; compare unwrapped prose.
    const helpText = help.stdout.replace(/\s+/g, " ");
    expect(helpText).toContain("JSON progress object");
    expect(helpText).toContain("mstar schema PlanProgress");
  });

  test("CLI --family returns a compact member list", async () => {
    const result = await run(["schema", "--family", "worktree"]);
    expect(result.status).toBe(0);
    const envelope = JSON.parse(result.stdout);
    expect(envelope.data.kind).toBe("family");
    expect(envelope.data.family).toBe("worktree");
    const ids = envelope.data.members.map((member: { id: string }) => member.id);
    expect(ids).toContain("worktree.verify");
  });

  test("CLI refuses an unknown command id with grouped selectors", async () => {
    const result = await run(["schema", "--command", "no-such-command"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout);
    expect(envelope).toMatchObject({ command: "schema", status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(envelope.details?.selectors).toEqual(["command"]);
    expect(envelope.details?.helpRoute).toBe("mstar schema --help");
  });

  test("CLI refuses colliding positional and option selectors", async () => {
    const result = await run(["schema", "CaptureInput", "--command", "worktree.verify"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout);
    expect(envelope.status).toBe("usage");
    expect(envelope.exitCode).toBe(2);
    expect(envelope.details?.helpRoute).toBe("mstar schema --help");
    expect(envelope.details?.diagnostics.length).toBeGreaterThan(0);
  });


});
describe("payload option decoding", () => {
  test("worktree cleanup accepts a lone --worktree path as a one-element list", async () => {
    const result = await run(["worktree", "cleanup", "--worktree", "/abs/some-path"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout);
    // The lone path decoded cleanly into a one-element list: the refusal is
    // the missing --workflow validation, not a payload JSON decode error.
    expect(envelope).toMatchObject({ command: "worktree.cleanup", status: "usage", code: "command.invalid-input", exitCode: 2 });
    // Structured diagnostics (plan 005) may be present, but they must point at
    // the missing --workflow member, never at a payload decode failure.
    for (const diagnostic of envelope.details?.diagnostics ?? []) {
      expect(diagnostic.path).toBe("workflow");
    }
  });

  test("worktree cleanup --apply --worktree <path> decodes the lone path before execution", async () => {
    const result = await run(["worktree", "cleanup", "--apply", "--worktree", "/abs/some-path"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout);
    expect(envelope).toMatchObject({ command: "worktree.cleanup", status: "usage", code: "command.invalid-input", exitCode: 2 });
    for (const diagnostic of envelope.details?.diagnostics ?? []) {
      expect(diagnostic.path).toBe("workflow");
    }
  });

  test("worktree verify refuses a JSON-object --tracks occurrence via the declared schema", async () => {
    const result = await run(["worktree", "verify", "--tracks", '{"a":1}']);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout);
    expect(envelope).toMatchObject({ command: "worktree.verify", status: "usage", code: "command.invalid-input", exitCode: 2 });
    const diagnostics = envelope.details?.diagnostics as Array<{ path: string; received?: string }>;
    // The payload's own member failure is reported with the missing workflow
    // requirement; the object value is the rejected received fact.
    expect(diagnostics).toContainEqual(expect.objectContaining({ path: "tracks", received: "object" }));
  });

  test("worktree verify refuses a malformed JSON-looking --tracks occurrence", async () => {
    const result = await run(["worktree", "verify", "--tracks", "{not json"]);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout);
    expect(envelope).toMatchObject({ command: "worktree.verify", status: "usage", code: "command.invalid-input", exitCode: 2 });
    const diagnostics = envelope.details?.diagnostics as Array<{ path: string; code: string; index?: number }>;
    // The malformed entry stays one literal occurrence the declared schema
    // rejects as a typed element; the missing workflow requirement groups
    // alongside it rather than being suppressed.
    expect(diagnostics).toContainEqual(expect.objectContaining({ path: "tracks", code: "invalid_json" }));
  });
});

test("payload decoding reports malformed JSON as usage without executing the command", async () => {
  const result = await run(["harness", "report", "--arguments", "[not-json"]);
  expect(result.status).toBe(2);
  expect(JSON.parse(result.stdout)).toMatchObject({
    command: "harness.report",
    status: "usage",
    code: "command.invalid-input",
    exitCode: 2,
  });
});

test("sparse input reaches the command resolver without transport defaulting", async () => {
  const result = await run(["harness", "report"]);
  expect(JSON.parse(result.stdout)).toMatchObject({ command: "harness.report", status: "ok" });
});
test("plan payload decode returns indexed field paths in the usage envelope", async () => {
  const result = await run(["plan", "issue-add", "--entries", "[{},5]"]);
  expect(result.status).toBe(2);
  const envelope = JSON.parse(result.stdout) as { details?: { diagnostics?: Array<{ path: string; index?: number }> } };
  expect(envelope).toMatchObject({ command: "plan.issue-add", status: "usage" });
  const diagnostics = envelope.details?.diagnostics ?? [];
  // Every element is addressed by its own index: the object element names the
  // entry fields it lacks, and the scalar element is a wrong-typed element.
  expect(diagnostics).toContainEqual(expect.objectContaining({ path: "entries[0].title", index: 0 }));
  expect(diagnostics).toContainEqual(expect.objectContaining({ path: "entries[1]", index: 1 }));
});
test("generated CLI adapter decodes schema-typed numeric options and registers booleans as flags", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "cli-typed-options-"));
  try {
    // see packages/cli/test/command-adapter.test.ts - // note: `limit`/`offset` are schema-typed numbers: a decoded value is what keeps this from being a
    // usage refusal, whatever the store then answers about the harness it was pointed at.
    const numeric = await run(["issue", "list", "--limit", "5", "--offset", "2", "--harness", root]);
    const numericResult = JSON.parse(numeric.stdout) as { code?: string; message?: string };
    expect(numericResult.code).not.toBe("command.invalid-input");

  const boolean = await run(["milestone", "assign", "--clear"]);
  const booleanResult = JSON.parse(boolean.stdout);
  expect(booleanResult.command).toBe("milestone.assign");
  expect(booleanResult.details?.diagnostics ?? []).not.toContainEqual(expect.objectContaining({ path: "clear" }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("generated CLI adapter — minted identity transport", () => {
  const minted = (overrides: Record<string, unknown> = {}): string =>
    serializeExecutionValue({ source: "local", sessionId: "minted-adapter", workflowId: "wf-adapter", role: "coordinator", ...overrides });

  /**
   * One envelope field read by name. The parsed JSON is our own adapter's
   * output; the object-ness is checked and the value read through the
   * descriptor rather than by fabricating a shape.
   */
  function field(value: unknown, key: string): unknown {
    if (typeof value !== "object" || value === null) return undefined;
    return Object.getOwnPropertyDescriptor(value, key)?.value;
  }

  /** The typed identity cause the adapter discloses in `details.identity.code`. */
  const identityCode = (envelope: unknown): unknown => field(field(envelope, "details"), "identity") === undefined
    ? undefined
    : field(field(field(envelope, "details"), "identity"), "code");

  test("a malformed launched identity refuses through the adapter, never downgrading to the ambient value", async () => {
    const prior = process.env.MSTAR_EXECUTION_IDENTITY;
    const priorHost = process.env.MSTAR_HOST_SESSION_ID;
    try {
      process.env.MSTAR_HOST_SESSION_ID = "ambient-host";
      for (const malformed of [
        "not json",
        "[]",
        '"scalar"',
        minted({ sessionId: "" }),
        minted({ role: "worker" }),
        minted({ sessionId: "../escape" }),
        minted({ planId: null }),
      ]) {
        process.env.MSTAR_EXECUTION_IDENTITY = malformed;
        const result = await run(["workflow", "resume", "--workflow", "wf-adapter"]);
        const envelope: unknown = JSON.parse(result.stdout);
        expect(field(envelope, "exitCode")).toBe(2);
        expect(field(envelope, "code")).toBe("command.invalid-input");
        // The typed engine cause rides in details (attribution provenance, not a
        // second shape): the ambient host value never substituted.
        expect(String(identityCode(envelope))).toMatch(/^(command\.invalid-identity|coordination\.)/);
      }
    } finally {
      if (prior === undefined) delete process.env.MSTAR_EXECUTION_IDENTITY; else process.env.MSTAR_EXECUTION_IDENTITY = prior;
      if (priorHost === undefined) delete process.env.MSTAR_HOST_SESSION_ID; else process.env.MSTAR_HOST_SESSION_ID = priorHost;
    }
  });

  test("a minted identity addressing another workflow refuses before the command runs", async () => {
    const prior = process.env.MSTAR_EXECUTION_IDENTITY;
    try {
      process.env.MSTAR_EXECUTION_IDENTITY = minted({ workflowId: "wf-elsewhere" });
      const result = await run(["workflow", "resume", "--workflow", "wf-adapter"]);
      const envelope: unknown = JSON.parse(result.stdout);
      expect(result.status).toBe(2);
      expect(field(envelope, "code")).toBe("command.invalid-input");
      expect(identityCode(envelope)).toBe("command.identity-scope-mismatch");
    } finally {
      if (prior === undefined) delete process.env.MSTAR_EXECUTION_IDENTITY; else process.env.MSTAR_EXECUTION_IDENTITY = prior;
    }
  });


  test("a retired plan transfer verb is absent from the CLI surface", async () => {
    const result = await run(["plan", "release", "--workflow", "wf-adapter", "--plan", "plan-foreign"]);
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain("plan.release.ok");
  });

  test("a plan operation without --plan states the addressing fact it requires", async () => {
    const prior = process.env.MSTAR_EXECUTION_IDENTITY;
    try {
      process.env.MSTAR_EXECUTION_IDENTITY = minted({ workflowId: "wf-adapter" });
      const result = await run(["plan", "progress", "--workflow", "wf-adapter", "--progress", JSON.stringify({ status: "InProgress", summary: "s", evidence_paths: [] })]);
      const envelope: unknown = JSON.parse(result.stdout);
      expect(result.status).toBe(2);
      expect(field(envelope, "code")).toBe("command.invalid-input");
      expect(String(field(envelope, "message"))).toContain("--plan");
    } finally {
      if (prior === undefined) delete process.env.MSTAR_EXECUTION_IDENTITY; else process.env.MSTAR_EXECUTION_IDENTITY = prior;
    }
  });
});

/**
 * OpenCode V2 config write set + init CLI wiring. Adapter-level cases run
 * through the injectable presence-runner seam (no real host binary); the
 * CLI-level wiring cases spawn the real entry with a stub/absent `opencode`
 * on PATH. Product-behaviour assertions only: refusals name their recovery,
 * writes stay idempotent and preserving, previews never probe.
 * see packages/cli/src/adapters/opencode.ts
 */
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spyOn } from "bun:test";
import { opencodeAdapter } from "../src/adapters/opencode";
import { HOST_PRESENCE_BINARIES, ensureHostPresent, HostPresenceRefusal } from "../src/adapters/host-presence";
import type { MutateConfigForInitOptions, ProbeCommandRunner } from "../src/types";
import { CLI_ROOT, cliEnv, runCli } from "./harness";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

// Declared Node floor, read at runtime from the manifest that owns it
// (`packages/opencode-v2/package.json`, the same authority the adapter's
// OPENCODE_V2_NODE_FLOOR reads): no test pins the floor value.
type EngineManifest = { engines?: { node?: string } };
const opencodeV2Manifest = JSON.parse(
  readFileSync(join(resolve(import.meta.dir, ".."), "..", "opencode-v2", "package.json"), "utf8"),
) as EngineManifest;
const declaredNodeFloor = (opencodeV2Manifest.engines?.node ?? "").replace(/^>=\s*/, "").trim();
const floorMajor = Number.parseInt(declaredNodeFloor.split(".")[0]!, 10);
const aboveFloorNodeVersion = `${floorMajor + 1}.0.0`;
const belowFloorNodeVersion = `${floorMajor - 1}.0.0`;

const runnerMissing: ProbeCommandRunner = async () => {
  throw Object.assign(new Error("spawn opencode ENOENT"), { code: "ENOENT" });
};
const runnerPresent: ProbeCommandRunner = async () => "/resolved/opencode";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function recordValue(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

const tempRoots: string[] = [];
function tempProject(): string {
  const root = mkdtempSync(join(tmpdir(), "opencode-init-"));
  tempRoots.push(root);
  return root;
}
afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("host-presence helper", () => {
  test("the binary map seeds the evidenced CLI targets; cursor/kimi land in Task 5; zcode is absent by design", () => {
    expect(HOST_PRESENCE_BINARIES.opencode).toBe("opencode");
    expect(HOST_PRESENCE_BINARIES.omp).toBe("omp");
    expect(HOST_PRESENCE_BINARIES.dsh).toBe("dsh");
    expect(HOST_PRESENCE_BINARIES.codex).toBe("codex");
    expect(HOST_PRESENCE_BINARIES.cursor).toBe("cursor-agent");
    expect(HOST_PRESENCE_BINARIES.kimi).toBe("kimi");
    expect("zcode" in HOST_PRESENCE_BINARIES).toBe(false);
  });

  test("a present binary resolves; a missing one refuses naming the target and its install command", async () => {
    await expect(ensureHostPresent("opencode", runnerPresent)).resolves.toBe("opencode");
    try {
      await ensureHostPresent("opencode", runnerMissing);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(HostPresenceRefusal);
      expect(errorMessage(error)).toContain("opencode CLI not found on PATH");
      expect(errorMessage(error)).toContain("https://opencode.ai");
    }
  });
});

describe("opencode adapter — V2-only config write set", () => {
  const mutateAdapter = opencodeAdapter.mutateConfigForInit!.bind(opencodeAdapter);
  const mutate = (config: Record<string, unknown>, assignments: Record<string, string>, opts: MutateConfigForInitOptions = {}) =>
    mutateAdapter(config, assignments, { presenceRunner: runnerPresent, ...opts });

  test("REAL install with a missing opencode binary refuses with the install command before any config write", async () => {
    try {
      await mutate({}, {}, { dryRun: false, presenceRunner: runnerMissing });
      expect.unreachable();
    } catch (error) {
      expect(errorMessage(error)).toContain("opencode CLI not found on PATH");
      expect(errorMessage(error)).toContain("https://opencode.ai");
    }
  });

  test("a present binary writes the V2 plugin and MCP row without a version probe", async () => {
    const updated = await mutate({}, {}, { dryRun: false });
    expect(updated.plugins).toContain(`@mstar-harness/opencode-v2@${readHarnessVersion()}`);
    expect(updated.plugin).toBeUndefined();
    const servers = recordValue(recordValue(updated, "mcp"), "servers");
    expect(recordValue(servers, "morning-star")).toEqual({ type: "local", command: ["npx", "-y", `@mstar-harness/cli@${readHarnessVersion()}`, "mcp"] });
  });

  test("dry-run with a missing binary is a pure preview: no presence probe, no refusal", async () => {
    let calls = 0;
    const recording: ProbeCommandRunner = async () => {
      calls += 1;
      throw Object.assign(new Error("spawn opencode ENOENT"), { code: "ENOENT" });
    };
    const updated = await mutate({}, {}, { dryRun: true, presenceRunner: recording });
    expect(calls).toBe(0);
    expect(updated.plugins).toContain(`@mstar-harness/opencode-v2@${readHarnessVersion()}`);
    expect(updated.plugin).toBeUndefined();
  });

  test("validateConfig follows the V2 surface", () => {
    expect(opencodeAdapter.validateConfig!({ plugins: ["@mstar-harness/opencode-v2@latest"] })).toEqual([]);
    expect(opencodeAdapter.validateConfig!({}).length).toBeGreaterThan(0);
    expect(opencodeAdapter.validateConfig!({ $schema: "https://opencode.ai/config.json", plugin: ["some-legacy-plugin@latest"] }).length).toBeGreaterThan(0);
  });

  test("upgrades an unversioned server to the selected plugin release", async () => {
    const pluginVersion = "8.0.0-alpha.3";
    const server = { type: "local", command: ["npx", "@mstar-harness/cli", "mcp"], enabled: false };
    const written = await mutate({ mcp: { servers: { "morning-star": server } } }, {}, { pluginVersion });
    expect(written.plugins).toContain(`@mstar-harness/opencode-v2@${pluginVersion}`);
    expect(server.command).toContain(`@mstar-harness/cli@${pluginVersion}`);
    expect(server.enabled).toBe(false);
  });

  // see packages/cli/src/adapters/opencode.ts (pinServer) — the managed writers
  // only own the version spec and the `mcp` subcommand: a `--profile full` tail
  // an operator added is the same keep-tail rule the plugin applies.
  test.each([["--profile", "full"], ["--profile=full"]])(
    "init keeps an existing launcher tail (%s)",
    async (...tail: string[]) => {
      const server = { type: "local", command: ["npx", "-y", "@mstar-harness/cli@0.0.0", "mcp", ...tail] };
      const written = await mutate({ mcp: { servers: { "morning-star": server } } }, {});
      expect(server.command).toEqual(["npx", "-y", `@mstar-harness/cli@${readHarnessVersion()}`, "mcp", ...tail]);
      expect(written.plugins).toContain(`@mstar-harness/opencode-v2@${readHarnessVersion()}`);
    },
  );

  test("the seeded MCP server command is a copy: mutating a written entry leaves later writes intact", async () => {
    const readSeededCommand = async (): Promise<unknown> => {
      const written = await mutate({}, {}, { dryRun: false });
      const servers = recordValue(written, "mcp") as Record<string, unknown>;
      const morningStar = recordValue(servers, "servers") as Record<string, unknown>;
      return recordValue(morningStar["morning-star"], "command");
    };
    const command = await readSeededCommand();
    (command as string[]).push("--injected");
    expect(await readSeededCommand()).toEqual(["npx", "-y", `@mstar-harness/cli@${readHarnessVersion()}`, "mcp"]);
  });

  test("repeat V2 init is idempotent; unrelated entries/order/object shapes and user values survive byte-faithfully", async () => {
    const existing = {
      plugins: [
        "first-unrelated",
        { package: "@some/pkg", options: { enabled: true, nested: { b: 2 } } },
        "@mstar-harness/opencode-v2@0.9.0",
        { package: "@mstar-harness/opencode-v2", options: { pinned: true } },
        "last-unrelated",
      ],
      agents: { "custom-role": { model: "custom-model", extra: 1 } },
      mcp: {
        servers: {
          "other-server": { type: "local", command: ["other"] },
          "morning-star": { type: "local", command: ["npx", "@mstar-harness/cli", "mcp"], custom: true },
        },
      },
      $schema: "https://example.invalid/user-pinned.json",
    };
    const opts = { dryRun: false };
    const once = await mutate(structuredClone(existing), {}, opts);
    const twice = await mutate(structuredClone(once), {}, opts);
    expect(JSON.parse(JSON.stringify(twice))).toEqual(JSON.parse(JSON.stringify(once)));
    const plugins = once.plugins as unknown[];
    expect(plugins[0]).toBe("first-unrelated");
    expect(plugins[1]).toEqual({ package: "@some/pkg", options: { enabled: true, nested: { b: 2 } } });
    expect(plugins[2]).toBe("last-unrelated");
    expect(plugins).toHaveLength(4);
    const owned = plugins.filter((item) => JSON.stringify(item).includes("@mstar-harness/opencode-v2"));
    expect(owned).toEqual([`@mstar-harness/opencode-v2@${readHarnessVersion()}`]);
    expect(once.$schema).toBe("https://example.invalid/user-pinned.json");
    const servers = recordValue(recordValue(once, "mcp"), "servers");
    const morningStar = recordValue(servers, "morning-star");
    expect(recordValue(morningStar, "custom")).toBe(true);
    expect(recordValue(morningStar, "command")).toContain(`@mstar-harness/cli@${readHarnessVersion()}`);
    expect(recordValue(servers, "other-server")).toEqual({ type: "local", command: ["other"] });
    expect(recordValue(recordValue(once, "agents"), "custom-role")).toEqual({ model: "custom-model", extra: 1 });
  });

  test("legacy singular keys and unrelated plugin values are preserved untouched", async () => {
    const existing = {
      $schema: "https://opencode.ai/config.json",
      plugin: ["unrelated-v1", "other-v1-plugin@0.8.0"],
      agent: { pm: { model: "keep-me" } },
      mcp: { servers: { "morning-star": { type: "local", command: ["npx", "@mstar-harness/cli", "mcp"] } } },
    };
    const updated = await mutate(structuredClone(existing), {}, { dryRun: false });
    expect(updated.plugin).toEqual(existing.plugin);
    expect(updated.agent).toEqual(existing.agent);
    expect(updated.plugins).toContain(`@mstar-harness/opencode-v2@${readHarnessVersion()}`);
  });

  test("plural plugins preserves non-V2 entries untouched alongside the canonical V2 slot", async () => {
    const objectEntry = { package: "other-plugin@0.9.0", options: { enabled: true } };
    const updated = await mutate({
      plugins: [
        "keep-before",
        "some-legacy-plugin@0.8.0",
        objectEntry,
        "keep-after",
      ],
    }, {}, { dryRun: false });
    expect(updated.plugins).toEqual([
      "keep-before",
      "some-legacy-plugin@0.8.0",
      objectEntry,
      "keep-after",
      `@mstar-harness/opencode-v2@${readHarnessVersion()}`,
    ]);
  });

  test("plural agents.<role>.model assignments apply only when caller-supplied", async () => {
    const assigned = await mutate({}, { orchestrator: "model-x" }, { dryRun: false });
    expect(recordValue(recordValue(recordValue(assigned, "agents"), "orchestrator"), "model")).toBe("model-x");
    const untouched = await mutate({}, {}, { dryRun: false });
    expect(untouched.agents).toBeUndefined();
  });

  test("a V1-flat MCP row refuses with executable migration recovery and preserves the config", async () => {
    const existing = { mcp: { context7: { type: "remote", url: "https://mcp.context7.com/mcp" } } };
    const before = JSON.stringify(existing);
    try {
      await mutate(structuredClone(existing), {}, { dryRun: false });
      expect.unreachable();
    } catch (error) {
      expect(errorMessage(error)).toContain("V1-flat MCP rows");
      expect(errorMessage(error)).toContain("mcp.context7");
      expect(errorMessage(error)).toContain("mcp.servers");
    }
    expect(JSON.stringify(existing)).toBe(before);
  });

  test("summary names the V2 plugin and schema preservation, never a V1 slot", () => {
    const logSpy = spyOn(console, "log");
    try {
      const v2 = "@mstar-harness/opencode-v2@latest";
      opencodeAdapter.printPostSetupSummary!({ plugins: [{ package: v2 }] });
      const lines = logSpy.mock.calls.map((call) => call.join(" "));
      expect(lines).toContain(`Plugin: ${v2}`);
      expect(lines.some((line) => line.includes("Schema: preserved as-is"))).toBe(true);
      expect(lines.some((line) => line.startsWith("[v1]"))).toBe(false);
      expect(lines.some((line) => line.includes("unresolved"))).toBe(false);
    } finally {
      logSpy.mockRestore();
    }
  });
});
describe("opencode init CLI wiring (real entry, stubbed/absent opencode on PATH)", () => {
  const ISOLATED_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

  function runDoctorCli(args: string[], pathValue: string, home: string, projectRoot: string): { exitCode: number | null; stdout: string; stderr: string } {
    const result = runCli(args, {
      cwd: projectRoot,
      env: cliEnv({ PATH: pathValue, HOME: home, MSTAR_CLI_PROJECT_ROOT: projectRoot }),
      timeout: 15_000,
    });
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
  }

  function runInit(args: string[], pathValue: string, projectRoot: string, home = tmpdir()): { exitCode: number | null; stdout: string; stderr: string } {
    const result = runCli(["init", ...args], {
      cwd: projectRoot,
      env: cliEnv({ PATH: pathValue, HOME: home, MSTAR_CLI_PROJECT_ROOT: projectRoot }),
    });
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
  }

  function stubNode(version: string): string {
    const binDir = mkdtempSync(join(tmpdir(), "node-fake-"));
    tempRoots.push(binDir);
    const script = join(binDir, "node");
    const lines = ["#!/bin/sh", `echo "v${version}"`, ""];
    writeFileSync(script, lines.join("\n"), { mode: 0o755 });
    return binDir;
  }

  function stubOpencode(versionLine: string): string {
    const binDir = mkdtempSync(join(tmpdir(), "opencode-fake-"));
    tempRoots.push(binDir);
    const script = join(binDir, "opencode");
    writeFileSync(script, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo '${versionLine}'; exit 0; fi\necho "unexpected opencode invocation: $*" >&2\nexit 1\n`);
    chmodSync(script, 0o755);
    return binDir;
  }

  test("REAL init without opencode on PATH refuses naming the install command and writes nothing (flag absent)", () => {
    const root = tempProject();
    const result = runInit(["--target", "opencode", "--scope", "project", "--no-global-cli"], ISOLATED_PATH, root);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(output).toContain("opencode CLI not found on PATH");
    expect(output).toContain("https://opencode.ai");
    expect(result.exitCode).not.toBe(0);
    
    expect(existsSync(join(root, "opencode.json"))).toBe(false);
  });

  test("the retired --opencode-generation flag is refused at parse time without writing config", () => {
    const root = tempProject();
    const result = runInit(["--target", "opencode", "--scope", "project", "--no-global-cli", "--opencode-generation", "v2"], ISOLATED_PATH, root);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.exitCode).not.toBe(0);
    expect(output).toContain("--opencode-generation");
    expect(output).toMatch(/unknown option/i);
    expect(existsSync(join(root, "opencode.json"))).toBe(false);
  });

  test("the retired --yes flag is refused at parse time without writing config", () => {
    const root = tempProject();
    const result = runInit(["--target", "opencode", "--yes", "--scope", "project", "--no-global-cli"], ISOLATED_PATH, root);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.exitCode).not.toBe(0);
    expect(output).toContain("--yes");
    expect(output).toMatch(/unknown option/i);
    expect(existsSync(join(root, "opencode.json"))).toBe(false);
  });

  test("REAL init refuses a V1-flat mcp row without touching the config", () => {
    const root = tempProject();
    // see packages/cli/src/adapters/opencode.ts
    const original = JSON.stringify({
      "$schema": "https://opencode.ai/config.json",
      "mcp": { "context7": { "type": "remote", "url": "https://mcp.context7.com/mcp" } },
    }, null, 2);
    writeFileSync(join(root, "opencode.json"), original, "utf8");
    const binDir = stubOpencode("opencode v2.0.24");
    const result = runInit(
      ["--target", "opencode", "--scope", "project", "--no-global-cli"],
      `${binDir}:${ISOLATED_PATH}`,
      root,
    );
    expect(result.exitCode).not.toBe(0);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(output).toContain("V1-flat MCP rows");
    expect(output).toContain("mcp.context7");
    expect(output).toContain("mcp.servers");
    expect(readFileSync(join(root, "opencode.json"), "utf8")).toBe(original);
  });

  test("the scope-split recovery is real for doctor: the other scope's config validates clean while this file keeps the flat row", async () => {
    const projectRoot = tempProject();
    // Project config: legacy flat row (v2 doctor flags it as a mismatch).
    writeFileSync(join(projectRoot, "opencode.json"), JSON.stringify({
      "mcp": { "context7": { "type": "remote", "url": "https://mcp.context7.com/mcp" } },
    }, null, 2), "utf8");
    // Global config (HOME fixture): nested V2 shape, no flat rows.
    const home = tempProject();
    // Global scope resolves the host config under ~/.config/opencode/.
    const globalConfigDir = join(home, ".config", "opencode");
    mkdirSync(globalConfigDir, { recursive: true });
    writeFileSync(join(globalConfigDir, "opencode.json"), JSON.stringify({
      "plugins": ["@mstar-harness/opencode-v2@latest"],
      "mcp": { "servers": { "morning-star": { "type": "local", "command": ["npx", "@mstar-harness/cli", "mcp"] } } },
    }, null, 2), "utf8");
    const binDir = stubOpencode("opencode v2.0.24");
    // The V2 plugin's Node floor is checked against the PATH node; provide a
    // deterministic stub above the floor.
    const nodeDir = stubNode(aboveFloorNodeVersion);

    const flatProject = runDoctorCli(
      ["doctor", "--target", "opencode", "--scope", "project"],
      `${binDir}:${nodeDir}:${ISOLATED_PATH}`,
      home,
      projectRoot,
    );
    expect(flatProject.exitCode).not.toBe(0);
    expect(`${flatProject.stdout}\n${flatProject.stderr}`).toContain("legacy flat");

    const globalDoctor = runDoctorCli(
      ["doctor", "--target", "opencode", "--scope", "global"],
      `${binDir}:${nodeDir}:${ISOLATED_PATH}`,
      home,
      projectRoot,
    );
    const globalOut = `${globalDoctor.stdout}\n${globalDoctor.stderr}`;
    expect(globalDoctor.exitCode).toBe(0);
    // The global file (nested shape, no flat rows) validates aligned under a
    // resolved v2 generation while the project file keeps its flat row.
    expect(globalOut).toContain('"status":"ok"');
    expect(globalOut).toContain('MCP config aligned for opencode');
  });

  test("a PATH node below the V2 plugin floor is refused naming the requirement", async () => {
    const projectRoot = tempProject();
    const home = tempProject();
    const globalConfigDir = join(home, ".config", "opencode");
    mkdirSync(globalConfigDir, { recursive: true });
    writeFileSync(join(globalConfigDir, "opencode.json"), JSON.stringify({
      "plugins": ["@mstar-harness/opencode-v2@latest"],
      "mcp": { "servers": { "morning-star": { "type": "local", "command": ["npx", "@mstar-harness/cli", "mcp"] } } },
    }, null, 2), "utf8");
    const binDir = stubOpencode("opencode v2.0.24");
    const nodeDir = stubNode(belowFloorNodeVersion);

    const result = runDoctorCli(
      ["doctor", "--target", "opencode", "--scope", "global"],
      `${binDir}:${nodeDir}:${ISOLATED_PATH}`,
      home,
      projectRoot,
    );
    expect(result.exitCode).not.toBe(0);
    // The refusal names the requirement (declared floor) and the offending
    // PATH node it actually probed; neither value is a test literal.
    expect(`${result.stdout}\n${result.stderr}`).toContain(`Node >=${declaredNodeFloor}`);
    expect(`${result.stdout}\n${result.stderr}`).toContain(belowFloorNodeVersion);
  }, 20_000);

  test("bare doctor reports target-undetected recovery instead of Missing opencode.json when no host marker exists", () => {
    const home = tempProject();
    const projectRoot = tempProject();
    const result = runDoctorCli(["doctor"], ISOLATED_PATH, home, projectRoot);
    expect(result.exitCode).toBe(1);
    const parsed = JSON.parse(result.stdout) as { code?: string; message?: string; details?: { recovery?: string; detectedTargets?: string[] } };
    expect(parsed.code).toBe("doctor.target-undetected");
    expect(parsed.details?.detectedTargets).toEqual([]);
    expect(parsed.details?.recovery).toContain("mstar doctor --target");
    expect(parsed.message).toContain("mstar doctor --target");
    expect(result.stdout).not.toContain("Missing opencode.json");
  }, 20_000);

  test("bare doctor auto-detects a sole project target instead of defaulting to opencode", () => {
    const home = tempProject();
    const projectRoot = tempProject();
    mkdirSync(join(projectRoot, ".codex"), { recursive: true });
    const result = runDoctorCli(["doctor"], ISOLATED_PATH, home, projectRoot);
    const parsed = JSON.parse(result.stdout) as { details?: { target?: string; scope?: string } };
    expect(parsed.details?.target).toBe("codex");
    expect(parsed.details?.scope).toBe("project");
    expect(result.stdout).not.toContain("Missing opencode.json");
  }, 20_000);

  test("bare doctor resolves the repository root when invoked from a subdirectory", () => {
    const home = tempProject();
    const projectRoot = tempProject();
    writeFileSync(join(projectRoot, "package.json"), "{}\n", "utf8");
    mkdirSync(join(projectRoot, ".codex"), { recursive: true });
    const nested = join(projectRoot, "packages", "sub");
    mkdirSync(nested, { recursive: true });
    const result = runDoctorCli(["doctor"], ISOLATED_PATH, home, nested);
    const parsed = JSON.parse(result.stdout) as { details?: { target?: string; scope?: string } };
    expect(parsed.details?.target).toBe("codex");
    expect(parsed.details?.scope).toBe("project");
    expect(result.stdout).not.toContain("Missing opencode.json");
  }, 20_000);

  const harnessRepoRoot = resolve(import.meta.dirname, "../../..");

  function seedLocalHarness(home: string): string {
    const harness = join(home, ".mstar", "harness");
    mkdirSync(join(harness, ".codex-plugin"), { recursive: true });
    writeFileSync(join(harness, ".codex-plugin", "plugin.json"), JSON.stringify({ name: "morning-star-harness" }), "utf8");
    mkdirSync(join(harness, ".antigravity-plugin"), { recursive: true });
    writeFileSync(join(harness, ".antigravity-plugin", "plugin.json"), JSON.stringify({ name: "morning-star-harness" }), "utf8");
    cpSync(join(harnessRepoRoot, "codex", "agents"), join(harness, "codex", "agents"), { recursive: true });
    cpSync(join(harnessRepoRoot, "agy", "agents"), join(harness, "agy", "agents"), { recursive: true });
    cpSync(join(harnessRepoRoot, "commands"), join(harness, "commands"), { recursive: true });
    return harness;
  }

  function seedProjectCommandLinks(harness: string, projectRoot: string): void {
    const commandsDir = join(harness, "commands");
    for (const file of readdirSync(commandsDir)) {
      if (!file.endsWith(".md")) continue;
      const skillName = file.slice(0, -3);
      const skillDir = join(projectRoot, ".agents", "skills", skillName);
      mkdirSync(skillDir, { recursive: true });
      const linkPath = join(skillDir, "SKILL.md");
      if (existsSync(linkPath)) unlinkSync(linkPath);
      symlinkSync(join(commandsDir, file), linkPath);
    }
  }

  function setupHealthyCodexFixture(home: string, projectRoot: string, scope: "project" | "global" = "project"): string {
    const harness = seedLocalHarness(home);
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(
      join(home, ".codex", "config.toml"),
      '[mcp_servers.mstar]\ncommand = "npx"\nargs = ["@mstar-harness/cli", "mcp"]\n',
      "utf8",
    );
    const agentsDir = scope === "global" ? join(home, ".codex", "agents") : join(projectRoot, ".codex", "agents");
    mkdirSync(agentsDir, { recursive: true });
    cpSync(join(harnessRepoRoot, "codex", "agents"), agentsDir, { recursive: true });
    if (scope === "project") seedProjectCommandLinks(harness, projectRoot);
    const binDir = mkdtempSync(join(tmpdir(), "codex-fake-"));
    tempRoots.push(binDir);
    const script = join(binDir, "codex");
    writeFileSync(
      script,
      `#!/bin/sh
if [ "$1" = "--version" ]; then echo "codex-cli 0.144.1"; exit 0; fi
if [ "$1" = "plugin" ] && [ "$2" = "marketplace" ] && [ "$3" = "list" ]; then
  printf '%s\\n' '{"marketplaces":[{"name":"mstar-repo"}]}'
  exit 0
fi
if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then
  printf '%s\\n' '{"installed":[{"pluginId":"morning-star-harness@mstar-repo","version":"0.0.0-synthetic"}]}'
  exit 0
fi
exit 1
`,
    );
    chmodSync(script, 0o755);
    return binDir;
  }

  function setupHealthyAgyFixture(home: string, projectRoot: string, scope: "project" | "global" = "project"): string {
    const harness = seedLocalHarness(home);
    const pluginRoot = join(home, ".gemini", "config", "plugins", "morning-star-harness");
    mkdirSync(join(pluginRoot, "skills"), { recursive: true });
    mkdirSync(join(pluginRoot, "agents"), { recursive: true });
    writeFileSync(join(pluginRoot, "mcp_config.json"), JSON.stringify({
      mcpServers: { "morning-star": { command: "npx", args: ["@mstar-harness/cli", "mcp"] } },
    }), "utf8");
    mkdirSync(join(home, ".gemini", "config"), { recursive: true });
    writeFileSync(join(home, ".gemini", "config", "mcp_config.json"), JSON.stringify({
      mcpServers: { "morning-star": { command: "npx", args: ["@mstar-harness/cli", "mcp"] } },
    }), "utf8");
    const agentsDir = scope === "global"
      ? join(home, ".gemini", "config", "agents")
      : join(projectRoot, ".agents", "agents");
    mkdirSync(agentsDir, { recursive: true });
    cpSync(join(harnessRepoRoot, "agy", "agents"), agentsDir, { recursive: true });
    if (scope === "project") seedProjectCommandLinks(harness, projectRoot);
    const binDir = mkdtempSync(join(tmpdir(), "agy-fake-"));
    tempRoots.push(binDir);
    const script = join(binDir, "agy");
    writeFileSync(
      script,
      `#!/bin/sh
if [ "$1" = "--version" ]; then echo "agy 1.0.0"; exit 0; fi
if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then
  printf '%s\\n' '[{"name":"morning-star-harness","enabled":true,"version":"0.0.0-synthetic","path":"${pluginRoot}"}]'
  exit 0
fi
exit 1
`,
    );
    chmodSync(script, 0o755);
    return binDir;
  }

  test("doctor --target codex --scope project flags retired qc-specialist-3 and qa-engineer shells and passes when clean", () => {
    const home = tempProject();
    const projectRoot = tempProject();
    const binDir = setupHealthyCodexFixture(home, projectRoot);
    const nodeDir = stubNode(aboveFloorNodeVersion);
    const pathValue = `${binDir}:${nodeDir}:${ISOLATED_PATH}`;

    const healthy = runDoctorCli(["doctor", "--target", "codex", "--scope", "project"], pathValue, home, projectRoot);
    expect(healthy.exitCode).toBe(0);
    expect((JSON.parse(healthy.stdout) as { code?: string }).code).toBe("doctor.ok");

    const agentsDir = join(projectRoot, ".codex", "agents");
    writeFileSync(
      join(agentsDir, "qc-specialist-3.toml"),
      `name = "qc-specialist-3"\ndescription = "Morning Star QC Reviewer 3: performance, reliability, and structured review reporting."\ndeveloper_instructions = "Use the drt skill and act as qc-specialist-3."\n`,
      "utf8",
    );
    writeFileSync(
      join(agentsDir, "qa-engineer.toml"),
      `name = "qa-engineer"\ndescription = "Morning Star QA Engineer: test planning, automated tests, verification evidence, and acceptance validation."\ndeveloper_instructions = """\nYou are the Morning Star \`qa-engineer\` role.\nThis Codex custom agent file is a thin routing shell, not the full role prompt.\n\nMandatory first steps:\n1. Load \`mstar-harness-core\`.\n2. Load \`mstar-host\`; detect Codex and read \`references/codex.md\`.\n3. Load \`mstar-roles\` and read \`references/qa-engineer.md\`.\n\nExecute the assigned QA scope personally and return Completion Report v2 with reproducible evidence.\nDo not spawn dev or QC roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.\n"""\n`,
      "utf8",
    );

    const stale = runDoctorCli(["doctor", "--target", "codex", "--scope", "project"], pathValue, home, projectRoot);
    expect(stale.exitCode).toBe(1);
    const parsed = JSON.parse(stale.stdout) as {
      code?: string;
      details?: { errors?: string[]; retiredAgents?: string[]; recovery?: string };
    };
    expect(parsed.code).toBe("doctor.unhealthy");
    expect(parsed.details?.retiredAgents?.join("\n")).toContain("qa-engineer.toml");
    expect(parsed.details?.retiredAgents?.join("\n")).toContain("qc-specialist-3.toml");
    expect(parsed.details?.errors?.join("\n")).toContain("qa-engineer.toml");
    expect(parsed.details?.errors?.join("\n")).toContain("qc-specialist-3.toml");
    expect(parsed.details?.recovery).toContain("mstar-harness init --target codex --scope project");
  }, 20_000);

  test("doctor --target agy --scope project flags retired qc-specialist-3 and qa-engineer shells and passes when clean", () => {
    const home = tempProject();
    const projectRoot = tempProject();
    const binDir = setupHealthyAgyFixture(home, projectRoot);
    const nodeDir = stubNode(aboveFloorNodeVersion);
    const pathValue = `${binDir}:${nodeDir}:${ISOLATED_PATH}`;

    const healthy = runDoctorCli(["doctor", "--target", "agy", "--scope", "project"], pathValue, home, projectRoot);
    expect(healthy.exitCode).toBe(0);
    expect((JSON.parse(healthy.stdout) as { code?: string }).code).toBe("doctor.ok");

    const agentsDir = join(projectRoot, ".agents", "agents");
    writeFileSync(
      join(agentsDir, "qc-specialist-3.md"),
      `---\nname: qc-specialist-3\ndescription: "Quality Control Specialist (Reviewer #3) - code review (diff, logic, performance/reliability). Not a test runner."\nsubagent: true\nmainAgent: false\nmodel: inherit\ntools:\n  - read_file\n---\n\nUse the drt skill and act as qc-specialist-3.\n`,
      "utf8",
    );
    writeFileSync(
      join(agentsDir, "qa-engineer.md"),
      `---\nname: qa-engineer\ndescription: "QA Engineer - tiered L4 acceptance (DoD mapping, residual verify, report-only); dispatched when PM sets QA gate mandatory."\nsubagent: true\nmainAgent: false\nmodel: inherit\ntools:\n  - read_file\n  - write_file\n  - edit_file\n  - run_command\n---\n\nUse the drt skill and act as qa-engineer.\n`,
      "utf8",
    );

    const stale = runDoctorCli(["doctor", "--target", "agy", "--scope", "project"], pathValue, home, projectRoot);
    expect(stale.exitCode).toBe(1);
    const parsed = JSON.parse(stale.stdout) as {
      code?: string;
      details?: { errors?: string[]; retiredAgents?: string[]; recovery?: string };
    };
    expect(parsed.code).toBe("doctor.unhealthy");
    expect(parsed.details?.retiredAgents?.join("\n")).toContain("qa-engineer.md");
    expect(parsed.details?.retiredAgents?.join("\n")).toContain("qc-specialist-3.md");
    expect(parsed.details?.errors?.join("\n")).toContain("qa-engineer.md");
    expect(parsed.details?.errors?.join("\n")).toContain("qc-specialist-3.md");
    expect(parsed.details?.recovery).toContain("mstar-harness init --target agy --scope project");
  }, 20_000);

  test("bare doctor with multiple detected targets returns doctor.ok when all healthy and doctor.unhealthy when one fails", () => {
    const home = tempProject();
    const projectRoot = tempProject();
    const codexBin = setupHealthyCodexFixture(home, projectRoot);
    const agyBin = setupHealthyAgyFixture(home, projectRoot);
    const nodeDir = stubNode(aboveFloorNodeVersion);
    const pathValue = `${codexBin}:${agyBin}:${nodeDir}:${ISOLATED_PATH}`;

    const allHealthy = runDoctorCli(["doctor"], pathValue, home, projectRoot);
    expect(allHealthy.exitCode).toBe(0);
    const healthyParsed = JSON.parse(allHealthy.stdout) as {
      code?: string;
      data?: { results?: Array<{ target: string; scope: string; exitCode: number }> };
    };
    expect(healthyParsed.code).toBe("doctor.ok");
    expect(healthyParsed.data?.results?.map((entry) => [entry.target, entry.scope, entry.exitCode])).toEqual([
      ["codex", "project", 0],
      ["agy", "project", 0],
    ]);

    writeFileSync(
      join(projectRoot, ".agents", "agents", "qa-engineer.md"),
      `---\nname: qa-engineer\ndescription: "QA Engineer - tiered L4 acceptance (DoD mapping, residual verify, report-only); dispatched when PM sets QA gate mandatory."\nsubagent: true\nmainAgent: false\nmodel: inherit\ntools:\n  - read_file\n---\n\nUse the drt skill and act as qa-engineer.\n`,
      "utf8",
    );

    const oneUnhealthy = runDoctorCli(["doctor"], pathValue, home, projectRoot);
    expect(oneUnhealthy.exitCode).toBe(1);
    const unhealthyParsed = JSON.parse(oneUnhealthy.stdout) as {
      code?: string;
      message?: string;
      details?: {
        results?: Array<{ target: string; exitCode: number; result?: { details?: { retiredAgents?: string[] } } }>;
      };
    };
    expect(unhealthyParsed.code).toBe("doctor.unhealthy");
    expect(unhealthyParsed.message).toContain("agy (project)");
    const codexEntry = unhealthyParsed.details?.results?.find((entry) => entry.target === "codex");
    const agyEntry = unhealthyParsed.details?.results?.find((entry) => entry.target === "agy");
    expect(codexEntry?.exitCode).toBe(0);
    expect(agyEntry?.exitCode).toBe(1);
    expect(agyEntry?.result?.details?.retiredAgents?.join("\n")).toContain("qa-engineer.md");
  }, 20_000);

  for (const scope of ["global", "project"] as const) {
    test(`doctor --target codex --scope ${scope} flags missing, symlinked, and stale active agent shells`, () => {
      const home = tempProject();
      const projectRoot = tempProject();
      const binDir = setupHealthyCodexFixture(home, projectRoot, scope);
      const nodeDir = stubNode(aboveFloorNodeVersion);
      const pathValue = `${binDir}:${nodeDir}:${ISOLATED_PATH}`;
      const agentsDir = scope === "global" ? join(home, ".codex", "agents") : join(projectRoot, ".codex", "agents");
      const sourceDir = join(home, ".mstar", "harness", "codex", "agents");
      const sample = readdirSync(sourceDir).filter((name) => name.endsWith(".toml")).sort()[0]!;
      const target = join(agentsDir, sample);
      const source = join(sourceDir, sample);
      const expectedHint = `mstar-harness init --target codex --scope ${scope}`;

      const healthy = runDoctorCli(["doctor", "--target", "codex", "--scope", scope], pathValue, home, projectRoot);
      expect(healthy.exitCode).toBe(0);
      expect((JSON.parse(healthy.stdout) as { code?: string }).code).toBe("doctor.ok");

      unlinkSync(target);
      const missing = runDoctorCli(["doctor", "--target", "codex", "--scope", scope], pathValue, home, projectRoot);
      expect(missing.exitCode).toBe(1);
      const missingParsed = JSON.parse(missing.stdout) as {
        code?: string;
        details?: { activeAgents?: string[]; errors?: string[]; recovery?: string };
      };
      expect(missingParsed.code).toBe("doctor.unhealthy");
      expect(missingParsed.details?.activeAgents?.join("\n")).toContain(`Missing agent file: ${target}`);
      expect(missingParsed.details?.errors?.join("\n")).toContain(sample);
      expect(missingParsed.details?.recovery).toContain(expectedHint);

      symlinkSync(source, target);
      const linked = runDoctorCli(["doctor", "--target", "codex", "--scope", scope], pathValue, home, projectRoot);
      expect(linked.exitCode).toBe(1);
      const linkedParsed = JSON.parse(linked.stdout) as {
        code?: string;
        details?: { activeAgents?: string[]; recovery?: string };
      };
      expect(linkedParsed.code).toBe("doctor.unhealthy");
      expect(linkedParsed.details?.activeAgents?.join("\n")).toContain("must not be a symlink");
      expect(linkedParsed.details?.recovery).toContain(expectedHint);

      unlinkSync(target);
      writeFileSync(target, 'name = "stale"\n', "utf8");
      const stale = runDoctorCli(["doctor", "--target", "codex", "--scope", scope], pathValue, home, projectRoot);
      expect(stale.exitCode).toBe(1);
      const staleParsed = JSON.parse(stale.stdout) as {
        code?: string;
        details?: { activeAgents?: string[]; recovery?: string };
      };
      expect(staleParsed.code).toBe("doctor.unhealthy");
      expect(staleParsed.details?.activeAgents?.join("\n")).toContain("stale or customized");
      expect(staleParsed.details?.recovery).toContain(expectedHint);
    }, 20_000);

    test(`doctor --target agy --scope ${scope} flags missing, symlinked, stale, and missing-tools active agent shells`, () => {
      const home = tempProject();
      const projectRoot = tempProject();
      const binDir = setupHealthyAgyFixture(home, projectRoot, scope);
      const nodeDir = stubNode(aboveFloorNodeVersion);
      const pathValue = `${binDir}:${nodeDir}:${ISOLATED_PATH}`;
      const agentsDir = scope === "global"
        ? join(home, ".gemini", "config", "agents")
        : join(projectRoot, ".agents", "agents");
      const sourceDir = join(home, ".mstar", "harness", "agy", "agents");
      const sample = readdirSync(sourceDir).filter((name) => name.endsWith(".md")).sort()[0]!;
      const target = join(agentsDir, sample);
      const source = join(sourceDir, sample);
      const expectedHint = `mstar-harness init --target agy --scope ${scope}`;

      const healthy = runDoctorCli(["doctor", "--target", "agy", "--scope", scope], pathValue, home, projectRoot);
      expect(healthy.exitCode).toBe(0);
      expect((JSON.parse(healthy.stdout) as { code?: string }).code).toBe("doctor.ok");

      unlinkSync(target);
      const missing = runDoctorCli(["doctor", "--target", "agy", "--scope", scope], pathValue, home, projectRoot);
      expect(missing.exitCode).toBe(1);
      const missingParsed = JSON.parse(missing.stdout) as {
        code?: string;
        details?: { activeAgents?: string[]; errors?: string[]; recovery?: string };
      };
      expect(missingParsed.code).toBe("doctor.unhealthy");
      expect(missingParsed.details?.activeAgents?.join("\n")).toContain(`Missing agent file: ${target}`);
      expect(missingParsed.details?.errors?.join("\n")).toContain(sample);
      expect(missingParsed.details?.recovery).toContain(expectedHint);

      symlinkSync(source, target);
      const linked = runDoctorCli(["doctor", "--target", "agy", "--scope", scope], pathValue, home, projectRoot);
      expect(linked.exitCode).toBe(1);
      const linkedParsed = JSON.parse(linked.stdout) as {
        code?: string;
        details?: { activeAgents?: string[]; recovery?: string };
      };
      expect(linkedParsed.code).toBe("doctor.unhealthy");
      expect(linkedParsed.details?.activeAgents?.join("\n")).toContain("must not be a symlink");
      expect(linkedParsed.details?.recovery).toContain(expectedHint);

      unlinkSync(target);
      writeFileSync(target, "---\nname: customized\n---\n\nbody\n", "utf8");
      const stale = runDoctorCli(["doctor", "--target", "agy", "--scope", scope], pathValue, home, projectRoot);
      expect(stale.exitCode).toBe(1);
      const staleParsed = JSON.parse(stale.stdout) as {
        code?: string;
        details?: { activeAgents?: string[]; recovery?: string };
      };
      expect(staleParsed.code).toBe("doctor.unhealthy");
      expect(staleParsed.details?.activeAgents?.join("\n")).toContain("stale or customized");
      expect(staleParsed.details?.recovery).toContain(expectedHint);

      const noTools = "---\nname: architect\nsubagent: true\nmainAgent: false\n---\n\nbody\n";
      writeFileSync(source, noTools, "utf8");
      writeFileSync(target, noTools, "utf8");
      const missingTools = runDoctorCli(["doctor", "--target", "agy", "--scope", scope], pathValue, home, projectRoot);
      expect(missingTools.exitCode).toBe(1);
      const missingToolsParsed = JSON.parse(missingTools.stdout) as {
        code?: string;
        details?: { activeAgents?: string[]; recovery?: string };
      };
      expect(missingToolsParsed.code).toBe("doctor.unhealthy");
      expect(missingToolsParsed.details?.activeAgents?.join("\n")).toContain("explicit tools declaration");
      expect(missingToolsParsed.details?.recovery).toContain(expectedHint);
    }, 20_000);
  }

  test("the scope-split recovery is real: the same flat row does not block a global-scope v2 init", () => {
    const root = tempProject();
    writeFileSync(join(root, "opencode.json"), JSON.stringify({
      "mcp": { "context7": { "type": "remote", "url": "https://mcp.context7.com/mcp" } },
    }, null, 2), "utf8");
    const binDir = stubOpencode("opencode v2.0.24");
    // Project file keeps serving the V1 host; the v2 init runs against the
    // global fixture config (a different file), so no conflict is read.
    const result = runInit(
      ["--target", "opencode", "--scope", "global", "--no-global-cli"],
      `${binDir}:${ISOLATED_PATH}`,
      root,
      { HOME: tempProject() },
    );
    expect(result.exitCode).toBe(0);
    // The project file with the V1-flat row is untouched.
    expect(readFileSync(join(root, "opencode.json"), "utf8")).toContain("context7");
  });

  test("REAL init with a stub opencode applies the V2 write set; JSON readback passes", () => {
    const root = tempProject();
    const binDir = stubOpencode("opencode v2.0.24");
    const result = runInit(
      ["--target", "opencode", "--scope", "project", "--no-global-cli"],
      `${binDir}:${ISOLATED_PATH}`,
      root,
    );
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    const config = JSON.parse(readFileSync(join(root, "opencode.json"), "utf8")) as Record<string, unknown>;
    expect(Array.isArray(config.plugins) && config.plugins.includes(`@mstar-harness/opencode-v2@${readHarnessVersion()}`)).toBe(true);
    const servers = recordValue(recordValue(config, "mcp"), "servers");
    expect(recordValue(servers, "morning-star")).toEqual({ type: "local", command: ["npx", "-y", `@mstar-harness/cli@${readHarnessVersion()}`, "mcp"] });
    expect(config.plugin).toBeUndefined();
  });

  test("dry-run without opencode on PATH previews the V2 write set without presence probe or refusal", () => {
    const root = tempProject();
    const result = runInit(["--target", "opencode", "--scope", "project", "--no-global-cli", "--dry-run"], ISOLATED_PATH, root);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`Plugin: @mstar-harness/opencode-v2@${readHarnessVersion()}`);
    expect(result.stdout).toContain("Schema: preserved as-is");
    expect(existsSync(join(root, "opencode.json"))).toBe(false);
  });

  test("--output path rules are unchanged: relative paths stay under the project root, .. segments are refused", () => {
    const root = tempProject();
    const binDir = stubOpencode("opencode v2.0.24");
    const ok = runInit(
      ["--target", "opencode", "--scope", "project", "--no-global-cli", "--output", "nested/custom.json"],
      `${binDir}:${ISOLATED_PATH}`,
      root,
    );
    expect(ok.exitCode).toBe(0);
    expect(existsSync(join(root, "nested/custom.json"))).toBe(true);

    const escape = runInit(
      ["--target", "opencode", "--scope", "project", "--no-global-cli", "--output", "../escape.json"],
      `${binDir}:${ISOLATED_PATH}`,
      root,
    );
    expect(escape.exitCode).not.toBe(0);
    expect(`${escape.stdout}\n${escape.stderr}`).toContain('.." segments');
  });

});

describe("owning-skill pointer renderings", () => {
  test("a mapped command's CLI help has exactly one Skill: line naming the mapped skill", () => {
    const definition = getCommandDefinitions().find((candidate) => candidate.id === "plan.status");
    if (definition === undefined) throw new Error("plan.status definition missing");
    const lines = renderCommandContract(definition, "cli").split("\n").filter((line) => line.includes("Skill:"));
    expect(lines).toEqual(["Skill: mstar-artifacts"]);
  });

  test("an unmapped command's CLI help has no Skill: line", () => {
    const definition = getCommandDefinitions().find((candidate) => candidate.id === "dashboard");
    if (definition === undefined) throw new Error("dashboard definition missing");
    expect(renderCommandContract(definition, "cli")).not.toContain("Skill:");
  });

  test("the same command's MCP rendering has no Skill: line", () => {
    const definition = getCommandDefinitions().find((candidate) => candidate.id === "plan.status");
    if (definition === undefined) throw new Error("plan.status definition missing");
    expect(renderCommandContract(definition, "mcp")).not.toContain("Skill:");
  });

  test("top-level --help carries the agent pointer and exits 0", () => {
    const result = runCli(["--help"], { cwd: CLI_ROOT, timeout: 30_000 });
    const output = result.stdout;
    expect(result.exitCode).toBe(0);
    expect(output).toContain("mstar-use-cli");
    expect(output).toContain("schema --command");
  });

  test("renderCommandContract groups same-field multi-condition requirements without repeating field names", () => {
    const defs = getCommandDefinitions();
    for (const id of ["sdd.resume", "sdd.exec", "review.seat-prompt"] as const) {
      const def = defs.find((candidate) => candidate.id === id);
      if (def === undefined) throw new Error(`missing definition ${id}`);
      const rendered = renderCommandContract(def, "cli");
      const callerLine = rendered.split("\n").find((line) => line.startsWith("Caller-supplied: "));
      if (callerLine === undefined) continue;
      const body = callerLine.slice("Caller-supplied: ".length);
      const fields: string[] = [];
      let depth = 0;
      let start = 0;
      for (let i = 0; i <= body.length; i += 1) {
        const ch = body[i];
        if (ch === "(") depth += 1;
        else if (ch === ")") depth -= 1;
        else if (i === body.length || (ch === "," && depth === 0)) {
          const entry = body.slice(start, i).trim();
          const name = entry.split(/[\s(]/)[0];
          if (name) fields.push(name);
          start = i + 1;
        }
      }
      expect(fields.length).toBe(new Set(fields).size);
    }
    const resume = defs.find((candidate) => candidate.id === "sdd.resume")!;
    expect(renderCommandContract(resume, "cli")).toContain("reconciled (must be absent when reset is absent; must be absent when reset=false)");
    const exec = defs.find((candidate) => candidate.id === "sdd.exec")!;
    expect(renderCommandContract(exec, "cli")).toContain("task (when operation is present; when taskReview is present)");
    expect(renderCommandContract(exec, "cli")).toContain("operation (when task is present; when taskReview is present)");
  });
});

function promotedMintedIdentity(overrides: Partial<ExecutionIdentity> = {}): ExecutionIdentity {
  return { source: "local", sessionId: "minted-session", workflowId: "wf-launched", role: "coordinator", ...overrides };
}

function okEnvelope(command: string): CommandEnvelope {
  return { version: 1, command, status: "ok", code: `${command}.ok`, exitCode: 0, data: {} };
}

function refusedEnvelope(command: string): CommandEnvelope {
  return { version: 1, command, status: "refused", code: `${command}.refused`, exitCode: 2, message: "blocked by policy" };
}

describe("CLI session identity — overrides, leaf markers, and unset values", () => {
  test("accepts an explicit override without parsing a malformed launched identity", () => {
    process.env.MSTAR_HOST_SESSION_ID = "env-session";
    process.env.MSTAR_EXECUTION_IDENTITY = "not json";
    expect(resolveCliSessionIdentity("flag-session")).toEqual({
      sessionId: "flag-session",
      sessionIdSource: "flag",
    });
  });

  test("the shell leaf marker attests leafSeat on every identity channel, and only the exact value 1 counts", () => {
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
    const identity = promotedMintedIdentity();
    process.env.MSTAR_EXECUTION_IDENTITY = serializeExecutionValue(identity);
    expect(resolveCliSessionIdentity(undefined)).toMatchObject({
      sessionId: identity.sessionId,
      sessionIdSource: "env",
      executionIdentity: identity,
      leafSeat: true,
    });
    delete process.env.MSTAR_LEAF_SEAT;
    expect(resolveCliSessionIdentity(undefined)).not.toHaveProperty("leafSeat");
    delete process.env.MSTAR_EXECUTION_IDENTITY;
    expect(resolveCliSessionIdentity("flag-session")).not.toHaveProperty("leafSeat");
  });

  test("treats empty and whitespace environment values as unset", () => {
    for (const value of ["", "   ", "\t\n"]) {
      process.env.MSTAR_HOST_SESSION_ID = value;
      expect(resolveCliSessionIdentity(undefined)).toEqual({});
    }
  });

  test("omits both value and source when unset", () => {
    expect(resolveCliSessionIdentity(undefined)).toEqual({});
  });
});

test("CLI scope gate constrains a minted identity to the scope it declares", async () => {
  const identity = promotedMintedIdentity();
  const sameWorkflowRef = encodeExecutionSessionRef({
    storeId: "stores/scope", epoch: 1, workflowId: identity.workflowId, role: "coordinator", sessionId: "s",
  });
  expect(await mintedIdentityScopeProblem(identity, { sessionRef: sameWorkflowRef, operation: "op" }, "plan.progress")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: identity.workflowId }, "workflow.resume")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: identity.workflowId, expect: "exec-v1:plan:x:1:k:1" }, "plan.progress")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(undefined, { workflow: "wf-other" }, "workflow.resume")).toBeUndefined();

  const otherRef = encodeExecutionSessionRef({
    storeId: "stores/scope", epoch: 1, workflowId: "wf-elsewhere", role: "coordinator", sessionId: "s",
  });
  expect(await mintedIdentityScopeProblem(identity, { sessionRef: otherRef }, "plan.progress")).toBeDefined();
  // see packages/cli/src/command-adapter.ts (mintedIdentityScopeProblem)
  expect(await mintedIdentityScopeProblem(identity, { plan: "plan-registered" }, "plan.run")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: identity.workflowId, role: "coordinator" }, "session.run")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: "wf-elsewhere", role: "coordinator" }, "session.run")).toBeDefined();
  // see packages/commands/src/coordinator-seat.ts (isCoordinatorSeatCommandId)
  expect(await mintedIdentityScopeProblem(identity, { workflow: "wf-elsewhere" }, "workflow.delivery-snapshot")).toBeDefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: identity.workflowId }, "workflow.delivery-snapshot")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { workflow: "wf-elsewhere" }, "workflow.status")).toBeUndefined();
  expect(await mintedIdentityScopeProblem(identity, { sessionRef: "not-a-wire", operation: "op" }, "plan.progress")).toBeUndefined();
});

test("registry exposes schema descriptors for supported operations", async () => {
  const definitions = getCommandDefinitions();
  const invocation: InvocationContext = {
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
    const published = await executeCommand("schema", { command: definition.id }, invocation);
    expect(published).toMatchObject({ status: "ok", data: { descriptor: { id: definition.id } } });
  }
});

describe("stdin payload reader", () => {
  test("a silent non-interactive stream refuses instead of holding the command open, and detaches its listeners", async () => {
    const stream = new PassThrough();
    await expect(readStdinPayload(stream, 20)).rejects.toMatchObject({ code: "command.stdin-unavailable" });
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

    const silent = new PassThrough();
    await expect(readStdinPayload(silent, 0)).rejects.toMatchObject({ code: "command.stdin-unavailable" });
    expect(silent.listenerCount("data")).toBe(0);
    silent.destroy();
  });

  test("an interactive terminal keeps its unbounded read", async () => {
    const stream = Object.assign(new PassThrough(), { isTTY: true });
    const read = readStdinPayload(stream, 20);
    await Bun.sleep(80);
    stream.write("typed\n");
    stream.end();
    await expect(read).resolves.toBe("typed\n");
  });
});

describe("the inline CLI progress payload refusal carries the object-shape recovery", () => {
  const recoveryFacts = [
    "JSON progress object (status, summary, evidence_paths)",
    "mstar plan progress --workflow <workflow-id> --plan <plan-id> --progress '<json-progress-object>'",
  ];

  test("a free-text --progress value refuses at payload decode with the recovery", async () => {
    const result = await run(["plan", "progress", "--workflow", "wf-plan", "--plan", "plan-a", "--progress", "started the work"]);
    const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const recovery = envelope.details !== null && typeof envelope.details === "object" && "recovery" in envelope.details
      ? String(envelope.details.recovery)
      : "";
    for (const fact of recoveryFacts) expect(recovery).toContain(fact);
  });

  test("a JSON-encoded non-object --progress value refuses at shared admission with the same recovery", async () => {
    const result = await run(["plan", "progress", "--workflow", "wf-plan", "--plan", "plan-a", "--progress", '"started the work"']);
    const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const recovery = envelope.details !== null && typeof envelope.details === "object" && "recovery" in envelope.details
      ? String(envelope.details.recovery)
      : "";
    for (const fact of recoveryFacts) expect(recovery).toContain(fact);
  });
});

for (const flag of ["--execution", "--coordinator"] as const) {
  test(`workflow resume refuses the retired ${flag} mode flag as an unknown option`, async () => {
    const result = await run(["workflow", "resume", "--workflow", "wf-plan", flag]);
    const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(envelope).toMatchObject({ command: "workflow.resume", status: "usage", code: "command.invalid-input", exitCode: 2 });
    const details = envelope.details as { diagnostics?: Array<Record<string, unknown>>; helpRoute?: string } | undefined;
    expect(details?.diagnostics).toContainEqual(expect.objectContaining({ expected: "recognized option", received: flag }));
    expect(details?.helpRoute).toBe("mstar workflow resume --help");
  });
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
  const srcDir = join(CLI_ROOT, "src");
  const script = `
    import { mock } from "bun:test";
    import { Command } from "commander";
    import { z } from "zod";
    const statusPath = ${JSON.stringify(join(srcDir, "rex-status.ts"))};
    const actual = await import(statusPath);
    const updates = [];
    mock.module(statusPath, () => ({
      ...actual,
      emitRexStatus(update) { updates.push(update); },
    }));
    const { registerCliCommands } = await import(${JSON.stringify(join(srcDir, "command-adapter.ts"))});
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
    cwd: CLI_ROOT,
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
