import { constants } from "node:os";
import { Command, CommanderError } from "commander";
import { refusalEnvelope, safeReceivedValue, admitCommandInput, isCoordinatorSeatCommandId, owningSkillFor, payloadComposedSchema, commandFamiliesFor, commandFamilyLoaders, loadAllCommandDefinitions, type RefusalDiagnostic } from "@mstar-harness/commands/lazy";
import {
  getCommandSchemas,
  spawnProcess,
  startDashboard,
  startView,
  type CommandDefinition,
  type CommandSchemaDescriptor,
  type CommandEnvelope,
  type CommandEffect,
  type CommandEffects,
  type InvocationContext,
} from "@mstar-harness/commands/lazy";
import { assertSafeSessionId, validateExecutionIdentity, type ExecutionIdentity } from "@mstar-harness/engine/kernel";
import { unionBranchSchemas } from "./schema-branches.js";
import { openBrowserBounded } from "./browser-opener.js";
import { detectInstalledPluginVersion } from "./plugin-version-alignment";
import { cliStatusForEnvelope, emitRexStatus } from "./rex-status";
import type { Scope, Target } from "./types";

// see packages/commands/src/lazy.ts (commandFamilyLoaders) — the workflow domain
// loads on the first canonical session reference. A load failure is a real error
// and must reach the caller; it is never read as a malformed reference.
let workflowDecoderLoad: Promise<typeof import("@mstar-harness/engine/workflow")> | undefined;
function loadWorkflowDecoder(): Promise<typeof import("@mstar-harness/engine/workflow")> {
  workflowDecoderLoad ??= import("@mstar-harness/engine/workflow");
  return workflowDecoderLoad;
}

export function usageEnvelope(command: string, message: string, details?: Record<string, unknown>, recovery?: string): CommandEnvelope {
  const diagnostics = Array.isArray(details?.diagnostics) ? details.diagnostics as Array<Record<string, unknown> & { path?: string; code: string; message: string; helpRoute?: string }> : [];
  const rootCommand = command === "mstar";
  const route = diagnostics.find((entry) => entry.helpRoute !== undefined)?.helpRoute ??
    (rootCommand ? "mstar --help" : `mstar ${command.replaceAll(".", " ")} --help`);
  const diagnostic = diagnostics.find((entry) => entry.usage !== undefined);
  const recoveryUsage = typeof diagnostic?.usage === "string" ? ` Correct usage: ${diagnostic.usage}.` : "";
  const rejected = diagnostics.find((entry) => entry.path !== undefined && entry.expected !== undefined && entry.received !== undefined);
  return refusalEnvelope({
    command, status: "usage", code: "command.invalid-input", exitCode: 2, message,
    helpRoute: route, recovery: recovery ?? `Review ${route} and correct the reported input.${recoveryUsage}`, diagnostics,
    ...(rejected === undefined ? {} : { rejected: { path: String(rejected.path), expected: String(rejected.expected), received: String(rejected.received) } }),
    ...(details === undefined ? {} : { details }),
  });
}

export function writeEnvelope(envelope: CommandEnvelope, _signal?: NodeJS.Signals): void {
  console.log(JSON.stringify(envelope));
  process.exitCode = envelope.exitCode;
}

function emitCliEnvelopeStatus(commandId: string, envelope: CommandEnvelope, effects: readonly CommandEffect[]): void {
  const update = cliStatusForEnvelope(commandId, envelope, effects);
  if (update !== undefined) emitRexStatus(update);
}

function writeCliEnvelope(
  commandId: string,
  envelope: CommandEnvelope,
  effects: readonly CommandEffect[],
  signal?: NodeJS.Signals,
): void {
  writeEnvelope(envelope, signal);
  emitCliEnvelopeStatus(commandId, envelope, effects);
}

/**
 * The definitions one invocation registers: only the families that claim its
 * top-level token, so a read of one family does not initialize every other
 * family's engine domains. Discovery (`--help`, `schema`, no token) and a token
 * no family claims load the canonical catalogue, keeping help text and the
 * unknown-command refusal as they were; `init` and `mcp` are registered here,
 * not by a family, and need no catalogue.
 */
export async function cliDefinitionsFor(argv: readonly string[]): Promise<readonly CommandDefinition[]> {
  const token = invokedCommandToken(argv);
  if (token === "init" || token === "mcp") return [];
  const families = token === undefined || token === "schema" ? [] : commandFamiliesFor(token);
  if (token === undefined || token === "schema" || families.length === 0) return loadAllCommandDefinitions();
  return (await Promise.all(families.map((family) => commandFamilyLoaders[family]()))).flat();
}

function invokedCommandToken(argv: readonly string[]): string | undefined {
  const tokens = argv.slice(2).filter((token) => token !== "--");
  const firstFlag = tokens.findIndex((token) => token.startsWith("-"));
  return (firstFlag < 0 ? tokens : tokens.slice(0, firstFlag))[0];
}

function commandIdFromArgv(argv: readonly string[], definitions: readonly CommandDefinition[]): string {
  const tokens = argv.slice(2).filter((token) => token !== "--");
  const commandTokens = tokens.slice(0, tokens.findIndex((token) => token.startsWith("-")) < 0
    ? tokens.length
    : tokens.findIndex((token) => token.startsWith("-")));
  const definition = definitions
    .filter((candidate) => candidate.cli.path.every((part, index) => commandTokens[index] === part))
    .sort((left, right) => right.cli.path.length - left.cli.path.length)[0];
  if (definition !== undefined) return definition.cli.path.join(".");
  return commandTokens.length === 0 ? "mstar" : commandTokens.join(".");
}

