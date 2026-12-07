import { commandEnvelopeSchema, refusalEnvelope } from "./envelope.js";
import { classifyUnexpectedCommandError } from "@mstar-harness/engine/kernel";
import { decodeInputDiagnostics, safeReceivedValue } from "./input-diagnostics.js";
import { z } from "zod";
import type { CommandDefinition, CommandEnvelope, CommandRequirement, InvocationContext } from "./types.js";
import { getStatusCommandDefinitions } from "./families/status.js";
import { getCoordinationChecksCommandDefinitions } from "./families/coordination-checks.js";
import { getPersistCommandDefinitions } from "./families/persist.js";
import { getPlanCommandDefinitions, BIND_RECOVERY, PROGRESS_RECOVERY } from "./families/plan.js";
import { SESSION_SELECTOR_VERBS } from "./families/navigation.js";
import { getSessionCommandDefinitions } from "./families/session.js";
import { getWorkflowCommandDefinitions } from "./families/workflow.js";
import { getStoreCommandDefinitions } from "./families/store.js";
import { getIssueCommandDefinitions } from "./families/issue.js";
import { getMilestoneCommandDefinitions } from "./families/milestone.js";
import { getPlanboardCommandDefinitions } from "./families/planboard.js";
import { getProjectCommandDefinitions } from "./families/project.js";
import { getIssueSyncCommandDefinitions } from "./families/issue-sync.js";
import { getSddCommandDefinitions } from "./families/sdd.js";
import { getValidationCommandDefinitions } from "./families/validation.js";
import { getAuditCommandDefinitions } from "./families/audit.js";
import { getPrReviewCommandDefinitions } from "./families/pr-review.js";
import { getPrCommandDefinitions } from "./families/pr.js";
import { getProcessCommandDefinitions } from "./families/process.js";
import { getExecutionLedgerCommandDefinitions } from "./families/execution-ledgers.js";
import { getDashboardCommandDefinitions } from "./families/dashboard.js";
import { getLocalCommandDefinitions } from "./families/local.js";
import { getReportCommandDefinitions } from "./families/report.js";
import { getCommandSchemas, getSchemaCommandDefinitions, type CommandSchemaDescriptor } from "./families/schema.js";

/**
 * Re-exported from the leaf `envelope.js` so every existing consumer of this
 * aggregator (`command-discovery.test.ts`, `families/schema.ts`, the CLI) keeps
 * resolving the SAME schema instance, while a family module can import it from
 * `envelope.js` without closing an ESM cycle back through this aggregator.
 */
export { commandEnvelopeSchema };

export class CommandDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommandDefinitionError";
  }
}

/**
 * True when a declaration left a field as the permissive `z.unknown()`
 * placeholder a payload contract replaces. A field the family already shaped
 * (its own transport contract) is never a placeholder, so composition is
 * idempotent and a second pass over a composed schema is a no-op.
 */
export function isPayloadPlaceholder(field: z.core.$ZodType | undefined): boolean {
  return field instanceof z.ZodUnknown || (field instanceof z.ZodOptional && field.unwrap() instanceof z.ZodUnknown);
}

/**
 * The one composition from a declaration's payload contracts to the schema a
 * transport validates: every placeholder payload field gains its declared
 * domain shape, optional (the requirement table still owns whether the field
 * itself is required). The MCP route validates this same object; the CLI's
 * pre-admission uses it so both routes report identical nested diagnostics for
 * one payload instead of one route collapsing them to prose.
 */
export function payloadComposedSchema(definition: CommandDefinition, schema: z.ZodType = definition.input): z.ZodType {
  if (!(schema instanceof z.ZodObject)) return schema;
  const composed: Record<string, z.core.$ZodType> = {};
  for (const [field, payload] of Object.entries(definition.payloads ?? {})) {
    if (schema.shape[field] !== undefined) composed[field] = payload.schema.optional();
  }
  return Object.keys(composed).length === 0 ? schema : schema.safeExtend(composed);
}

