import { persistPayloadContracts } from "@mstar-harness/engine/kernel";
import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

export type PersistVerb = "persist.write" | "persist.get" | "persist.list" | "persist.delete";

const payloadContracts = persistPayloadContracts();
export const kinds = Object.keys(payloadContracts) as ["review", "json"];
export const kindSchema = z.enum(kinds);
export type PersistKind = (typeof kinds)[number];
function payloadSchema(fields: Readonly<Record<string, { readonly required: boolean; readonly type: string }>>): z.ZodType {
  const shape = Object.fromEntries(Object.entries(fields).map(([name, field]) => {
    const value = field.type === "string" ? z.string() : field.type === "number" ? z.number() : field.type === "array" ? z.array(z.unknown()) : field.type === "object" ? z.record(z.string(), z.unknown()) : z.unknown();
    return [name, field.required ? value : value.optional()];
  }));
  return z.object(shape).passthrough();
}

/**
 * The `json` kind's out-of-contract record, verbatim from the engine contract
 * (`PERSIST_PAYLOAD_CONTRACTS.json`): arbitrary JSON has no domain validator,
 * and the typed alternative is `review`. The same statement is published on
 * both surfaces a caller reads before writing — the kind's schema description
 * in `mstar schema --command persist.write` and the document options in
 * `mstar persist write --help` — so the escape hatch never looks like an
 * undocumented empty schema.
 */
const jsonKindContract = `${payloadContracts.json.reason} ${payloadContracts.json.alternative}`;
const payloadSchemas = {
  review: { schema: payloadSchema(payloadContracts.review.schema) },
  json: { schema: z.unknown().describe(jsonKindContract) },
} as const;
/** One document option's help: which kind is typed, and why `json` is not. */
const documentHelp = `Document for the addressed kind: review is the typed mstar.review/v1 envelope the engine validates; json is an opaque escape — ${jsonKindContract}`;
function command<I, O>(definition: CommandDefinition<I, O>): CommandDefinition<I, O> {
  return definition;
}


export function getPersistCommandDefinitions(): readonly CommandDefinition[] {
  const output = commandEnvelopeSchema;
  return [
    command({
      id: "persist.write",
      cli: {
        path: ["persist", "write"], aliases: [], arguments: [{ key: "kind", required: true, variadic: false, choices: kinds }],
        options: [
          { key: "key", flags: "--key <key>", required: true },
          { key: "input", flags: "--input <json>", required: false, help: documentHelp },
          { key: "file", flags: "--file <path>", required: false, help: documentHelp },
          { key: "store", flags: "--store <module>", required: false },
          { key: "schema", flags: "--schema <id>", required: false },
          { key: "harness", flags: "--harness <path>", required: false },
        ],
      },
      input: z.object({ kind: z.string(), key: z.string().min(1), input: z.string().optional(), file: z.string().optional(), store: z.string().optional(), schema: z.string().optional(), harness: z.string().optional() }),
      payloads: payloadSchemas,
      output, effects: ["write"], description: "Replace one persisted review or JSON document.",
      execute: (input, context) => executePersist("persist.write", input, context),
    }),
    command({
      id: "persist.get",
      cli: { path: ["persist", "get"], aliases: [], arguments: [{ key: "kind", required: true, variadic: false, choices: kinds }], options: [{ key: "key", flags: "--key <key>", required: true }, { key: "validate", flags: "--validate", required: false }, { key: "versioned", flags: "--versioned", required: false }, { key: "store", flags: "--store <module>", required: false }, { key: "harness", flags: "--harness <path>", required: false }] },
      input: z.object({ kind: z.string(), key: z.string().min(1), validate: z.boolean().optional(), versioned: z.boolean().optional(), store: z.string().optional(), harness: z.string().optional() }),
      output, effects: ["read"], description: "Read one persisted document.",
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "validate", ownership: "caller" as const, route, required: false, alternatives: { cardinality: "at-most-one" as const, members: [{ name: "validate", whenTrue: true }, { name: "versioned", whenTrue: true }] }, constraint: "--validate and --versioned cannot be combined" },
      ]),
      execute: (input, context) => executePersist("persist.get", input, context),
    }),
    command({
      id: "persist.list",
      cli: { path: ["persist", "list"], aliases: [], arguments: [{ key: "kind", required: true, variadic: false, choices: kinds }], options: [{ key: "store", flags: "--store <module>", required: false }, { key: "harness", flags: "--harness <path>", required: false }] },
      input: z.object({ kind: z.string(), store: z.string().optional(), harness: z.string().optional() }), output, effects: ["read"], description: "List persisted keys.",
      execute: (input, context) => executePersist("persist.list", input, context),
    }),
    command({
      id: "persist.delete",
      cli: { path: ["persist", "delete"], aliases: [], arguments: [{ key: "kind", required: true, variadic: false, choices: kinds }], options: [{ key: "key", flags: "--key <key>", required: true }, { key: "store", flags: "--store <module>", required: false }, { key: "harness", flags: "--harness <path>", required: false }] },
      input: z.object({ kind: z.string(), key: z.string().min(1), store: z.string().optional(), harness: z.string().optional() }), output, effects: ["write"], description: "Delete one persisted document.",
      execute: (input, context) => executePersist("persist.delete", input, context),
    }),
  ];
}

function executePersist(verb: PersistVerb, input: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  return import("./persist.impl.js").then((module) => module.executePersist(verb, input as never, context));
}
