import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { ACTIVATION_PROTOCOL_VERSION, initializeStore, openStore, type ActivationAttestation, type ExecutionToken } from "@mstar-harness/engine/kernel";
import { createExecutionWorkflow, encodeExecutionSessionRef, executionContextFor, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { getCommandDefinitions, type CommandEnvelope, type InvocationContext } from "@mstar-harness/commands";
import { registerMcpCommands, type ResolveContext } from "../src/mcp/register";
import { actionOf, familyOf, familyToolName } from "../src/mcp/fold";
import { registerCliCommands } from "../src/command-adapter";
import { clearIdentityChannels, restoreIdentityChannels } from "./harness";
import { createMcpServer } from "../src/mcp/server";
import { createContextResolver, resolveContext } from "../src/mcp/stdio";


/** Committed operation rows: the evidence that a refusal reached no handler. */
async function operationRowCount(harnessDir: string): Promise<number> {
  const handle = await openStore({ harnessDir }, "read");
  try {
    const row: unknown = handle.db.prepare("select count(*) as n from execution_operations").get();
    if (row === null || typeof row !== "object" || !("n" in row) || typeof row.n !== "number") {
      throw new Error("execution_operations count returned no numeric n");
    }
    return row.n;
  } finally {
    handle.close();
  }
}

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

type EngineManifest = { engines?: { node?: string } };
// Repo manifest read at runtime: no test pins the runtime floor, and
// package.json stays the sole version authority.
const CLI_ROOT = path.resolve(import.meta.dir, "..");
const declaredNodeFloor = (
  (JSON.parse(readFileSync(path.join(CLI_ROOT, "..", "engine", "package.json"), "utf8")) as EngineManifest)
    .engines?.node ?? ""
).replace(/^>=\s*/, "").trim();
/** Injected current runtime: at/above the declared floor. */
const AT_OR_ABOVE_RUNTIME = `${Number.parseInt(declaredNodeFloor.split(".")[0]!, 10) + 1}.0.0`;

/**
 * The folded tool one command id publishes under, and the `action` that selects
 * it. The tool name derives from the definition's authored family segment
 * (`familyOf(definition)`), never from the id prefix, so the lookup goes
 * through the definition the id names.
 */
function foldedTool(commandId: string): { name: string; action: string } {
  const definition = getCommandDefinitions().find((entry) => entry.id === commandId);
  if (definition === undefined) throw new Error(`unknown command id ${JSON.stringify(commandId)}`);
  return { name: familyToolName(familyOf(definition)), action: actionOf(commandId) };
}

const effects = {
  async readInput() { return ""; },
  async spawn() { throw new Error("unused"); },
  async startDashboard() { throw new Error("unused"); },
  async openBrowser() { throw new Error("unused"); },
};

function context(cwd: string, overrides: Partial<InvocationContext> = {}): InvocationContext {
  return {
    cwd, controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal, effects, ...overrides,
  };
}

/**
 * A resolver whose launch EXPLICITLY opted in to caller-declared identity
 * (`--trust-caller-session-id`): the only deployment shape that publishes the
 * per-call session selector. Production defaults to off.
 */
function trustingContext(base: InvocationContext): ResolveContext {
  const resolver: ResolveContext = () => base;
  Object.defineProperty(resolver, "callerIdentity", { value: true, enumerable: true });
  return resolver;
}

function fixtureRoot(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcp-identity-"));
  roots.push(root);
  // why: The per-call `harness` selector must be the fixed `.mstar` under a Git
  // main worktree: a bare directory is refused before identity is checked.
  mkdirSync(path.join(root, ".mstar"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", "commit", "-q", "--allow-empty", "-m", "fixture"], { cwd: root });
  return root;
}

function writeAttestation(root: string, stoppedSessions: readonly string[] = ["stopped-holder"]): string {
  const attestation: ActivationAttestation = {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: "2026-01-02T04:00:00.000Z",
    operator: { actor: "ops-engineer", authorizationRef: "test recovery fixture" },
    consumers: [{
      entryId: "coordinator-test", kind: "coordinator", entrypoint: "/opt/mstar/coordinator.js",
      // Runtime version derived from the engine manifest floor; the plugin
      // version is synthetic, not a release number.
      runtime: "node", runtimeVersion: AT_OR_ABOVE_RUNTIME, version: "0.0.0-synthetic",
      current: true, disposition: "reloaded",
    }],
    stoppedSessions: stoppedSessions.map((sessionId) => ({ sessionId, host: "omp", state: "stopped" })),
  };
  const file = path.join(root, `attestation-${randomUUID()}.json`);
  writeFileSync(file, JSON.stringify(attestation));
  return file;
}

async function registeredMcpCall(
  commandId: string,
  payload: Record<string, unknown>,
  baseContext: InvocationContext,
  resolver: ResolveContext = () => baseContext,
  /**
   * `server` drives the production assembly (`createMcpServer` wrapping the
   * resolver). `register` binds the resolver straight to `registerMcpCommands`,
   * which bypasses that wrapper and is therefore only a unit seam.
   */
  assembly: "register" | "server" = "register",
): Promise<CommandEnvelope> {
  const definition = getCommandDefinitions().find((entry) => entry.id === commandId);
  if (definition === undefined) throw new Error(`missing command: ${commandId}`);
  const server = assembly === "server"
    ? createMcpServer(resolver, [definition])
    : new McpServer({ name: "identity-test-server", version: "1.0.0" });
  const client = new Client({ name: "identity-test-client", version: "1.0.0" });
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  try {
    if (assembly === "register") registerMcpCommands(server, [definition], resolver);
    await server.connect(serverEnd);
    await client.connect(clientEnd);
    const { tools } = await client.listTools();
    const tool = tools.find((entry) => entry.name === foldedTool(commandId).name);
    const published = (tool?.inputSchema.properties ?? {}) as Record<string, unknown>;
    // Only an opted-in launcher publishes the per-call selector; the default
    // connection has no caller identity and does not advertise one.
    if (resolver.callerIdentity === true) expect(published).toMatchObject({ sessionId: { type: "string" } });
    else expect(published).not.toHaveProperty("sessionId");
    expect(tool?.inputSchema.required ?? []).not.toContain("sessionId");
    const result = await client.callTool({ name: foldedTool(commandId).name, arguments: { action: foldedTool(commandId).action, ...payload } });
    if (result.structuredContent !== undefined) return result.structuredContent as CommandEnvelope;
    const text = (result.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n");
    const start = text.indexOf('{"version":1,');
    if (start < 0) throw new Error(`SDK refusal lost its safe command facts: ${text}`);
    return JSON.parse(text.slice(start)) as CommandEnvelope;
  } finally {
    await client.close();
    await server.close();
  }
}

type PublishedTool = Readonly<{
  description?: string;
  inputSchema: Readonly<{
    properties?: Readonly<Record<string, unknown>>;
    required?: readonly string[];
    "x-mstar-requirements"?: readonly Readonly<{ name: string }>[];
    "x-mstar-selectors"?: readonly Readonly<{ key: string; actions: readonly string[] }>[];
  }>;
}>;

/**
 * The `tools/list` entry the REGISTERED server publishes for one command. The
 * published contract is a launch-time fact, so reading it needs neither a call
 * nor an engine fixture: this is the surface a model reads before it decides
 * which parameters exist.
 */
async function publishedMcpTool(commandId: string, resolver: ResolveContext): Promise<PublishedTool> {
  const definition = getCommandDefinitions().find((entry) => entry.id === commandId);
  if (definition === undefined) throw new Error(`missing command: ${commandId}`);
  const server = new McpServer({ name: "metadata-test-server", version: "1.0.0" });
  const client = new Client({ name: "metadata-test-client", version: "1.0.0" });
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  try {
    registerMcpCommands(server, [definition], resolver);
    await server.connect(serverEnd);
    await client.connect(clientEnd);
    const { tools } = await client.listTools();
    const tool = tools.find((entry) => entry.name === foldedTool(commandId).name);
    if (tool === undefined) throw new Error(`unlisted tool: ${foldedTool(commandId).name}`);
    return tool as unknown as PublishedTool;
  } finally {
    await client.close();
    await server.close();
  }
}

async function runCli(args: string[], baseContext: InvocationContext): Promise<Record<string, unknown>> {
  const program = new Command();
  program.name("mstar").exitOverride();
  registerCliCommands(program, getCommandDefinitions(), baseContext);
  const lines: string[] = [];
  const log = console.log;
  console.log = (...values: unknown[]) => { lines.push(values.map(String).join(" ")); };
  process.exitCode = 0;
  try {
    await program.parseAsync(["node", "mstar", ...args], { from: "node" });
  } finally {
    console.log = log;
    process.exitCode = 0;
  }
  return JSON.parse(lines.join("")) as Record<string, unknown>;
}


async function initializedHarness() {
  const root = fixtureRoot();
  const harness = path.join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  (await initializeStore({ harnessDir: harness })).close();
  const authority = await readExecutionAuthority({ harnessDir: harness });
  return { root, harness, authority };
}

const recoveryInput = (attestation: string) => ({
  workflow: "wf-missing-recovery", priorSession: "stopped-holder", reason: "restart",
  attestation, recover: true, operation: `recover-${randomUUID()}`,
});

// Every case below asserts the identity the fixture supplied, not the shell's.
// Clearing the channels per case keeps a real leaf shell from deciding it.
beforeEach(clearIdentityChannels);
afterEach(restoreIdentityChannels);

describe("MCP session identity", () => {
  test("per-call identity passes its format gate and reaches workflow lookup", async () => {
    const fixture = await initializedHarness();
    const attestation = writeAttestation(fixture.root);
    const base = context(fixture.root);
    const result = await registeredMcpCall(
      "workflow.resume",
      { ...recoveryInput(attestation), harness: fixture.harness, sessionId: "main-session" },
      base,
      trustingContext(base),
    );
    expect(result).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
  });

  test("absent identity preserves active recovery usage and help", async () => {
    // why: The call NAMES its root, so this call cannot be refused for a missing
    // `harness`: the refusal asserted below is the identity one, not the
    // unpinned-connection requirement wearing the same usage code.
    const fixture = await initializedHarness();
    const result = await registeredMcpCall(
      "workflow.resume",
      { ...recoveryInput(writeAttestation(fixture.root)), harness: fixture.harness },
      context(fixture.root),
      createContextResolver(),
    );
    expect(result).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(result.details?.helpRoute).toBe("mstar workflow resume --help");
    expect((result.details?.diagnostics as Array<{ path?: string }> | undefined) ?? []).not.toContainEqual(
      expect.objectContaining({ path: "harness" }),
    );
  });
  test("stdio resolver ignores the legacy environment identity when no parameter is supplied", async () => {
    const previous = process.env.MSTAR_HOST_SESSION_ID;
    process.env.MSTAR_HOST_SESSION_ID = "ambient-session";
    try {
      // The call NAMES its root, so the asserted usage refusal is provably the
      // identity one: without it the unpinned harness requirement would answer
      // with the same code and the same help route.
      const fixture = await initializedHarness();
      const result = await registeredMcpCall(
        "workflow.resume",
        { ...recoveryInput(writeAttestation(fixture.root)), harness: fixture.harness },
        context(fixture.root),
        resolveContext,
      );
      expect(result).toMatchObject({ status: "usage", code: "command.invalid-input" });
      expect(result.details?.helpRoute).toBe("mstar workflow resume --help");
      expect((result.details?.diagnostics as Array<{ path?: string }> | undefined) ?? []).not.toContainEqual(
        expect.objectContaining({ path: "harness" }),
      );
    } finally {
      if (previous === undefined) delete process.env.MSTAR_HOST_SESSION_ID;
      else process.env.MSTAR_HOST_SESSION_ID = previous;
    }
  });

  test("a per-call parameter overrides any environment identity", async () => {
    const previous = process.env.MSTAR_HOST_SESSION_ID;
    process.env.MSTAR_HOST_SESSION_ID = "../ambient-session";
    try {
      const fixture = await initializedHarness();
      const result = await registeredMcpCall(
        "workflow.resume",
        { ...recoveryInput(writeAttestation(fixture.root)), harness: fixture.harness, sessionId: "main-session" },
        context(fixture.root),
        createContextResolver({ trustCallerSessionId: true }),
      );
      expect(result).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
    } finally {
      if (previous === undefined) delete process.env.MSTAR_HOST_SESSION_ID;
      else process.env.MSTAR_HOST_SESSION_ID = previous;
    }
  });

  test("the default connection publishes no identity and refuses a caller-declared session id", async () => {
    const previous = process.env.MSTAR_HOST_SESSION_ID;
    process.env.MSTAR_HOST_SESSION_ID = "ambient-session";
    try {
      const fixture = await initializedHarness();
      const resolver = createContextResolver();
      // The shipped connection has no identity channel: the per-call selector is
      // not published and no requirement advertises it. Neither ambient variable
      // supplies an identity, and no retired launcher property is left behind.
      const tool = await publishedMcpTool("workflow.resume", resolver);
      expect(tool.inputSchema.properties ?? {}).not.toHaveProperty("sessionId");
      expect((tool.inputSchema["x-mstar-requirements"] ?? []).map((entry) => entry.name)).not.toContain("sessionId");
      // No per-action selector index either: an injector reading one while the
      // property is unpublished would add a key the tool does not declare.
      expect(tool.inputSchema).not.toHaveProperty("x-mstar-selectors");

      // A call that puts one on the wire is refused by name, with the cause and
      // the routes that really work; the claimed value is never echoed.
      const claimed = "ambient-session";
      const refused = await registeredMcpCall(
        "workflow.resume",
        { ...recoveryInput(writeAttestation(fixture.root)), harness: fixture.harness, sessionId: claimed },
        context(fixture.root),
        resolver,
      );
      expect(refused).toMatchObject({ status: "refused", code: "mcp.caller-identity-unavailable" });
      expect(refused.message).toContain("--trust-caller-session-id");
      const recovery = String(refused.details?.recovery ?? (refused as { recovery?: string }).recovery ?? "");
      expect(recovery).toContain("mstar workflow resume");
      expect(JSON.stringify(refused)).not.toContain(claimed);

      // The operation a native tool DOES cover names it, with the identity
      // source a caller can rely on.
      const bindRefused = await registeredMcpCall(
        "workflow.resume",
        { workflow: "wf-claimed", harness: fixture.harness, sessionId: claimed },
        context(fixture.root),
        resolver,
      );
      expect(bindRefused).toMatchObject({ status: "refused", code: "mcp.caller-identity-unavailable" });
      const bindRecovery = String(bindRefused.details?.recovery ?? (bindRefused as { recovery?: string }).recovery ?? "");
      expect(bindRecovery).toContain("mstar_plan_bind");
      expect(bindRecovery).toContain("exec.agent.id");
      expect(bindRecovery).toContain("mstar workflow resume");
      expect(JSON.stringify(bindRefused)).not.toContain(claimed);
    } finally {
      if (previous === undefined) delete process.env.MSTAR_HOST_SESSION_ID;
      else process.env.MSTAR_HOST_SESSION_ID = previous;
    }
  });

  test("a claimed identity, a rejected field and the missing inputs arrive in ONE refusal", async () => {
    const fixture = await initializedHarness();
    const claimed = "live-coordinator-session";
    const refused = await registeredMcpCall(
      "workflow.resume",
      // Three different problems in one call: an identity claim this connection
      // cannot admit, a key no action accepts, and the action's own missing
      // required inputs. The caller must see all of them at once instead of
      // spending an attempt per problem.
      { harness: fixture.harness, sessionId: claimed, unknownKey: "typo" },
      context(fixture.root),
      createContextResolver(),
    );
    // The identity frame is kept: the security fact is why the call cannot run.
    expect(refused).toMatchObject({ status: "refused", code: "mcp.caller-identity-unavailable" });
    const diagnostics = ((refused.details?.diagnostics ?? []) as Array<{ path?: string; code?: string }>);
    const paths = diagnostics.map((entry) => entry.path);
    expect(paths).toContain("sessionId");
    expect(paths).toContain("unknownKey");
    // `workflow.resume` addresses a row by `--workflow` or `--resume-ref`, so
    // admission reports no missing field here; the attesting document stays
    // optional because the engine generates it when omitted.
    expect(diagnostics).not.toContainEqual(expect.objectContaining({ path: "workflow" }));
    expect(diagnostics).not.toContainEqual(expect.objectContaining({ path: "attestation" }));
    // The identity cause and recovery still travel with the aggregated refusal.
    expect(refused.message).toContain("--trust-caller-session-id");
    expect(String(refused.details?.recovery ?? "")).toContain("mstar workflow resume");
    // The claimed value is never echoed, and the identity is recorded as its
    // own group rather than being reported as a typo.
    expect(JSON.stringify(refused)).not.toContain(claimed);
    expect(refused.details?.identity).toMatchObject({ selectors: ["sessionId"], trust: "off" });
  });

  test("plan.progress with a claimed coordinator id refuses before the execution ledger", async () => {
    const fixture = await initializedHarness();
    const claimed = "live-coordinator-session";
    const refused = await registeredMcpCall(
      "plan.progress",
      { workflow: "wf-claimed", plan: "plan-claimed", progress: { status: "InProgress", summary: "claimed write" }, harness: fixture.harness, sessionId: claimed },
      context(fixture.root),
      createContextResolver(),
    );
    expect(refused).toMatchObject({ status: "refused", code: "mcp.caller-identity-unavailable" });
    // The refusal names the CLI route and the known native gap honestly.
    const recovery = String(refused.details?.recovery ?? (refused as { recovery?: string }).recovery ?? "");
    expect(recovery).toContain("mstar plan progress");
    expect(recovery).toContain("No dsh native tool covers plan prepare/progress/done yet");
    expect(JSON.stringify(refused)).not.toContain(claimed);
    // The refusal happened before the execution ledger: no operation was committed.
    expect(await operationRowCount(fixture.harness)).toBe(0);
  });

  test("the explicit opt-in is the only connection that publishes the selector", async () => {
    const fixture = await initializedHarness();
    const trusted = await publishedMcpTool("workflow.resume", createContextResolver({ trustCallerSessionId: true }));
    expect(trusted.inputSchema.properties).toMatchObject({ sessionId: { type: "string" } });
    expect((trusted.inputSchema["x-mstar-requirements"] ?? []).map((entry) => entry.name)).toContain("sessionId");
    // The wire carries the per-action fact a host-side injector needs: this
    // action is the one that declares the selector.
    expect(trusted.inputSchema["x-mstar-selectors"]).toEqual([{ key: "sessionId", actions: ["resume"] }]);
    // The same launch without the opt-in publishes nothing, and the flag maps
    // to the resolver fact registration reads.
    const shipped = createContextResolver();
    expect(shipped.callerIdentity).toBe(false);
    expect(createContextResolver({ trustCallerSessionId: true }).callerIdentity).toBe(true);
  });

  test("invalid identity formats fail specifically at the shared safe-id guard", async () => {
    const fixture = await initializedHarness();
    const attestation = writeAttestation(fixture.root);
    for (const [sessionId, code] of [
      ["", "command.invalid-input"],
      ["../other-session", "coordination.invalid-session-id"],
      ["folder\\\\session", "coordination.invalid-session-id"],
    ]) {
      const base = context(fixture.root);
      const result = await registeredMcpCall(
        "workflow.resume",
        { ...recoveryInput(attestation), harness: fixture.harness, sessionId },
        base,
        trustingContext(base),
      );
      expect(result).toMatchObject({ status: sessionId === "" ? "usage" : "refused", code });
      if (sessionId === "") {
        expect(result.details?.diagnostics).toContainEqual(expect.objectContaining({ path: "sessionId", expected: "non-empty string", received: '""' }));
      }
    }
  });

  test("wrong session supplied per-call cannot read a recorded coordinator session", async () => {
    const fixture = await initializedHarness();
    const workflow = "wf-owned";
    const plan = "plan-owned";
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: fixture.root });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: fixture.root });
    const owner = { source: "local" as const, sessionId: "recorded-owner", workflowId: workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor({ harnessDir: fixture.harness }, owner), {
      entry: { id: workflow, type: "iteration", status: "running", started_at: "2026-09-30T00:00:00Z", dir: `workflows/${workflow}` } as never,
      snapshot: {
        schema_version: 1, id: workflow, type: "iteration", status: "running",
        started_at: "2026-09-30T00:00:00Z", updated_at: "2026-09-30T00:00:00Z",
        branch: { base: "main" },
        plans: [{ id: plan, plan_id: plan, title: "Owned plan", file: `.mstar/plans/${plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: fixture.authority.token,
      operationId: "create-owned-workflow",
    });
    const token = (created.data as unknown as { workflows: Array<{ workflowToken: ExecutionToken }> }).workflows[0]!.workflowToken;
    const base = context(fixture.root);
    const trusted = trustingContext(base);
    const bound = await registeredMcpCall("workflow.resume", {
      workflow, harness: fixture.harness,
      operation: "bind-recorded-owner", sessionId: owner.sessionId,
    }, base, trusted);
    expect(bound.status).toBe("ok");
    // see packages/commands/src/families/navigation.ts (scopedArgv): the accepted
    // request-scoped identity survives into the CLI continuation, so a shell with
    // no ambient identity runs the receipt unchanged but for the plan placeholder.
    const receipt = bound.next?.[0] ?? [];
    expect(receipt).toEqual(expect.arrayContaining(["mstar", "plan", "status", "--workflow", workflow, "--harness", fixture.harness]));
    const followed = await runCli(
      receipt.slice(1).map((token) => (token === "<plan-id>" ? plan : token)),
      context(fixture.root),
    );
    expect(followed).toMatchObject({ status: "ok", command: "plan.status" });
    const sessionRef = encodeExecutionSessionRef({
      storeId: fixture.authority.storeId, epoch: fixture.authority.epoch,
      workflowId: workflow, role: "coordinator", sessionId: owner.sessionId,
    });
    const payload = { resumeRef: sessionRef, harness: fixture.harness };
    const ownerRead = await registeredMcpCall("workflow.resume", { ...payload, sessionId: owner.sessionId }, base, trusted);
    expect(ownerRead.status).toBe("ok");
    const wrongSession = await registeredMcpCall("workflow.resume", { ...payload, sessionId: "different-valid-session" }, base, trusted);
    expect(wrongSession).toMatchObject({ status: "refused", code: "execution.scope-mismatch" });
  });

  test("CLI parses and routes --session-id through the command adapter", async () => {
    const fixture = await initializedHarness();
    const attestation = writeAttestation(fixture.root);
    const result = await runCli([
      "workflow", "resume", "--recover", "--workflow", "wf-missing-recovery", "--prior-session", "stopped-holder",
      "--reason", "restart", "--attestation", attestation,
      "--operation", `cli-${randomUUID()}`, "--harness", fixture.harness, "--session-id", "cli-main-session",
    ], context(fixture.root));
    expect(result).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
  });

});

/**
 * see packages/commands/src/cli-only.ts — store-level operations belong to the
 * local CLI: their payload is the whole execution store, including
 * `execution_sessions` rows, so publishing them on a shared connection would
 * hand out bearer ids that no redaction can remove without making a backup
 * unrestorable. The tool still names every action — silence would leave a
 * caller guessing whether it exists — and each action refuses with its own
 * verbatim CLI route.
 */
describe("MCP surface — store actions publish CLI-only refusals", () => {
  /** Every tool the production assembly publishes, with its description. */
  async function allPublishedTools(): Promise<Array<{ name: string; description?: string }>> {
    const server = new McpServer({ name: "surface-test-server", version: "1.0.0" });
    const client = new Client({ name: "surface-test-client", version: "1.0.0" });
    const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
    try {
      registerMcpCommands(server, getCommandDefinitions(), createContextResolver());
      await server.connect(serverEnd);
      await client.connect(clientEnd);
      const { tools } = await client.listTools();
      return tools as Array<{ name: string; description?: string }>;
    } finally {
      await client.close();
      await server.close();
    }
  }

  test("every `store.` command is named on the store tool and nowhere else", async () => {
    // see packages/commands/src/cli-only.ts — enumerated from the command
    // registry, so a new or misclassified store command cannot become
    // MCP-readable and keep this test green.
    const storeIds = getCommandDefinitions()
      .map((definition) => definition.id)
      .filter((id) => id.startsWith("store."));
    expect(storeIds.length).toBeGreaterThan(0);

    const tools = await allPublishedTools();
    const store = tools.find((tool) => tool.name === familyToolName("store"));
    expect(store).toBeDefined();
    // see packages/cli/src/mcp/fold.ts (foldFamilyTools) — the published action
    // enum is the authority: the family purpose line names some store verbs as
    // prose, so a description substring would pass for the wrong reason.
    const actions = ((store!.inputSchema?.properties ?? {}) as { action?: { enum?: readonly string[] } }).action?.enum ?? [];
    for (const id of storeIds) expect([id, actions.includes(actionOf(id))]).toEqual([id, true]);

    // A runtime family still publishes, so the assertion above is not vacuous.
    expect(tools.map((tool) => tool.name)).toContain(familyToolName("plan"));
  });

  test("mstar_schema reports those commands as CLI-only through the MCP surface", async () => {
    // The tool is gone but the COMMAND still exists, so discovery must not send
    // an agent toward an MCP route that cannot be invoked: the surviving schema
    // tool answers with the transport fact on both the family and leaf paths.
    const server = new McpServer({ name: "schema-surface-server", version: "1.0.0" });
    const client = new Client({ name: "schema-surface-client", version: "1.0.0" });
    const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
    try {
      registerMcpCommands(server, getCommandDefinitions(), createContextResolver());
      await server.connect(serverEnd);
      await client.connect(clientEnd);
      const family = await client.callTool({ name: "mstar_schema", arguments: { action: "schema", family: "store" } });
      const members = (JSON.parse(String((family.content[0] as { text: string }).text)) as {
        data: { members: Array<{ id: string; transport?: string }> };
      }).data.members;
      expect(members.length).toBeGreaterThan(0);
      expect(members.every((member) => member.transport === "cli")).toBe(true);

      const leaf = await client.callTool({
        name: "mstar_schema",
        arguments: { action: "schema", command: "store.backup" },
      });
      expect((JSON.parse(String((leaf.content[0] as { text: string }).text)) as { data: { transport?: string } })
        .data.transport).toBe("cli");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