function validateOne(definition: CommandDefinition): void {
  if (!definition.id || definition.id.trim() !== definition.id) {
    throw new CommandDefinitionError("Command id must be a non-empty trimmed string");
  }
  if (definition.cli.path.length === 0 || definition.cli.path.some((part) => part.trim() === "")) {
    throw new CommandDefinitionError(`${definition.id}: CLI path must contain non-empty segments`);
  }
  if (definition.cli.arguments.some((argument) => argument.key.trim() === "")) {
    throw new CommandDefinitionError(`${definition.id}: CLI argument keys must be non-empty`);
  }
  if (definition.cli.options.some((option) => option.key.trim() === "" || option.flags.trim() === "")) {
    throw new CommandDefinitionError(`${definition.id}: CLI options require keys and flags`);
  }

  const syntaxKeys = [
    ...definition.cli.arguments.map(({ key }) => key),
    ...definition.cli.options.filter(({ context }) => context === undefined).map(({ key }) => key),
  ].sort();
  const contextKeys = definition.cli.options.filter(({ context }) => context !== undefined);
  if (contextKeys.some(({ context }) => context !== "sessionId")) {
    throw new CommandDefinitionError(`${definition.id}: CLI context options must name a supported invocation context`);
  }
  const allSyntaxKeys: Record<string, true> = {};
  for (const key of [...syntaxKeys, ...contextKeys.map(({ key }) => key)]) {
    if (allSyntaxKeys[key] === true) {
      throw new CommandDefinitionError(`${definition.id}: CLI syntax contains duplicate input or context keys`);
    }
    allSyntaxKeys[key] = true;
  }
  if (definition.input instanceof z.ZodObject) {
    const schemaKeys = Object.keys(definition.input.shape).sort();
    if (schemaKeys.length !== syntaxKeys.length || schemaKeys.some((key, index) => key !== syntaxKeys[index])) {
      throw new CommandDefinitionError(`${definition.id}: CLI syntax keys must match input schema keys`);
    }
  }
  if (!definition.output.safeParse({
    version: 1,
    command: definition.id,
    status: "ok",
    code: "command.ok",
    exitCode: 0,
    data: null,
  }).success) {
    throw new CommandDefinitionError(`${definition.id}: output schema must accept a valid success envelope`);
  }
}

export function validateCommandDefinitions(definitions: readonly CommandDefinition[]): void {
  const ids = new Set<string>();
  const cliSpellings = new Set<string>();
  const toolNames = new Set<string>();

  for (const definition of definitions) {
    validateOne(definition);
    if (ids.has(definition.id)) throw new CommandDefinitionError(`Duplicate command id: ${definition.id}`);
    ids.add(definition.id);

    const spellings = [definition.cli.path.join("."), ...definition.cli.aliases];
    for (const spelling of spellings) {
      if (cliSpellings.has(spelling)) throw new CommandDefinitionError(`Duplicate CLI spelling: ${spelling}`);
      cliSpellings.add(spelling);
    }

    const toolName = `mstar_${definition.id.replace(/[.-]/g, "_")}`;
    if (toolNames.has(toolName)) throw new CommandDefinitionError(`Duplicate MCP tool name: ${toolName}`);
    toolNames.add(toolName);
  }
}

const catalogWithoutSchema: CommandDefinition[] = [
  ...getStatusCommandDefinitions(),
  ...getPersistCommandDefinitions(),
  ...getCoordinationChecksCommandDefinitions(),
  ...getPlanCommandDefinitions(),
  ...getSessionCommandDefinitions(),
  ...getWorkflowCommandDefinitions(),
  ...getIssueCommandDefinitions(),
  ...getMilestoneCommandDefinitions(),
  ...getPlanboardCommandDefinitions(),
  ...getProjectCommandDefinitions(),
  ...getIssueSyncCommandDefinitions(),
  ...getStoreCommandDefinitions(),
  ...getExecutionLedgerCommandDefinitions(),
  ...getSddCommandDefinitions(),
  ...getAuditCommandDefinitions(),
  ...getValidationCommandDefinitions(),
  ...getPrReviewCommandDefinitions(),
  ...getPrCommandDefinitions(),
  ...getProcessCommandDefinitions(),
  ...getLocalCommandDefinitions(),
  ...getDashboardCommandDefinitions(),
  ...getReportCommandDefinitions(),
];
// Two-phase: the schema family publishes a command that selects over the SAME
// canonical catalogue, so it receives the live array after the other families
// are in place. Nothing here is async: discovery stays synchronous.
catalogWithoutSchema.push(...getSchemaCommandDefinitions(catalogWithoutSchema));
const canonicalDefinitions: readonly CommandDefinition[] = catalogWithoutSchema;
validateCommandDefinitions(canonicalDefinitions);
/**
 * The continuation scope forwards a flag-supplied identity only to the verbs
 * `SESSION_SELECTOR_VERBS` names, so that set and the catalog must agree in both
 * directions: a verb that declares the selector without the entry would lose
 * the identity, and an entry the catalog stopped declaring would emit a flag
 * its destination rejects.
 * see packages/commands/src/families/navigation.ts (scopedArgv)
 */
