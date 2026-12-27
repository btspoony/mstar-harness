/**
 * The leaf seat keeps a writable route (PR #558 review, findings 1 and 2). A
 * launcher that knows it is serving a leaf session starts the shared MCP
 * connection with `--seat leaf`; the server then refuses the coordinator-seat
 * commands with a named cause and recovery while every other command stays
 * reachable — the writable subset the removed native `issue.add` /
 * `issue.close` / `plan.prepare` / `plan.progress` tools used to carry.
 *
 * The refused set is the ONE derivation `@mstar-harness/commands`
 * (`coordinator-seat.ts`) exports, which the dsh host's `tools/pre-execute`
 * boundary consumes too. The parity test below is what fails if the two layers
 * ever disagree: it asserts the CLI's published tool-name rule resolves the
 * shared set to exactly the same command ids the server filters on.
 *
 * These regressions drive the production composition
 * (`createMcpServer` + `createContextResolver`): an allowed command runs
 * end-to-end on the leaf connection, and every coordinator-seat command is
 * refused BEFORE any engine round-trip. A non-leaf connection is unaffected.
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import {
  coordinatorSeatCommandFor,
  getCommandDefinitions,
  isCoordinatorSeatCommand,
  isSeatDefinition,
  type CommandDefinition,
  type CommandEnvelope,
} from "@mstar-harness/commands";
import { bindExecutionSession, createExecutionWorkflow, executionContextFor, readExecutionState } from "@mstar-harness/engine/workflow";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { familyOf, familyToolName } from "../src/mcp/fold";
import { createMcpServer, seatDefinitions } from "../src/mcp/server";
import { createContextResolver, type McpStdioOptions } from "../src/mcp/stdio";

const SELECTED = [
  "workflow.resume",
  "plan.done",
  "plan.prepare",
  "session.run",
  "workflow.evidence",
  "workflow.config",
  "workflow.close",
  "workflow.note",
  "schema",
].map((id): CommandDefinition => {
  const found = getCommandDefinitions().find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`missing command definition: ${id}`);
  return found;
});

async function envelopeOf(options: McpStdioOptions, tool: string, args: Record<string, unknown>): Promise<CommandEnvelope> {
  const server = createMcpServer(createContextResolver(options), SELECTED, undefined, options.seat, "full");
  const client = new Client({ name: "leaf-seat-consumer", version: "1.0.0" });
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverEnd);
    await client.connect(clientEnd);
    const result = await client.callTool({ name: tool, arguments: args });
    if (result.structuredContent !== undefined) return result.structuredContent as CommandEnvelope;
    const text = (result.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n");
    const start = text.indexOf('{"version":1,');
    if (start < 0) throw new Error(`no command envelope in the tool result: ${text}`);
    return JSON.parse(text.slice(start)) as CommandEnvelope;
  } finally {
    await client.close();
    await server.close();
  }
}

function harnessFixture(): { harness: string; dispose: () => void } {
  const root = mkdtempSync(path.join(os.tmpdir(), "mstar-leaf-seat-"));
  const harness = path.join(root, ".mstar");
  // why: The per-call `harness` selector must be the fixed `.mstar` under a Git
  // main worktree: a bare directory is refused before the seat rule applies.
  mkdirSync(harness, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", "commit", "-q", "--allow-empty", "-m", "fixture"], { cwd: root });
  return { harness, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

const LAUNCH_WORKFLOW = "wf-a";
const LAUNCH_SESSION = "launcher-session";
const LAUNCH_TS = "2026-10-24T00:00:00.000Z";

/**
 * An initialized harness holding a `running` workflow whose live coordinator is
 * LAUNCH_SESSION: the binding a non-leaf `session.run` launch now requires.
 */
