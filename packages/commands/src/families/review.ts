import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope } from "../types.js";
import { contracts, inputSchema as prReviewInput, requirementsFor, type Verb } from "./pr-review.js";
import { reviewPrepareDefinition } from "./process.js";

/**
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
 * The review-process catalogue: one object-first entry per action. Nothing here
 * posts, merges or authorizes a merge: publication belongs to `pr review post`,
 * the thread check to `pr merge-gate`.
 */

/** see packages/commands/src/families/pr-review.ts — each process action publishes its sibling's contract unchanged. */
const PROCESS_ACTIONS = [
  { action: "size", verb: "size" },
  { action: "seat-prompt", verb: "seat-prompt" },
  { action: "budget", verb: "budget" },
  { action: "tally", verb: "tally" },
  { action: "report-path", verb: "report-path" },
  { action: "verify", verb: "validate-report" },
  { action: "cleanup", verb: "worktree-cleanup" },
] as const satisfies readonly { action: string; verb: Verb }[];

export type ReviewAction = "run" | "prepare" | (typeof PROCESS_ACTIONS)[number]["action"];

export const idFor = (action: ReviewAction) => `review.${action}`;

/** see packages/commands/src/families/pr-review.ts — the verb a process action executes, undefined for `run`/`prepare`. */
export function processVerbFor(action: string): Verb | undefined {
  return PROCESS_ACTIONS.find((entry) => entry.action === action)?.verb;
}

/**
 * see skills/mstar-audit/references/pr-review.md
 * The `review run` inputs: the target selects the reviewed object, the optional
 * tier fixes the depth, and `diffFile` names the changeset a `diff:` target
 * reviews.
 */
export const runInput = z.object({
  target: z.string(),
  tier: z.enum(["quick", "default", "deep"]).optional(),
  reviewsDir: z.string().optional(),
  date: z.string().optional(),
  diffFile: z.string().optional(),
}).strict();

/** see packages/commands/src/families/process.ts — one published preparation contract. */
export const prepareInput = reviewPrepareDefinition.input.strict();

/** see packages/commands/src/families/pr-review.ts — the exact schema one published review action consumes. */
export function reviewActionInput(action: ReviewAction): z.ZodObject {
  if (action === "run") return runInput;
  if (action === "prepare") return prepareInput;
  const verb = processVerbFor(action);
  if (verb === undefined) throw new Error(`review action ${action} has no execution`);
  const contract = contracts[verb];
  const fields = [...contract.args.map(({ key }) => key), ...contract.options.map(({ key }) => key)];
  return prReviewInput.pick(Object.fromEntries(fields.map((field) => [field, true])) as never).strict();
}

const RUN_OPTIONS: CommandDefinition["cli"]["options"] = [
  { key: "target", flags: "--target <spec>", required: true, help: "Required; pr:<n> | branch:<ref> | diff:<base>..<head>. The run directory is derived from it and recorded." },
  { key: "tier", flags: "--tier <quick|default|deep>", required: false, help: "Optional; the review depth recorded for this run. Omitted when unset; a supplied value never overrides an existing run record." },
  { key: "reviewsDir", flags: "--reviews-dir <dir>", required: false, help: "Optional; review root. Defaults to {REVIEW_DIR} under the harness dir." },
  { key: "date", flags: "--date <YYYY-MM-DD>", required: false, help: "Optional; defaults to the local calendar date and fixes the run directory name." },
  { key: "diffFile", flags: "--diff-file <path>", required: false, help: "For a diff target: the existing prepared changeset the run reviews, or the replacement for a record whose file is gone." },
];

const RUN_REQUIREMENTS: CommandDefinition["requirements"] = (["cli", "mcp"] as const).flatMap((route) => [
  { name: "target", ownership: "caller" as const, route, required: true },
  { name: "tier", ownership: "caller" as const, route, required: false, constraint: "optional; recorded for the run, never inferred" },
  { name: "reviewsDir", ownership: "derivable" as const, route, required: false, constraint: "defaults to {REVIEW_DIR} under the harness dir" },
  { name: "date", ownership: "caller" as const, route, required: false, constraint: "defaults to the local calendar date" },
  { name: "diffFile", ownership: "caller" as const, route, required: false, constraint: "required for a diff target; the prepared changeset the run records" },
]);

const PREPARE_OPTIONS = reviewPrepareDefinition.options;

function processDefinition(action: (typeof PROCESS_ACTIONS)[number]["action"], verb: Verb): CommandDefinition {
  const contract = contracts[verb];
  const id = idFor(action);
  return {
    id,
    cli: { path: ["review", action], aliases: [], arguments: contract.args, options: contract.options },
    input: reviewActionInput(action),
    output: commandEnvelopeSchema,
    requirements: requirementsFor(verb),
    effects: contract.effects,
    description: contract.description,
    execute: (raw, context): Promise<CommandEnvelope> =>
      import("./review.impl.js").then((module) => module.executeReviewAction(action, raw, context)),
  };
}

export function getReviewCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: idFor("run"),
      cli: { path: ["review", "run"], aliases: [], arguments: [], options: RUN_OPTIONS },
      input: runInput,
      output: commandEnvelopeSchema,
      requirements: RUN_REQUIREMENTS,
      effects: ["read", "write", "process"],
      description: "Create or consume one review run: resolve its directory from the target, prepare the materials a pr/branch target needs once, record the handle in run.json, and return that handle plus the next capabilities. Missing recorded materials are refreshed in place; the command never posts, merges, waits for a model or writes a verdict.",
      execute: (raw, context): Promise<CommandEnvelope> =>
        import("./review.impl.js").then((module) => module.executeReviewAction("run", raw, context)),
    },
    {
      id: idFor("prepare"),
      cli: { path: ["review", "prepare"], aliases: [], arguments: [], options: PREPARE_OPTIONS },
      input: prepareInput,
      output: commandEnvelopeSchema,
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "pr", ownership: "caller" as const, route, required: false, constraint: "exactly one of pr | branch | diff | workingTree | commit selects the material" },
        { name: "branch", ownership: "caller" as const, route, required: false, constraint: "exactly one of pr | branch | diff | workingTree | commit selects the material" },
        { name: "diff", ownership: "caller" as const, route, required: false, constraint: "exactly one of pr | branch | diff | workingTree | commit selects the material" },
        { name: "workingTree", ownership: "caller" as const, route, required: false, constraint: "exactly one of pr | branch | diff | workingTree | commit selects the material" },
        { name: "commit", ownership: "caller" as const, route, required: false, constraint: "exactly one of pr | branch | diff | workingTree | commit selects the material" },
        { name: "targetPath", ownership: "caller" as const, route, required: false, constraint: "defaults to a free path under the source checkout's sibling worktree root" },
      ]),
      effects: reviewPrepareDefinition.effects,
      description: reviewPrepareDefinition.description,
      execute: (raw, context): Promise<CommandEnvelope> =>
        import("./review.impl.js").then((module) => module.executeReviewAction("prepare", raw, context)),
    },
    ...PROCESS_ACTIONS.map(({ action, verb }) => processDefinition(action, verb)),
  ];
}
