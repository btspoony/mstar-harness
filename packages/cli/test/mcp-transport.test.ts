// Build @mstar-harness/commands before running this isolated SDK consumer suite.
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport, type CallToolResult } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { commandEnvelopeSchema, getCommandDefinitions, isCliOnlyCommand, type CommandDefinition, type CommandEnvelope, type InvocationContext, type ToolProfile } from "@mstar-harness/commands";
import { MAINTENANCE_TOOL_PROFILE, RUNTIME_TOOL_PROFILE } from "@mstar-harness/commands/lazy";
import { z } from "zod";
import { registerMcpCommands } from "../src/mcp/register.js";
import { serveMcpStdioOver } from "../src/mcp/stdio.js";
import { actionOf, familyOf, familyToolName } from "../src/mcp/fold.js";
import { KNOWLEDGE_GOOD } from "./support/cli-content-fixtures";

async function withClient(
  definitions: readonly CommandDefinition[],
  run: (client: Client, cwd: string) => Promise<void>,
  options: { controlRoot?: string; cwd?: string } = {},
) {
  const owned = options.cwd === undefined;
  const cwd = options.cwd ?? mkdtempSync(join(tmpdir(), "mstar-mcp-consumer-"));
  const server = new McpServer({ name: "isolated-command-server", version: "1.0.0" });
  const client = new Client({ name: "independent-command-consumer", version: "1.0.0" });
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  try {
    // This consumer suite exercises the published selector, which exists only
    // on a connection whose launcher trusted caller identity.
    registerMcpCommands(server, definitions, Object.assign((_definition, _sessionId, signal, _services, effects): InvocationContext => ({
      cwd, controlRoot: options.controlRoot ?? null, signal, effects,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    }), { callerIdentity: true }));
    await server.connect(serverEnd);
    await client.connect(clientEnd);
    await run(client, cwd);
  } finally {
    await client.close();
    await server.close();
    if (owned) rmSync(cwd, { recursive: true, force: true });
  }
}

/**
 * The real serving path (`serveMcpStdioOver`: real command catalog → profile
 * selection → folded registration → SDK transport) as a client sees it. The
 * profile is a LAUNCH fact, so every case here starts a fresh connection.
 * see packages/cli/src/mcp/stdio.ts (serveMcpStdioOver)
 */
async function withServedProfile(
  profile: ToolProfile | undefined,
  run: (client: Client) => Promise<void>,
  options: { seat?: "leaf" } = {},
): Promise<void> {
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  const handle = await serveMcpStdioOver(serverEnd, {
    ...(profile === undefined ? {} : { profile }),
    ...(options.seat === undefined ? {} : { seat: options.seat }),
  });
  const client = new Client({ name: "served-profile-client", version: "1.0.0" });
  try {
    await client.connect(clientEnd);
    await run(client);
  } finally {
    await client.close();
    await handle.close();
  }
}

function publishedActions(tools: readonly { name: string; inputSchema: { properties?: unknown } }[], toolName: string): readonly string[] {
  const tool = tools.find((entry) => entry.name === toolName);
  if (tool === undefined) throw new Error(`unpublished family tool: ${toolName}`);
  const properties = tool.inputSchema.properties;
  if (properties === null || typeof properties !== "object" || !("action" in properties)) return [];
  const action = properties.action;
  if (action === null || typeof action !== "object" || !("enum" in action)) return [];
  const values = action.enum;
  return Array.isArray(values) ? values.filter((value): value is string => typeof value === "string") : [];
}

function hasActionSelector(tools: readonly { name: string; inputSchema: { properties?: unknown } }[], toolName: string): boolean {
  const tool = tools.find((entry) => entry.name === toolName);
  const properties = tool?.inputSchema.properties;
  return properties !== null && typeof properties === "object" && "action" in properties;
}

function schemaMembers(data: unknown): readonly Record<string, unknown>[] {
  if (data === null || typeof data !== "object" || !("members" in data) || !Array.isArray(data.members)) {
    throw new Error("expected schema family members");
  }
  return data.members.filter((member): member is Record<string, unknown> =>
    member !== null && typeof member === "object");
}

/** see packages/commands/src/tool-profiles.ts (MAINTENANCE_TOOL_PROFILE) — the commands a runtime connection withholds, by family tool. */
function withheldByFamily(): Map<string, string[]> {
  const withheld = new Map<string, string[]>();
  for (const definition of getCommandDefinitions()) {
    if (!MAINTENANCE_TOOL_PROFILE.includes(definition.id)) continue;
    const tool = familyToolName(familyOf(definition));
    withheld.set(tool, [...(withheld.get(tool) ?? []), actionOf(definition.id)]);
  }
  return withheld;
}

function definition(id: string): CommandDefinition {
  const found = getCommandDefinitions().find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`missing command definition: ${id}`);
  return found;
}