export function mapParserError(error: unknown, argv: readonly string[], definitions: readonly CommandDefinition[]): CommandEnvelope | null {
  if (!(error instanceof CommanderError) || error.exitCode === 0) return null;
  const command = commandIdFromArgv(argv, definitions);
  // why: a parse refusal carries the same `defaults` an executed refusal does,
  // so a caller reading only this envelope still sees the safe default.
  // see packages/commands/src/families/schema.ts `commandSchemaDescriptor`
  const definition = definitions.find((entry) => entry.id === command);
  const defaults = definition === undefined ? undefined : getCommandSchemas([definition])[0]!.defaults;
  const defaultsDetails = defaults === undefined || Object.keys(defaults).length === 0 ? {} : { defaults };
  const diagnostic = parserDiagnostic(error, argv, definitions);
  if (error.code === "commander.unknownOption" && definition !== undefined) {
    // see packages/commands/src/admission.ts (admitCommandInput) — a foreign
    // flag is one input fact, not a separate syntax verdict: decode the known
    // CLI inputs exactly as the normal adapter does (list options become
    // arrays) and answer with its missing/conditional diagnostics plus every
    // determinable parser fact in one envelope. A declared sibling option's
    // arity keeps its operand out of the selected action's positionals.
    const takesValue = (flag: string): boolean | undefined => {
      for (const entry of definitions) {
        for (const option of entry.cli.options) {
          const names = option.flags.split(/[ ,|]+/).filter((part) => part.startsWith("-"));
          if (names.includes(flag)) return option.flags.includes("<") || option.flags.includes("[");
        }
      }
      return undefined;
    };
    const scan = scanArgv(argv, definition, takesValue);
    const decoded = decodeCliOptions(definition, scan.input);
    const payload = decodePayloadInputs(definition, decoded);
    const admission = admitCommandInput(definition, payload.input, getCommandSchemas([definition])[0]!);
    // see packages/cli/src/command-adapter.ts (mapParserError) - a lone foreign flag with otherwise admitted input keeps commander's own wording; every additional foreign flag is part of one aggregated answer.
    if (scan.foreign.length <= 1 && admission.success && payload.diagnostics.length === 0) {
      return usageEnvelope(command, error.message, {
        diagnostics: [diagnostic],
        ...defaultsDetails,
      });
    }
    const details = admission.success ? {} : admission.envelope.details ?? {};
    const admittedDiagnostics = details.diagnostics;
    // see packages/commands/src/admission.ts (admitCommandInput) - each foreign flag is named from its own argv token and position; a short flag keeps its spelling.
    const foreignDiagnostics = scan.foreign.length === 0 ? [diagnostic] : scan.foreign.map((entry) => ({
      ...diagnostic,
      path: entry.token.startsWith("--") ? entry.name : entry.token,
      expected: "recognized option",
      received: entry.token,
      message: `unknown option '${entry.token}'`,
      token: entry.token,
      argvIndex: entry.index,
    }));
    return usageEnvelope(command, "Invalid command input", {
      diagnostics: Array.isArray(admittedDiagnostics)
        ? [...foreignDiagnostics, ...payload.diagnostics, ...admittedDiagnostics]
        : [...foreignDiagnostics, ...payload.diagnostics],
      ...defaultsDetails,
      ...(details.required === undefined ? {} : { required: details.required }),
      ...(details.requirements === undefined ? {} : { requirements: details.requirements }),
      ...(details.conditionalRequirements === undefined ? {} : { conditionalRequirements: details.conditionalRequirements }),
    });
  }
  return usageEnvelope(command, error.message, {
    diagnostics: [diagnostic],
    ...defaultsDetails,
  });
}

/**
 * Resolve fields from canonical option keys. Argv positions are reported only
 * for tokens not consumed as known option values, including repeated forms.
 * see packages/cli/test/command-adapter.test.ts
 */
function parserDiagnostic(error: CommanderError, argv: readonly string[], definitions: readonly CommandDefinition[]): Record<string, unknown> {
  const command = commandIdFromArgv(argv, definitions);
  const definition = definitions.find((entry) => entry.id === command);
  const field = parserField(error, definition);
  const helpRoute = cliHelpRoute(argv, definitions);
  const usage = error.code === "commander.excessArguments" && definition !== undefined
    ? renderCliUsage(definition)
    : undefined;
  const option = field === undefined || definition === undefined
    ? undefined
    : definition.cli.options.find((candidate) => candidate.key === field);
  const missingValue = error.code === "commander.optionMissingArgument" || error.code === "commander.missingMandatoryOptionValue";
  const quoted = /'([^']+)'/.exec(error.message)?.[1];
  const unknown = error.code === "commander.unknownOption";
  const excess = error.code === "commander.excessArguments";
  // One scan answers both questions, so a variadic option or a `--` separator
  // cannot yield two different offending indices.
  // see packages/cli/test/command-adapter.test.ts
  const scan = definition === undefined ? undefined : scanArgv(argv, definition);
  // The surplus positional, a mandatory option left without a value, or the
  // rejected token commander quoted — all read off the one scan. A missing
  // value names its option even when a surplus positional precedes it.
  // see packages/cli/test/command-adapter.test.ts
  const rejectedIndex = scan === undefined || definition === undefined
    ? undefined
    : excess
      ? scan.positionals[definition.cli.arguments.length]
      : missingValue
        ? scan.danglingOptionIndex ?? scan.rejectedIndex
        : quoted === undefined ? undefined : scan.positionals.find((index) => argv[index] === quoted);
  const path = field ?? (excess && rejectedIndex !== undefined ? `argv[${rejectedIndex}]` : undefined);
  return {
    ...(path === undefined ? {} : { path }),
    ...(unknown ? { expected: "recognized option", received: quoted ?? "unknown option" } : {}),
    ...(missingValue && option !== undefined ? { expected: "option value", received: "missing value" } : {}),
    ...(option === undefined ? {} : { flag: option.flags }),
    ...(rejectedIndex === undefined ? {} : { argvIndex: rejectedIndex, token: argv[rejectedIndex] }),
    code: error.code,
    message: error.message,
    ...(usage === undefined ? {} : { usage }),
    ...(helpRoute === undefined ? {} : { helpRoute }),
  };
}

function parserField(
  error: CommanderError,
  definition?: CommandDefinition,
): string | undefined {
  const quoted = /'([^']+)'/.exec(error.message)?.[1];
  if (quoted === undefined) return undefined;
  if (error.code === "commander.missingArgument") {
    return definition?.cli.arguments.find((argument) => argument.key === quoted)?.key;
  }
  if (error.code === "commander.missingMandatoryOptionValue" || error.code === "commander.optionMissingArgument") {
    const key = optionKey(quoted);
    return definition?.cli.options.find((option) => option.key === key)?.key;
  }
  return undefined;
}

type ArgvScan = {
  positionals: readonly number[];
  /** First `<` option whose value the argv ends without, even when a surplus positional also exists.
   * see packages/cli/test/command-adapter.test.ts */
  danglingOptionIndex: number | undefined;
  /** First index the syntax does not explain: the surplus positional, else a `<` option left without a value.
   * see packages/cli/test/command-adapter.test.ts */
  rejectedIndex: number | undefined;
  // see packages/cli/src/command-adapter.ts (mapParserError) - the options the parser did not recognize, in argv order, with their real spelling and position; a merged refusal reports every one of them, not only the first commander names.
  foreign: readonly Readonly<{ name: string; index: number; token: string }>[];
  // see packages/cli/src/command-adapter.ts (mapParserError) - the known option and argument values the scan matched before the parser refused, so a parser error can be merged with the shared admission diagnostics instead of answering with one parser fact per attempt.
  input: Record<string, unknown>;
};

/**
 * Match an argv against one command's own syntax, once. A known option consumes
 * the value that follows it — including a token that looks like a flag, and
 * every further non-flag value for a variadic `<` option. `--` ends option
 * parsing, so every later token is a positional. Both parser diagnostics query
 * this scan, so a variadic option or a separator cannot yield two indices.
 * see packages/cli/test/command-adapter.test.ts
 */
