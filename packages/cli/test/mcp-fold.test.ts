import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport, type CallToolResult } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { getCommandDefinitions, getCommandSchemas, isCliOnlyCommand, type CommandDefinition, type CommandEnvelope, type InvocationContext, type ToolProfile } from "@mstar-harness/commands";
import { selectToolProfile } from "@mstar-harness/commands/lazy";
import { publishedFoldMember, registerMcpCommands, type McpConnectionBasis, type ResolveContext } from "../src/mcp/register";
import { inputFields } from "../src/schema-branches";
import { FAMILY_PURPOSE, actionOf, familyOf, familyToolName, foldFamilyTools, publishedTriple } from "../src/mcp/fold";

// shortcut: 41969 chars, upgrade: re-measure when the folded MCP surface changes; the merged execution, iteration/worktree, review, scaffolds/audit and mstar_store groups measured 41969 together here.
const PUBLISHED_SURFACE_CEILING_CHARS = 41_969;

type PublishedTool = Readonly<{
  name: string;
  description?: string;
  inputSchema: Readonly<{
    required?: readonly string[];
    properties?: Readonly<Record<string, unknown>>;
    "x-mstar-requirements"?: readonly Readonly<{ name: string }>[];
    "x-mstar-selectors"?: readonly Readonly<{ key: string; actions: readonly string[] }>[];
  }>;
}>;

const definitions = getCommandDefinitions();

function actionEnum(tool: PublishedTool): readonly string[] {
  const action = (tool.inputSchema.properties ?? {}).action as { enum?: readonly string[] } | undefined;
  return action?.enum ?? [];
}