async function boundHarness(): Promise<{ harness: string; dispose: () => void }> {
  const fixture = harnessFixture();
  mkdirSync(fixture.harness, { recursive: true });
  const store = await initializeStore({ harnessDir: fixture.harness });
  store.close();
  const context = executionContextFor(
    { harnessDir: fixture.harness },
    { source: "local", sessionId: LAUNCH_SESSION, workflowId: LAUNCH_WORKFLOW, role: "coordinator" },
  );
  const initialized = await readExecutionState({ harnessDir: fixture.harness });
  await createExecutionWorkflow(context, {
    entry: { id: LAUNCH_WORKFLOW, type: "plan", started_at: LAUNCH_TS, dir: `workflows/${LAUNCH_WORKFLOW}` } as never,
    snapshot: {
      schema_version: 1,
      id: LAUNCH_WORKFLOW,
      type: "plan",
      status: "running",
      started_at: LAUNCH_TS,
      updated_at: LAUNCH_TS,
      project: "harness",
      delivery_kind: "development",
      branch: { base: "main", work: "feature/leaf-seat", target: "main" },
      execution_policy: { plan_parallelism: "serial", worktree_mode: "required" },
      plans: [{ id: "plan-a", title: "Leaf seat plan", file: "plans/plan-a.md", status: "Todo" }],
    } as never,
    expected: initialized.token,
    operationId: "create-launch",
  });
  const state = await readExecutionState({ harnessDir: fixture.harness });
  const workflow = state.data.workflows.find((entry) => entry.state.id === LAUNCH_WORKFLOW);
  if (workflow === undefined) throw new Error("fixture: the launch workflow is not registered");
  await bindExecutionSession(context, { workflowId: LAUNCH_WORKFLOW, expected: workflow.workflowToken, operationId: "bind-launch" });
  return fixture;
}

describe("MCP leaf seat", () => {
  test("the published tool name resolves the shared set to the ids the server filters on", () => {
    // Parity with the dsh host boundary: that guard sees only the published
    // `mcp__<server>__mstar_<family>` name plus the `action`, so the set must
    // answer through the fold's own name rule for every command in the corpus
    // — not for the members whose family happens to share the id prefix.
    let seat = 0;
    for (const definition of getCommandDefinitions()) {
      const tool = familyToolName(familyOf(definition));
      const action = definition.id.slice(definition.id.indexOf(".") + 1);
      const expected = isCoordinatorSeatCommand(definition.id) ? definition.id : undefined;
      expect({ command: definition.id, resolved: coordinatorSeatCommandFor(tool, action) })
        .toEqual({ command: definition.id, resolved: expected });
      if (expected !== undefined) seat += 1;
    }
    // The derivation is not vacuous: a corpus that lost the workflow family
    // must fail here rather than pass an empty parity assertion.
    expect(seat).toBeGreaterThan(0);
  });

  test("the object-first entries keep their declared leaf reachability", () => {
    for (const id of ["iteration.run", "worktree.register", "session.run", "plan.run", "plan.done"]) {
      expect({ id, seat: isCoordinatorSeatCommand(id) }).toEqual({ id, seat: true });
    }
    for (const id of ["iteration.status", "iteration.next", "iteration.push-check"]) {
      expect({ id, seat: isCoordinatorSeatCommand(id) }).toEqual({ id, seat: false });
    }
  });

  test("an allowed command runs end-to-end on the leaf connection", async () => {
    const fixture = harnessFixture();
    try {
      const envelope = await envelopeOf(
        { seat: "leaf" },
        "mstar_schema",
        { command: "plan.prepare" },
      );
      expect(envelope).toMatchObject({ status: "ok", code: "schema.ok" });
      expect((envelope.data as { kind: string }).kind).toBe("command");
    } finally {
      fixture.dispose();
    }
  });

  test.each([["done", { plan: "p", file: "/dev/null" }]] as const)(
    "plan.%s is refused fail-closed with the cause and the recovery",
    async (action, extra) => {
      const fixture = harnessFixture();
      try {
        const envelope = await envelopeOf(
          { seat: "leaf" },
          "mstar_plan",
          { action, harness: fixture.harness, ...extra },
        );
        expect(envelope).toMatchObject({
          command: `plan.${action}`,
          status: "refused",
          code: `plan.${action}.leaf-seat`,
          exitCode: 1,
        });
        expect(envelope.message).toContain("known leaf sessions cannot hold a workflow coordinator seat");
        // The recovery names the supported route (the coordinating session),
        // never a hidden escape.
        expect(String(envelope.details?.recovery)).toContain("non-leaf coordinating session");
        expect(String(envelope.details?.recovery)).toContain("plan.prepare / plan.progress");
        expect(String(envelope.details?.recovery)).not.toContain("issue.add");
        expect(String(envelope.details?.recovery)).not.toContain("issue.close");
      } finally {
        fixture.dispose();
      }
    },
  );

  test.each([
    ["mstar_workflow", "evidence", { workflow: "wf-a", file: "/dev/null" }],
    ["mstar_workflow", "config", { workflow: "wf-a", branchWork: "feature/x", reason: "typo" }],
    ["mstar_workflow", "close", { workflow: "wf-a", outcome: "failed" }],
  ] as const)(
    "%s action %s is refused on the leaf connection before any engine round-trip",
    async (tool, action, args) => {
      const fixture = harnessFixture();
      try {
        const envelope = await envelopeOf(
          { seat: "leaf" },
          tool,
          { action, harness: fixture.harness, ...args },
        );
        expect(envelope).toMatchObject({
          command: `workflow.${action}`,
          status: "refused",
          code: `workflow.${action}.leaf-seat`,
          exitCode: 1,
        });
      } finally {
        fixture.dispose();
      }
    },
  );

  test("the leaf keeps its plan-row write route", async () => {
    const fixture = harnessFixture();
    try {
      // `plan.prepare` needs an existing binding and mints no coordinator
      // identity of its own, so the leaf must keep it: the server's refusal is
      // never reached and the command answers with its own input facts.
      const envelope = await envelopeOf(
        { seat: "leaf" },
        "mstar_plan",
        { action: "prepare", workflow: "wf-a", plan: "p", harness: fixture.harness },
      );
      expect(envelope.command).toBe("plan.prepare");
      expect(envelope.code).not.toBe("plan.prepare.leaf-seat");
    } finally {
      fixture.dispose();
    }
  });

  test("the leaf cannot launch a child under the inherited coordinator identity, and no child is spawned", async () => {
    const fixture = harnessFixture();
    const marker = path.join(path.dirname(fixture.harness), "spawned-by-leaf");
    try {
      // Even a leaf connection that declares a caller identity cannot launch:
      // the launch would hand that caller's binding to a CHILD that never passes
      // this seat check, so the refusal must land before the spawn effect, and
      // `touch` would have created the marker had any child run.
      const envelope = await envelopeOf(
        { seat: "leaf", trustCallerSessionId: true },
        "mstar_session",
        { workflow: LAUNCH_WORKFLOW, argv: ["touch", marker], sessionId: LAUNCH_SESSION, harness: fixture.harness },
      );
      expect(envelope).toMatchObject({
        command: "session.run",
        status: "refused",
        code: "session.run.leaf-seat",
        exitCode: 1,
      });
      expect(existsSync(marker)).toBe(false);
    } finally {
      fixture.dispose();
    }
  });

  test("a non-leaf launcher still runs the child under the inherited identity", async () => {
    const fixture = await boundHarness();
    const marker = path.join(path.dirname(fixture.harness), "spawned-by-launcher");
    try {
      const envelope = await envelopeOf(
        { trustCallerSessionId: true },
        "mstar_session",
        { workflow: LAUNCH_WORKFLOW, argv: ["touch", marker], sessionId: LAUNCH_SESSION, harness: fixture.harness },
      );
      expect(envelope).toMatchObject({ command: "session.run", status: "ok", exitCode: 0 });
      expect(existsSync(marker)).toBe(true);
    } finally {
      fixture.dispose();
    }
  });

  test("a non-leaf connection is not restricted by the leaf guard", async () => {
    const fixture = harnessFixture();
    try {
      // Same command, no seat declared: the call reaches the shared command
      // (which refuses its own missing input facts), never the leaf refusal.
      const envelope = await envelopeOf({}, "mstar_plan", { action: "prepare", harness: fixture.harness });
      expect(envelope.command).toBe("plan.prepare");
      expect(envelope.code).not.toBe("plan.prepare.leaf-seat");
    } finally {
      fixture.dispose();
    }
  });
});