function validateNavigationIdentityGrammar(): void {
  for (const definition of canonicalDefinitions) {
    const spelling = definition.cli.path.join(" ");
    const declaresSelector = definition.cli.options.some((option) => option.context === "sessionId");
    if (declaresSelector !== (SESSION_SELECTOR_VERBS[spelling] === true)) {
      throw new CommandDefinitionError(
        `${definition.id}: navigation identity grammar disagrees with the catalog (declares --session-id: ${String(declaresSelector)})`,
      );
    }
  }
  // The reverse direction: a keyed verb the catalog no longer declares would emit a
  // selector its destination has no option for.
  // see packages/commands/src/families/navigation.ts (SESSION_SELECTOR_VERBS)
  const canonicalSpellings = new Set(canonicalDefinitions.map((definition) => definition.cli.path.join(" ")));
  for (const spelling of Object.keys(SESSION_SELECTOR_VERBS)) {
    if (!canonicalSpellings.has(spelling)) {
      throw new CommandDefinitionError(
        `${spelling}: navigation identity grammar names a verb the catalog does not declare`,
      );
    }
  }
}
validateNavigationIdentityGrammar();
const commandSchemasById = new Map(getCommandSchemas(canonicalDefinitions).map((descriptor) => [descriptor.id, descriptor] as const));

export function getCommandDefinitions(): readonly CommandDefinition[] {
  return canonicalDefinitions;
}
function inputConditionMatches(
  condition: NonNullable<CommandRequirement["condition"]>,
  input: Readonly<Record<string, unknown>>,
): boolean {
  const trigger = input[condition.field];
  return condition.equals !== undefined
    ? trigger === condition.equals
    : condition.present === false ? trigger === undefined : trigger !== undefined;
}


/**
 * A successfully admitted request, bound to the definition that admitted it.
 *
 * The capability (not the caller) owns the binding: `definition`, its
 * `contract`, the identity the definition's own selector resolved, the required
 * names the contract computed and the value parsed from the caller's input are
 * fixed when admission runs, and `execute` runs that same definition's
 * `execute` against them. There is no public function that accepts a
 * caller-assembled definition/contract/admission triple, and no
 * post-admission mutator, so a success-shaped object or an admission for a
 * different schema cannot select a handler or an identity: the only way to
 * obtain an executable capability is `admitCommandInput`.
 *
 * The parsed value is not republished: no property, getter or parameter hands
 * the parsed object back, and `execute` closes over the value admission
 * produced, so a caller holding this capability cannot swap the admitted value
 * for one of its own before execution. Ownership of the values *inside* that
 * parsed object is the schema's business, not this capability's: where a field
 * schema preserves a caller reference (`z.unknown()`, a `z.record()` value, a
 * passthrough extra), the handler observes that same caller-owned value, and
 * mutating it through the original input is visible to the handler. Admission
 * validates the value; it does not deep-copy, freeze, or snapshot it.
 *
 * The capability publishes only `execute` and the immutable primitive facts a
 * transport needs before execution (the resolved session selector and a
 * command's stdin content).
 */
export type AdmittedCommand = Readonly<{
  /**
   * The session-selector value this admission validated, present only when the
   * definition declares a `sessionId` context selector and the input supplied
   * a non-empty string. An immutable primitive context fact, not handler data.
   */
  readonly sessionId?: string;
  /**
   * The explicit per-call harness root this admission validated: a non-blank
   * `harness` field, present only when the definition's input declares such a
   * field and the call supplied one. An immutable primitive context fact —
   * the transport's root selector, never handler data — so a context resolver
   * can see the caller NAMED a root without ever reaching the handler value.
   */
  readonly harness?: string;
  /**
   * The caller-supplied `input` string: the content a command's `stdin` effect
   * reads (the MCP route sends it in the call's `input` field). A primitive
   * copy, never the parsed handler value.
   */
  readonly stdinText?: string;
  /** Execute the admitted request once against the bound definition. */
  execute(context: InvocationContext): Promise<CommandEnvelope>;
}>;

export type CommandAdmission =
  | ({ readonly success: true } & AdmittedCommand)
  | { readonly success: false; readonly envelope: CommandEnvelope<never> };

