import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import { refusalEnvelope } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandDefinition, CommandEnvelope } from "../types.js";
import { contracts as reviewContracts, inputSchema as reviewInput, requirementsFor as reviewRequirements } from "./pr-review.js";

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

/**
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
 * Publication belongs to the PR object: it shares the `pr-review.post`
 * implementation, so head alignment, the 422 fold and the unknown-outcome
 * contract stay one behavior.
 */
const reviewPostContract = reviewContracts.post;
const reviewPostInput = reviewInput.pick({ pr: true, bodyFile: true, findings: true, provider: true, replay: true, replayHead: true }).strict();

export function getPrCommandDefinitions(): readonly CommandDefinition[] {
  return [{
    id: "pr.review.post",
    cli: { path: ["pr", "review", "post"], aliases: [], arguments: [], options: reviewPostContract.options },
    input: reviewPostInput,
    output: commandEnvelopeSchema,
    requirements: reviewRequirements("post"),
    effects: reviewPostContract.effects,
    description: reviewPostContract.description,
    execute: async (raw, context): Promise<CommandEnvelope> => {
      // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
      // The published schema is this entry's admission fact: a merge-gate field
      // (`confirm`, `maxPages`) is refused here rather than ignored by the
      // shared publisher's wider parse.
      const parsed = reviewPostInput.safeParse(raw);
      if (!parsed.success) {
        return refusalEnvelope({
          command: "pr.review.post", status: "usage", code: "command.invalid-input", exitCode: 2,
          message: "Invalid input.", diagnostics: decodeInputDiagnostics(parsed.error, raw),
        });
      }
      return import("./pr-review.impl.js").then((module) => module.runReviewVerb("post", parsed.data, context, { id: "pr.review.post", cli: "mstar pr review post" }));
    },
  }, {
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
