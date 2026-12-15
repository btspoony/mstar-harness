import { refusalEnvelope } from "../envelope.js";
import { ISSUE_PAYLOAD_SCHEMAS, payloadForms } from "@mstar-harness/engine/kernel";
import type { IssuePayloadName, IssuePayloadSpec, PayloadFieldSchema } from "@mstar-harness/engine/kernel";
import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import { isCliOnlyCommand } from "../cli-only.js";
import { isMaintenanceTool } from "../tool-profiles.js";
import { withNavigation, type NavigationScope } from "./navigation.js";
import type { CommandDefinition, CommandEffect, CommandEnvelope, CommandRequirement, InvocationContext } from "../types.js";

export type PayloadSchemaField = { name: string } & PayloadFieldSchema;
export type PayloadSchemaQuery = {
  type: string;
  fields: PayloadSchemaField[];
  oneOf?: PayloadSchemaField[][];
};

function schemaFields(form: Record<string, PayloadFieldSchema>): PayloadSchemaField[] {
  return Object.entries(form).map(([name, field]) => ({ name, ...field }));
}

export function getPayloadSchema(typeName: string): PayloadSchemaQuery {
  if (!Object.hasOwn(ISSUE_PAYLOAD_SCHEMAS, typeName)) {
    throw new RangeError(`Unknown payload type: ${typeName}`);
  }
  const forms = payloadForms(ISSUE_PAYLOAD_SCHEMAS[typeName as IssuePayloadName] as IssuePayloadSpec);
  return {
    type: typeName,
    fields: forms.length === 1 ? schemaFields(forms[0]!) : [],
    ...(forms.length === 1 ? {} : { oneOf: forms.map(schemaFields) }),
  };
}

export type CommandSchemaDescriptor = {
  id: string;
  description: string;
  effects: readonly CommandEffect[];
  cli: CommandDefinition["cli"];
  requirements: readonly CommandRequirement[];
  required: readonly string[];
  defaults: Readonly<Record<string, unknown>>;
  input: unknown;
  payloadSchemas: Readonly<Record<string, unknown>>;
  payloadFields: Readonly<Record<string, readonly ({ name: string } & PayloadFieldSchema)[]>>;
};

/**
 * Refusal for a schema discovery query. The message names the grouped valid
 * selectors so the caller can re-query without dumping nested schemas.
 */
export class CommandSchemaSelectionError extends RangeError {
  readonly selectorKeys: readonly string[];

  constructor(message: string, selectorKeys: readonly string[]) {
    super(message);
    this.name = "CommandSchemaSelectionError";
    this.selectorKeys = selectorKeys;
  }
}
export function failure(id: string, error: CommandSchemaSelectionError, scope: NavigationScope): CommandEnvelope<never> {
  return withNavigation(refusalEnvelope({
    command: id,
    status: "usage",
    code: "command.invalid-input",
    exitCode: 2,
    message: error.message,
    details: { selectors: error.selectorKeys },
  }), {
    terminal: { reason: "usage-correction", detail: "correct the schema selector to exactly one of command, family, or type" },
  }, scope);
}

function schemaScope(context: InvocationContext): NavigationScope {
  return {
    cwd: context.cwd,
    sessionId: context.sessionId,
    sessionIdSource: context.sessionIdSource,
  };
}

export type CommandSchemaSelector = Readonly<{
  command?: string;
  family?: string;
  type?: string;
}>;

/**
 * `transport: "cli"` means the command is NOT published on the MCP connection
 * (store-level operations, which move the whole store). Discovery must say so:
 * an agent that lists the family and then calls the missing tool has no
 * recovery.
 */
export type CommandFamilyMember = Readonly<{
  id: string;
  description: string;
  transport?: "cli";
  /** see packages/commands/src/tool-profiles.ts (MAINTENANCE_TOOL_PROFILE) — published only on the maintenance profile (`mstar mcp --profile full`). */
  profile?: "full";
}>;