type AdmittedBindings = Readonly<{
  definition: CommandDefinition;
  contract: CommandSchemaDescriptor;
  data: unknown;
  required: readonly string[];
  sessionId?: string;
  harness?: string;
  stdinText?: string;
}>;

/** Execute one admission-produced capability, retaining the definition's own execution outcome. */
async function runAdmitted(bindings: AdmittedBindings, context: InvocationContext): Promise<CommandEnvelope> {
  const { definition, contract, data, required, sessionId } = bindings;
  const id = definition.id;
  // Overlay the admitted selector on a fresh frozen context: the caller's
  // object is never mutated, and the top-level context stays frozen.
  const request = sessionId === undefined ? context : Object.freeze({ ...context, sessionId });
  try {
    const envelope = await definition.execute(data, request);
    if (!definition.output.safeParse(envelope).success) {
      return { version: 1, command: id, status: "error", code: "command.output-invalid", exitCode: 1, message: "handler returned an invalid envelope" };
    }
    if (envelope.status === "usage" || envelope.status === "refused") {
      return {
        ...envelope,
        details: {
          ...envelope.details,
          required,
          defaults: contract.defaults,
          requirements: contract.requirements,
          conditionalRequirements: contract.requirements.filter((entry) =>
            entry.condition !== undefined || entry.alternatives !== undefined || entry.allowedValues !== undefined
          ),
        },
      };
    }
    return envelope;
  } catch (error) {
    const cancelled = request.signal.aborted === true;
    const facts = classifyUnexpectedCommandError({ command: id, error, aborted: cancelled });
    // see packages/engine/src/error-taxonomy.ts (classifyUnexpectedCommandError):
    // a signal alone does not place the write boundary, so the carried state (or
    // its own "unknown" default) is read without the abort flag's "none".
    const commitState = cancelled
      ? classifyUnexpectedCommandError({ command: id, error }).commitState
      : facts.commitState;
    return {
      version: 1, command: id, status: "error",
      code: cancelled ? "command.cancelled" : "command.internal", exitCode: 1,
      message: cancelled ? "cancelled" : error instanceof Error ? error.message : String(error),
      ...facts,
      commitState,
    };
  }
}

/**
 * The one capability factory. The returned object's `execute` closes over the
 * bindings it was created from, so its behaviour is admission's, not the
 * caller's: nothing outside this module can produce an object the library
 * treats as an admitted request. The handler value itself is never copied onto
 * the returned object, so no caller can hand execution a different object after
 * admission. This is object-level privacy, not a deep snapshot: nested values a
 * field schema preserves by reference stay caller-owned (see `AdmittedCommand`).
 */
function admittedCommand(bindings: AdmittedBindings): AdmittedCommand {
  return Object.freeze({
    ...(bindings.sessionId === undefined ? {} : { sessionId: bindings.sessionId }),
    ...(bindings.harness === undefined ? {} : { harness: bindings.harness }),
    ...(bindings.stdinText === undefined ? {} : { stdinText: bindings.stdinText }),
    execute(context: InvocationContext): Promise<CommandEnvelope> {
      return runAdmitted(bindings, context);
    },
  });
}

/**
 * Shared admission, including transport-composed schemas, without executing
 * effects.
 *
 * `shape` is the transport's handler-value projection (the MCP route removes
 * its context selectors and maps the judgment document to stdin). It runs once,
 * at admission, on the schema-validated value, and only its result is handed to
 * the definition as the private handler value — so the executed value is always
 * derived from the one parse this admission performed, never swapped out
 * afterwards. It cannot change the definition, the contract or the resolved
 * identity.
 */