describe("the leaf MCP seat refuses every coordinator entry before execution", () => {
  const noopContext = {} as Parameters<ReturnType<typeof seatDefinitions>[number]["execute"]>[1];

  test("plan.run, plan.done and the workflow writes are replaced by the named refusal", async () => {
    const leaf = seatDefinitions(getCommandDefinitions(), "leaf");
    for (const id of ["plan.run", "plan.done", "workflow.resume", "workflow.close", "workflow.cleanup"]) {
      const definition = leaf.find((entry) => entry.id === id);
      if (definition === undefined) throw new Error(`definition ${id} is not published`);
      const envelope = await definition.execute({}, noopContext) as CommandEnvelope;
      expect({ id, status: envelope.status, code: envelope.code }).toEqual({ id, status: "refused", code: `${id}.leaf-seat` });
    }
  });

  test("workflow.status and plan.status keep their own execution", () => {
    const published = getCommandDefinitions();
    const leaf = seatDefinitions(published, "leaf");
    for (const id of ["workflow.status", "plan.status"]) {
      const original = published.find((entry) => entry.id === id);
      const seated = leaf.find((entry) => entry.id === id);
      expect(seated?.execute).toBe(original?.execute as never);
      expect(isSeatDefinition(original!)).toBe(false);
    }
  });
});
