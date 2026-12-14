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
import { familyOf, familyToolName } from "../src/mcp/fold.js";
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

/** see packages/commands/src/tool-profiles.ts (MAINTENANCE_TOOL_PROFILE) — the commands a runtime connection withholds, by family tool. */
function withheldByFamily(): Map<string, string[]> {
  const withheld = new Map<string, string[]>();
  for (const definition of getCommandDefinitions()) {
    if (!MAINTENANCE_TOOL_PROFILE.includes(definition.id)) continue;
    const tool = familyToolName(familyOf(definition));
    withheld.set(tool, [...(withheld.get(tool) ?? []), definition.id.slice(definition.id.indexOf(".") + 1)]);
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
    path: ["fixture", "evaluate"], aliases: [], arguments: [],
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
  test("qc report discovery and omitted/supplied calls agree at the actual SDK boundary", async () => {
    await withClient([definition("qc.validate-report")], async (client, cwd) => {
      const { tools } = await client.listTools();
      const tool = tools.find((entry) => entry.name === "mstar_qc");
      expect(tool?.inputSchema.required).toEqual(["action"]);
      expect(tool?.inputSchema.properties).toMatchObject({
        action: { enum: ["validate-report"] },
        reportFile: { type: "string" },
      });

      const omitted = await client.callTool({ name: "mstar_qc", arguments: { action: "validate-report" } });
      expect(omitted.isError).toBe(true);
      expect(omitted.structuredContent).toBeUndefined();
      const refusal = envelope(omitted);
      expect(refusal).toMatchObject({ command: "qc.validate-report", status: "usage", code: "command.invalid-input", exitCode: 2 });
      expect(diagnostics(refusal)).toContainEqual(expect.objectContaining({ path: "reportFile", expected: "string", received: "undefined" }));
      expect(refusal.details).toMatchObject({ helpRoute: "mstar qc validate-report --help", recovery: expect.stringContaining("mstar qc validate-report --help") });

      // A caller cannot forge an admission: the tool publishes no `success` /
      // `data` / `definition` field, so those extra keys are refused BEFORE
      // admission instead of being stripped out of the call. Nothing the caller
      // supplied reaches the handler, and the refusal names what it took away.
      const forgedAdmission = envelope(await client.callTool({
        name: "mstar_qc",
        arguments: { action: "validate-report", success: true, data: { reportFile: "unvalidated.md" }, definition: { id: "report" } },
      }));
      expect(forgedAdmission).toMatchObject({ command: "qc.validate-report", status: "usage", code: "command.invalid-input" });
      expect(diagnostics(forgedAdmission)).toContainEqual(expect.objectContaining({ path: "success", code: "not_allowed", received: "supplied" }));
      expect(forgedAdmission.data).toBeUndefined();

      const reportFile = join(cwd, "invalid-report.md");
      writeFileSync(reportFile, "# Incomplete seat report\n");
      const supplied = await client.callTool({ name: "mstar_qc", arguments: { action: "validate-report", reportFile } });
      const domain = envelope(supplied);
      expect(supplied.isError).toBe(true);
      expect(domain).toMatchObject({ status: "refused", code: "qcreview.report.missing-frontmatter", exitCode: 1 });
      expect(domain.details?.violations).toContainEqual(expect.objectContaining({ code: "qcreview.report.missing-frontmatter", fix: expect.any(String) }));
      expect(domain.details?.helpRoute).toBe("mstar qc validate-report --help");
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
      const valid = await client.callTool({ name: "mstar_qc", arguments: { action: "validate-report", reportFile: validReport } });
      expect(valid.isError).not.toBe(true);
      expect(envelope(valid)).toMatchObject({ status: "ok", code: "qc.validate-report.ok", data: { ok: true, violations: [] } });
    });
  });

  test("defaulted conditional payloads and optional identity survive real publication and admission", async () => {
    await withClient([evaluate], async (client) => {
      const { tools } = await client.listTools();
      const schema = tools.find((entry) => entry.name === "mstar_fixture")!.inputSchema;
      expect(schema.required).toEqual(["action"]);
      expect(schema.properties).toMatchObject({
        action: { enum: ["evaluate"] },
        mode: { enum: ["sum", "label"] },
        sessionId: { type: "string" },
      });
      // Per-action defaults and nested payload shapes are `mstar_schema`
      // detail: the family contract is the field index, not one action's
      // conditional requirements.
      expect(schema.required ?? []).not.toContain("payload");
      expect(schema.required ?? []).not.toContain("label");
      expect(schema.required ?? []).not.toContain("sessionId");

      const defaulted = await client.callTool({ name: "mstar_fixture", arguments: { action: "evaluate", payload: { numbers: [2, 3] } } });
      expect(defaulted.isError).not.toBe(true);
      expect(envelope(defaulted)).toMatchObject({ status: "ok", data: { total: 15, owner: "anonymous" } });
      const labeled = await client.callTool({ name: "mstar_fixture", arguments: { action: "evaluate", mode: "label", label: "hello", sessionId: "caller-seat" } });
      expect(labeled.isError).not.toBe(true);
      expect(envelope(labeled)).toMatchObject({ status: "ok", data: { label: "HELLO", owner: "caller-seat" } });

      const missing = envelope(await client.callTool({ name: "mstar_fixture", arguments: { action: "evaluate" } }));
      expect(diagnostics(missing)).toContainEqual(expect.objectContaining({ path: "payload", expected: "present", received: "undefined" }));
      expect(diagnostics(missing).some((entry) => entry.path === "label")).toBe(false);
      const wrongBranch = envelope(await client.callTool({ name: "mstar_fixture", arguments: { action: "evaluate", mode: "label", payload: { numbers: [1] } } }));
      expect(diagnostics(wrongBranch)).toContainEqual(expect.objectContaining({ path: "label", expected: "present", received: "undefined" }));
      const emptyIdentity = envelope(await client.callTool({ name: "mstar_fixture", arguments: { action: "evaluate", payload: { numbers: [1] }, sessionId: " " } }));
      expect(diagnostics(emptyIdentity)).toContainEqual(expect.objectContaining({ path: "sessionId", expected: "non-empty string" }));
    });
  });

  test("composed payload failures retain grouped safe facts instead of generic SDK prose", async () => {
    await withClient([evaluate], async (client) => {
      // Built by join so secret scanners do not flag the canary literal in
      // source; the runtime value is the same credential-shaped string the
      // redaction contract must withhold.
      const secret = ["sk", "live-consumer-secret"].join("-");
      const result = await client.callTool({ name: "mstar_fixture", arguments: { action: "evaluate", payload: { numbers: [secret, null] } } });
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
      expect(tool.inputSchema.properties).toMatchObject({ action: { enum: expect.arrayContaining(["seat-prompt"]) } });
      // The family description lists each action's unconditional required
      // fields; conditional accepted-value facts live in the command contract
      // that `mstar_schema` serves.
      expect(tool.description).toContain("- seat-prompt: stage, domain, seat");
      expect(tool.inputSchema["x-mstar-requirements"]).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "action" }),
      ]));

      const ordinary = await client.callTool({
        name: "mstar_review",
        arguments: { action: "seat-prompt", stage: "1", domain: "cli", seat: "reviewer", collectFolded: false },
      });
      expect(envelope(ordinary).status).toBe("ok");

      // Same join-built canary: identical runtime value, no secret-shaped
      // literal in source for scanners to flag.
      const secret = ["sk", "live-consumer-secret"].join("-");
      const rejected = await client.callTool({
        name: "mstar_review",
        arguments: { action: "seat-prompt", stage: secret, domain: "cli", seat: "reviewer" },
      });
      expect(rejected.isError).toBe(true);
      expect(JSON.stringify(rejected)).not.toContain(secret);
      expect(diagnostics(envelope(rejected))).toContainEqual(expect.objectContaining({
        path: "stage", code: "not_allowed", received: '"[REDACTED]"',
      }));

      const aggregate = await client.callTool({
        name: "mstar_review",
        arguments: { action: "seat-prompt", stage: secret, domain: { secret }, seat: "reviewer", collectFolded: true, security: true },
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
      const result = await client.callTool({ name: "mstar_worktree", arguments: { action: "qc-alignment", files: Array(5000).fill(42) } });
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
        arguments: { action: "task-brief", planFile, taskNumber: "9", outfile: join(cwd, "task-9-brief.md") },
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
      expect(issue.properties).toMatchObject({ action: { enum: expect.arrayContaining(["add"]) }, payload: {} });
      const detail = envelope(await client.callTool({
        name: "mstar_schema", arguments: { action: "schema", command: "issue.add" },
      }));
      expect(JSON.stringify(detail)).toContain("rootCauseKey");
      // The generated MCP schema publishes the same closure contract the CLI
      // does: `obsolete` is an offered disposition whose removal references are
      // required, so an agent reading the tool contract sees the requirement.
      const closure = envelope(await client.callTool({
        name: "mstar_schema", arguments: { action: "schema", command: "issue.close" },
      }));
      const closureText = JSON.stringify(closure);
      expect(closureText).toContain("obsolete");
      expect(closureText).toContain("\"requiredWhen\":[\"resolved\",\"obsolete\"]");
      const actions = (envelope(await client.callTool({
        name: "mstar_schema", arguments: { action: "schema", family: "issue" },
      })) as { data?: { actions?: string[] } }).data?.actions;
      expect(actions ?? []).not.toContain("obsolete");
      const malformed = envelope(await client.callTool({
        name: "mstar_issue", arguments: { action: "add", payload: {}, operationId: "fixture-capture", actor: "project-manager" },
      }));
      expect(malformed).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      expect(diagnostics(malformed)).toContainEqual(expect.objectContaining({ path: "payload.rootCauseKey", received: "undefined" }));

      const policy = tools.find((entry) => entry.name === "mstar_workflow")!.inputSchema;
      expect(policy.properties).toMatchObject({ file: { type: "string" } });
      const wrongTransport = envelope(await client.callTool({ name: "mstar_workflow", arguments: { action: "evidence", workflow: "wf-transport", file: { policy: "fixture" } } }));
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
        arguments: { action: "evaluate", payload: { numbers: [2, 3] }, sessionId: "caller-seat" },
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

  test("the default served profile publishes the runtime inventory", async () => {
    // see packages/commands/src/tool-profiles.ts (RUNTIME_TOOL_PROFILE): the
    // default connection is the surface a working unit calls, not the whole
    // catalogue. Each assertion compares against the DECLARED inventory, so a
    // membership edit that forgets to re-measure fails here.
    const withheld = withheldByFamily();
    const allActions = new Map<string, string[]>();
    for (const definition of getCommandDefinitions()) {
      const tool = familyToolName(familyOf(definition));
      allActions.set(tool, [...(allActions.get(tool) ?? []), definition.id.slice(definition.id.indexOf(".") + 1)]);
    }
    await withServedProfile(undefined, async (client) => {
      const { tools } = await client.listTools();
      const names = tools.map((entry) => entry.name);
      for (const [tool, actions] of withheld) {
        const listed = names.includes(tool) ? publishedActions(tools, tool) : [];
        for (const action of actions) expect([tool, action, listed.includes(action)]).toEqual([tool, action, false]);
      }
      // Five families are maintenance-only: their tool is not published at
      // all, and every other family still is — the tool list is exactly the
      // families that keep at least one executing action. `mstar_status` and
      // `mstar_lint` survive on their runtime members.
      // see packages/commands/src/tool-profiles.ts (MAINTENANCE_TOOL_PROFILE)
      const surviving = [...allActions.keys()].filter((tool) => (withheld.get(tool) ?? []).length < allActions.get(tool)!.length);
      expect([...names].sort()).toEqual(surviving.sort());
      for (const tool of ["mstar_issue_sync", "mstar_planboard", "mstar_plugin", "mstar_skill", "mstar_design_md"]) {
        expect([tool, names.includes(tool)]).toEqual([tool, false]);
      }
      for (const tool of ["mstar_status", "mstar_lint"]) {
        expect([tool, names.includes(tool)]).toEqual([tool, true]);
      }
      // CLI-only actions stay published on the runtime profile: their refusal
      // is the named CLI route, not a vanishing tool.
      // see packages/commands/src/cli-only.ts (CLI_ONLY_COMMANDS)
      const store = getCommandDefinitions().filter((entry) => isCliOnlyCommand(entry.id));
      expect(store.length).toBeGreaterThan(0);
      expect(publishedActions(tools, familyToolName("store"))).toEqual(store.map((entry) => entry.id.slice(entry.id.indexOf(".") + 1)));
      for (const id of RUNTIME_TOOL_PROFILE) {
        const tool = familyToolName(familyOf(getCommandDefinitions().find((entry) => entry.id === id)!));
        expect([id, publishedActions(tools, tool).includes(id.slice(id.indexOf(".") + 1))]).toEqual([id, true]);
      }
    });
  });

  test("--profile full publishes the whole inventory, maintenance actions included", async () => {
    const withheld = withheldByFamily();
    await withServedProfile("full", async (client) => {
      const { tools } = await client.listTools();
      const families = new Set(getCommandDefinitions().map((entry) => familyToolName(familyOf(entry))));
      expect(tools.map((entry) => entry.name).sort()).toEqual([...families].sort());
      for (const [tool, actions] of withheld) {
        const listed = publishedActions(tools, tool);
        for (const action of actions) expect([tool, action, listed.includes(action)]).toEqual([tool, action, true]);
      }
    });
  });

  // The action-level refusal exists only where a hidden action shares its tool
  // with a published one: `roles.validate`, `status.findings-cleanup` and
  // `status.tech-debt`. A wholly hidden family publishes no tool at all, so the
  // SDK's unknown-tool answer plus `mstar_schema` discovery is its route.
  // `harness` is supplied because an unpinned connection publishes it as a
  // required field: the hidden-action answer must be the profile refusal, not a
  // missing-selector admission complaint.
  // see packages/cli/src/mcp/register.ts (hiddenActionRefusal)
  test.each([
    ["mstar_roles", "roles", "validate"],
    ["mstar_status", "status", "findings-cleanup"],
    ["mstar_status", "status", "tech-debt"],
  ] as const)(
    "a withheld %s/%s action refuses by name and names `mstar mcp --profile full`",
    async (tool, family, action) => {
      await withServedProfile(undefined, async (client) => {
        const id = `${family}.${action}`;
        const refused = envelope(await client.callTool({ name: tool, arguments: { action, harness: "/nonexistent/.mstar" } }));
        expect(refused).toMatchObject({ command: id, status: "refused", code: `${id}.profile-hidden`, exitCode: 1 });
        expect(String(refused.details?.recovery)).toContain("mstar mcp --profile full");
        expect(refused.message).toContain("full MCP tool profile");
        expect(refused.message).not.toContain("CLI-only");
        expect(refused.details?.helpRoute).toBe(`mstar schema --command ${id}`);
      });
      await withServedProfile(undefined, async (client) => {
        const { tools } = await client.listTools();
        expect(publishedActions(tools, tool)).toContain(family === "roles" ? "direct" : "validate");
        if (family !== "roles") return;
        const sibling = envelope(await client.callTool({ name: tool, arguments: { action: "direct", facts: true } }));
        expect(sibling.command).toBe("roles.direct");
        expect(sibling.code).not.toBe("roles.direct.profile-hidden");
      });
    },
  );

  test("a wholly hidden family publishes no tool; the SDK refuses the name and discovery states the recovery", async () => {
    await withServedProfile(undefined, async (client) => {
      const { tools } = await client.listTools();
      expect(tools.map((entry) => entry.name)).not.toContain("mstar_planboard");
      // The SDK rejects the unregistered name itself, so the client throws the
      // protocol error rather than returning a tool result: no `profile-hidden`
      // envelope exists for a family that publishes no tool.
      // see packages/cli/src/mcp/correction.ts (withToolCorrection)
      const unknown = await client.callTool({ name: "mstar_planboard", arguments: { action: "check" } })
        .then(() => null, (error: unknown) => error);
      expect(unknown).toBeInstanceOf(Error);
      expect((unknown as Error).message).toContain("mstar_planboard");
      expect((unknown as Error).message).not.toContain("profile-hidden");
      const discovered = envelope(await client.callTool({ name: "mstar_schema", arguments: { action: "schema", family: "planboard" } }));
      expect(discovered).toMatchObject({ status: "ok", data: { kind: "family", family: "planboard" } });
      expect((discovered.data as { members: Array<{ profile?: string }> }).members[0]).toMatchObject({ profile: "full" });
    });
  });

  test("schema discovery keeps a withheld id readable and states its profile", async () => {
    await withServedProfile(undefined, async (client) => {
      const leaf = envelope(await client.callTool({ name: "mstar_schema", arguments: { action: "schema", command: "status.tech-debt" } }));
      expect(leaf).toMatchObject({ status: "ok", data: { kind: "command", profile: "full" } });
      const family = envelope(await client.callTool({ name: "mstar_schema", arguments: { action: "schema", family: "roles" } }));
      expect(family).toMatchObject({ status: "ok", data: { kind: "family", family: "roles" } });
      expect(family.data).toEqual({
        kind: "family",
        family: "roles",
        members: [
          { id: "roles.validate", description: expect.any(String), profile: "full" },
          { id: "roles.direct", description: expect.any(String) },
        ],
      });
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
      { code: "mcp.control-root-unresolved", seat: undefined, tool: "mstar_issue", args: { action: "list", harness: "relative/.mstar" } },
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
      expect(tool.properties).toMatchObject({
        action: { enum: ["schema"] }, command: { type: "string" }, family: { type: "string" }, type: { type: "string" },
      });
      const family = envelope(await client.callTool({ name: "mstar_schema", arguments: { action: "schema", family: "worktree" } }));
      expect(family).toMatchObject({ status: "ok", data: { kind: "family", family: "worktree" } });
      const leaf = envelope(await client.callTool({ name: "mstar_schema", arguments: { action: "schema", command: "qc.validate-report" } }));
      expect(leaf).toMatchObject({ status: "ok", data: { kind: "command", descriptor: { required: ["reportFile"] } } });
      const payload = envelope(await client.callTool({ name: "mstar_schema", arguments: { action: "schema", type: "CaptureInput" } }));
      expect(payload).toMatchObject({ status: "ok", data: { type: "CaptureInput" } });
      const empty = envelope(await client.callTool({ name: "mstar_schema", arguments: { action: "schema" } }));
      expect(empty).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      expect(empty.details?.helpRoute).toBe("mstar schema --help");
      const collision = envelope(await client.callTool({ name: "mstar_schema", arguments: { action: "schema", command: "qc.validate-report", family: "worktree" } }));
      expect(collision).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    });
  });

  test("compound validate --knowledge-dir asserts corpus completeness through the surviving action", async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-mcp-corpus-"));
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-mcp-corpus-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const knowledgeDir = join(root, ".agents", "knowledge");
    mkdirSync(knowledgeDir, { recursive: true });
    writeFileSync(join(knowledgeDir, "good.md"), KNOWLEDGE_GOOD);
    const validate = async (client: Client) => envelope(await client.callTool({
      name: "mstar_compound",
      arguments: { action: "validate", docPath: join(knowledgeDir, "good.md"), knowledgeDir },
    }));
    try {
      await withClient([definition("compound.validate")], async (client) => {
        const complete = await validate(client);
        expect(complete).toMatchObject({ status: "ok", data: { ok: true, violations: [] } });
      }, { controlRoot: harness, cwd: root });

      writeFileSync(join(knowledgeDir, "invalid.md"), "---\ndate: 2026-08-08\n---\n");
      await withClient([definition("compound.validate")], async (client) => {
        const gap = await validate(client);
        expect(violationCodes(gap)).toContain("compound.schema.missing-field");
        if (gap.status === "ok") throw new Error("expected a corpus gap refusal");
        expect(JSON.stringify(gap.details?.violations ?? [])).toContain("knowledge/invalid.md");
      }, { controlRoot: harness, cwd: root });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