function envelope(result: CallToolResult): CommandEnvelope {
  if (result.structuredContent !== undefined) return result.structuredContent as CommandEnvelope;
  const text = (result.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n");
  const start = text.indexOf('{"version":1,');
  if (start < 0) throw new Error(`SDK result lost recoverable command facts: ${text}`);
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

/** Register the real definitions and run `run` against a real MCP client. */
async function withClient(
  run: (client: Client, tools: readonly PublishedTool[]) => Promise<void>,
  selected: readonly CommandDefinition[] = definitions,
  connection: Readonly<{ pinned: boolean; callerIdentity: boolean }> = { pinned: true, callerIdentity: true },
  profile: ToolProfile = "full",
): Promise<void> {
  const cwd = mkdtempSync(join(tmpdir(), "mstar-mcp-fold-"));
  const server = new McpServer({ name: "fold-test-server", version: "1.0.0" });
  const client = new Client({ name: "fold-test-client", version: "1.0.0" });
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  // Default: a pinned connection that opted in to caller-declared identity, so
  // `harness` stays optional and the selector channel is published
  // (`test/mcp-harness-root.test.ts` owns the unpinned-required rule and
  // `test/mcp-identity.test.ts` the default-off identity rule). A caller
  // testing the registration projection passes the default shared connection.
  // see packages/cli/src/mcp/stdio.ts `createContextResolver`
  const resolver: ResolveContext = Object.assign(() => baseContext(cwd), {
    callerIdentity: connection.callerIdentity,
  });
  try {
    // see packages/cli/test/mcp-transport.test.ts — that suite owns the
    // per-profile inventory itself; this one opts into `full` to measure what
    // the fold publishes.
    registerMcpCommands(server, selectToolProfile(selected, profile).published, resolver);
    await server.connect(serverEnd);
    await client.connect(clientEnd);
    const { tools } = await client.listTools();
    await run(client, tools as unknown as readonly PublishedTool[]);
  } finally {
    await client.close();
    await server.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}

function call(client: Client, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return client.callTool({ name, arguments: args });
}

/**
 * The `mstar_schema {...}` calls a published text hands the caller, as runnable
 * arguments. A multi-action family publishes the id SHAPE (`<family>.<action>`)
 * and spells one real member in its `(e.g. "<id>")`, so that example is
 * substituted — the shape sentence is documentation, the named member is the
 * call.
 */
function schemaExamples(text: string): Array<Record<string, unknown>> {
  const named = /\(e\.g\. "([^"]+)"\)/.exec(text)?.[1];
  return [...text.matchAll(/mstar_schema (\{[^}]*\})/g)].map((match) => {
    const example = JSON.parse(match[1]!) as Record<string, unknown>;
    const command = example.command;
    return typeof command === "string" && command.includes("<") && named !== undefined
      ? { ...example, command: named }
      : example;
  });
}

describe("folded MCP command families", () => {
  test("one published tool per family, carrying the family's real action list", async () => {
    const families = new Map<string, string[]>();
    for (const definition of definitions.filter((entry) => !isCliOnlyCommand(entry.id))) {
      const family = familyOf(definition);
      families.set(family, [...(families.get(family) ?? []), actionOf(definition.id)]);
    }
    await withClient(async (_client, tools) => {
      expect(tools.length).toBe(families.size);
      expect(new Set(tools.map((tool) => tool.name)).size).toBe(families.size);
      for (const [family, actions] of families) {
        const tool = tools.find((entry) => entry.name === familyToolName(family));
        if (tool === undefined) throw new Error(`unpublished family tool: ${family}`);
        if (actions.length === 1) {
          expect(actionEnum(tool)).toEqual([]);
          expect(tool.inputSchema.required ?? []).not.toContain("action");
        } else {
          expect(actionEnum(tool)).toEqual(actions);
          expect(tool.inputSchema.required).toEqual(["action"]);
        }
        // The selector is a transport concern: it is listed, never required.
        expect(tool.inputSchema.required ?? []).not.toContain("sessionId");
      }
    });
  });

  test("the published MCP surface carries no catalog family", async () => {
    await withClient(async (_client, tools) => {
      const names = tools.map((tool) => tool.name);
      expect(names).toContain(familyToolName("workflow"));
      expect(familyToolName("catalog")).toBe("mstar_catalog");
      expect(names).not.toContain("mstar_catalog");
      expect(names.filter((name) => name.startsWith("mstar_catalog"))).toEqual([]);
    });
  });

  test("the retired project family publishes no MCP tool", async () => {
    expect(definitions.filter((definition) => definition.id.startsWith("project."))).toEqual([]);
    await withClient(async (_client, tools) => {
      expect(tools.map((tool) => tool.name)).not.toContain("mstar_project");
    });
  });

  test("a catalog member would fold to mstar_catalog, so its absence is a removal", () => {
    const [definition] = definitions;
    if (definition === undefined) throw new Error("the command registry must not be empty");
    const synthetic: CommandDefinition = { ...definition, id: "catalog.list", cli: { ...definition.cli, path: ["catalog", "list"] } };
    const folded = foldFamilyTools([
      { definition: synthetic, input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>> },
    ]);
    expect(folded.map((tool) => tool.toolName)).toEqual(["mstar_catalog"]);
  });

  test("the folded property set is the union of the members' published fields", () => {
    const published = definitions.filter((definition) => !isCliOnlyCommand(definition.id));
    const members = published.map((definition) => ({ definition, input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>> }));
    const folded = foldFamilyTools(members);
    expect(folded.length).toBe(new Set(published.map((definition) => familyOf(definition))).size);
    for (const family of folded) {
      const properties = family.descriptorView.properties as Record<string, unknown>;
      const memberInputs = family.definitions.map((definition) => getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>>);
      for (const input of memberInputs) {
        for (const key of Object.keys((input.properties ?? {}) as Record<string, unknown>)) {
          // A field whose declarations conflict is withheld from the family
          // schema and named per action instead: discoverability moves to the
          // description, it never disappears.
          if (properties[key] === undefined) expect(family.description).toContain(key);
        }
      }
    }
  });

  // see packages/cli/src/mcp/fold.ts (acceptedFields) — the support-family
  // actions narrowed by the object-first input plan publish one MCP field set
  // per action; it must equal the CLI syntax exactly, because a field only one
  // transport publishes would be refused (or silently dropped) on the other,
  // and a field neither handler consumes would be invented.
  test("owned support actions publish exactly their CLI fields to MCP", () => {
    const owned = [
      "sdd.workspace",
      "sdd.task-brief",
      "sdd.review-package",
      "sdd.check-context",
      "sdd.checkpoint",
      "sdd.resume",
      "sdd.exec",
      "session.origin",
      "roles.dispatch",
      "roles.direct",
      "audit.validate",
    ];
    const folded = foldFamilyTools(publishedMembers().map((entry) => entry.member));
    for (const id of owned) {
      const definition = definitions.find((candidate) => candidate.id === id);
      if (definition === undefined) throw new Error(`missing command: ${id}`);
      const family = folded.find((candidate) => candidate.definitions.some((member) => member.id === id));
      if (family === undefined) throw new Error(`unfolded command: ${id}`);
      const accepted = family.acceptedFields.get(actionOf(id));
      if (accepted === undefined) throw new Error(`unpublished action: ${id}`);
      const syntax = [
        ...definition.cli.arguments.map(({ key }) => key),
        ...definition.cli.options.filter(({ context }) => context === undefined).map(({ key }) => key),
      ].sort();
      expect({ id, accepted: [...accepted].sort() }).toEqual({ id, accepted: syntax });
    }
  });

  test("mstar_audit validate dispatches the shared envelope and refuses a missing report", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mstar-audit-fold-"));
    try {
      const report = join(dir, "report.md");
      writeFileSync(report, "# Codebase audit\n\nClean report.\n");
      await withClient(async (client) => {
        const clean = envelope(await call(client, "mstar_audit", { action: "validate", report }));
        expect(clean).toMatchObject({
          version: 1,
          command: "audit.validate",
          status: "ok",
          code: "audit.validate.ok",
          exitCode: 0,
          data: { ok: true, violations: [], secrets: [], counts: { violations: 0, secrets: 0 }, page: { list: null, offset: 0, nextOffset: null } },
        });
        const refused = envelope(await call(client, "mstar_audit", { action: "validate", report: join(dir, "missing.md") }));
        expect(refused).toMatchObject({ version: 1, command: "audit.validate", status: "refused", code: "audit.validate.report-missing", exitCode: 1 });
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("issue actions publish exactly their CLI fields to MCP", () => {
    const folded = foldFamilyTools(publishedMembers().map((entry) => entry.member));
    for (const definition of definitions.filter((candidate) => candidate.id.startsWith("issue."))) {
      const family = folded.find((candidate) => candidate.definitions.some((member) => member.id === definition.id));
      if (family === undefined) throw new Error(`unfolded command: ${definition.id}`);
      const accepted = family.acceptedFields.get(actionOf(definition.id));
      if (accepted === undefined) throw new Error(`unpublished action: ${definition.id}`);
      const syntax = [
        ...definition.cli.arguments.map(({ key }) => key),
        ...definition.cli.options.filter(({ context }) => context === undefined).map(({ key }) => key),
      ].sort();
      expect({ id: definition.id, accepted: [...accepted].sort() }).toEqual({ id: definition.id, accepted: syntax });
    }
  });

  test("plan issue verbs publish exactly their CLI fields to MCP", () => {
    const folded = foldFamilyTools(publishedMembers().map((entry) => entry.member));
    for (const id of ["plan.issue-add", "plan.issue-close"]) {
      const definition = definitions.find((candidate) => candidate.id === id);
      if (definition === undefined) throw new Error(`missing command: ${id}`);
      const family = folded.find((candidate) => candidate.definitions.some((member) => member.id === id));
      if (family === undefined) throw new Error(`unfolded command: ${id}`);
      const accepted = family.acceptedFields.get(actionOf(id));
      if (accepted === undefined) throw new Error(`unpublished action: ${id}`);
      const syntax = [
        ...definition.cli.arguments.map(({ key }) => key),
        ...definition.cli.options.filter(({ context }) => context === undefined).map(({ key }) => key),
      ].sort();
      expect({ id, accepted: [...accepted].sort() }).toEqual({ id, accepted: syntax });
    }
  });

  /**
   * The projection registration publishes: composed properties, descriptor
   * defaults and overrides, plus the connection facts. `SHARED_CONNECTION` is
   * the default stdio server, which declares no root and publishes no
   * caller-declared identity.
   * see packages/cli/src/mcp/stdio.ts `createContextResolver`
   */
  const SHARED_CONNECTION: McpConnectionBasis = { unpinnedRootRequired: true, publishSelector: false };

  function publishedMembers(basis: McpConnectionBasis = SHARED_CONNECTION) {
    return definitions.filter((definition) => !isCliOnlyCommand(definition.id))
      .map((definition) => ({ member: publishedFoldMember(definition, getCommandSchemas([definition])[0]!, basis).member }));
  }

  /**
   * F-005: the schema measurement must fold the SAME member input registration
   * publishes. A raw descriptor input loses the descriptor defaults, the
   * published overrides and, on the default shared connection, the required
   * root selector — so a measurement built from raw inputs understates the
   * surface a host lists.
   * see packages/cli/src/mcp/register.ts `publishedFoldMember`
   */
  test("the publication projection carries defaults and root requirements raw fold input omits", () => {
    const projected = foldFamilyTools(publishedMembers().map((entry) => entry.member));
    const raw = foldFamilyTools(definitions
      .filter((definition) => !isCliOnlyCommand(definition.id))
      .map((definition) => ({
        definition,
        input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>>,
      })));

    const publishableDefaults = definitions.flatMap((definition) => {
      const descriptor = getCommandSchemas([definition])[0]!;
      const rawProperties = inputFields(descriptor.input as Readonly<Record<string, unknown>>);
      return Object.entries(descriptor.defaults)
        .filter(([field]) => {
          const raw = rawProperties.get(field);
          return raw !== undefined && !(typeof raw === "object" && raw !== null && "default" in raw);
        })
        .map(([field, value]) => ({ definition, field, value }));
    });
    expect(publishableDefaults.length).toBeGreaterThan(0);
    for (const { definition, field, value } of publishableDefaults) {
      const member = publishedFoldMember(definition, getCommandSchemas([definition])[0]!, SHARED_CONNECTION).member;
      const published = inputFields(member.input).get(field);
      expect(typeof published === "object" && published !== null && "default" in published ? published.default : undefined)
        .toEqual(value);
    }

    const gatedRoots = definitions.flatMap((definition) => {
      const descriptor = getCommandSchemas([definition])[0]!;
      const member = publishedFoldMember(definition, descriptor, SHARED_CONNECTION);
      const required = member.member.input.required;
      const publishedRequired = Array.isArray(required) ? required : [];
      return member.rootInputs
        .filter((field) => publishedRequired.includes(field) && !descriptor.required.includes(field))
        .map((field) => ({ definition, field }));
    });
    expect(gatedRoots.length).toBeGreaterThan(0);

    expect(raw).not.toEqual(projected);
  });

  test("registration publishes exactly the triple the measurement folds", async () => {
    const measured = foldFamilyTools(publishedMembers().map((entry) => entry.member))
      .map(publishedTriple)
      .sort((first, second) => first.toolName.localeCompare(second.toolName));
    await withClient(async (_client, tools) => {
      const registered = tools
        .map((tool) => ({ toolName: tool.name, description: tool.description ?? "", descriptorView: tool.inputSchema }))
        .sort((first, second) => first.toolName.localeCompare(second.toolName));
      expect(registered).toEqual(measured);
    }, definitions, { pinned: false, callerIdentity: false });
  });

  /**
   * A key two members declare differently is published ONCE, and which
   * declaration wins is a merge detail — so this pins the CALLER contract over a
   * real collision instead (`issue.id` is a bare string on `add` and
   * `minLength(1)` on `show`): the folded index advertises the key, and
   * admission still validates the SELECTED member's own schema, so a value the
   * later action refuses is a refusal naming that field, never a wrong result.
   */
  test("a key two actions declare differently is published once and admitted per action", async () => {
    const members = [definitions.find((definition) => definition.id === "issue.add")!, definitions.find((definition) => definition.id === "issue.show")!];
    await withClient(async (client) => {
      const published = (await client.listTools()).tools.find((tool) => tool.name === "mstar_issue");
      if (published === undefined) throw new Error("unpublished family tool: mstar_issue");
      expect((published.inputSchema.properties ?? {}).id).toMatchObject({ type: "string" });
      const refused = envelope(await call(client, "mstar_issue", { action: "show", id: "" }));
      expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input" });
      const paths = (refused.details?.diagnostics ?? []).map((entry) => (entry as { path?: string }).path);
      expect(paths).toContain("id");
    }, members);
  });

  /**
   * The published field index is built by the SAME union traversal the rendered
   * contract uses (`src/schema-branches.ts`). No current definition publishes a
   * `oneOf` input, so the traversal is pinned here: a member whose input splits
   * on `oneOf` must still publish every alternative's fields, or a caller is
   * told a field does not exist while admission accepts it.
   */
  test("a member input that splits on oneOf publishes its alternative fields", () => {
    const definition = { ...definitions[0]!, id: "fixture.one-of" } as CommandDefinition;
    const input = {
      oneOf: [
        { properties: { mode: { type: "string" } } },
        { properties: { target: { type: "string" } } },
      ],
    };
    const [folded] = foldFamilyTools([{ definition, input }]);
    const properties = folded!.descriptorView.properties as Record<string, unknown>;
    expect(properties.mode).toEqual({ type: "string" });
    expect(properties.target).toEqual({ type: "string" });
    // The action's own accepted set carries them too: the transport refuses a
    // supplied key outside it, so a missing branch would refuse a real field.
    expect([...folded!.acceptedFields.get("one-of")!].sort()).toEqual(["mode", "target"]);
  });

  test("object-first iteration and worktree actions publish and refuse only their own fields", async () => {
    const newIds = ["iteration.run", "iteration.status", "iteration.next", "iteration.push-check", "worktree.register"];
    const members = newIds.map((id) => {
      const definition = definitions.find((entry) => entry.id === id);
      if (definition === undefined) throw new Error(`missing definition ${id}`);
      return { definition, input: getCommandSchemas([definition])[0]!.input as Record<string, unknown> };
    });
    const fields = new Map(foldFamilyTools(members).flatMap((family) => [...family.acceptedFields]));
    expect([...fields.get("run")!].sort()).toEqual(["branchBase", "branchTargetIteration", "compass", "deliveryHead", "harness", "mergePolicy", "operation"]);
    expect([...fields.get("push-check")!].sort()).toEqual(["ciRunning", "iteration", "pr", "reviewWave"]);
    expect([...fields.get("register")!].sort()).toEqual(["delivery", "harness", "operation", "path", "purpose", "reason", "status", "workflow"]);

    await withClient(async (client) => {
      const refused = envelope(await call(client, "mstar_iteration", {
        action: "push-check", iteration: "iter-a", compass: "iterations/iter-a/delivery-compass.md",
      }));
      expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input" });
      expect([...(refused.details?.acceptedFields as string[] ?? [])].sort()).toEqual(["ciRunning", "iteration", "pr", "reviewWave"]);
      expect(refused.message).toContain("compass");
      const scanned = envelope(await call(client, "mstar_iteration", { action: "push-check", iteration: "iter-a", pr: 7 }));
      expect(scanned).toMatchObject({ command: "iteration.push-check", status: "refused", code: "iteration.push-check.pr-unreadable", exitCode: 1 });
      }, members.map(({ definition }) => definition));
  });

  /**
   * One derivation of family identity. Publication groups by the definition's
   * authored `cli.path[0]` — the segment `mstar_schema --family` accepts — while
   * the action still comes from the id. The two must agree over the corpus: an
   * id whose prefix drifted from its authored path would publish
   * `mstar_<prefix>` whose recovery names a family the discovery route refuses
   * as unknown. This is a fact to surface, not to paper over.
   */
  test("every command's id prefix is its authored family segment", () => {
    const mismatched = definitions
      .filter((definition) => definition.id.split(".", 1)[0] !== definition.cli.path[0])
      .map((definition) => `${definition.id} (cli.path[0] = ${String(definition.cli.path[0])})`);
    expect(mismatched).toEqual([]);
  });

  test("each family's field-detail pointer names the id shape and a real example", () => {
    const ids = new Set(definitions.map((definition) => definition.id));
    const folded = foldFamilyTools(definitions
      .filter((definition) => !isCliOnlyCommand(definition.id))
      .map((definition) => ({
        definition,
        input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>>,
      })));
    for (const family of folded) {
      // The pointer carries the real command example: `mstar_schema` refuses
      // a call without a selector, so an action-less example is a next step
      // that fails.
      // see packages/cli/src/mcp/fold.ts
      expect(family.description).toContain('mstar_schema {"command":');
      // A multi-action family must spell the derivation, not only one example.
      if (family.actions.length > 1) {
        expect(family.description).toContain('"command":"<family>.<action>"');
      }
      const named = [...family.description.matchAll(/"command":"([^"]+)"/g)]
        .map((match) => match[1]!)
        .filter((id) => !id.includes("<"));
      const example = /\(e\.g\. "([^"]+)"\)/.exec(family.description)?.[1];
      if (example !== undefined) named.push(example);
      expect(named.length).toBeGreaterThan(0);
      for (const id of named) expect(ids.has(id)).toBe(true);
    }
  });

  test("a payload-carrying action points its payload shape at mstar_schema", () => {
    const folded = foldFamilyTools(definitions
      .filter((definition) => !isCliOnlyCommand(definition.id))
      .map((definition) => ({
        definition,
        input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>>,
      })));
    const issue = folded.find((family) => family.family === "issue");
    expect(issue?.description).toMatch(/- add: actor; payload via mstar_schema/);
    // A family with no payload contract carries no payload pointer.
    const status = folded.find((family) => family.family === "status");
    expect(status?.description).not.toContain("payload via mstar_schema");
  });

  test("a member field that shadows the family selector is refused at publication", () => {
    const definition = { ...definitions[0]!, id: "fixture.action-owned" } as CommandDefinition;
    expect(() => foldFamilyTools([{ definition, input: { properties: { action: { type: "string" } } } }]))
      .toThrow(/family selector/);
  });

  /**
   * Publication refuses duplicate tool names, duplicate actions and an `action`
   * shadow — but NOT a shape collision: a key two members declare differently
   * is withheld from the family schema (never published with one action's
   * declaration) and named per action in the description. The caller contract
   * that carries this is the per-action admission test above and the
   * published-shape test below.
   */
  test("a field whose declarations conflict is withheld and named per action", async () => {
    const folded = foldFamilyTools(definitions
      .filter((definition) => !isCliOnlyCommand(definition.id))
      .map((definition) => ({
        definition,
        input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>>,
      })));
    const properties = folded.find((family) => family.family === "issue")!.descriptorView.properties as Record<string, unknown>;
    await withClient(async (_client, tools) => {
      const issue = tools.find((tool) => tool.name === "mstar_issue")!;
      const publishedProperties = issue.inputSchema.properties as Record<string, unknown>;
      expect(publishedProperties.disposition).toBeUndefined();
      expect(publishedProperties.payload).toBeUndefined();
      expect(issue.description).toContain("Varies by action:");
      expect(issue.description).toContain("payload");
      expect(issue.description).toContain("disposition");
    });

    const conflict = foldFamilyTools([
      {
        definition: { id: "fixture.first", cli: { path: ["fixture"] } } as CommandDefinition,
        input: { properties: { shared: { type: "string" } } },
      },
      {
        definition: { id: "fixture.second", cli: { path: ["fixture"] } } as CommandDefinition,
        input: { properties: { shared: { type: "number" } } },
      },
    ])[0]!;
    expect((conflict.descriptorView.properties as Record<string, unknown>).shared).toBeUndefined();
    expect(conflict.description).toContain("Varies by action: shared");
    // A strictness-only difference stays published: the field is still in the
    // index, and the loop below proves no advertised value is refused.
    expect(properties.id).toBeDefined();
    for (const family of folded) {
      const shapes = family.descriptorView.properties as Record<string, unknown>;
      for (const [key, shape] of Object.entries(shapes)) {
        if (key === "action") continue;
        for (const definition of family.definitions) {
          const own = inputFields(getCommandSchemas([definition])[0]!.input).get(key);
          if (own === undefined) continue;
          // A published declaration must not name a value its sibling refuses:
          // same JSON type, and no enumerated value outside the sibling's enum.
          expect((shape as { type?: unknown }).type).toEqual((own as { type?: unknown }).type);
          const declared = (own as { enum?: readonly unknown[] }).enum;
          for (const value of (shape as { enum?: readonly unknown[] }).enum ?? []) {
            if (declared !== undefined) expect(declared).toContainEqual(value);
          }
        }
      }
    }
  });

  test("every family states its purpose, so the tool list stays readable", () => {
    const missing = [...new Set(definitions.map((definition) => familyOf(definition)))].filter((family) => FAMILY_PURPOSE[family] === undefined);
    expect(missing).toEqual([]);
  });

  test("FAMILY_PURPOSE names live capabilities without retired verbs or ledger leaks", () => {
    expect(FAMILY_PURPOSE.iteration).not.toMatch(/\bregistration\b|\biteration\.register\b/i);
    expect(FAMILY_PURPOSE.plan).not.toMatch(/\bbind\b|\bledger\b/i);
    expect(FAMILY_PURPOSE.plan).toContain("advisory warnings");
    expect(FAMILY_PURPOSE.session).not.toMatch(/\brecover\b|\bsession\.recover\b/i);
    expect(FAMILY_PURPOSE.workflow).not.toMatch(/\bregister\b|\bworkflow\.register\b/i);
    expect(FAMILY_PURPOSE.audit).toContain("validate");
    expect(FAMILY_PURPOSE.harness).toContain("harness.config");
    expect(FAMILY_PURPOSE.doctor).toContain("auto-detected");
    expect(FAMILY_PURPOSE.dashboard).not.toMatch(/read-only/i);
    expect(FAMILY_PURPOSE.dashboard).toContain("milestone write");
  });

  test("store publishes no MCP tool or actions", async () => {
    const storeIds = definitions.map((definition) => definition.id).filter((id) => id.startsWith("store."));
    expect(storeIds.length).toBeGreaterThan(0);
    await withClient(async (_client, tools) => {
      expect(tools.find((tool) => tool.name === familyToolName("store"))).toBeUndefined();
      expect(tools.map((tool) => tool.name)).not.toContain("mstar_store");
    });
  });

  test("review and PR effects publish as actions on their existing tools, refusing a sibling's field", async () => {
    await withClient(async (client, tools) => {
      const reviewTool = tools.find((tool) => tool.name === "mstar_review");
      const prTool = tools.find((tool) => tool.name === "mstar_pr");
      expect(reviewTool).toBeDefined();
      expect(prTool).toBeDefined();
      expect(actionEnum(reviewTool!)).toEqual(expect.arrayContaining(["seats", "run", "prepare", "size", "seat-prompt", "budget", "tally", "report-path", "verify"]));
      expect(actionEnum(prTool!)).toEqual(expect.arrayContaining(["merge-gate", "review.post"]));
      // see packages/cli/src/mcp/fold.ts (familyToolName) — one tool per family:
      // an action never becomes a tool of its own.
      expect(tools.map((tool) => tool.name)).not.toContain("mstar_review_size");
      const refused = envelope(await call(client, "mstar_review", { action: "size", base: "main", head: "HEAD", findings: "findings.json" }));
      expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input" });
      expect(JSON.stringify(refused.details)).toContain("findings");
      const schema = envelope(await call(client, "mstar_schema", { command: "review.verify" }));
      expect(schema).toMatchObject({ status: "ok", command: "schema" });
    });
  });

  test("two actions on one tool reach two different command ids with their own required fields", async () => {
    await withClient(async (client) => {
      const detected = envelope(await call(client, "mstar_host", { action: "detect" }));
      expect(detected).toMatchObject({ command: "host.detect", status: "usage", code: "command.invalid-input" });
      expect(detected.details?.diagnostics).toContainEqual(expect.objectContaining({ path: "signals" }));

      const resolved = envelope(await call(client, "mstar_host", { action: "detect", signals: "question" }));
      expect(resolved).toMatchObject({ command: "host.detect", status: "ok", data: { host: "opencode" } });

      // Aggregated refusal: ONE response names every missing field of the
      // SELECTED action, not just the first, and never the other action's.
      const missing = envelope(await call(client, "mstar_host", { action: "skill-root" }));
      expect(missing).toMatchObject({ command: "host.skill-root", status: "usage", code: "command.invalid-input" });
      expect((missing.details?.diagnostics ?? []).map((entry) => (entry as { path?: string }).path)).toEqual(["host", "skill"]);

      const root = envelope(await call(client, "mstar_host", { action: "skill-root", host: "opencode", skill: "mstar-harness-core" }));
      expect(root).toMatchObject({ command: "host.skill-root", status: "ok" });
    });
  });

  test("an unknown or missing action refuses with the real action list and a recovery", async () => {
    await withClient(async (client) => {
      const tool = (await client.listTools()).tools.find((entry) => entry.name === "mstar_host");
      const actions = (tool?.inputSchema.properties as { action?: { enum?: readonly string[] } } | undefined)?.action?.enum ?? [];
      expect(actions).toEqual(["plugin", "detect", "skill-root"]);
      for (const args of [{ action: "detect-signals" }, {}]) {
        const refusal = envelope(await call(client, "mstar_host", args));
        expect(refusal).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
        expect(refusal.details?.actions).toEqual(actions);
        for (const action of actions) expect(refusal.message).toContain(action);
        expect(refusal.details?.recovery).toContain("mstar_schema");
        expect(refusal.details?.helpRoute).toBe("mstar schema --family host");
      }
    });
  });

  /**
   * A key NO action of the family accepts is invalid before an action is
   * chosen, so it belongs in the SAME refusal as the unknown/missing action:
   * reporting the action first and the key on the next attempt is the
   * one-field-per-attempt loop `packages/cli/AGENTS.md` forbids. A key at least
   * one member accepts is NOT reported — it is not invalid until an action that
   * does not declare it is selected — so `skill` stays out of the arm below.
   */
  test("an unknown or missing action also reports keys no member accepts", async () => {
    await withClient(async (client) => {
      const cases = [{ action: "detect-signals", bogus: 1 }, { bogus: 1, extra: 2 }];
      for (const args of cases) {
        const refusal = envelope(await call(client, "mstar_host", args));
        expect(refusal).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
        const paths = (refusal.details?.diagnostics ?? []).map((entry) => (entry as { path?: string }).path);
        // Containment, not order: the contract is one response carrying every
        // problem (`packages/cli/AGENTS.md`), not a diagnostic sequence.
        expect(paths).toContain("action");
        for (const key of Object.keys(args).filter((key) => key !== "action")) {
          expect(paths).toContain(key);
          expect(refusal.message).toContain(key);
        }
        expect(refusal.details?.actions).toEqual(["plugin", "detect", "skill-root"]);
        expect(refusal.details?.recovery).toContain("mstar_schema");
      }

      // The recovery's own next step must run: read the family's real fields
      // with the route the refusal names (the second step, a valid action on
      // the family tool itself, is the `accepted` case below).
      const shape = envelope(await call(client, "mstar_schema", { family: "host" }));
      expect(shape).toMatchObject({ status: "ok", data: { kind: "family", family: "host" } });

      // A key a real member accepts is only one action's business: the unknown
      // action is the whole refusal, and `skill` is never called invalid.
      const accepted = envelope(await call(client, "mstar_host", { action: "detect-signals", skill: "mstar-harness-core" }));
      expect(accepted.details?.fields).toBeUndefined();
      expect((accepted.details?.diagnostics ?? []).map((entry) => (entry as { path?: string }).path)).toEqual(["action"]);

      // The same sanitizer the selected-action refusal uses: a credential-shaped
      // key never travels with the refusal.
      const secret = ["sk", "live-fold-wild"].join("-");
      const redacted = envelope(await call(client, "mstar_host", { action: "detect-signals", [secret]: 1 }));
      expect(JSON.stringify(redacted)).not.toContain(secret);
      expect(JSON.stringify(redacted)).toContain("[REDACTED]");
    });
  });

  /**
   * A refusal is a response the caller may forward or a session may record, so
   * a caller-supplied selector value never travels with it — the same rule
   * the selector refusal states for a session id. Only its shape is
   * reported; the legal action list and the family name carry the recovery.
   */
  test("an unknown action never echoes the supplied value", async () => {
    await withClient(async (client) => {
      // Join-built canary: a real secret-shaped runtime value with no
      // secret-shaped literal in source for scanners to flag.
      const secret = ["sk", "live-fold-action"].join("-");
      const refusal = envelope(await call(client, "mstar_host", { action: secret }));
      expect(refusal).toMatchObject({ status: "usage", code: "command.invalid-input" });
      const diagnostics = (refusal.details?.diagnostics ?? []) as Array<{ path?: string; received?: string }>;
      expect(diagnostics).toContainEqual(expect.objectContaining({ path: "action", received: "supplied" }));
      expect(JSON.stringify(refusal)).not.toContain(secret);
      // Same rule for a plain unknown value: the message names the tool and the
      // legal actions, never the caller's string.
      const plain = envelope(await call(client, "mstar_host", { action: "detect-signals" }));
      expect(JSON.stringify(plain)).not.toContain("detect-signals");
    });
  });

  /**
   * Every `mstar_schema` example a published text hands the caller must be a
   * call the tool ACCEPTS: `mstar_schema` refuses a call with no selector, so an
   * action-less example sends the caller into a second refusal. The sources are
   * the family pointer in `tools/list` and both recovery texts.
   */
  test("every published mstar_schema example is a call the tool accepts", async () => {
    await withClient(async (client, tools) => {
      const family = tools.find((entry) => entry.name === "mstar_issue");
      if (family === undefined) throw new Error("unpublished family tool: mstar_issue");
      const texts = [
        family.description ?? "",
        String(envelope(await call(client, "mstar_issue", { action: "no-such-action" })).details?.recovery ?? ""),
        String(envelope(await call(client, "mstar_issue", { action: "add", bogus: 1 })).details?.recovery ?? ""),
      ];
      let driven = 0;
      for (const text of texts) {
        for (const example of schemaExamples(text)) {
          const accepted = envelope(await call(client, "mstar_schema", example));
          expect(accepted.status).toBe("ok");
          driven++;
        }
      }
      expect(driven).toBeGreaterThanOrEqual(3);
    });
  });

  /**
   * The `schema` action selects one of three alternative objects, so its ROOT
   * requires nothing while no call without a selector is accepted. A
   * `tools/list`-driven caller must learn the exactly-one rule from the compact
   * per-action line: "no required fields" would advertise `{"action":"schema"}`
   * and that call is refused. The JSON schema cannot say "exactly one" without
   * a per-selector branch, so the description carries the rule.
   */
  test("the schema selector is published as exactly one requirement", async () => {
    await withClient(async (client, tools) => {
      const tool = tools.find((entry) => entry.name === "mstar_schema");
      if (tool === undefined) throw new Error("unpublished family tool: mstar_schema");
      expect(tool.description).toContain("Input: exactly one of command, family, type");
      expect(tool.description).not.toContain("no required fields");
      const properties = (tool.inputSchema.properties ?? {}) as Record<string, unknown>;
      expect(properties.action).toBeUndefined();
      for (const selector of ["command", "family", "type"]) expect(properties[selector]).toBeDefined();
      // The selector-less call is still refused, and the refusal names them all.
      const refused = envelope(await call(client, "mstar_schema", {}));
      expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input" });
      for (const selector of ["command", "family", "type"]) expect(refused.message).toContain(selector);
      // Following the published requirement succeeds.
      const accepted = envelope(await call(client, "mstar_schema", { family: "host" }));
      expect(accepted).toMatchObject({ status: "ok", data: { kind: "family", family: "host" } });
    });
  });

  /**
   * A family publishes its session selector ONCE for the whole tool, so the
   * published schema says every action accepts it. Only the listed actions
   * declare it; on the others the action's Zod object strips the value and the
   * call silently runs under the connection identity. The transport refuses
   * before admission instead, names the accepting actions, and never echoes
   * the supplied identity.
   *
   * The published `x-mstar-selectors` index must state exactly what the refusal
   * enforces: a host-side injector reads it to decide whether it may fill the
   * selector for the SELECTED action, and an index that disagreed with the
   * transport would either drop the identity or inject one the call refuses.
   */
  test("a session selector the selected action does not read refuses before admission", async () => {
    const cases = [
      { tool: "mstar_iteration", id: "iteration.next", action: "next", accepting: ["run"] },
      { tool: "mstar_worktree", id: "worktree.verify", action: "verify", accepting: ["register"] },
    ] as const;
    await withClient(async (client, tools) => {
      const value = "selector-value-that-must-not-be-echoed";
      for (const entry of cases) {
        const published = tools.find((tool) => tool.name === entry.tool);
        expect((published?.inputSchema.properties ?? {}).sessionId).toMatchObject({ type: "string" });
        expect(published?.inputSchema["x-mstar-selectors"]).toEqual([{ key: "sessionId", actions: [...entry.accepting] }]);
        const refusal = envelope(await call(client, entry.tool, { action: entry.action, sessionId: value }));
        expect(refusal).toMatchObject({ command: entry.id, status: "usage", code: "command.invalid-input", exitCode: 2 });
        expect(refusal.details?.selectors).toEqual([{ key: "sessionId", acceptingActions: [...entry.accepting] }]);
        for (const accepting of entry.accepting) expect(refusal.message).toContain(accepting);
        expect(refusal.details?.recovery).toContain("drop");
        expect(JSON.stringify(refusal)).not.toContain(value);
      }
      // The same actions WITHOUT a selector are not refused for one: this is
      // the shape a host sends after the action-scoped check, and the sibling
      // action completes end to end.
      for (const entry of cases) {
        const clean = envelope(await call(client, entry.tool, { action: entry.action }));
        expect(clean.details?.selectors).toBeUndefined();
      }
      const sibling = envelope(await call(client, "mstar_schema", { family: "plan" }));
      expect(sibling).toMatchObject({ command: "schema", status: "ok" });
    });
  });

  /**
   * The milestone family carries no identity selector at all: `milestone.assign`
   * is authorized by the seat named on the request, so no action declares
   * `sessionId`. The fold therefore publishes neither the property nor the
   * per-action index, and a selector-less `assign` reaches the command itself —
   * whatever the store then answers is the action's own business, never the
   * selector guard's.
   */
  test("the milestone family publishes no session selector and admits a selector-less assign", async () => {
    await withClient(async (client, tools) => {
      const published = tools.find((tool) => tool.name === "mstar_milestone");
      if (published === undefined) throw new Error("unpublished family tool: mstar_milestone");
      expect((published.inputSchema.properties ?? {}).sessionId).toBeUndefined();
      expect(published.inputSchema["x-mstar-selectors"]).toBeUndefined();

      const admitted = envelope(await call(client, "mstar_milestone", {
        action: "assign",
        issue: "I-SELECTOR-FREE",
        id: "m-selector-free",
        reason: "selector-free admission",
        expectIssue: 0,
        expectStore: 0,
        operation: "op-selector-free-assign",
        actor: "pm",
      }));
      // The action's own definition answered — not the transport's selector guard.
      expect(admitted.command).toBe("milestone.assign");
      expect(admitted.details?.selectors).toBeUndefined();
      expect(admitted.message).not.toContain("does not declare");
      expect(admitted.details?.recovery ?? "").not.toContain("drop");
    });
  });

  /**
   * One call, one refusal: a selector the selected action does not declare, a
   * key it does not accept and its own missing required field all come back
   * together. Refusing the selector on its own would cost a second round-trip
   * for input the transport already holds.
   */
  test("a refused selector, a rejected field and a missing field share one refusal", async () => {
    await withClient(async (client) => {
      const value = "selector-value-that-must-not-be-echoed";
      const refused = envelope(await call(client, "mstar_workflow", { action: "status", sessionId: value, bogus: 1, harness: "/nonexistent/.mstar" }));
      expect(refused).toMatchObject({ command: "workflow.status", status: "usage", code: "command.invalid-input", exitCode: 2 });
      const paths = (refused.details?.diagnostics ?? []).map((entry) => (entry as { path?: string }).path);
      // The refused selector, the rejected key, then the action's own admission
      // problem — the refused selector is never re-offered to admission.
      expect(paths).toEqual(["sessionId", "bogus", "workflow"]);
      expect(refused.details?.selectors).toEqual([{ key: "sessionId", acceptingActions: ["resume", "close", "cleanup", "evidence", "config", "delivery-snapshot", "note"] }]);
      expect(refused.details?.fields).toEqual(["bogus"]);
      for (const text of [refused.message, String(refused.details?.recovery)]) {
        expect(text).toContain("bogus");
        expect(text).toContain("resume");
      }
      expect(JSON.stringify(refused)).not.toContain(value);
    });
  });

  test("an action that does declare the selector still runs, and a uniform family never refuses it", async () => {
    await withClient(async (client) => {
      // The one status action that declares `sessionId`: the call reaches its
      // own definition instead of the selector refusal above.
      const accepted = envelope(await call(client, "mstar_workflow", { action: "close", sessionId: "accepted-session", harness: "/nonexistent/.mstar" }));
      expect(accepted.command).toBe("workflow.close");
      expect(accepted.message).not.toContain("does not declare");

      const uniform = envelope(await call(client, "mstar_harness", { action: "init", sessionId: "uniform-session" }));
      expect(uniform.command).toBe("harness.init");
      expect(uniform.message).not.toContain("does not declare");
    });
  });

  /**
   * A family publishes the UNION of its members' fields, while admission
   * validates only the SELECTED action's own schema — strip mode, no diagnostic.
   * A stripped FILTER is the worst case: an unfiltered page returned to a caller
   * that asked for a filter reads as a filtered page, a wrong result rather than
   * lost input. The transport therefore refuses a top-level key the selected
   * action does not accept, and names the fields it does accept.
   */
  test("a field the selected action does not accept refuses before admission", async () => {
    await withClient(async (client) => {
      // A sibling action's field: `skill` belongs to `host.skill-root`.
      const sibling = envelope(await call(client, "mstar_host", { action: "detect", skill: "mstar-harness-core" }));
      expect(sibling).toMatchObject({ command: "host.detect", status: "usage", code: "command.invalid-input", exitCode: 2 });
      // The refusal aggregates this key with the action's own missing field.
      expect(sibling.message).toContain("skill");
      expect(sibling.message).toContain("signals");
      expect(sibling.details?.fields).toEqual(["skill"]);
      expect(sibling.details?.acceptedFields).toEqual(["signals"]);
      // The discovery fact the family schema cannot publish: who does take it.
      expect(sibling.details?.acceptingActions).toEqual(["skill-root"]);
      expect(sibling.details?.recovery).toContain("mstar_schema");
      expect(sibling.details?.helpRoute).toBe("mstar schema --family host");

      // A key NO action declares takes the same arm, with nobody to name.
      const unknown = envelope(await call(client, "mstar_host", { action: "detect", signals: "question", bogus: 1 }));
      expect(unknown).toMatchObject({ command: "host.detect", status: "usage" });
      expect(unknown.details?.fields).toEqual(["bogus"]);
      expect(unknown.details?.acceptingActions).toBeUndefined();
      expect(unknown.details?.recovery).toContain("drop");
      expect(unknown.details?.recovery).toContain('"host.detect"');

      // The field list is CAPPED; `mstar_schema` is the full answer past it.
      const capped = envelope(await call(client, "mstar_plan", { action: "run", bogus: 1 }));
      expect(capped.details?.fields).toEqual(["bogus"]);
      const cappedDiagnostic = (capped.details?.diagnostics ?? [])
        .find((entry) => (entry as { path?: string }).path === "bogus") as { expected?: string } | undefined;
      expect(cappedDiagnostic?.expected).toContain(", ...");
      expect((capped.details?.acceptedFields ?? []).length).toBeGreaterThan(12);
    });
  });

  /**
   * Report-all is the CLI contract (`packages/cli/AGENTS.md`): every rejected
   * key AND the selected action's own missing/invalid fields come back in ONE
   * response, so a typo plus a missing field costs one retry, not one per field.
   */
  test("every rejected field and the action's own admission problems share one refusal", async () => {
    await withClient(async (client) => {
      const refused = envelope(await call(client, "mstar_host", { action: "detect", bogus: 1, extra: 2 }));
      expect(refused).toMatchObject({ command: "host.detect", status: "usage", code: "command.invalid-input", exitCode: 2 });
      const paths = (refused.details?.diagnostics ?? []).map((entry) => (entry as { path?: string }).path);
      expect(paths).toEqual(["bogus", "extra", "signals"]);
      expect(refused.details?.fields).toEqual(["bogus", "extra"]);
      expect(refused.message).toContain("bogus");
      expect(refused.message).toContain("extra");
      expect(refused.message).toContain("signals");

      // A rejected key is caller-controlled text: a credential-shaped one never
      // travels with the refusal, and the sanitizer strips it from the path too.
      const secret = ["sk", "live-fold-field"].join("-");
      const redacted = envelope(await call(client, "mstar_host", { action: "detect", [secret]: 1 }));
      expect(redacted).toMatchObject({ status: "usage", code: "command.invalid-input" });
      expect(JSON.stringify(redacted)).not.toContain(secret);
      expect(JSON.stringify(redacted)).toContain("[REDACTED]");
    });
  });

  /**
   * The other half of the same rule: a key the action DOES accept is admission's
   * business. `payload` nested contents are never inspected by the field index,
   * so a malformed payload must surface admission's own diagnostics for the
   * payload's fields — never a top-level `payload` refusal invented here.
   */
  test("issue sibling fields refuse on MCP before admission and write nothing", async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-mcp-issue-reject-"));
    const harness = join(root, ".mstar");
    const cases: ReadonlyArray<{ action: string; input: Record<string, unknown>; field: string; accepted: readonly string[] }> = [
      { action: "show", input: { id: "I-000001", query: "x", harness }, field: "query", accepted: ["harness", "id"] },
      { action: "list", input: { discard: true, harness }, field: "discard", accepted: ["disposition", "harness", "kind", "limit", "offset", "query", "severity"] },
      { action: "add", input: { actor: "pm", payload: {}, offset: 1, harness }, field: "offset", accepted: ["actor", "file", "harness", "operationId", "payload"] },
    ];
    try {
      await withClient(async (client) => {
        for (const entry of cases) {
          const refused = envelope(await call(client, "mstar_issue", { action: entry.action, ...entry.input }));
          expect({ action: entry.action, status: refused.status, code: refused.code }).toEqual({
            action: entry.action, status: "usage", code: "command.invalid-input",
          });
          expect({ action: entry.action, fields: refused.details?.fields }).toEqual({ action: entry.action, fields: [entry.field] });
          expect({ action: entry.action, accepted: [...(refused.details?.acceptedFields as string[] ?? [])].sort() }).toEqual({
            action: entry.action, accepted: [...entry.accepted].sort(),
          });
          expect(String(refused.message)).toContain(entry.field);
          expect(existsSync(harness)).toBe(false);
        }
      }, definitions, { pinned: false, callerIdentity: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an accepted payload key stays admission's business, not the field index's", async () => {
    await withClient(async (client) => {
      const refused = envelope(await call(client, "mstar_issue", { action: "add", payload: {} }));
      expect(refused).toMatchObject({ command: "issue.add", status: "usage", code: "command.invalid-input" });
      const paths = (refused.details?.diagnostics ?? []).map((entry) => (entry as { path?: string }).path);
      expect(paths).not.toContain("payload");
      expect(paths.length).toBeGreaterThan(0);
    });
  });

  test("the folded plan done line keeps file optional", async () => {
    await withClient(async (_client, tools) => {
      const plan = tools.find((tool) => tool.name === "mstar_plan");
      expect(plan?.description).toContain("- done: plan, harness");
      expect(plan?.description).not.toContain("- complete:");
    });
  });

  /**
   * A re-take is a recorded product decision, not a mechanical re-measure;
   * the same instruction rides the assertion message so it is what a failing
   * run prints.
   */
  test("the published surface stays within its budget", async () => {
    await withClient(async (_client, tools) => {
      const surface = tools.reduce((total, tool) =>
        total + JSON.stringify(tool.inputSchema).length + (tool.description ?? "").length, 0);
      expect(surface, "surface over the published ceiling: measure it in this checkout, decide whether the growth is intended, and re-take the ceiling with the reason recorded rather than raising it to go green")
        .toBeLessThanOrEqual(PUBLISHED_SURFACE_CEILING_CHARS);
    });
  });
});