function scanArgv(
  argv: readonly string[],
  definition: CommandDefinition,
  siblingTakesValue?: (flag: string) => boolean | undefined,
): ArgvScan {
  const options = definition.cli.options.map((option) => ({
    option,
    flags: cliOptionFlags(definition, option),
    names: option.flags.split(/[ ,|]+/).filter((flag) => flag.startsWith("-")),
  }));
  const positionals: number[] = [];
  const argumentTokens: string[] = [];
  const foreign: Array<{ name: string; index: number; token: string }> = [];
  const input: Record<string, unknown> = {};
  const variadicPositional = definition.cli.arguments.some((argument) => argument.variadic);
  let danglingOptionIndex: number | undefined;
  let terminated = false;
  for (let index = 2 + definition.cli.path.length; index < argv.length; index++) {
    const token = argv[index]!;
    if (!terminated && token === "--") {
      terminated = true;
      continue;
    }
    if (!terminated) {
      const name = token.split("=")[0]!;
      const known = options.find((entry) => entry.names.includes(name));
      if (known !== undefined) {
        // see packages/cli/src/command-adapter.ts (mapParserError: commander reports a value on a valueless option as unknown)
        if (token.includes("=")) {
          if (!known.flags.includes("<") && !known.flags.includes("[")) positionals.push(index);
          else input[known.option.key] = token.slice(name.length + 1);
          continue;
        }
        if (known.flags.includes("<")) {
          if (argv[index + 1] === undefined) {
            danglingOptionIndex ??= index;
          } else if (known.option.variadic) {
            const values = [argv[++index]!]; // see packages/cli/src/command-adapter.ts (scanArgv) - consume the required first value even if it looks like a flag.
            while (argv[index + 1] !== undefined && !argv[index + 1]!.startsWith("-")) values.push(argv[++index]!);
            input[known.option.key] = values;
          } else {
            input[known.option.key] = argv[++index];
          }
        } else if (known.flags.includes("[") && argv[index + 1] !== undefined && !argv[index + 1]!.startsWith("-")) {
          input[known.option.key] = argv[++index];
        } else {
          input[known.option.key] = true;
        }
        continue;
      }
    }
    positionals.push(index);
    if (terminated || !token.startsWith("-")) {
      argumentTokens.push(token);
      continue;
    }
    // see packages/cli/src/command-adapter.ts (mapParserError) - every foreign
    // option is a determinable input fact. Its trailing token is that option's
    // value only when every declared positional slot is already filled; a
    // variadic or unfilled slot keeps the token as a positional argument.
    const foreignToken = token.split("=")[0]!;
    const foreignName = foreignToken.replace(/^--?/, "");
    if (foreignName !== "" && !foreign.some((entry) => entry.name === foreignName)) {
      foreign.push({ name: foreignName, index, token: foreignToken });
    }
    // see packages/cli/src/command-adapter.ts (mapParserError) - an inline
    // `--name=value` already carries its operand; otherwise a sibling option's
    // declared arity decides, and an option unknown to every definition
    // consumes a token only after every declared positional slot is filled.
    const sibling = siblingTakesValue?.(foreignToken);
    const positionalSlotsFilled = !variadicPositional && argumentTokens.length >= definition.cli.arguments.length;
    const consumesOperand = !token.includes("=") && (sibling === true || (sibling === undefined && positionalSlotsFilled));
    if (consumesOperand && argv[index + 1] !== undefined && !argv[index + 1]!.startsWith("-")) index++;
  }
  const variadic = definition.cli.arguments.find((argument) => argument.variadic);
  if (variadic !== undefined) input[variadic.key] = argumentTokens;
  else definition.cli.arguments.forEach((argument, index) => {
    if (argumentTokens[index] !== undefined) input[argument.key] = argumentTokens[index];
  });
  return {
    positionals,
    danglingOptionIndex,
    rejectedIndex: positionals[definition.cli.arguments.length] ?? danglingOptionIndex,
    foreign,
    input,
  };
}

function renderCliUsage(definition: CommandDefinition): string {
  const options = definition.cli.options.map((option) => cliOptionFlags(definition, option)).join(" ");
  const args = definition.cli.arguments.map((argument) =>
    argument.required ? `<${argument.key}>` : `[${argument.key}]`,
  ).join(" ");
  return `Usage: mstar ${definition.cli.path.join(" ")}${options === "" ? "" : ` ${options}`}${args === "" ? "" : ` ${args}`}`;
}


function cliHelpRoute(argv: readonly string[], definitions: readonly CommandDefinition[]): string | undefined {
  const command = commandIdFromArgv(argv, definitions);
  if (command === "mstar") return "mstar --help";
  const definition = definitions.find((entry) => entry.id === command);
  return definition === undefined ? "mstar --help" : `mstar ${definition.cli.path.join(" ")} --help`;
}

function optionKey(flags: string): string {
  const long = flags.split(/[ ,|]+/).find((part) => part.startsWith("--")) ?? flags;
  const name = long.replace(/^--/, "").split(/[ =]/)[0] ?? long;
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function optionJsonSchema(definition: CommandDefinition, key: string): Record<string, unknown> {
  // The SAME union traversal the folded family index and the payload-field list
  // use: one input schema, one reading of its alternatives (schema-branches.ts).
  // see packages/cli/src/schema-branches.ts
  const schemas: Record<string, unknown>[] = [];
  for (const branch of unionBranchSchemas(definition.input.toJSONSchema())) {
    const properties = branch.properties;
    if (properties === null || typeof properties !== "object") continue;
    const property = (properties as Record<string, unknown>)[key];
    if (property !== undefined && typeof property === "object" && property !== null) schemas.push(property as Record<string, unknown>);
  }
  if (schemas.length === 0) return {};
  const unique = [...new Map(schemas.map((schema) => [JSON.stringify(schema), schema])).values()];
  return unique.length === 1 ? unique[0]! : { anyOf: unique };
}

function hasType(schema: Record<string, unknown>, type: string): boolean {
  if (schema.type === type || (type === "number" && schema.type === "integer")) return true;
  for (const key of ["anyOf", "oneOf"]) {
    const alternatives = schema[key];
    if (Array.isArray(alternatives) && alternatives.some(
      (part) => part !== null && typeof part === "object" && hasType(part as Record<string, unknown>, type),
    )) return true;
  }
  return false;
}

function cliOptionFlags(definition: CommandDefinition, option: CommandDefinition["cli"]["options"][number]): string {
  if (!hasType(optionJsonSchema(definition, option.key), "boolean")) return option.flags;
  return option.flags.replace(/\s+(?:<[^>]+>|\[[^\]]+\])/g, "");
}

/**
 * One rendered contract per command for both publication routes, built from
 * the same descriptor table the `schema` family serves: no adapter-owned field
 * lists. Ownership groups only name verified metadata; fields without it stay
 * implicit in the route's own surface (CLI arguments/options, MCP inputSchema).
 * Payload descriptor keys are advertised as fields only when they are declared
 * input fields; kind-keyed contracts are labeled separately.
 */