export type CommandSchemaSelection =
  | Readonly<{ kind: "command"; descriptor: CommandSchemaDescriptor; transport?: "cli"; profile?: "full" }>
  | Readonly<{ kind: "family"; family: string; members: readonly CommandFamilyMember[] }>
  | Readonly<{ kind: "payload"; schema: PayloadSchemaQuery }>;

/**
 * One field table per command. Requirements carry route-verified sources:
 * explicit consumer metadata is published verbatim, the CLI adapter's argv
 * collection yields a `caller` hint on the `cli` route for every argument and
 * default-less option, and the session selector is `caller` on both routes:
 * CLI accepts the flag/environment fallback, while MCP reads per-call input
 * when the selected route requires identity; legacy routes can omit it, and
 * schema — its `required` array stays the separate enforcement fact. Explicit
 * entries override derived ones per name; anything unannotated stays unknown,
 * never all-optional.
 */
/**
 * `revision` is an integer CAS from the command's read surface, not an execution token.
 */
const EXPECT_TOKEN_KINDS: Readonly<Record<string, CommandRequirement["tokenKind"]>> = {
  "workflow.evidence": "workflow",
  "workflow.compass-ref": "workflow",
  "issue.reopen": "revision",
  "plan.prepare": "plan",
};

function commandRequirements(definition: CommandDefinition): readonly CommandRequirement[] {
  // A command that tolerates `--expect` without a token kind it must present
  // (the issue reads) publishes none: `tokenKind: "none"` would advertise a
  // token requirement the command never checks.
  // see packages/engine/src/kernel/gate-registry.ts (a read is ceremony-free)
  const tokenKind = definition.cli.options.some((option) => option.key === "expect")
    ? EXPECT_TOKEN_KINDS[definition.id]
      ?? (definition.id.startsWith("plan.") ? "plan" : definition.id.startsWith("workflow.") ? "workflow" : undefined)
    : undefined;
  const explicit = definition.requirements ?? [];
  const overridden = new Set(explicit.map((entry) => `${entry.route}:${entry.name}`));
  const hinted = [...definition.cli.arguments, ...definition.cli.options.filter((option) => option.defaultValue === undefined && option.context === undefined)]
    .filter((entry) => !overridden.has(`cli:${entry.key}`))
    .map((entry) => ({
      name: entry.key,
      ownership: "caller" as const,
      route: "cli" as const,
      ...(entry.key === "expect" && tokenKind !== undefined ? { tokenKind } : {}),
    }));
  const requirements: CommandRequirement[] = [
    ...explicit,
    ...hinted,
  ];
  // Route-verified session facts from the adapters: CLI collects the session
  // selector from argv (with its environment fallback); an MCP connection
  // publishes the selector only when the launcher trusted caller identity
  // (`mstar mcp --trust-caller-session-id`, off by default), and otherwise the
  // caller uses the dsh native tool or the CLI.
  const sessionOption = definition.cli.options.find((option) => option.context === "sessionId");
  if (sessionOption !== undefined) {
    if (!overridden.has(`cli:${sessionOption.key}`)) {
      requirements.push({ name: sessionOption.key, ownership: "caller", route: "cli" });
    }
    if (!overridden.has(`mcp:${sessionOption.key}`)) {
      requirements.push({ name: sessionOption.key, ownership: "caller", route: "mcp", help: "MCP: published on a connection launched with --trust-caller-session-id \u2014 the shipped dsh and omp launcher rows pass it; there it is a bearer identity selecting the caller's own coordinator binding. A connection that did not opt in carries no caller identity: use the dsh native tool that covers the operation or run the CLI command (on dsh the CLI reads DSH_SESSION_ID)" });
    }
  }
  return requirements;
}

