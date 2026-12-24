import { z } from "zod";
import type { CommandCommitState, CommandErrorCategory, CommandFailureFacts } from "@mstar-harness/engine/kernel";
import type { CommandEnvelope } from "./types.js";
import { owningSkillFor } from "./owning-skills.js";
import { recoveryAction, recoveryNext, renderRecovery } from "./refusal-recovery.js";
import { terminalActionNavigation } from "./navigation-coverage.js";
import { shellWord } from "./shell-word.js";
export { shellWord } from "./shell-word.js";

export type RefusalDiagnostic = Readonly<{
  path?: string;
  code: string;
  message: string;
  helpRoute?: string;
  index?: number;
  expected?: string;
  received?: string;
}>;

type RefusalInputFields = Readonly<{
  command: string;
  code: string;
  message: string;
  helpRoute?: string;
  recovery?: string;
  skill?: string;
  diagnostics?: readonly RefusalDiagnostic[];
  rejected?: Readonly<{ path: string; expected: string; received: string }>;
  details?: Record<string, unknown>;
  next?: string[][];
  failure?: Partial<CommandFailureFacts>;
}>;

export type RefusalInput = RefusalInputFields & (
  | Readonly<{ status: "usage"; exitCode: 2 }>
  | Readonly<{ status: "refused"; exitCode: number }>
);

const NEXT_SCHEMA = z.array(z.array(z.string().min(1)).min(1)).min(1).optional();

// see packages/engine/src/kernel/error-taxonomy.ts (the engine taxonomy owns these vocabularies;
// `satisfies` keeps this runtime copy from drifting into a value the type does not accept)
const FAILURE_CATEGORIES = ["input", "authorization", "state", "conflict", "unavailable", "internal"] as const satisfies readonly CommandErrorCategory[];
const COMMIT_STATES = ["none", "committed", "partial", "unknown"] as const satisfies readonly CommandCommitState[];

const optionalFailureFactsSchema = {
  category: z.enum(FAILURE_CATEGORIES).optional(),
  // see packages/engine/src/kernel/error-taxonomy.ts (classifyUnexpectedCommandError preserves
  // every string the thrown value carries, including an explicit empty one; only a
  // missing identity is minted)
  cause: z.string().optional(),
  commitState: z.enum(COMMIT_STATES).optional(),
  retryable: z.boolean().optional(),
  diagnosticId: z.string().min(1).optional(),
};

/**
 * The shared command-output envelope contract.
 * see packages/commands/src/definitions.ts (the module graph: it lives in this leaf so a
 * family can publish its `output` schema without importing the definition aggregator,
 * and `definitions.js` re-exports this binding for every existing consumer)
 */
const failureEnvelopeSchema = z.object({
  version: z.literal(1),
  command: z.string().min(1),
  status: z.enum(["refused", "error"]),
  code: z.string().min(1),
  exitCode: z.number().int().refine((code) => code !== 0),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
  next: NEXT_SCHEMA,
  ...optionalFailureFactsSchema,
}).passthrough();

export const commandEnvelopeSchema = z.discriminatedUnion("status", [
  z.object({
    version: z.literal(1),
    command: z.string().min(1),
    status: z.literal("ok"),
    code: z.string().min(1),
    exitCode: z.literal(0),
    data: z.unknown(),
    next: NEXT_SCHEMA,
  }).passthrough(),
  failureEnvelopeSchema,
  z.object({
    version: z.literal(1),
    command: z.string().min(1),
    status: z.literal("usage"),
    code: z.string().min(1),
    exitCode: z.literal(2),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    next: NEXT_SCHEMA,
    ...optionalFailureFactsSchema,
  }).passthrough(),
]);

const SUMMARY_LIMIT = 2400;
const SUMMARY_ENTRIES = 20;

function boundedFact(value: string): string {
  return value.length > 100 ? `${value.slice(0, 99)}\u2026` : value;
}

function diagnosticSummary(diagnostics: readonly RefusalDiagnostic[]) {
  const lines = [`${diagnostics.length} input issues:`];
  let length = lines[0]!.length;
  let shown = 0;
  for (const diagnostic of diagnostics) {
    if (shown === SUMMARY_ENTRIES) break;
    const line = diagnostic.path !== undefined && diagnostic.expected !== undefined && diagnostic.received !== undefined
      ? `Rejected ${boundedFact(diagnostic.path)}: expected ${boundedFact(diagnostic.expected)}; received ${boundedFact(diagnostic.received)}`
      : boundedFact(diagnostic.message);
    // Reserve space for the counts/recovery pointer before adding any entry.
    if (length + line.length + 1 > SUMMARY_LIMIT - 120) break;
    lines.push(line);
    length += line.length + 1;
    shown++;
  }
  const omitted = diagnostics.length - shown;
  lines.push(`${shown} shown; ${omitted} omitted. Full diagnostics: details.diagnostics.`);
  return { message: lines.join("\n"), counts: { total: diagnostics.length, shown, omitted } };
}