export function renderCommandContract(
  definition: CommandDefinition,
  route: "cli" | "mcp",
  descriptor: CommandSchemaDescriptor = getCommandSchemas([definition])[0]!,
): string {
  const lines = [definition.description, `Command id: ${descriptor.id}`, `Effects: ${descriptor.effects.join(", ")}`];
  if (route === "cli" && definition.cli.options.some((option) => option.context === "sessionId")) {
    lines.push("Session identity resolves --session-id first, then the launched session's inherited MSTAR_EXECUTION_IDENTITY, then DSH_SESSION_ID, then the ambient MSTAR_HOST_SESSION_ID (empty/whitespace ignored), else unset. For token-authorized writes it is transport-resolved attribution, not authorization: the acquired coordinator session/binding authorizes the write, and an explicit session reference is a checked constraint.");
  }
  // No `CLI: mstar …` usage line is emitted on either route: the CLI route
  // already prints commander's Usage from the same `cli` table, and a tool
  // caller cannot run the CLI, so on the MCP route the line was pure payload
  // cost. Field, requirement, alternative and payload lines stay: they are the
  // contract a caller actually needs.
  // see packages/cli/test/command-adapter.test.ts
  const sessionSelector = definition.cli.options.find((option) => option.context === "sessionId")?.key;
  const requiredInputs = route === "mcp" && sessionSelector !== undefined
    ? descriptor.required.filter((field) => field !== sessionSelector)
    : descriptor.required;
  const requiredLine = requiredInputs.length === 0 ? undefined : `Required inputs: ${requiredInputs.join(", ")}`;
  if (requiredLine !== undefined) lines.push(requiredLine);
  const defaultEntries = Object.entries(descriptor.defaults);
  if (defaultEntries.length > 0) {
    lines.push(`Safe defaults: ${defaultEntries.map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(", ")}`);
  }
  for (const [ownership, label] of [["caller", "Caller-supplied"], ["derivable", "Derived"]] as const) {
    const entries = descriptor.requirements.filter((entry) => entry.ownership === ownership && entry.route === route);
    if (entries.length === 0) continue;
    const byField = new Map<string, string[]>();
    for (const entry of entries) {
      let descriptions = byField.get(entry.name);
      if (descriptions === undefined) {
        descriptions = [];
        byField.set(entry.name, descriptions);
      }
      const description = [
        entry.help,
        entry.constraint === undefined ? undefined : `constraint: ${entry.constraint}`,
        entry.condition === undefined ? undefined : `when ${entry.condition.field}${entry.condition.equals !== undefined ? `=${JSON.stringify(entry.condition.equals)}` : entry.condition.present === false ? " is absent" : " is present"}`,
        entry.forbiddenWhen === undefined ? undefined : `must be absent when ${entry.forbiddenWhen.field}${entry.forbiddenWhen.equals !== undefined ? `=${JSON.stringify(entry.forbiddenWhen.equals)}` : entry.forbiddenWhen.present === false ? " is absent" : " is present"}`,
        entry.allowedValues === undefined ? undefined : `allowed values: ${entry.allowedValues.map((value) => JSON.stringify(value)).join(" | ")}`,
      ].filter((value): value is string => value !== undefined).join("; ");
      if (description !== "" && !descriptions.includes(description)) descriptions.push(description);
    }
    const parts = [...byField.entries()].map(([name, descriptions]) =>
      descriptions.length === 0 ? name : `${name} (${descriptions.join("; ")})`,
    );
    lines.push(`${label}: ${parts.join(", ")}`);
  }
  const groups = new Map<string, {
    condition: CommandSchemaDescriptor["requirements"][number]["condition"];
    alternatives: NonNullable<CommandSchemaDescriptor["requirements"][number]["alternatives"]>;
  }>();
  for (const entry of descriptor.requirements) {
    if (entry.route !== route || entry.alternatives === undefined) continue;
    groups.set(JSON.stringify([entry.condition, entry.alternatives]), {
      condition: entry.condition,
      alternatives: entry.alternatives,
    });
  }
  for (const { condition, alternatives } of groups.values()) {
    const members = alternatives.members.map((member) => `${member.name}${member.whenTrue === true ? "=true" : ""}`);
    const cardinality = alternatives.cardinality.replaceAll("-", " ");
    lines.push(`${route.toUpperCase()} input alternatives: ${cardinality} of ${members.join(" | ")}${condition === undefined ? "" : ` when ${condition.field}${condition.equals !== undefined ? `=${JSON.stringify(condition.equals)}` : condition.present === false ? " is absent" : " is present"}`}`);
  }
  // Payload publication keeps the descriptor convention: only keys that are
  // declared input fields are advertised as fields (the handler accepts them
  // on both routes). Kind-keyed contracts (e.g. `persist.write`, whose keys are
  // `kind` values) exist only to publish per-kind domain schemas — they stay
  // neutrally labeled and make no input-field or transport claim.
  // see packages/cli/test/command-adapter.test.ts
  const inputProperties = new Set<string>();
  for (const branch of unionBranchSchemas(descriptor.input)) {
    const properties = branch.properties;
    if (properties === null || typeof properties !== "object") continue;
    for (const key of Object.keys(properties as Record<string, unknown>)) inputProperties.add(key);
  }
  const payloadKeys = Object.keys(descriptor.payloadSchemas);
  const payloadFields = payloadKeys.filter((key) => inputProperties.has(key));
  const payloadContracts = payloadKeys.filter((key) => !inputProperties.has(key));
  if (payloadFields.length > 0) {
    const registryFields = descriptor.payloadFields.payload;
    if (registryFields !== undefined) {
      const fields = registryFields.map((field) => {
        const requiredWhen = field.requiredWhen;
        const requiredness = field.required
          ? "required"
          : requiredWhen?.length
            ? `requiredWhen: ${requiredWhen.join(" or ")}`
            : undefined;
        return `${field.name}${requiredness === undefined ? "" : ` (${requiredness})`} (${field.type})`;
      });
      lines.push(`Payload fields: ${fields.join(", ")}`);
    } else {
      lines.push(`Payload fields: ${payloadFields.join(", ")}`);
    }
    if (route === "cli") lines.push("Payload field values arrive as JSON strings and are decoded against the declared schema.");
  }
  if (payloadContracts.length > 0) {
    lines.push(`Payload contracts: ${payloadContracts.join(", ")} (keyed separately from input fields; resolve their shapes through the schema command)`);
  }
  // CLI route only: MCP callers get the contract per call and the folded
  // description budget is already accounted for.
  // see packages/cli/test/command-adapter.test.ts
  if (route === "cli") {
    const skill = owningSkillFor(definition.id);
    if (skill !== undefined) lines.push(`Skill: ${skill}`);
  }
  return lines.join("\n");
}