function commandSchemaDescriptor(definition: CommandDefinition): CommandSchemaDescriptor {
  const jsonSchema = definition.input.toJSONSchema() as Record<string, unknown>;
  const requiredFields = [
    ...(Array.isArray(jsonSchema.required) ? jsonSchema.required.filter((field): field is string => typeof field === "string") : []),
    ...definition.cli.arguments.filter((entry) => entry.required).map((entry) => entry.key),
    ...definition.cli.options.filter((entry) => entry.required).map((entry) => entry.key),
    ...(definition.requirements ?? []).filter((entry) => entry.required && entry.condition === undefined).map((entry) => entry.name),
  ];
  const required = [...new Set(requiredFields)];
  const requirements = commandRequirements(definition);
  const input = {
    ...jsonSchema,
    required,
    ...(definition.inputDependencies === undefined ? {} : {
      dependentRequired: Object.fromEntries(definition.inputDependencies.members.map((member) => [
        member,
        definition.inputDependencies!.members.filter((peer) => peer !== member),
      ])),
    }),
    "x-mstar-requirements": requirements,
  };
  const properties = jsonSchema.properties !== null && typeof jsonSchema.properties === "object"
    ? Object.entries(jsonSchema.properties)
    : [];
  const schemaDefaults = properties.flatMap(([key, property]) =>
    property !== null && typeof property === "object" && Object.hasOwn(property, "default")
      ? [[key, Reflect.get(property, "default")]]
      : [],
  );
  const defaults = Object.fromEntries([
    ...schemaDefaults,
    ...definition.cli.options.flatMap((option) => option.defaultValue === undefined ? [] : [[option.key, option.defaultValue]]),
  ]);
  return {
    id: definition.id,
    description: definition.description,
    effects: definition.effects,
    cli: definition.cli,
    requirements,
    required,
    defaults,
    input,
    payloadSchemas: Object.fromEntries(
      Object.entries(definition.payloads ?? {}).map(([name, descriptor]) => [
        name,
        descriptor.jsonSchema ?? descriptor.schema.toJSONSchema(),
      ]),
    ),
    payloadFields: Object.fromEntries(
      Object.entries(definition.payloads ?? {}).flatMap(([name, descriptor]) => {
        if (descriptor.registryName === undefined) return [];
        const forms = payloadForms(ISSUE_PAYLOAD_SCHEMAS[descriptor.registryName as IssuePayloadName] as IssuePayloadSpec);
        return [[name, forms.length === 1 ? schemaFields(forms[0]!) : []]];
      }),
    ),
  };
}

export function getCommandSchemas(definitions: readonly CommandDefinition[]): readonly CommandSchemaDescriptor[] {
  return definitions.map(commandSchemaDescriptor);
}

const SELECTOR_KEYS = ["command", "family", "type"] as const;
const SELECTOR_USAGE = "supply exactly one of: command (canonical command id), family (family name), type (issue payload type)";

/**
 * Bounded schema discovery over the canonical definitions. Family queries stay
 * compact (ids and descriptions only); only an exact command id expands the
 * nested input and payload schemas. Unknown selectors are refused with the
 * grouped valid selector names.
 */