/** The one layout owner for the recovery lines a refused message ends with. */
function refusalSuffix(helpRoute: string, recovery: string | undefined, next?: string[][]): string {
  const lines = `\nHelp: ${helpRoute}${recovery === undefined ? "" : `\nRecovery: ${recovery}`}`;
  if (next === undefined || next.length === 0) return lines;
  return `${lines}\nNext: ${next.map((argv) => argv.map(shellWord).join(" ")).join("\n  ")}`;
}

/**
 * The message body a refusal publishes before this module appends its Help,
 * Recovery and Next lines. A caller that re-publishes a refusal (the MCP surface
 * rebuilds one per response) reads the body here instead of restating the
 * layout: an already-suffixed message loses exactly that suffix, so the call is
 * idempotent.
 */
export function refusalMessageBody(message: string, helpRoute: string, recovery?: string, next?: string[][]): string {
  const suffix = refusalSuffix(helpRoute, recovery, next);
  return message.endsWith(suffix) ? message.slice(0, -suffix.length) : message;
}

/** Drop the retired `details.next` key while keeping every other detail key. */
export function withoutRetiredDetails(details: Record<string, unknown> | undefined): Record<string, unknown> {
  const { next: _retiredNext, ...rest } = details ?? {};
  return rest;
}

/** Build the shared refusal shape without rewriting engine-authored messages. */
export function refusalEnvelope(input: RefusalInput): CommandEnvelope<never> {
  const helpRoute = input.helpRoute ?? `mstar ${input.command.replaceAll(".", " ")} --help`;
  const skill = input.skill ?? owningSkillFor(input.command);
  // A covered code publishes the registry's own step: the registration is the
  // recovery source, and the caller's sentence only survives for codes it does
  // not cover.
  // see packages/commands/src/refusal-recovery.ts (renderRecovery)
  const recovery = ((input.status === "refused" || input.status === "usage") ? renderRecovery(input.code, input.details) : undefined)
    ?? input.recovery
    ?? (input.status === "usage"
      ? `Run ${helpRoute} and correct the flagged input.${skill === undefined ? "" : ` Owning skill: ${skill}.`}`
      : undefined);
  const { diagnostics, details, rejected, next: inputNext } = input;
  const next: string[][] | undefined = inputNext?.map((one) => [...one]);
  const detailFields = withoutRetiredDetails(details);
  const summary = input.status === "usage" && diagnostics !== undefined && diagnostics.length > 1
    ? diagnosticSummary(diagnostics)
    : undefined;
  const message = summary?.message ?? (rejected === undefined || rejected.path.trim() === ""
    ? input.message
    : `Rejected ${rejected.path}: expected ${rejected.expected}; received ${rejected.received}`);
  // One owner for the executable continuation: a covered code's argv (or a
  // terminal action's named step) is published for BOTH a refused and a usage
  // envelope, and an explicit input next always wins.
  // see packages/commands/src/refusal-recovery.ts (recoveryNext)
  // The sentence may come from the producer (it marks its own cause-specific
  // text authoritative), while the runnable continuation is still the registry's:
  // prose alone would leave the operator without a command to run.
  // see packages/commands/src/refusal-recovery.ts (resolveStep)
  const registryNext: string[][] | undefined = next
    ?? recoveryNext(input.code, details)
    ?? terminalNext(input.code, details);
  const terminalAction = registryNext === undefined ? recoveryAction(input.code, details) : undefined;
  const terminalNavigation = terminalAction?.kind === "terminal" && terminalAction.next === undefined
    ? terminalActionNavigation(input.command, terminalAction.reason)
    : undefined;
  const envelopeDetails = {
    ...detailFields,
    ...(diagnostics === undefined ? {} : { diagnostics }),
    ...(summary === undefined ? {} : { diagnosticSummary: summary.counts }),
    helpRoute,
    ...(skill === undefined ? {} : { skill }),
    ...(recovery === undefined ? {} : { recovery }),
    ...(terminalNavigation === undefined || detailFields.navigation !== undefined ? {} : { navigation: terminalNavigation }),
  };
  const failure = input.failure ?? {};
  if (input.status === "refused") {
    return {
      version: 1, command: input.command, status: "refused", code: input.code, exitCode: input.exitCode,
      // The suffix must carry the SAME argv the envelope publishes, so an MCP
      // republish (refusalMessageBody) strips and rebuilds the exact block instead
      // of appending a second, registry-derived Next block.
      // see packages/cli/src/mcp/outcome.ts (refusalMessageBody)
      message: `${input.message}${refusalSuffix(helpRoute, recovery, registryNext)}`,
      details: envelopeDetails,
      ...failure,
      ...(registryNext === undefined ? {} : { next: registryNext }),
    };
  }
  return {
    version: 1, command: input.command, status: "usage", code: input.code, exitCode: 2,
    message, details: envelopeDetails,
    ...failure,
    ...(registryNext === undefined ? {} : { next: registryNext }),
  };
}


/** A terminal action's named continuation, as a mutable next[] list. see packages/commands/src/refusal-recovery.ts */
function terminalNext(code: string, values: Record<string, unknown> | undefined): string[][] | undefined {
  const action = recoveryAction(code, values);
  return action?.kind === "terminal" && action.next !== undefined ? action.next.map((one) => [...one]) : undefined;
}
