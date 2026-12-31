import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import { refusalEnvelope } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandDefinition, CommandEnvelope } from "../types.js";
import { contracts as reviewContracts, inputSchema as reviewInput, requirementsFor as reviewRequirements } from "./pr-review.js";

export {
  registerMergeGateProvider,
  registerPrChecksProvider,
  registerReviewPublisher,
  registeredReviewPublisherIds,
  reviewPublisherFor,
} from "./pr-providers.js";
export type {
  MergeGateOutcome,
  MergeGateProvider,
  MergeGateThreadPage,
  PrChecksProvider,
  PrChecksSnapshot,
  ReviewPostFailure,
  ReviewPublisher,
} from "./pr-providers.js";

export const inputSchema = z.object({
  pr: z.string().optional(),
  confirm: z.string().optional(),
  maxPages: z.string().optional(),
  provider: z.string().optional(),
  run: z.string().optional(),
});
export type Input = z.infer<typeof inputSchema>;

export const checksInputSchema = z.object({
  pr: z.string().optional(),
  provider: z.string().optional(),
  botCheck: z.union([z.string(), z.array(z.string())]).optional(),
  markerPrefix: z.string().optional(),
  maxPages: z.string().optional(),
}).strict();
export type ChecksInput = z.infer<typeof checksInputSchema>;

const id = "pr.merge-gate";
const checksId = "pr.checks";

const options = [
  { key: "pr", flags: "--pr <n>", required: true, help: "Pull request number to evaluate." },
  { key: "confirm", flags: "--confirm <file.json>", required: false, help: "Optional; the two-confirmation record {head, confirmations: 2, threads: [<thread id>...], digest} that authorizes merging while threads stay unresolved." },
  { key: "maxPages", flags: "--max-pages <n>", required: false, defaultValue: "50", help: "Optional; page cap for the thread scan (100 threads per page). Defaults to 50; raise it when a PR reports more." },
  { key: "provider", flags: "--provider <id>", required: false, defaultValue: "github", help: "Optional; the registered forge adapter that resolves the PR and enumerates its review threads. Defaults to github; an unregistered id refuses." },
  { key: "run", flags: "--run <id>", required: false, help: "Optional; active run id whose open Steering Memos gate this merge instead of matching the PR head branch against run tracks." },
] as const;

const checksOptions = [
  { key: "pr", flags: "--pr <n>", required: true, help: "Pull request number to inspect." },
  { key: "provider", flags: "--provider <id>", required: false, defaultValue: "github", help: "Optional; the registered forge adapter that resolves the PR and reads its checks. Defaults to github; an unregistered id refuses." },
  { key: "botCheck", flags: "--bot-check <name>", required: false, variadic: true, help: "Optional; repeatable exact check-run name of each attached review bot. Defaults to \"mstar-inspector review\" when omitted; every named bot must settle. At most one marker-publishing bot (the default inspector bot) is supported per probe; other requested bots are marker-less and settle on current-head check-run evidence only." },
  { key: "markerPrefix", flags: "--marker-prefix <text>", required: false, help: "Optional; HTML comment prefix for the single marker-publishing bot overall comment (a multi-bot --marker-prefix refuses). Other requested bots are marker-less and settle on current-head check-run evidence only. Defaults to the mstar-inspector marker when the bot is \"mstar-inspector review\", else empty (marker-less)." },
  { key: "maxPages", flags: "--max-pages <n>", required: false, defaultValue: "50", help: "Optional; page cap per paginated endpoint (100 entries per page). Defaults to 50." },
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
    cli: { path: ["pr", "review", "post"], arguments: [], options: reviewPostContract.options },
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
    cli: { path: ["pr", "merge-gate"], arguments: [], options },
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
      { name: "run", ownership: "caller" as const, route: "cli" as const, required: false, constraint: "optional; active run id to check for open Steering Memos" },
      { name: "run", ownership: "caller" as const, route: "mcp" as const, required: false, constraint: "optional; active run id to check for open Steering Memos" },
    ],
    effects: ["read", "validate", "process", "service"],
    description: "Decide the review-thread half of the merge gate: enumerate every review thread on the PR's current head and refuse while any stays unresolved, unless a confirmation record binds that head, records two confirmations, names exactly those thread ids and matches their digest. Merge authorization itself also needs the recorded policy or the owner's approval; this is not a review action.",
    execute: (raw, context): Promise<CommandEnvelope> =>
      import("./pr.impl.js").then((module) => module.executePr(raw, context)),
  }, {
    id: checksId,
    cli: { path: ["pr", "checks"], arguments: [], options: checksOptions },
    input: checksInputSchema,
    output: commandEnvelopeSchema,
    requirements: [
      { name: "pr", ownership: "caller" as const, route: "cli" as const, required: true },
      { name: "pr", ownership: "caller" as const, route: "mcp" as const, required: true },
      { name: "provider", ownership: "derivable" as const, route: "cli" as const, required: false, constraint: "defaults to github; a named registered adapter id" },
      { name: "provider", ownership: "derivable" as const, route: "mcp" as const, required: false, constraint: "defaults to github; a named registered adapter id" },
      { name: "botCheck", ownership: "derivable" as const, route: "cli" as const, required: false, constraint: "repeatable (array input on MCP); defaults to mstar-inspector review when omitted; every named bot must settle" },
      { name: "botCheck", ownership: "derivable" as const, route: "mcp" as const, required: false, constraint: "string or string array; defaults to mstar-inspector review when omitted; every named bot must settle" },
      { name: "markerPrefix", ownership: "derivable" as const, route: "cli" as const, required: false, constraint: "single --bot-check only (refuses with multiple bots); at most one marker-publishing bot, the default mstar-inspector review bot, per probe; other requested bots are marker-less on current-head check-run evidence; defaults to the mstar-inspector review comment marker for that bot, else empty" },
      { name: "markerPrefix", ownership: "derivable" as const, route: "mcp" as const, required: false, constraint: "single --bot-check only (refuses with multiple bots); at most one marker-publishing bot, the default mstar-inspector review bot, per probe; other requested bots are marker-less on current-head check-run evidence; defaults to the mstar-inspector review comment marker for that bot, else empty" },
      { name: "maxPages", ownership: "derivable" as const, route: "cli" as const, required: false, constraint: "defaults to 50 pages (100 entries per page)" },
      { name: "maxPages", ownership: "derivable" as const, route: "mcp" as const, required: false, constraint: "defaults to 50 pages (100 entries per page)" },
    ],
    effects: ["read", "validate", "process"],
    description: "Read-only settlement probe for a pull request's required CI checks and multiple attached review bots (repeatable --bot-check): binds each bot's check-runs, marked overall comments, and optional empty-increment inheritance to the live head SHA, and reports pushIdle, settled, bots, warnings (including a requiredCi none diagnostic when no required checks are configured), and activeBlockers. At most one marker-publishing bot (the default mstar-inspector review bot) is supported per probe; other requested bots are marker-less and settle on current-head check-run evidence only, and --marker-prefix with multiple bots refuses.",
    execute: async (raw, context): Promise<CommandEnvelope> => {
      const parsed = checksInputSchema.safeParse(raw);
      if (!parsed.success) {
        return refusalEnvelope({
          command: checksId, status: "usage", code: "command.invalid-input", exitCode: 2,
          message: "Invalid input.", diagnostics: decodeInputDiagnostics(parsed.error, raw),
        });
      }
      return import("./pr.impl.js").then((module) => module.executePrChecks(parsed.data, context));
    },
  }];
}