export function selectCommandSchema(
  selector: CommandSchemaSelector,
  definitions: readonly CommandDefinition[],
): CommandSchemaSelection {
  const given = SELECTOR_KEYS.filter((key) => selector[key] !== undefined);
  if (given.length !== 1) {
    throw new CommandSchemaSelectionError(
      given.length === 0 ? `no schema selector supplied; ${SELECTOR_USAGE}` : `colliding schema selectors: ${given.join(", ")}; ${SELECTOR_USAGE}`,
      given,
    );
  }
  if (selector.command !== undefined) {
    const definition = definitions.find((entry) => entry.id === selector.command);
    if (definition === undefined) {
      throw new CommandSchemaSelectionError(
        `unknown command id ${JSON.stringify(selector.command)}; available families: ${[...new Set(definitions.map((entry) => entry.cli.path[0]!))].join(", ")}; query a family for its command ids`,
        ["command"],
      );
    }
    // The leaf query is the shortest discovery path and the one the refusal
    // recovery recommends, so it must carry the same transport fact the family
    // query does: without it the descriptor looks callable on a connection that
    // does not publish the tool.
    return {
      kind: "command",
      descriptor: commandSchemaDescriptor(definition),
      ...(isCliOnlyCommand(definition.id)
        ? { transport: "cli" as const }
        : isMaintenanceTool(definition.id) ? { profile: "full" as const } : {}),
    };
  }
  if (selector.family !== undefined) {
    const members = definitions
      .filter((entry) => entry.cli.path[0] === selector.family)
      .map((entry) => ({
        id: entry.id,
        description: entry.description,
        ...(isCliOnlyCommand(entry.id)
          ? { transport: "cli" as const }
          : isMaintenanceTool(entry.id) ? { profile: "full" as const } : {}),
      }));
    if (members.length === 0) {
      throw new CommandSchemaSelectionError(
        `unknown family ${JSON.stringify(selector.family)}; available families: ${[...new Set(definitions.map((entry) => entry.cli.path[0]!))].join(", ")}`,
        ["family"],
      );
    }
    return { kind: "family", family: selector.family, members };
  }
  const typeName = selector.type!;
  try {
    return { kind: "payload", schema: getPayloadSchema(typeName) };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new CommandSchemaSelectionError(
      `unknown payload type ${JSON.stringify(typeName)}; available payload types: ${Object.keys(ISSUE_PAYLOAD_SCHEMAS).join(", ")}`,
      ["type"],
    );
  }
}

type SchemaCommandInput = { type?: string; command?: string; family?: string };

/**
 * The schema command must read the SAME canonical catalogue discovery uses.
 * The catalogue is injected (a live array reference) instead of imported back
 * from `definitions.ts`, which would close a value cycle between the registry
 * and this family.
 */
export function getSchemaCommandDefinitions(
  definitions: readonly CommandDefinition[],
): readonly CommandDefinition<SchemaCommandInput, unknown>[] {
  const id = "schema";
  // One branch per selector, each strict: the published JSON schema is an
  // anyOf with additionalProperties:false, so exactly-one is expressed in the
  // discoverable contract itself — `{}` or two selectors match no branch and
  // are refused at the input boundary with the same grouped guidance the
  // selection error carries.
  const input = z.union(
    [
      z.strictObject({ command: z.string().min(1) }),
      z.strictObject({ family: z.string().min(1) }),
      z.strictObject({ type: z.string().min(1) }),
    ],
    { error: () => SELECTOR_USAGE },
  );
  const definition: CommandDefinition<SchemaCommandInput, unknown> = {
    id,
    cli: {
      path: ["schema"],
      aliases: [],
      arguments: [{ key: "type", required: false, variadic: false }],
      options: [
        { key: "command", flags: "--command <id>", required: false },
        { key: "family", flags: "--family <name>", required: false },
      ],
    },
    input,
    output: commandEnvelopeSchema,
    effects: ["read"],
    description: "Print bounded command contracts: one leaf command schema, a compact family list, or one issue payload schema.",
    requirements: [
      { name: "type", ownership: "caller", route: "cli", help: "positional issue payload type" },
      { name: "command", ownership: "caller", route: "cli", help: "--command <id> leaf contract" },
      { name: "family", ownership: "caller", route: "cli", help: "--family <name> compact family list" },
      { name: "type", ownership: "caller", route: "mcp", help: "issue payload type field" },
      { name: "command", ownership: "caller", route: "mcp", help: "canonical command id field" },
      { name: "family", ownership: "caller", route: "mcp", help: "family name field" },
    ],
    async execute(input, context) {
      const scope = schemaScope(context);
      try {
        const selection = selectCommandSchema(input, definitions);
        const data = selection.kind === "payload" ? selection.schema : selection;
        return withNavigation(
          { version: 1, command: id, status: "ok", code: "schema.ok", exitCode: 0, data },
          { terminal: { reason: "caller-decides", detail: "schema discovery is diagnostic; choose the next command from the contract you read" } },
          scope,
        );
      } catch (error) {
        if (!(error instanceof CommandSchemaSelectionError)) throw error;
        return failure(id, error, scope);
      }
    },
  };
  return [definition];
}