function decodeCliOptions(definition: CommandDefinition, input: Record<string, unknown>): Record<string, unknown> {
  const decoded = { ...input };
  for (const option of definition.cli.options) {
    const value = decoded[option.key];
    const schema = optionJsonSchema(definition, option.key);
    if (Array.isArray(value) && option.key in (definition.payloads ?? {})) {
      // A repeated (variadic) payload option collects scalar occurrences. Each
      // occurrence stays one literal entry — except an occurrence that is
      // itself JSON: an explicit array still decodes to its members, and an
      // object (or malformed JSON) becomes a non-string element so the
      // declared schema refuses it exactly as the single-value form does.
      // see packages/cli/test/command-adapter.test.ts
      const flattened: unknown[] = [];
      for (const entry of value) {
        if (typeof entry === "string" && /^[[{]/.test(entry.trimStart())) {
          try {
            const parsed: unknown = JSON.parse(entry);
            if (Array.isArray(parsed)) {
              flattened.push(...parsed);
              continue;
            }
            flattened.push(parsed);
            continue;
          } catch {
            // Indexed schema refusal, never a literal path.
            // see packages/cli/test/command-adapter.test.ts
            flattened.push(undefined);
            continue;
          }
        }
        flattened.push(entry);
      }
      decoded[option.key] = flattened;
      continue;
    }
    if (typeof value === "string" && hasType(schema, "array")) {
      if (value.trimStart().startsWith("[") || value.trimStart().startsWith("{")) {
        try {
          const parsed: unknown = JSON.parse(value);
          if (Array.isArray(parsed)) {
            decoded[option.key] = parsed;
            continue;
          }
          // An object is pre-wrapped only for plain list options. A payload
          // field's document value stays verbatim — decodePayloadInputs parses
          // and validates it against the declared schema, and pre-wrapping a
          // wrong-typed document would fabricate a one-element member.
          // see packages/cli/test/command-adapter.test.ts
          if (parsed !== null && typeof parsed === "object" && !(option.key in (definition.payloads ?? {}))) {
            decoded[option.key] = [parsed];
          }
          continue;
        } catch {
          // Keep malformed JSON-looking input intact so the command decoder rejects it.
          // see packages/cli/test/command-adapter.test.ts
          continue;
        }
      }
      // A payload field's lone string value is ONE literal entry: the payload
      // document is opaque (a worktree path may contain a comma), and silently
      // comma-splitting it fabricates extra asserted paths — with --apply a
      // fragment can name an unintended eligible worktree. Only an explicit
      // JSON array introduces multiple entries. Plain list options keep the
      // comma-list convenience.
      // see packages/cli/test/worktree-cleanup.test.ts
      if (option.key in (definition.payloads ?? {})) {
        decoded[option.key] = [value];
        continue;
      }
      // A scalar-or-list union (a repeatable option schema that records ONE id)
      // admits one bare id: keep the string verbatim, never fabricate a
      // one-element list.
      // see packages/commands/src/types.ts (PayloadDescriptor)
      if (hasType(schema, "string")) continue;
      decoded[option.key] = value.split(",").map((entry) => entry.trim()).filter(Boolean);
      continue;
    }
    if (typeof value !== "string" || !hasType(schema, "number")) continue;
    if (!/^-?(?:\d+|\d*\.\d+)$/.test(value)) continue;
    const number = Number(value);
    if (Number.isFinite(number)) decoded[option.key] = number;
  }
  return decoded;
}
export function decodePayloadInputs(
  definition: CommandDefinition,
  input: Record<string, unknown>,
): { input: Record<string, unknown>; diagnostics: readonly Record<string, unknown>[] } {
  if (definition.payloads === undefined) return { input, diagnostics: [] };
  const decoded = { ...input };
  const diagnostics: Record<string, unknown>[] = [];
  for (const field of Object.keys(definition.payloads)) {
    if (!Object.hasOwn(decoded, field)) continue;
    const value = decoded[field];
    // Transport decoding only: a CLI payload field arrives as a JSON string and
    // is parsed here. Shape and requirement failures belong to shared admission
    // (the same grouped path MCP reaches), so a malformed JSON document is the
    // adapter's own fact and everything else is reported there.
    // see packages/cli/test/command-adapter.test.ts
    if (typeof value !== "string") continue;
    try {
      decoded[field] = JSON.parse(value) as unknown;
    } catch {
      diagnostics.push({
        path: field,
        code: "invalid_json",
        message: `${field} must contain valid JSON`,
        expected: "valid JSON",
        received: safeReceivedValue(value),
      });
    }
  }
  return { input: decoded, diagnostics };
}
function collectInput(definition: CommandDefinition, args: readonly unknown[]): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  definition.cli.arguments.forEach((argument, index) => {
    const value = args[index];
    if (value !== undefined) input[argument.key] = value;
  });
  const options = args[definition.cli.arguments.length];
  if (options !== null && typeof options === "object") {
    for (const [key, value] of Object.entries(options)) {
      const option = definition.cli.options.find((entry) => optionKey(entry.flags) === key);
      if (option !== undefined && value !== undefined) {
        input[option.key] = option.variadic && !Array.isArray(value) ? [value] : value;
      }
    }
  }
  return input;
}

/**
 * One malformed launcher-minted identity transport. The launcher (`session.run`,
 * the managed host gates) writes `MSTAR_EXECUTION_IDENTITY` with the engine's own
 * `serializeExecutionValue`, so a value that is not one valid §3.1 tuple is a
 * broken launch: it is refused before any command runs, never repaired, guessed
 * or silently downgraded to the ambient host identity.
 * see packages/cli/test/command-adapter.test.ts
 */
class CliIdentityError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "CliIdentityError";
  }
}

/**
 * One parsed JSON value that is one §3.1 identity tuple. This is transport
 * shaping only — the primitives must be present in their declared form; the
 * engine's own `validateExecutionIdentity` below still owns every semantic rule
 * (non-empty ids, the safe-session-id guard), so no second identity framework is
 * created.
 * see packages/cli/test/command-adapter.test.ts
 */
function isMintedTuple(value: unknown): value is ExecutionIdentity {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  return (record.source === "host" || record.source === "local")
    && typeof record.sessionId === "string" && typeof record.workflowId === "string"
    && record.role === "coordinator";
}

/**
 * Parse and validate one `MSTAR_EXECUTION_IDENTITY` transport through the
 * engine's own identity validator (`validateExecutionIdentity` plus the shared
 * safe-session-id guard) — the same §3.1 rules every adapter applies, never a
 * second shape. The declared scope is validated as the tuple it is; the
 * identity is attribution, so this proves the tuple is well formed, not that
 * the caller owns anything.
 * see packages/cli/test/command-adapter.test.ts
 */