// SDK pre-handler rejection is isError/text, not structuredContent. Its text
// must contain the safe canonical refusal, after the SDK's own validation prefix.
function envelope(result: CallToolResult): CommandEnvelope {
  if (result.structuredContent !== undefined) return result.structuredContent as CommandEnvelope;
  const text = (result.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n");
  const start = text.indexOf('{"version":1,');
  if (start < 0) throw new Error(`SDK result lost recoverable command facts: ${text}`);
  return JSON.parse(text.slice(start)) as CommandEnvelope;
}

function diagnostics(result: CommandEnvelope): Array<Record<string, unknown>> {
  const entries = result.details?.diagnostics;
  if (!Array.isArray(entries)) throw new Error("missing grouped input diagnostics");
  return entries;
}

/** The violation codes a gate refusal carries (catalogue checks report here). */
function violationCodes(result: CommandEnvelope): string[] {
  const violations = (result.details?.violations ?? []) as Array<{ code?: string }>;
  return violations.map((violation) => violation.code ?? "");
}

// A real, effect-free command with observable computation, not a forwarding
// mock. It exercises the same descriptor/admission/SDK interfaces as families.
const evaluate: CommandDefinition = {
  id: "fixture.evaluate",
  description: "Sum numeric payloads or normalize a label with caller attribution.",
  effects: ["validate"],
  cli: {
    path: ["fixture", "evaluate"], arguments: [],
    options: [
      { key: "mode", flags: "--mode <mode>", required: false, defaultValue: "sum" },
      { key: "base", flags: "--base <number>", required: false, defaultValue: 10 },
      { key: "payload", flags: "--payload <json>", required: false },
      { key: "label", flags: "--label <text>", required: false },
      { key: "sessionId", flags: "--session-id <id>", required: false, context: "sessionId" },
    ],
  },
  input: z.object({
    mode: z.enum(["sum", "label"]).optional(), base: z.number().int().optional(),
    payload: z.unknown().optional(), label: z.string().min(1).optional(),
  }).strict(),
  payloads: { payload: { schema: z.object({ numbers: z.array(z.number()).min(1) }).strict() } },
  requirements: [
    { name: "payload", route: "mcp", ownership: "caller", required: true, condition: { field: "mode", equals: "sum" } },
    { name: "label", route: "mcp", ownership: "caller", required: true, condition: { field: "mode", equals: "label" } },
  ],
  output: commandEnvelopeSchema,
  async execute(input, context) {
    const value = input as { mode: string; base: number; payload?: { numbers: number[] }; label?: string };
    const data = value.mode === "label"
      ? { label: value.label!.toUpperCase(), owner: context.sessionId ?? "anonymous" }
      : { total: value.payload!.numbers.reduce((sum, number) => sum + number, value.base), owner: context.sessionId ?? "anonymous" };
    return { version: 1, command: "fixture.evaluate", status: "ok", code: "fixture.evaluate.ok", exitCode: 0, data };
  },
};

describe("registered MCP transport consumers", () => {
  test("review validate-qc-report discovery and omitted/supplied calls agree at the actual SDK boundary", async () => {
    await withClient([definition("review.validate-qc-report")], async (client, cwd) => {
      const { tools } = await client.listTools();
      const tool = tools.find((entry) => entry.name === "mstar_review");
      expect(tool?.inputSchema.required).toEqual(["reportFile"]);
      expect(tool?.inputSchema.properties).toMatchObject({
        reportFile: { type: "string" },
      });
      expect((tool?.inputSchema.properties as Record<string, unknown> | undefined)?.action).toBeUndefined();

      const omitted = await client.callTool({ name: "mstar_review", arguments: {} });
      expect(omitted.isError).toBe(true);
      expect(omitted.structuredContent).toBeUndefined();
      const refusal = envelope(omitted);
      expect(refusal).toMatchObject({ command: "review.validate-qc-report", status: "usage", code: "command.invalid-input", exitCode: 2 });
      expect(diagnostics(refusal)).toContainEqual(expect.objectContaining({ path: "reportFile", expected: "string", received: "undefined" }));
      expect(refusal.details).toMatchObject({ helpRoute: "mstar review validate-qc-report --help", recovery: expect.stringContaining("mstar review validate-qc-report --help") });

      // A caller cannot forge an admission: the tool publishes no `success` /
      // `data` / `definition` field, so those extra keys are refused BEFORE
      // admission instead of being stripped out of the call. Nothing the caller
      // supplied reaches the handler, and the refusal names what it took away.
      const forgedAdmission = envelope(await client.callTool({
        name: "mstar_review",
        arguments: { success: true, data: { reportFile: "unvalidated.md" }, definition: { id: "report" } },
      }));
      expect(forgedAdmission).toMatchObject({ command: "review.validate-qc-report", status: "usage", code: "command.invalid-input" });
      expect(diagnostics(forgedAdmission)).toContainEqual(expect.objectContaining({ path: "success", code: "not_allowed", received: "supplied" }));
      expect(forgedAdmission.data).toBeUndefined();

      const reportFile = join(cwd, "invalid-report.md");
      writeFileSync(reportFile, "# Incomplete seat report\n");
      const supplied = await client.callTool({ name: "mstar_review", arguments: { reportFile } });
      const domain = envelope(supplied);
      expect(supplied.isError).toBe(true);
      expect(domain).toMatchObject({ status: "refused", code: "qcreview.report.missing-frontmatter", exitCode: 1 });
      expect(domain.details?.violations).toContainEqual(expect.objectContaining({ code: "qcreview.report.missing-frontmatter", fix: expect.any(String) }));
      expect(domain.details?.helpRoute).toBe("mstar review validate-qc-report --help");
      const validReport = join(cwd, "valid-report.md");
      writeFileSync(validReport, `---
report_kind: qc
reviewer: fixture-reviewer
reviewer_index: 1
plan_id: fixture-plan
verdict: Approve
generated_at: 2026-01-02
---

**Verdict**: Approve
`);
      const valid = await client.callTool({ name: "mstar_review", arguments: { reportFile: validReport } });
      expect(valid.isError).not.toBe(true);
      expect(envelope(valid)).toMatchObject({ status: "ok", code: "review.validate-qc-report.ok", data: { ok: true, violations: [] } });
    });
  });

  test("defaulted conditional payloads and optional identity survive real publication and admission", async () => {
    await withClient([evaluate], async (client) => {
      const { tools } = await client.listTools();
      const schema = tools.find((entry) => entry.name === "mstar_fixture")!.inputSchema;
      expect((schema.properties as Record<string, unknown> | undefined)?.action).toBeUndefined();
      expect(schema.properties).toMatchObject({
        mode: { enum: ["sum", "label"] },
        sessionId: { type: "string" },
      });
      // Per-action defaults and nested payload shapes are `mstar_schema`
      // detail: the family contract is the field index, not one action's
      // conditional requirements.
      expect(schema.required ?? []).not.toContain("payload");
      expect(schema.required ?? []).not.toContain("label");
      expect(schema.required ?? []).not.toContain("sessionId");

      const defaulted = await client.callTool({ name: "mstar_fixture", arguments: { payload: { numbers: [2, 3] } } });
      expect(defaulted.isError).not.toBe(true);
      expect(envelope(defaulted)).toMatchObject({ status: "ok", data: { total: 15, owner: "anonymous" } });
      const labeled = await client.callTool({ name: "mstar_fixture", arguments: { mode: "label", label: "hello", sessionId: "caller-seat" } });
      expect(labeled.isError).not.toBe(true);
      expect(envelope(labeled)).toMatchObject({ status: "ok", data: { label: "HELLO", owner: "caller-seat" } });

      const missing = envelope(await client.callTool({ name: "mstar_fixture", arguments: {} }));
      expect(diagnostics(missing)).toContainEqual(expect.objectContaining({ path: "payload", expected: "present", received: "undefined" }));
      expect(diagnostics(missing).some((entry) => entry.path === "label")).toBe(false);
      const wrongBranch = envelope(await client.callTool({ name: "mstar_fixture", arguments: { mode: "label", payload: { numbers: [1] } } }));
      expect(diagnostics(wrongBranch)).toContainEqual(expect.objectContaining({ path: "label", expected: "present", received: "undefined" }));
      const emptyIdentity = envelope(await client.callTool({ name: "mstar_fixture", arguments: { payload: { numbers: [1] }, sessionId: " " } }));
      expect(diagnostics(emptyIdentity)).toContainEqual(expect.objectContaining({ path: "sessionId", expected: "non-empty string" }));
    });
  });

  test("composed payload failures retain grouped safe facts instead of generic SDK prose", async () => {
    await withClient([evaluate], async (client) => {
      // Built by join so secret scanners do not flag the canary literal in
      // source; the runtime value is the same credential-shaped string the
      // redaction contract must withhold.
      const secret = ["sk", "live-consumer-secret"].join("-");
      const result = await client.callTool({ name: "mstar_fixture", arguments: { payload: { numbers: [secret, null] } } });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain(secret);
      const refusal = envelope(result);
      expect(refusal).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      expect(diagnostics(refusal)).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: "payload.numbers[0]", expected: "number", received: "[REDACTED]" }),
        expect.objectContaining({ path: "payload.numbers[1]", expected: "number", received: "null" }),
      ]));
      expect(refusal.details?.diagnosticSummary).toMatchObject({ total: 2, shown: 2, omitted: 0 });
      expect(refusal.details?.recovery).toContain("mstar fixture evaluate --help");
    });
  });
  test("PR seat-prompt publishes and consumes conditional accepted-value facts through MCP", async () => {
    await withClient([definition("review.seat-prompt")], async (client, _cwd) => {
      const { tools } = await client.listTools();
      const tool = tools.find((entry) => entry.name === "mstar_review")!;
      expect((tool.inputSchema.properties as Record<string, unknown> | undefined)?.action).toBeUndefined();
      // The description lists the member's unconditional required fields;
      // conditional accepted-value facts live in the command contract that
      // `mstar_schema` serves.
      // see packages/cli/src/mcp/register.ts
      expect(tool.description).toContain("Input: stage, domain, seat");

      const ordinary = await client.callTool({
        name: "mstar_review",
        arguments: { stage: "1", domain: "cli", seat: "reviewer", collectFolded: false },
      });
      expect(envelope(ordinary).status).toBe("ok");

      // Same join-built canary: identical runtime value, no secret-shaped
      // literal in source for scanners to flag.
      const secret = ["sk", "live-consumer-secret"].join("-");
      const rejected = await client.callTool({
        name: "mstar_review",
        arguments: { stage: secret, domain: "cli", seat: "reviewer" },
      });
      expect(rejected.isError).toBe(true);
      expect(JSON.stringify(rejected)).not.toContain(secret);
      expect(diagnostics(envelope(rejected))).toContainEqual(expect.objectContaining({
        path: "stage", code: "not_allowed", received: '"[REDACTED]"',
      }));

      const aggregate = await client.callTool({
        name: "mstar_review",
        arguments: { stage: secret, domain: { secret }, seat: "reviewer", collectFolded: true, security: true },
      });
      expect(aggregate.isError).toBe(true);
      expect(JSON.stringify(aggregate)).not.toContain(secret);
      const refusal = envelope(aggregate);
      expect(diagnostics(refusal)).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: "domain", code: "invalid_type", received: "object" }),
        expect.objectContaining({ path: "stage", code: "not_allowed", expected: '"2"', received: '"[REDACTED]"' }),
        expect.objectContaining({ path: "diffFile", code: "required" }),
        expect.objectContaining({ path: "security", code: "not_allowed", expected: "false" }),
      ]));
    });
  });

  test("large SDK rejection keeps all safe diagnostics and a bounded truthful summary", async () => {
    await withClient([definition("worktree.qc-alignment")], async (client) => {
      const result = await client.callTool({ name: "mstar_worktree", arguments: { files: Array(5000).fill(42) } });
      expect(result.isError).toBe(true);
      const refusal = envelope(result);
      expect(diagnostics(refusal)).toHaveLength(5000);
      expect(diagnostics(refusal)[4999]).toMatchObject({ path: "files[4999]", index: 4999, expected: "string", received: "42" });
      if (refusal.status === "ok") throw new Error("expected refusal");
      expect(refusal.message.length).toBeLessThan(3000);
      expect(refusal.message).toContain("5000");
      expect(refusal.message).toContain("files[0]");
      expect(refusal.message).toContain("received 42");
      const counts = refusal.details?.diagnosticSummary as { total: number; shown: number; omitted: number };
      expect(counts.total).toBe(5000);
      expect(counts.shown).toBeGreaterThan(1);
      expect(counts.shown + counts.omitted).toBe(counts.total);
      expect(refusal.message).toContain(String(counts.omitted));
    });
  });

  test("the SDD missing-task exit-3 refusal survives the MCP consumer round trip", async () => {
    await withClient([definition("sdd.task-brief")], async (client, cwd) => {
      const planFile = join(cwd, "plan.md");
      writeFileSync(planFile, "# Plan\n\n### Task 1: first task\n\n- [ ] step one\n");
      const result = await client.callTool({
        name: "mstar_sdd",
        arguments: { planFile, taskNumber: "9", outfile: join(cwd, "task-9-brief.md") },
      });
      expect(result.isError).toBe(true);
      const refusal = envelope(result);
      // The nonstandard exit 3 is the SDD contract; the MCP surface must carry
      // it, the engine's first-line message, and the recovery metadata — not
      // collapse it to a generic exit 1 with a re-derived message.
      expect(refusal).toMatchObject({ command: "sdd.task-brief", status: "refused", exitCode: 3 });
      const lines = String(refusal.message).split("\n");
      expect(lines[0]).toContain("task 9 not found");
      // The suffix layout belongs to commands/envelope.ts: the MCP round trip
      // must publish exactly one line of each, never a doubled or sliced copy.
      expect(lines.filter((line) => line.startsWith("Help: "))).toHaveLength(1);
      expect(lines.filter((line) => line.startsWith("Recovery: "))).toHaveLength(1);
      expect(refusal.details?.helpRoute).toBe("mstar sdd task-brief --help");
      expect(refusal.details?.recovery).toEqual(expect.stringContaining("mstar sdd task-brief"));
    });
  });

  test("domain payloads stay constructible while pathname and kind-keyed contracts keep their actual transport", async () => {
    await withClient([definition("issue.add"), definition("workflow.evidence"), definition("persist.write"), definition("schema")], async (client) => {
      const { tools } = await client.listTools();
      // The family contract is the field index: the domain payload shape is
      // one action's detail, served by `mstar_schema` instead of being
      // repeated inside every family schema.
      const issue = tools.find((entry) => entry.name === "mstar_issue")!.inputSchema;
      expect((issue.properties as Record<string, unknown> | undefined)?.action).toBeUndefined();
      expect(issue.properties).toMatchObject({ payload: {} });
      const detail = envelope(await client.callTool({
        name: "mstar_schema", arguments: { command: "issue.add" },
      }));
      expect(JSON.stringify(detail)).toContain("rootCauseKey");
      // The generated MCP schema publishes the same closure contract the CLI
      // does: `obsolete` is an offered disposition whose removal references are
      // required, so an agent reading the tool contract sees the requirement.
      const closure = envelope(await client.callTool({
        name: "mstar_schema", arguments: { command: "issue.close" },
      }));
      const closureText = JSON.stringify(closure);
      expect(closureText).toContain("obsolete");
      expect(closureText).toContain("\"requiredWhen\":[\"resolved\",\"obsolete\"]");
      const actions = (envelope(await client.callTool({
        name: "mstar_schema", arguments: { family: "issue" },
      })) as { data?: { actions?: string[] } }).data?.actions;
      expect(actions ?? []).not.toContain("obsolete");
      const malformed = envelope(await client.callTool({
        name: "mstar_issue", arguments: { payload: {}, operationId: "fixture-capture", actor: "pm" },
      }));
      expect(malformed).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      expect(diagnostics(malformed)).toContainEqual(expect.objectContaining({ path: "payload.rootCauseKey", received: "undefined" }));

      const policy = tools.find((entry) => entry.name === "mstar_workflow")!.inputSchema;
      expect(policy.properties).toMatchObject({ file: { type: "string" } });
      const wrongTransport = envelope(await client.callTool({ name: "mstar_workflow", arguments: { workflow: "wf-transport", file: { policy: "fixture" } } }));
      expect(diagnostics(wrongTransport)).toContainEqual(expect.objectContaining({ path: "file", expected: "string", received: "object" }));

      const persist = tools.find((entry) => entry.name === "mstar_persist")!.inputSchema;
      const properties = persist.properties as Record<string, unknown>;
      expect(properties).toHaveProperty("input");
      expect(properties).toHaveProperty("file");
      for (const kind of ["status", "snapshot", "review", "json"]) expect(properties).not.toHaveProperty(kind);
    });
  });

  test("the resolver receives only the primitive session selector while the handler runs on the admitted value", async () => {
    const selections: Array<{ sessionId: string | undefined }> = [];
    const cwd = mkdtempSync(join(tmpdir(), "mstar-mcp-selection-"));
    const server = new McpServer({ name: "selection-server", version: "1.0.0" });
    const client = new Client({ name: "selection-consumer", version: "1.0.0" });
    const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
    try {
      registerMcpCommands(server, [evaluate], Object.assign((_definition, sessionId, signal, _services, effects): InvocationContext => {
        selections.push({ sessionId });
        return {
          cwd, controlRoot: null, signal, effects,
          versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
          // A resolver default the admitted selector must override.
          sessionId: "resolver-default",
        };
      }, { callerIdentity: true }));
      await server.connect(serverEnd);
      await client.connect(clientEnd);
      const result = await client.callTool({
        name: "mstar_fixture",
        arguments: { payload: { numbers: [2, 3] }, sessionId: "caller-seat" },
      });
      expect(result.isError).not.toBe(true);
      // The handler observed the schema-validated value and the admitted
      // selector, not the resolver default and not a caller-replaceable alias.
      expect(envelope(result)).toMatchObject({ status: "ok", data: { total: 15, owner: "caller-seat" } });
      // Only the primitive fact admission validated reached the resolver: no
      // parsed handler value is available to it at all.
      expect(selections).toEqual([{ sessionId: "caller-seat" }]);
    } finally {
      await client.close();
      await server.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("the default served profile publishes exactly the five core control-plane families", async () => {
    // see packages/commands/src/tool-profiles.ts (RUNTIME_TOOL_PROFILE): the
    // default connection publishes the five core control-plane folded tools,
    // not the whole catalogue. Each assertion compares against the DECLARED
    // inventory, so a membership edit that forgets to re-measure fails here.
    const withheld = withheldByFamily();
    const allActions = new Map<string, string[]>();
    for (const definition of getCommandDefinitions().filter((entry) => !isCliOnlyCommand(entry.id))) {
      const tool = familyToolName(familyOf(definition));
      const action = definition.id.includes(".") ? definition.id.slice(definition.id.indexOf(".") + 1) : definition.id;
      allActions.set(tool, [...(allActions.get(tool) ?? []), action]);
    }
    await withServedProfile(undefined, async (client) => {
      const { tools } = await client.listTools();
      const names = tools.map((entry) => entry.name);
      expect([...names].sort()).toEqual(["mstar_plan", "mstar_schema", "mstar_status", "mstar_verify", "mstar_view"]);
      expect(names).not.toContain(familyToolName("store"));
      for (const [tool, actions] of withheld) {
        const listed = names.includes(tool) ? publishedActions(tools, tool) : [];
        for (const action of actions) expect([tool, action, listed.includes(action)]).toEqual([tool, action, false]);
      }
      // Every wholly hidden family publishes no tool at all; the tool list is
      // exactly the families that keep at least one runtime action.
      // see packages/commands/src/tool-profiles.ts (MAINTENANCE_TOOL_PROFILE)
      const surviving = [...allActions.keys()].filter((tool) => (withheld.get(tool) ?? []).length < allActions.get(tool)!.length);
      expect([...names].sort()).toEqual(surviving.sort());
      for (const tool of ["mstar_issue_sync", "mstar_persist", "mstar_workflow", "mstar_lint", "mstar_roles", "mstar_issue"]) {
        expect([tool, names.includes(tool)]).toEqual([tool, false]);
      }
      expect(publishedActions(tools, "mstar_view")).toEqual(["serve", "decisions", "list"]);
      expect(publishedActions(tools, "mstar_status")).toEqual(["validate", "snapshot"]);
      const decideRefused = envelope(await client.callTool({ name: "mstar_view", arguments: { action: "decide" } }));
      expect(decideRefused).toMatchObject({ command: "view.decide", status: "refused", code: "view.decide.cli-only", exitCode: 1 });
      // CLI-only families publish no tool or actions: discovery stays on the CLI.
      // see packages/commands/src/cli-only.ts (CLI_ONLY_COMMANDS)
      const store = getCommandDefinitions().filter((entry) => isCliOnlyCommand(entry.id));
      expect(store.length).toBeGreaterThan(0);
      expect(names).not.toContain(familyToolName("store"));
      for (const id of RUNTIME_TOOL_PROFILE) {
        const definition = getCommandDefinitions().find((entry) => entry.id === id)!;
        const tool = familyToolName(familyOf(definition));
        const publishedInFamily = getCommandDefinitions().filter((entry) =>
          !isCliOnlyCommand(entry.id) && familyToolName(familyOf(entry)) === tool && !withheld.get(tool)?.includes(entry.id.includes(".") ? entry.id.slice(entry.id.indexOf(".") + 1) : entry.id));
        expect([id, names.includes(tool)]).toEqual([id, true]);
        if (publishedInFamily.length > 1) {
          expect([id, publishedActions(tools, tool).includes(id.slice(id.indexOf(".") + 1))]).toEqual([id, true]);
        }
      }
    });
  });

  test("--profile full publishes the whole inventory, maintenance actions included", async () => {
    const withheld = withheldByFamily();
    await withServedProfile("full", async (client) => {
      const { tools } = await client.listTools();
      const families = new Set(getCommandDefinitions()
        .filter((entry) => !isCliOnlyCommand(entry.id))
        .map((entry) => familyToolName(familyOf(entry))));
      expect(tools.map((entry) => entry.name).sort()).toEqual([...families].sort());
      for (const [tool, actions] of withheld) {
        const listed = tools.some((entry) => entry.name === tool);
        expect([tool, listed]).toEqual([tool, true]);
        if (!hasActionSelector(tools, tool)) continue;
        const published = publishedActions(tools, tool);
        for (const action of actions) expect([tool, action, published.includes(action)]).toEqual([tool, action, true]);
      }
      expect(publishedActions(tools, "mstar_view")).toEqual(["serve", "decisions", "list"]);
      expect(publishedActions(tools, "mstar_status")).toEqual(["validate", "snapshot"]);
    });
  });

  // The action-level refusal exists only where a hidden action shares its tool
  // with a published one (`plan.findings-cleanup`). A wholly hidden family
  // publishes no tool at all, so the SDK's unknown-tool answer goes through the
  // correction transport, which names the full-profile or CLI recovery.
  // `harness` is supplied because an unpinned connection publishes it as a
  // required field: the hidden-action answer must be the profile refusal, not a
  // missing-selector admission complaint.
  // see packages/cli/src/mcp/register.ts (hiddenActionRefusal)
  test("a withheld action of a published family refuses by name and names `mstar mcp --profile full`", async () => {
    const id = "plan.findings-cleanup";
    await withServedProfile(undefined, async (client) => {
      const refused = envelope(await client.callTool({ name: "mstar_plan", arguments: { action: "findings-cleanup", harness: "/nonexistent/.mstar" } }));
      expect(refused).toMatchObject({ command: id, status: "refused", code: `${id}.profile-hidden`, exitCode: 1 });
      expect(String(refused.details?.recovery)).toContain("mstar mcp --profile full");
      expect(refused.message).toContain("full MCP tool profile");
      expect(refused.message).not.toContain("CLI-only");
      expect(refused.details?.helpRoute).toBe(`mstar schema --command ${id}`);
    });
    await withServedProfile(undefined, async (client) => {
      const { tools } = await client.listTools();
      expect(publishedActions(tools, "mstar_plan")).toContain("prepare");
      expect(publishedActions(tools, "mstar_plan")).not.toContain("findings-cleanup");
    });
    await withServedProfile("full", async (client) => {
      const { tools } = await client.listTools();
      expect(publishedActions(tools, "mstar_plan")).toContain("findings-cleanup");
      const result = envelope(await client.callTool({ name: "mstar_plan", arguments: { action: "findings-cleanup", harness: "/nonexistent/.mstar" } }));
      expect(result.code).not.toBe(`${id}.profile-hidden`);
    });
  });

  test("wholly hidden family tools and mstar_store refuse with the full-profile or CLI recovery", async () => {
    const hiddenTools = [
      "mstar_issue_sync", "mstar_persist", "mstar_workflow", "mstar_lint", "mstar_roles", "mstar_host",
      "mstar_issue", "mstar_iteration", "mstar_worktree", "mstar_session", "mstar_milestone", "mstar_sdd",
      "mstar_audit", "mstar_review", "mstar_pr", "mstar_harness", "mstar_doctor",
    ];
    await withServedProfile(undefined, async (client) => {
      const { tools } = await client.listTools();
      const names = tools.map((entry) => entry.name);
      for (const tool of hiddenTools) {
        expect([tool, names.includes(tool)]).toEqual([tool, false]);
        // The SDK rejects the unregistered name itself, so the client throws the
        // protocol error rather than returning a tool result: no `profile-hidden`
        // envelope exists for a family that publishes no tool.
        // see packages/cli/src/mcp/correction.ts (withToolCorrection)
        const unknown = await client.callTool({ name: tool, arguments: { action: "list" } })
          .then(() => null, (error: unknown) => error);
        expect(unknown).toBeInstanceOf(Error);
        const message = (unknown as Error).message;
        expect([tool, message.includes(tool)]).toEqual([tool, true]);
        expect([tool, message.includes("mstar mcp --profile full")]).toEqual([tool, true]);
        expect([tool, message.includes("profile-hidden")]).toEqual([tool, false]);
      }
      const store = await client.callTool({ name: "mstar_store", arguments: { action: "init" } })
        .then(() => null, (error: unknown) => error);
      expect(store).toBeInstanceOf(Error);
      const storeMessage = (store as Error).message;
      expect(storeMessage).toContain("mstar_store");
      expect(storeMessage).toContain("mstar schema --family store");
      expect(storeMessage).toContain("mstar <cli>");
      expect(storeMessage).not.toContain("mstar mcp --profile full");

      const discovered = envelope(await client.callTool({ name: "mstar_schema", arguments: { family: "issue-sync" } }));
      expect(discovered).toMatchObject({ status: "ok", data: { kind: "family", family: "issue-sync" } });
      expect(schemaMembers(discovered.data)[0]).toMatchObject({ profile: "full" });
      const storeFamily = envelope(await client.callTool({ name: "mstar_schema", arguments: { family: "store" } }));
      expect(storeFamily).toMatchObject({ status: "ok", data: { kind: "family", family: "store" } });
      const storeMembers = schemaMembers(storeFamily.data);
      expect(storeMembers.length).toBeGreaterThan(0);
      expect(storeMembers.every((member) => member.transport === "cli")).toBe(true);
    });
  });

  test("schema discovery keeps a withheld id readable and states its profile", async () => {
    await withServedProfile(undefined, async (client) => {
      const leaf = envelope(await client.callTool({ name: "mstar_schema", arguments: { command: "issue.tech-debt" } }));
      expect(leaf).toMatchObject({ status: "ok", data: { kind: "command", profile: "full" } });
      const family = envelope(await client.callTool({ name: "mstar_schema", arguments: { family: "roles" } }));
      expect(family).toMatchObject({ status: "ok", data: { kind: "family", family: "roles" } });
      const members = schemaMembers(family.data);
      expect(members.map((member) => member.id).sort()).toEqual(["roles.direct", "roles.dispatch", "roles.validate"]);
      expect(members.every((member) => member.profile === "full" && typeof member.description === "string")).toBe(true);
      const cliOnly = envelope(await client.callTool({ name: "mstar_schema", arguments: { command: "store.init" } }));
      expect(cliOnly).toMatchObject({ status: "ok", data: { kind: "command", transport: "cli" } });
    });
  });

  test("identity, root and leaf-seat refusals are byte-identical under both profiles", async () => {
    // A real main worktree whose `.mstar` is a valid per-call selector: the
    // leaf-seat refusal lands after root admission, so the profile must not
    // change any of these three answers.
    // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
    const checkout = mkdtempSync(join(tmpdir(), "mstar-profile-seat-"));
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: checkout });
    const harness = join(checkout, ".mstar");
    mkdirSync(harness, { recursive: true });
    const cases = [
      // see docs/adr/implemented/architecture/2026-10-19-dsh-native-identity-channels.md — a caller-declared sessionId is refused on a connection that never opted in.
      { code: "mcp.caller-identity-unavailable", seat: undefined, tool: "mstar_plan", args: { action: "progress", sessionId: "forged-session" } },
      // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — a relative selector is refused.
      { code: "mcp.control-root-unresolved", seat: undefined, tool: "mstar_status", args: { action: "validate", harness: "relative/.mstar" } },
      // see docs/specs/architecture/object-first-command-surface.md (Seats and identity) and packages/commands/src/coordinator-seat.ts — `plan done` is coordinator-only, so a `--seat leaf` connection refuses it.
      { code: "plan.done.leaf-seat", seat: "leaf" as const, tool: "mstar_plan", args: { action: "done", plan: "p", file: "/dev/null", harness } },
    ] as const;
    const collect = async (profile: ToolProfile | undefined) => {
      const seen: string[] = [];
      for (const entry of cases) {
        await withServedProfile(profile, async (client) => {
          seen.push(JSON.stringify(await client.callTool({ name: entry.tool, arguments: entry.args })));
        }, entry.seat === undefined ? {} : { seat: entry.seat });
      }
      return seen;
    };
    try {
      const runtime = await collect(undefined);
      runtime.forEach((answer, index) => expect([cases[index]!.code, answer.includes(cases[index]!.code)]).toEqual([cases[index]!.code, true]));
      expect(await collect("full")).toEqual(runtime);
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  });

  test("the actual schema tool admits each selector alternative and preserves invalid-input recovery", async () => {
    await withClient([definition("schema")], async (client) => {
      const { tools } = await client.listTools();
      // A union input (`schema` is three strict selector alternatives) still
      // publishes every alternative's fields on its folded tool.
      const tool = tools.find((entry) => entry.name === "mstar_schema")!.inputSchema;
      expect(tool.properties).toMatchObject({ command: { type: "string" }, family: { type: "string" }, type: { type: "string" } });
      expect((tool.properties as Record<string, unknown>).action).toBeUndefined();
      const family = envelope(await client.callTool({ name: "mstar_schema", arguments: { family: "worktree" } }));
      expect(family).toMatchObject({ status: "ok", data: { kind: "family", family: "worktree" } });
      const leaf = envelope(await client.callTool({ name: "mstar_schema", arguments: { command: "review.validate-qc-report" } }));
      expect(leaf).toMatchObject({ status: "ok", data: { kind: "command", descriptor: { required: ["reportFile"] } } });
      const payload = envelope(await client.callTool({ name: "mstar_schema", arguments: { type: "CaptureInput" } }));
      expect(payload).toMatchObject({ status: "ok", data: { type: "CaptureInput" } });
      const empty = envelope(await client.callTool({ name: "mstar_schema", arguments: {} }));
      expect(empty).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      expect(empty.details?.helpRoute).toBe("mstar schema --help");
      const collision = envelope(await client.callTool({ name: "mstar_schema", arguments: { command: "review.validate-qc-report", family: "worktree" } }));
      expect(collision).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    });
  });

  test("compound validation runs through the folded lint action", async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-mcp-corpus-"));
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-mcp-corpus-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
    const knowledgeDir = join(root, ".agents", "knowledge");
    mkdirSync(knowledgeDir, { recursive: true });
    const good = join(knowledgeDir, "good.md");
    writeFileSync(good, KNOWLEDGE_GOOD);
    const validate = async (client: Client, target: string) => envelope(await client.callTool({
      name: "mstar_lint",
      arguments: { type: "compound", target },
    }));
    try {
      await withClient([definition("lint")], async (client) => {
        const complete = await validate(client, good);
        expect(complete).toMatchObject({ status: "ok", command: "lint" });
      }, { controlRoot: join(root, ".mstar"), cwd: root });

      const invalid = join(knowledgeDir, "invalid.md");
      writeFileSync(invalid, "---\ndate: 2026-08-08\n---\n");
      await withClient([definition("lint")], async (client) => {
        const gap = await validate(client, invalid);
        expect(gap).toMatchObject({ status: "refused", command: "lint" });
        expect(JSON.stringify(gap)).toContain("compound.schema.missing-field");
      }, { controlRoot: join(root, ".mstar"), cwd: root });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("single published member plus CLI-only sibling returns cli-only refusal instead of invalid-input", async () => {
    await withClient([definition("view.serve"), definition("view.decide")], async (client) => {
      const refused = envelope(await client.callTool({ name: "mstar_view", arguments: { action: "decide" } }));
      expect(refused).toMatchObject({ command: "view.decide", status: "refused", code: "view.decide.cli-only", exitCode: 1 });
    });
  });
});