export function admitCommandInput(
  definition: CommandDefinition,
  input: unknown,
  contract: CommandSchemaDescriptor,
  schema: z.ZodType = definition.input,
  shape: (data: unknown) => unknown = (data) => data,
  context?: Pick<InvocationContext, "sessionId">,
): CommandAdmission {
  const isInputObject = input !== null && typeof input === "object" && !Array.isArray(input);
  const rawInput = isInputObject ? input as Record<string, unknown> : {};
  let effectiveInput: unknown = input;
  if (isInputObject) {
    let effectiveObject = rawInput;
    for (const [key, value] of Object.entries(contract.defaults)) {
      if (effectiveObject[key] === undefined) {
        if (effectiveObject === rawInput) effectiveObject = { ...rawInput };
        effectiveObject[key] = value;
      }
    }
    effectiveInput = effectiveObject;
  }
  const effectiveRecord = isInputObject ? effectiveInput as Record<string, unknown> : {};
  const selector = definition.cli.options.find((option) => option.context === "sessionId");
  const selectorValue = selector === undefined ? undefined : effectiveRecord[selector.key];
  // why: the session selector is transport metadata the definition declares as
  // a context option, never a schema field, so a strict family schema must not
  // reject it; every other undeclared key stays a refusal. Projection is
  // conservative: only a directly inspectable object schema that explicitly
  // LACKS the key may drop it. A composed or opaque schema is left to its own
  // validation, which admits or refuses the field with its own diagnostic — a
  // silent drop would delete an input the schema declares.
  // see packages/commands/src/families/plan.ts (the context session selector)
  const objectSchema = selector !== undefined && schema instanceof z.ZodObject ? schema : undefined;
  let schemaInput: unknown = effectiveInput;
  if (objectSchema !== undefined && selector !== undefined
    && objectSchema.shape[selector.key] === undefined && Object.hasOwn(effectiveRecord, selector.key)) {
    schemaInput = Object.fromEntries(Object.entries(effectiveRecord).filter(([key]) => key !== selector.key));
  }
  const parsed = schema.safeParse(schemaInput);
  const diagnostics = parsed.success ? [] : decodeInputDiagnostics(parsed.error, schemaInput);
  const selectorInvalid = selectorValue !== undefined && (typeof selectorValue !== "string" || selectorValue.trim() === "");
  const selectorDiagnostic = selectorInvalid && selector !== undefined && !diagnostics.some((entry) => entry.path === selector.key)
    ? [{
        path: selector.key,
        code: "invalid_session_id",
        message: `${selector.flags.split(/[ <]/)[0]} must be a non-empty string`,
        expected: "non-empty string",
        received: typeof selectorValue === "string" ? JSON.stringify(selectorValue) : typeof selectorValue,
      }]
    : [];
  const conditionalRequired = contract.requirements.filter((entry) =>
    entry.required === true &&
    entry.condition !== undefined &&
    inputConditionMatches(entry.condition, effectiveRecord)
  );
  const required = [...new Set([...contract.required, ...conditionalRequired.map((entry) => entry.name)])];
  const resolvedSelector = selector !== undefined &&
    typeof context?.sessionId === "string" && context.sessionId.trim() !== "";
  const missing = required.filter((key) =>
    effectiveRecord[key] === undefined &&
    !(resolvedSelector && selector?.key === key) &&
    !diagnostics.some((entry) => entry.path === key)
  );
  const requiredDiagnostics = missing.map((key) => ({
    path: key,
    code: "required",
    message: `${key} is required`,
    expected: "present",
    received: "undefined",
  }));
  const allowedValueFacts = new Set<string>();
  const allowedValueDiagnostics = contract.requirements.flatMap((entry) => {
    const value = effectiveRecord[entry.name];
    if (entry.allowedValues === undefined || value === undefined ||
      (entry.condition !== undefined && !inputConditionMatches(entry.condition, effectiveRecord))) return [];
    const fact = JSON.stringify([entry.name, entry.condition, entry.allowedValues]);
    if (allowedValueFacts.has(fact)) return [];
    allowedValueFacts.add(fact);
    if (entry.allowedValues.includes(value as string | boolean | number)) return [];
    const expected = entry.allowedValues.map((allowed) => JSON.stringify(allowed)).join(" | ");
    return [{ path: entry.name, code: "not_allowed", message: `${entry.name} must be one of ${expected}`, expected, received: safeReceivedValue(value) }];
  });
  const alternativeGroups = new Set<string>();
  const alternativeDiagnostics = contract.requirements.flatMap((entry) => {
    const alternatives = entry.alternatives;
    if (alternatives === undefined ||
      (entry.condition !== undefined && !inputConditionMatches(entry.condition, effectiveRecord))) return [];
    const signature = JSON.stringify([entry.condition, alternatives]);
    if (alternativeGroups.has(signature)) return [];
    alternativeGroups.add(signature);
    const selected = alternatives.members.filter((member) => {
      const value = effectiveRecord[member.name];
      return member.whenTrue === true ? value === true : value !== undefined;
    });
    const invalid = alternatives.cardinality === "exactly-one" ? selected.length !== 1
      : alternatives.cardinality === "at-least-one" ? selected.length === 0 : selected.length > 1;
    if (!invalid) return [];
    const members = alternatives.members.map((member) => `${member.name}${member.whenTrue === true ? "=true" : ""}`);
    const expected = alternatives.cardinality === "exactly-one" ? `exactly one of ${members.join(" | ")}`
      : alternatives.cardinality === "at-least-one" ? `at least one of ${members.join(" | ")}` : `at most one of ${members.join(" | ")}`;
    const received = selected.map((member) => `${member.name}${member.whenTrue === true ? "=true" : ""}`).join(" | ") || "none";
    return [{ path: members.join("|"), code: alternatives.cardinality === "at-most-one" ? "exclusive" : "alternative-required", message: `${expected}; received ${received}`, expected, received }];
  });
  const allDiagnostics = [...diagnostics, ...requiredDiagnostics, ...allowedValueDiagnostics, ...alternativeDiagnostics, ...selectorDiagnostic];
  const conditionalRequirementFacts = contract.requirements.filter((entry) =>
    entry.condition !== undefined || entry.alternatives !== undefined || entry.allowedValues !== undefined
  );
  if (!parsed.success || missing.length > 0 || allowedValueDiagnostics.length > 0 || alternativeDiagnostics.length > 0 || selectorInvalid) {
    const first = allDiagnostics[0];
    const facts = first?.path === undefined || first.expected === undefined || first.received === undefined
      ? undefined
      : { path: first.path, expected: first.expected, received: first.received };
    const option = definition.cli.options.find((entry) => entry.key === facts?.path);
    const rejected = facts !== undefined && facts.path !== "" ? {
      path: option?.flags.split(/[ <]/)[0] ?? facts.path,
      expected: facts.expected,
      received: facts.received,
    } : selectorDiagnostic[0] !== undefined ? {
      path: selector?.flags.split(/[ <]/)[0] ?? selectorDiagnostic[0].path,
      expected: selectorDiagnostic[0].expected,
      received: selectorDiagnostic[0].received,
    } : missing.length === 1 ? { path: missing[0]!, expected: "present", received: "undefined" } : undefined;
    return { success: false, envelope: refusalEnvelope({
      command: definition.id, status: "usage", code: "command.invalid-input", exitCode: 2,
      message: allDiagnostics.length === 1 ? allDiagnostics[0]!.message : "Invalid command input",
      diagnostics: allDiagnostics,
      details: {
        required,
        defaults: contract.defaults,
        requirements: contract.requirements,
        conditionalRequirements: conditionalRequirementFacts,
      },
      ...(definition.id === "plan.progress" ? { recovery: PROGRESS_RECOVERY } : {}),
      ...(definition.id === "plan.bind" ? { recovery: BIND_RECOVERY } : {}),
      ...(rejected === undefined ? {} : { rejected }),
    }) };
  }
  const parsedRecord = parsed.data !== null && typeof parsed.data === "object" ? parsed.data as Record<string, unknown> : {};
  const stdinText = definition.effects.includes("stdin") && typeof parsedRecord.input === "string"
    ? parsedRecord.input : undefined;
  // The explicit per-call root selector: the schema-validated `harness`
  // field BEFORE any transport shape (a shape may fill a launcher default —
  // only a value the CALLER supplied is the explicit selector).
  const callHarness = parsedRecord.harness;
  return {
    success: true,
    ...admittedCommand({
      definition, contract, data: shape(parsed.data), required,
      ...(typeof selectorValue === "string" ? { sessionId: selectorValue } : {}),
      ...(typeof callHarness === "string" && callHarness.trim() !== "" ? { harness: callHarness } : {}),
      ...(stdinText === undefined ? {} : { stdinText }),
    }),
  };
}

export async function executeCommand(id: string, input: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  const definition = canonicalDefinitions.find((entry) => entry.id === id);
  if (definition === undefined) {
    return { version: 1, command: id, status: "error", code: "command.unknown", exitCode: 1, message: `unknown command: ${id}` };
  }
  const contract = commandSchemasById.get(definition.id)!;
  // The declared payload contract is part of the input contract on BOTH
  // transports, so the CLI entry validates the composed schema exactly as the
  // MCP route does: one payload failure and one missing requirement are
  // reported together, with the same nested per-field facts.
  const admitted = admitCommandInput(definition, input, contract, payloadComposedSchema(definition), undefined, context);
  if (!admitted.success) return admitted.envelope;
  return admitted.execute(context);
}