function parseMintedExecutionIdentity(serialized: string): ExecutionIdentity {
  let value: unknown;
  try {
    value = JSON.parse(serialized) as unknown;
  } catch {
    throw new CliIdentityError(
      "command.invalid-identity",
      "MSTAR_EXECUTION_IDENTITY is not the canonical JSON the launcher writes; a hand-set value is refused rather than guessed",
    );
  }
  if (!isMintedTuple(value)) {
    throw new CliIdentityError(
      "command.invalid-identity",
      "MSTAR_EXECUTION_IDENTITY must carry one \u00a73.1 identity tuple (source, sessionId, workflowId, role); a hand-set value is refused rather than guessed",
    );
  }
  try {
    validateExecutionIdentity(value, { workflowId: value.workflowId, role: value.role });
    assertSafeSessionId(value.sessionId, "MSTAR_EXECUTION_IDENTITY session id");
  } catch (error) {
    const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : "command.invalid-identity";
    throw new CliIdentityError(code, error instanceof Error ? error.message : String(error));
  }
  return value;
}

/**
 * Resolve one invocation's caller session identity with the launcher-minted
 * identity as a real transport. Precedence is explicit override, then the
 * launched session's minted local identity, then the native `DSH_SESSION_ID`
 * the dsh shell injects per execution, then the ambient `MSTAR_HOST_SESSION_ID`.
 *
 * `MSTAR_EXECUTION_IDENTITY` is the channel `session.run` (and the managed host
 * gates) write, so a launched child actually carries its identity instead of
 * only the ambient host one. It is an **environment** channel, exactly like
 * `DSH_SESSION_ID` and `MSTAR_HOST_SESSION_ID`, so it resolves to
 * `sessionIdSource: "env"`. The parsed tuple rides along as `executionIdentity`
 * so the active route can check its declared scope; the plain session-id
 * channels carry no tuple.
 *
 * The minted value is validated through the engine's own identity rules; a
 * malformed one refuses (throws) rather than silently falling back to another
 * channel.
 */
export function resolveCliSessionIdentity(
  sessionId: unknown,
): Pick<InvocationContext, "sessionId" | "sessionIdSource" | "executionIdentity" | "leafSeat"> {
  // The shell-transport leaf marker (#548): exported by the trusted shell tool
  // (dsh shell-env registry / omp bash prefix) when the calling session header
  // says leaf. It is stamped on the coordinator registration tuples the command
  // families build (never on a leaf-permitted write such as a workflow note), is
  // fail-closed only — it can only trigger the engine's `coordination.leaf-seat`
  // refusal — and an empty/other value is not a leaf claim, so it never throws.
  // see packages/cli/test/leaf-seat-registration.test.ts
  const leafSeat =
    process.env.DSH_MSTAR_LEAF_SEAT === "1" || process.env.MSTAR_LEAF_SEAT === "1" ? { leafSeat: true as const } : {};
  if (typeof sessionId === "string") return { sessionId, sessionIdSource: "flag", ...leafSeat };
  const minted = process.env.MSTAR_EXECUTION_IDENTITY;
  if (typeof minted === "string" && minted.trim() !== "") {
    const executionIdentity = parseMintedExecutionIdentity(minted);
    return { sessionId: executionIdentity.sessionId, sessionIdSource: "env", executionIdentity, ...leafSeat };
  }
  const nativeSessionId = process.env.DSH_SESSION_ID;
  if (typeof nativeSessionId === "string" && nativeSessionId.trim() !== "") {
    return { sessionId: nativeSessionId, sessionIdSource: "env", ...leafSeat };
  }
  const environmentSessionId = process.env.MSTAR_HOST_SESSION_ID;
  return typeof environmentSessionId === "string" && environmentSessionId.trim() !== ""
    ? { sessionId: environmentSessionId, sessionIdSource: "env", ...leafSeat }
    : leafSeat;
}

/**
 * The scope-consistency check the adapter can make without restating a family's
 * role/plan grammar: a launcher-minted identity declares the workflow, role and
 * plan it addresses, and a command that consumes that identity may only address
 * the scope it declares. The addressed scope is derived from the request the
 * same way the families do — a canonical session reference carries it, else the
 * selected command's own seat plus the explicit workflow/plan selectors do — and
 * a mismatch is refused here, before the command runs, so a minted identity never
 * silently authorizes a scope it does not declare. Identity stays attribution:
 * this proves the request is the one the launch declares, not that the caller
 * owns anything.
 */
export async function mintedIdentityScopeProblem(
  identity: ExecutionIdentity | undefined,
  input: Record<string, unknown>,
  commandId: string,
): Promise<string | undefined> {
  if (identity === undefined) return undefined;
  const planSparseRoute = commandId.startsWith("plan.") &&
    commandId !== "plan.status" &&
    input.sessionRef === undefined && input.expect === undefined;
  if (planSparseRoute) {
    const workflowMismatch = typeof input.workflow === "string" && input.workflow !== identity.workflowId;
    if (workflowMismatch) {
      return `the launched identity addresses ${describeMintedScope(identity)}; this sparse plan request selects a different workflow`;
    }
    return undefined;
  }
  const addressed = await addressedMintedScope(input, commandId, identity);
  if (addressed === undefined) return undefined;
  const mismatched = addressed.workflowId !== identity.workflowId ||
    (addressed.role !== undefined && addressed.role !== identity.role);
  if (!mismatched) return undefined;
  return `the launched identity addresses ${describeMintedScope(identity)}; this invocation addresses ${describeMintedScope(addressed)}`;
}

/** The scope one invocation addresses, derived exactly as its family would.
 * see packages/cli/test/command-adapter.test.ts */
async function addressedMintedScope(
  input: Record<string, unknown>,
  commandId: string,
  identity?: ExecutionIdentity,
): Promise<{ workflowId: string; role?: "coordinator" } | undefined> {
  // A canonical session reference is itself an ACTIVE transport and carries the
  // whole addressed scope.
  // see packages/cli/test/command-adapter.test.ts
  for (const key of ["sessionRef", "resumeRef"]) {
    const wire = input[key];
    if (typeof wire !== "string" || wire === "") continue;
    const { decodeExecutionSessionRef } = await loadWorkflowDecoder();
    try {
      return { workflowId: decodeExecutionSessionRef(wire).workflowId };
    } catch {
      // A malformed reference is the family's own typed refusal; the scope gate
      // never pre-empts it or guesses a scope from a broken one.
      // see packages/cli/test/command-adapter.test.ts
      return undefined;
    }
  }
  // ACTIVE consumption includes sparse own-binding workflow operations. These
  // commands derive their session/token from the selected coordinator seat;
  // missing --expect must not bypass the minted identity's scope check.
  // see packages/commands/src/coordinator-seat.ts (isCoordinatorSeatCommandId) — avoid loading the full command catalogue on the CLI verify path.
  const sparseCoordinatorRoute = commandId !== "plan.run" && commandId !== "iteration.run" && commandId !== "workflow.resume" &&
    isCoordinatorSeatCommandId(commandId);
  // `workflow resume` is the coordinator bind on its command id alone; its published
  // shape is `--workflow`, so the scope gate reads that selector directly.
  // see packages/commands/src/families/execution-entries.ts (the resume bind arm)
  const bindRoute = commandId === "workflow.resume";
  if (!bindRoute && typeof input.expect !== "string" && !sparseCoordinatorRoute) return undefined;
  const workflowId = typeof input.workflow === "string" && input.workflow.trim() !== ""
    ? input.workflow
    : sparseCoordinatorRoute ? identity?.workflowId : undefined;
  if (workflowId === undefined) return undefined;
  // Every plan/workflow ACTIVE route addresses the workflow's coordinator seat:
  // the removed scoped-PM seat had no other seat to state.
  // see packages/cli/test/command-adapter.test.ts
  return { workflowId, role: "coordinator" };
}

