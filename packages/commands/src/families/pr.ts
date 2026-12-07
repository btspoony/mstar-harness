import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

export {
  registerMergeGateProvider,
  registerReviewPublisher,
  registeredReviewPublisherIds,
  reviewPublisherFor,
} from "./pr-providers.js";
export type { MergeGateOutcome, MergeGateProvider, MergeGateThreadPage, ReviewPostFailure, ReviewPublisher } from "./pr-providers.js";

export const inputSchema = z.object({
  pr: z.string().optional(),
  confirm: z.string().optional(),
  maxPages: z.string().optional(),
  provider: z.string().optional(),
});
export type Input = z.infer<typeof inputSchema>;

const id = "pr.merge-gate";

const options = [
  { key: "pr", flags: "--pr <n>", required: true },
  { key: "confirm", flags: "--confirm <file.json>", required: false, help: "Optional; the two-confirmation record {head, confirmations: 2, threads: [<thread id>...], digest} that authorizes merging while threads stay unresolved." },
  { key: "maxPages", flags: "--max-pages <n>", required: false, defaultValue: "50", help: "Optional; page cap for the thread scan (100 threads per page). Defaults to 50; raise it when a PR reports more." },
  { key: "provider", flags: "--provider <id>", required: false, defaultValue: "github", help: "Optional; the registered forge adapter that resolves the PR and enumerates its review threads. Defaults to github; an unregistered id refuses." },
] as const;

export function getPrCommandDefinitions(): readonly CommandDefinition[] {
  return [{
    id,
    cli: { path: ["pr", "merge-gate"], aliases: [], arguments: [], options },
    input: inputSchema,
    output: commandEnvelopeSchema,
    requirements: [
      { name: "pr", ownership: "caller" as const, route: "cli" as const, required: true },
      { name: "pr", ownership: "caller" as const, route: "mcp" as const, required: true },
      { name: "confirm", ownership: "caller" as const, route: "cli" as const, required: false, constraint: "optional; required only when unresolved threads stay open" },
      { name: "confirm", ownership: "caller" as const, route: "mcp" as const, required: false, constraint: "optional; required only when unresolved threads stay open" },
      { name: "maxPages", ownership: "derivable" as const, route: "cli" as const, required: false, constraint: "defaults to 50 pages (100 threads per page)" },
      { name: "maxPages", ownership: "derivable" as const, route: "mcp" as const, required: false, constraint: "defaults to 50 pages (100 threads per page)" },
      { name: "provider", ownership: "derivable" as const, route: "cli" as const, required: false, constraint: "defaults to github; a named registered adapter id" },
      { name: "provider", ownership: "derivable" as const, route: "mcp" as const, required: false, constraint: "defaults to github; a named registered adapter id" },
    ],
    effects: ["read", "validate", "process", "service"],
    description: "Decide the review-thread half of the merge gate: enumerate every review thread on the PR's current head and refuse while any stays unresolved, unless a confirmation record binds that head, records two confirmations, names exactly those thread ids and matches their digest. Merge authorization itself also needs the recorded policy or the owner's approval; this is not a review action.",
    execute: (raw, context): Promise<CommandEnvelope> =>
      import("./pr.impl.js").then((module) => module.executePr(raw, context)),
  }];
}
