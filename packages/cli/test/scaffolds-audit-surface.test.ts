/**
 * see packages/cli/src/mcp/fold.ts - the folded family index and accepted fields.
 * The scaffolds and audit successors publish one folded MCP action each, with
 * exactly the fields that action consumes; a sibling field is refused before
 * admission instead of being stripped.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport, type CallToolResult } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { getCommandDefinitions, getCommandSchemas, isCliOnlyCommand, type CommandDefinition, type CommandEnvelope, type InvocationContext } from "@mstar-harness/commands";
import { registerMcpCommands, publishedFoldMember, type McpConnectionBasis, type ResolveContext } from "../src/mcp/register";
import { foldFamilyTools } from "../src/mcp/fold";

const definitions = getCommandDefinitions();
const pinned: McpConnectionBasis = { unpinnedRootRequired: false, publishSelector: false };

function foldedFamilies() {
  const members = definitions
    .filter((definition) => !isCliOnlyCommand(definition.id))
    .map((definition) => {
      const descriptor = getCommandSchemas([definition])[0]!;
      return publishedFoldMember(definition, descriptor, pinned).member;
    });
  return new Map(foldFamilyTools(members).map((tool) => [tool.toolName, tool]));
}

function fieldKeys(definition: CommandDefinition): string[] {
  const { input } = getCommandSchemas([definition])[0]!;
  if (input === null || typeof input !== "object" || !("properties" in input)) return [];
  const properties = input.properties;
  if (properties === null || typeof properties !== "object") return [];
  return Object.keys(properties).sort();
}

function actionEnum(tool: { descriptorView: Readonly<Record<string, unknown>> }): readonly string[] {
  const properties = tool.descriptorView.properties;
  if (properties === null || typeof properties !== "object" || !("action" in properties)) return [];
  const action = properties.action;
  if (action === null || typeof action !== "object" || !("enum" in action) || !Array.isArray(action.enum)) return [];
  return action.enum.filter((entry): entry is string => typeof entry === "string");
}

function envelope(result: CallToolResult): CommandEnvelope {
  if (result.structuredContent !== undefined) return result.structuredContent as CommandEnvelope;
  const text = (result.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n");
  const start = text.indexOf('{"version":1,');
  if (start < 0) throw new Error(`MCP result lost the envelope: ${text}`);
  return JSON.parse(text.slice(start)) as CommandEnvelope;
}

function baseContext(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("unused"); },
      async startDashboard() { throw new Error("unused"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
  };
}

async function withClient(run: (client: Client) => Promise<void>): Promise<void> {
  const cwd = mkdtempSync(join(tmpdir(), "scaffolds-audit-mcp-"));
  const server = new McpServer({ name: "scaffolds-audit", version: "1.0.0" });
  const client = new Client({ name: "scaffolds-audit", version: "1.0.0" });
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  const resolver: ResolveContext = () => baseContext(cwd);
  try {
    registerMcpCommands(server, definitions, resolver);
    await server.connect(serverEnd);
    await client.connect(clientEnd);
    await run(client);
  } finally {
    await client.close();
    await server.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe("scaffolds and audit MCP surface", () => {
  test("the folded families publish the successor actions", () => {
    const families = foldedFamilies();
    expect(actionEnum(families.get("mstar_harness")!)).toEqual(expect.arrayContaining(["init", "paths"]));
    expect(actionEnum(families.get("mstar_audit")!)).toEqual(expect.arrayContaining(["report", "scan"]));
    expect(actionEnum(families.get("mstar_worktree")!)).toEqual(expect.arrayContaining(["verify"]));
  });

  test("each action accepts exactly its own schema fields", () => {
    const families = foldedFamilies();
    const cases: Array<[string, string, string]> = [
      ["mstar_harness", "init", "harness.init"],
      ["mstar_harness", "paths", "harness.paths"],
      ["mstar_audit", "report", "audit.report"],
      ["mstar_audit", "scan", "audit.scan"],
      ["mstar_worktree", "verify", "worktree.verify"],
    ];
    for (const [tool, action, id] of cases) {
      const accepted = families.get(tool)!.acceptedFields.get(action);
      expect([...(accepted ?? [])].sort(), `${tool}.${action}`).toEqual(fieldKeys(definitions.find((entry) => entry.id === id)!));
    }
  });

  test("a field from another action refuses before execution", async () => {
    await withClient(async (client) => {
      const scan = envelope(await client.callTool({
        name: "mstar_audit",
        arguments: { action: "scan", kind: "secret-scan", round: 1 },
      }));
      expect(scan).toMatchObject({ command: "audit.scan", status: "usage", code: "command.invalid-input", exitCode: 2 });
      expect(scan.details?.fields).toEqual(["round"]);
      expect(scan.details?.acceptedFields).toEqual(["kind", "path"]);

      const paths = envelope(await client.callTool({
        name: "mstar_harness",
        arguments: { action: "paths", check: true, target: "opencode" },
      }));
      expect(paths).toMatchObject({ command: "harness.paths", status: "usage" });
      expect(paths.details?.fields).toEqual(["target"]);
      expect(paths.details?.acceptedFields).toEqual(["path", "check"]);
    });
  });
});