function describeMintedScope(scope: { workflowId: string; role?: "coordinator" }): string {
  return scope.role === undefined ? `workflow ${scope.workflowId}` : `workflow ${scope.workflowId} as coordinator`;
}

function ensureCommand(program: Command, pathParts: readonly string[]): Command {
  let current = program;
  for (const part of pathParts) {
    const existing = current.commands.find((command) => command.name() === part);
    current = existing ?? current.command(part).exitOverride();
  }
  return current;
}

function configureLeaf(command: Command, definition: CommandDefinition): void {
  const descriptor = getCommandSchemas([definition])[0]!;
  if (command.description() === "") command.description(renderCommandContract(definition, "cli", descriptor));
  if (command.registeredArguments.length === 0) {
    for (const argument of definition.cli.arguments) {
      const token = argument.variadic ? `[${argument.key}...]` : `[${argument.key}]`;
      command.argument(token, argument.key);
    }
  }
  const requirements = descriptor.requirements;
  if (command.options.length === 0) {
    for (const option of definition.cli.options) {
      const flags = cliOptionFlags(definition, option);
      // The option's own help line: the declared supply disclosure when one
      // exists, else the bare key name.
      // see packages/commands/src/families/schema.ts
      const tokenKinds = [...new Set(requirements
        .filter((entry) => entry.name === option.key || entry.name.startsWith(`${option.key} (`))
        .flatMap((entry) => entry.tokenKind === undefined ? [] : [`token kind: ${entry.tokenKind}${entry.name === option.key ? "" : ` ${entry.help ?? ""}`}`]))];
      const description = [option.help ?? option.key, ...tokenKinds].join("; ");
      const appendValue = option.variadic
        ? (value: string, previous: string[] = []) => [...previous, value]
        : undefined;
      if (appendValue) {
        command.option(flags, description, appendValue);
      } else {
        command.option(flags, description);
      }
    }
  }
}

/**
 * The idle bound on one non-interactive stdin read: a piped stream that
 * delivers nothing has nothing to read, and waiting forever would leave the
 * listeners attached with no observable end.
 * see packages/cli/test/command-adapter.test.ts
 */
const STDIN_IDLE_TIMEOUT_MS = 30_000;

/** The readable surface a stdin payload read needs; `isTTY` selects the mode.
 * see packages/cli/test/command-adapter.test.ts */
type StdinSource = NodeJS.ReadableStream & { isTTY?: boolean };

/**
 * Read one stdin payload with the listeners owned by this call.
 *
 * Every settle path — `end`, `error`, timeout — removes the three listeners it
 * attached and pauses the stream, so a finished read never leaves a handler
 * behind. An interactive terminal keeps the operator's own read (the human is
 * the producer, and the payload ends at EOF); a non-interactive stream that
 * delivers nothing within the idle bound refuses instead of holding the command
 * open forever, naming the cause and the recovery that does not depend on a
 * piped payload.
 */
export function readStdinPayload(stream: StdinSource = process.stdin, idleTimeoutMs: number = STDIN_IDLE_TIMEOUT_MS): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const chunks: Buffer[] = [];
  let timer: NodeJS.Timeout | undefined;
  const ignoreLateStreamError = () => {};
  const detach = () => {
    stream.removeListener("data", onData);
    stream.removeListener("end", onEnd);
    stream.removeListener("error", onError);
    // A stream error arriving after this read settled is no longer ours to
    // reject, but an unhandled `error` event would still tear the process down:
    // one no-op handler owns every late error (the same idiom the child-stdin
    // write uses for its expected EPIPE race).
    // see packages/cli/test/command-adapter.test.ts
    stream.on("error", ignoreLateStreamError);
    clearTimeout(timer);
    stream.pause();
  };
  const arm = () => {
    if (stream.isTTY === true) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      detach();
      reject(Object.assign(new Error(
        `no stdin input arrived within ${idleTimeoutMs} ms and this invocation has no interactive terminal; ` +
          "pipe the payload into stdin, or pass it through the command's own file argument",
      ), { code: "command.stdin-unavailable" }));
    }, idleTimeoutMs);
  };
  const onData = (chunk: Buffer | string) => {
    chunks.push(Buffer.from(chunk));
    // A chunk proves a live producer: the bound covers silence, never a stream
    // that is still delivering.
    // see packages/cli/test/command-adapter.test.ts
    arm();
  };
  const onEnd = () => {
    detach();
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
      if (text.startsWith("\uFEFF")) {
        reject(Object.assign(new Error(
          "the stdin payload begins with a UTF-8 byte-order mark, so it cannot be read byte-for-byte; " +
            "re-encode the payload without a BOM and pipe it again, or pass it through the command's own file argument",
        ), { code: "command.stdin-bom" }));
        return;
      }
      resolve(text);
    } catch (error) {
      reject(Object.assign(new Error(
        `the stdin payload is not valid UTF-8 (${error instanceof Error ? error.message : String(error)}), so it cannot be ` +
          "read byte-for-byte; re-encode the payload as UTF-8 and pipe it again, or pass it through the command's own file argument",
      ), { code: "command.stdin-invalid-utf8" }));
    }
  };
  const onError = (error: Error) => {
    detach();
    reject(error);
  };
  stream.on("data", onData);
  stream.on("end", onEnd);
  stream.on("error", onError);
  arm();
  stream.resume();
  return promise;
}

function cliEffects(services: Array<{ close(): Promise<void> }>, signal: AbortSignal): CommandEffects {
  let stdin: Promise<string> | undefined;
  return {
    readInput() {
      if (stdin === undefined) stdin = readStdinPayload();
      return stdin;
    },
    spawn: spawnProcess,
    writeStderr(message: string) {
      process.stderr.write(`${message}\n`);
    },
    async startDashboard(request) {
      const running = await startDashboard(request);
      const handle = { url: running.url, async close() { await running.close(); } };
      services.push(handle);
      return handle;
    },
    async startView(request) {
      const running = await startView(request);
      const handle = { url: running.url, port: running.port, async close() { await running.close(); } };
      services.push(handle);
      return handle;
    },
    openBrowser(url: string) {
      return openBrowserBounded(url, signal);
    },
    detectPluginVersion: ({ target, scope }) => detectInstalledPluginVersion(target as Target, scope as Scope),
  };
}

async function waitForStop(): Promise<NodeJS.Signals> {
  const pending = Promise.withResolvers<NodeJS.Signals>();
  const stop = (signal: NodeJS.Signals) => {
    process.removeListener("SIGINT", onSigint);
    process.removeListener("SIGTERM", onSigterm);
    pending.resolve(signal);
  };
  const onSigint = () => stop("SIGINT");
  const onSigterm = () => stop("SIGTERM");
  process.once("SIGINT", onSigint);
  process.once("SIGTERM", onSigterm);
  return pending.promise;
}

function unknownCommandHelpRefusal(program: Command, argv: readonly string[], definitions: readonly CommandDefinition[]): CommandEnvelope | null {
  const tokens = argv.slice(2).filter((token) => token !== "--");
  const named = tokens.find((token) => !token.startsWith("-"));
  if (named === undefined) return null;
  if (!tokens.some((token) => token === "-h" || token === "--help")) return null;
  if (program.commands.some((command) => command.name() === named)) return null;
  return mapParserError(new CommanderError(2, "commander.unknownCommand", `error: unknown command '${named}'`), argv, definitions);
}

export function registerCliCommands(
  program: Command,
  definitions: readonly CommandDefinition[],
  // `signal` and `effects` are per-invocation (see the action below): a caller
  // that supplied them would only be overwritten.
  // see packages/cli/test/command-adapter.test.ts
  baseContext: Omit<InvocationContext, "signal" | "effects">,
): void {
  program.exitOverride();
  program.configureOutput({ writeErr: () => {} });
  const parse = program.parseAsync.bind(program);
  program.parseAsync = ((...args: Parameters<typeof parse>) => {
    const refusal = unknownCommandHelpRefusal(program, args[0] ?? process.argv, definitions);
    if (refusal === null) return parse(...args);
    writeCliEnvelope(refusal.command, refusal, []);
    return Promise.resolve(program);
  }) as typeof program.parseAsync;
  for (const definition of definitions) {
    const command = ensureCommand(program, definition.cli.path);
    configureLeaf(command, definition);
    command.exitOverride().action(async (...args: unknown[]) => {
      const controller = new AbortController();
      let received: NodeJS.Signals | undefined;
      const onSigint = () => { received = "SIGINT"; controller.abort("SIGINT"); };
      const onSigterm = () => { received = "SIGTERM"; controller.abort("SIGTERM"); };
      process.once("SIGINT", onSigint);
      process.once("SIGTERM", onSigterm);
      const services: Array<{ close(): Promise<void> }> = [];
      try {
        const collected = decodeCliOptions(definition, collectInput(definition, args));
        const payload = decodePayloadInputs(definition, collected);
        if (payload.diagnostics.length > 0) {
          const independentInput = { ...collected };
          for (const field of Object.keys(definition.payloads ?? {})) delete independentInput[field];
          const admission = admitCommandInput(
            definition,
            independentInput,
            getCommandSchemas([definition])[0]!,
          );
          const admissionDiagnostics = admission.success
            ? []
            : (admission.envelope.details?.diagnostics as RefusalDiagnostic[] | undefined ?? [])
              .filter((diagnostic) => typeof diagnostic.path !== "string" || !Object.keys(definition.payloads ?? {}).some(
                (field) => diagnostic.path === field || diagnostic.path?.startsWith(`${field}.`),
              ));
          writeCliEnvelope(definition.id, usageEnvelope(definition.id, "Invalid command payload.", {
            diagnostics: [...payload.diagnostics, ...admissionDiagnostics],
          }, definition.usageRecovery), definition.effects);
          return;
        }
        const input = definition.decodeCliInput?.(payload.input);
        if (definition.decodeCliInput !== undefined && input === null) {
          writeCliEnvelope(definition.id, usageEnvelope(definition.id, "Invalid command input."), definition.effects);
          return;
        }
        const sessionOption = definition.cli.options.find((option) => option.context === "sessionId");
        // The identity transport is consumed only where a command names it as
        // its caller context: a command with no session selector never reads
        // `context.sessionId`, and a malformed ambient minted value must not
        // break an unrelated read.
        // see packages/cli/test/command-adapter.test.ts
        let sessionIdentity: Pick<InvocationContext, "sessionId" | "sessionIdSource" | "executionIdentity"> = {};
        if (sessionOption !== undefined) {
          try {
            sessionIdentity = resolveCliSessionIdentity(collected[sessionOption.key]);
          } catch (error) {
            if (error instanceof CliIdentityError) {
              writeCliEnvelope(definition.id, usageEnvelope(definition.id, error.message, { identity: { code: error.code } }), definition.effects);
              return;
            }
            throw error;
          }
          const minted = sessionIdentity.executionIdentity;
          const scopeProblem = await mintedIdentityScopeProblem(minted, collected, definition.id);
          if (scopeProblem !== undefined && minted !== undefined) {
            writeCliEnvelope(definition.id, usageEnvelope(definition.id, scopeProblem, {
              identity: { code: "command.identity-scope-mismatch", workflow: minted.workflowId },
            }), definition.effects);
            return;
          }
        }
        // see packages/commands/src/admission.ts (admitCommandInput): the same
        // composed-schema admission `executeCommand` performs, bound to the
        // definition this invocation registered instead of the whole catalogue.
        const context: InvocationContext = {
          ...baseContext,
          ...sessionIdentity,
          signal: controller.signal,
          effects: cliEffects(services, controller.signal),
        };
        const admitted = admitCommandInput(
          definition,
          input ?? payload.input,
          getCommandSchemas([definition])[0]!,
          payloadComposedSchema(definition),
          undefined,
          context,
        );
        if (admitted.success && definition.effects.includes("write")) emitRexStatus({ state: "working" });
        const envelope = admitted.success ? await admitted.execute(context) : admitted.envelope;
        // see packages/commands/src/types.ts (renderCliOutput) - a shell-command result prints as raw stdout; every other success keeps the JSON envelope.
        const raw = admitted.success ? definition.renderCliOutput?.(input ?? payload.input, envelope) : undefined;
        if (raw !== undefined) {
          console.log(raw);
          process.exitCode = envelope.exitCode;
          emitCliEnvelopeStatus(definition.id, envelope, definition.effects);
          return;
        }
        writeCliEnvelope(definition.id, envelope, definition.effects, received);
        if (definition.effects.includes("service") && envelope.status === "ok") {
          // The service runs until it is stopped: the signal that stopped it — not
          // the start receipt — is the process's own exit status (128+n).
          // see packages/cli/test/view-service-signal.test.ts
          process.exitCode = 128 + (constants.signals[await waitForStop()] ?? 0);
        }
      } catch (error) {
        emitRexStatus({ state: "error" });
        throw error;
      } finally {
        process.removeListener("SIGINT", onSigint);
        process.removeListener("SIGTERM", onSigterm);
        await Promise.all(services.map((service) => service.close()));
      }
    });
  }
}
