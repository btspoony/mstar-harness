import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope } from "../types.js";

export const verbs = ["tally", "report-path", "validate-report", "post", "worktree-cleanup", "size", "seat-prompt", "budget"] as const;
export type Verb = (typeof verbs)[number];
export type Input = {
  findings?: string; unmetAcUnsafe?: string; unmetAcSafe?: string;
  unmetAcTests?: string; unmetAcDocs?: string;
  stopped?: string; requiredDomains?: string; openedDomains?: string; diffBasis?: string; partialScope?: string[];
  reviewsDir?: string; target?: string; stage?: string; slug?: string; date?: string; reportFile?: string;
  pr?: string; bodyFile?: string; body?: string; worktreePath?: string; branch?: string; reportSaved?: boolean; provider?: string;
  base?: string; head?: string; largestFileTotal?: string; replay?: string; replayHead?: string;
  domain?: string; seat?: string; worktree?: string; security?: boolean; skillRoot?: string; recon?: string[]; tier?: string; diffFile?: string; collectFolded?: boolean; remainingMinutes?: string;
};
export const inputSchema = z.object({
  findings: z.string().optional(), unmetAcUnsafe: z.string().optional(), unmetAcSafe: z.string().optional(),
  stopped: z.string().optional(), requiredDomains: z.string().optional(), openedDomains: z.string().optional(), diffBasis: z.string().optional(), partialScope: z.array(z.string()).optional(),
  unmetAcTests: z.string().optional(), unmetAcDocs: z.string().optional(),
  pr: z.string().optional(), bodyFile: z.string().optional(), body: z.string().optional(), worktreePath: z.string().optional(), branch: z.string().optional(), reportSaved: z.boolean().optional(), provider: z.string().optional(),
  reviewsDir: z.string().optional(), target: z.string().optional(), stage: z.string().optional(), slug: z.string().optional(), date: z.string().optional(), reportFile: z.string().optional(),
  base: z.string().optional(), head: z.string().optional(), largestFileTotal: z.string().optional(), domain: z.string().optional(), seat: z.string().optional(), worktree: z.string().optional(),
  security: z.boolean().optional(), skillRoot: z.string().optional(), recon: z.array(z.string()).optional(), tier: z.string().optional(), diffFile: z.string().optional(), collectFolded: z.boolean().optional(), remainingMinutes: z.string().optional(), replay: z.string().optional(), replayHead: z.string().optional(),
});
export const contracts: Record<Verb, { args: { key: string; required: boolean; variadic: boolean }[]; options: { key: string; flags: string; required: boolean; help?: string; defaultValue?: unknown }[]; effects: readonly CommandDefinition["effects"][number][]; description: string }> = {
  tally: { args: [], options: [{ key: "findings", flags: "--findings <file.json>", required: true, help: "Required; path to a JSON array of {mergeClass: must-fix | should-fix | may-fix | nit}." }, { key: "unmetAcUnsafe", flags: "--unmet-ac-unsafe <n>", required: false, defaultValue: "0", help: "Optional; non-negative integer no greater than 50; defaults to 0; implementation-surface leftover ACs, increments must-fix." }, { key: "unmetAcSafe", flags: "--unmet-ac-safe <n>", required: false, defaultValue: "0", help: "Optional; non-negative integer no greater than 50; defaults to 0; implementation-surface leftover ACs, increments should-fix." }, { key: "unmetAcTests", flags: "--unmet-ac-tests <n>", required: false, defaultValue: "0", help: "Optional; non-negative integer no greater than 50; defaults to 0; tests-surface leftover ACs increment may-fix only." }, { key: "unmetAcDocs", flags: "--unmet-ac-docs <n>", required: false, defaultValue: "0", help: "Optional; non-negative integer no greater than 50; defaults to 0; docs-surface leftover ACs increment may-fix only." }, { key: "stopped", flags: "--stopped <text>", required: false, help: "Optional; non-blank single line naming why the run stopped before synthesis; presence derives the incomplete verdict." }, { key: "requiredDomains", flags: "--required-domains <d,d,...>", required: false, help: "Required; comma-separated single-line domain names, one entry per required seat (a domain with two seats appears twice); at least one; omitted is refused, never inferred." }, { key: "openedDomains", flags: "--opened-domains <d,d,...>", required: false, help: "Required; comma-separated single-line domain names, one entry per seat that returned evidence (a domain with two seats needs two matching entries when both returned); an explicitly empty value means none, omission is refused." }, { key: "diffBasis", flags: "--diff-basis <readable|unreadable>", required: false, help: "Required; one of readable | unreadable; omitted is refused, never defaulted." }, { key: "partialScope", flags: "--partial-scope <scope...>", required: false, defaultValue: [], help: "Optional; repeat once per scope a seat declared as truncated coverage; when the run is unsettled these join the derived unscanned list, and when it settles they are echoed as declaredScopes." }], effects: ["read", "validate"], description: "Compute the PR-review tally from a JSON array of {mergeClass: must-fix|should-fix|may-fix|nit}. The incomplete verdict is derived from run facts (--stopped, --required-domains/--opened-domains one entry per seat, --diff-basis, --partial-scope for truncated scopes), never elapsed time; the three coverage/basis facts are required. --unmet-ac-unsafe, --unmet-ac-safe, --unmet-ac-tests and --unmet-ac-docs default to 0, cap at 50, and split by surface: tests/docs increment may-fix and never select a verdict, implementation increments must-fix (unsafe) or should-fix (safe)." },
  "report-path": { args: [], options: [{ key: "reviewsDir", flags: "--reviews-dir <dir>", required: false, help: "Review root; defaults to {REVIEW_DIR} under the harness dir." }, { key: "target", flags: "--target <spec>", required: true }, { key: "stage", flags: "--stage <1|2>", required: false, help: "Optional, but if supplied it requires --slug; stage must be 1 or 2." }, { key: "slug", flags: "--slug <domain-seat>", required: false, help: "Optional, but if supplied it requires --stage." }, { key: "date", flags: "--date <YYYY-MM-DD>", required: false, help: "Defaults to the local calendar date; no report file is written or reserved." }], effects: ["read"], description: "Compute the report path inside the target's run directory under {REVIEW_DIR} from the PR/branch/diff target, optional paired stage/slug, and local-date default. This command does not write the report, inspect collision state, or add a revision suffix." },
  "validate-report": { args: [{ key: "reportFile", required: true, variadic: false }], options: [], effects: ["read", "validate"], description: "Validate a saved PR-review report and return its structured violations." },
  post: { args: [], options: [{ key: "pr", flags: "--pr <n>", required: true }, { key: "bodyFile", flags: "--body-file <path>", required: true }, { key: "findings", flags: "--findings <file.json>", required: false }, { key: "provider", flags: "--provider <id>", required: false, defaultValue: "github", help: "Optional; the registered forge adapter that resolves the PR and posts the review. Defaults to github; an unregistered id refuses." }, { key: "replayHead", flags: "--replay-head <sha>", required: false, help: "Optional; the head commit whose reviews the operator inspected for --replay. Must equal the head this post resolves, so a moved PR head cannot complete another head's receipt." }, { key: "replay", flags: "--replay <present|absent>", required: false, help: "Optional; the operator-confirmed state of a publication whose outcome is unknown: present marks it recorded without sending, absent allows the corrected send. Required only when a pending receipt cannot be reconciled by the provider." }], effects: ["read", "write", "validate", "process", "service"], description: "Post a body and optional parsed inline findings to the requested PR's resolved current head. If GitHub returns 422 for inline comments, retry once with those comments folded into the review body. A failed final response has unknown outcome: inspect the PR before retrying." },
  "worktree-cleanup": { args: [], options: [{ key: "worktreePath", flags: "--path <dir>", required: true }, { key: "branch", flags: "--branch <name>", required: true }, { key: "reportSaved", flags: "--report-saved", required: false, help: "Only true is an explicit saved-report assertion; otherwise the recorded sidecar must already say true." }], effects: ["read", "write", "process"], description: "Remove the recorded PR-review worktree and branch only when --report-saved=true or the recorded sidecar says reportSaved=true, and only when the supplied branch matches its recorded branch." },
  size: { args: [], options: [{ key: "base", flags: "--base <ref>", required: true }, { key: "head", flags: "--head <ref>", required: true }, { key: "largestFileTotal", flags: "--largest-file-total <n>", required: false, help: "If omitted, derive the largest touched-file line count from Git at head." }], effects: ["read", "process"], description: "Classify base...head changes from Git; derive largest touched-file total from the referenced head when --largest-file-total is omitted." },
  "seat-prompt": { args: [], options: [{ key: "stage", flags: "--stage <1|2>", required: true, help: "Must be 1 or 2; collect-folded=true further restricts this value to 2." }, { key: "domain", flags: "--domain <d>", required: true }, { key: "seat", flags: "--seat <id>", required: true }, { key: "worktree", flags: "--worktree <path>", required: false, help: "Defaults to the invocation current working directory." }, { key: "security", flags: "--security", required: false, defaultValue: false, help: "Defaults to false; collect-folded=true forbids a security seat." }, { key: "skillRoot", flags: "--skill-root <dir>", required: false, defaultValue: "skills/mstar-audit" }, { key: "recon", flags: "--recon <facts...>", required: false, defaultValue: [] }, { key: "tier", flags: "--tier <quick|default|deep>", required: false, defaultValue: "default" }, { key: "diffFile", flags: "--diff-file <path>", required: false, help: "Required when --collect-folded is true." }, { key: "collectFolded", flags: "--collect-folded", required: false, defaultValue: false, help: "Defaults to false; true requires --stage 2 and --diff-file, and cannot be used for a security seat." }, { key: "remainingMinutes", flags: "--remaining-minutes <n>", required: false, help: "Minutes left of the tier's shared soft wall-clock cap at dispatch; negative = already over. Omitted = the prompt states the cap without a remaining figure." }], effects: ["read"], description: "Generate a read-only PR-review seat prompt; worktree defaults to invocation cwd, skillRoot to skills/mstar-audit, recon to [], security and collectFolded to false, tier to default, and no remaining-budget figure." },
  budget: { args: [], options: [], effects: ["read"], description: "Print PR-review tier budgets and the seat progress-nudge cadence." },
};
export const idFor = (verb: Verb) => `pr-review.${verb}`;

/**
 * The identity one shared review action publishes under: the command id and
 * its runnable CLI spelling. A shared implementation names neither itself, so
 * `review prepare` and `pr-review.worktree-setup` can both call it and still
 * publish their own `command`, `code` and recovery text.
 */
export type ReviewCommand = Readonly<{ id: string; cli: string }>;

/** The published requirements of one verb, shared by every id that publishes it. */
export function requirementsFor(verb: Verb): CommandDefinition["requirements"] {
  const contract = contracts[verb];
  return (["cli", "mcp"] as const).flatMap((route) => [
      ...contract.args.filter(({ required }) => required).map(({ key }) => ({ name: key, ownership: "caller" as const, route, required: true })),
      ...contract.options.filter(({ required }) => required).map(({ key }) => ({ name: key, ownership: "caller" as const, route, required: true })),
      ...(verb === "tally" ? [
        { name: "stopped", ownership: "caller" as const, route, required: false, constraint: "non-blank single line; presence derives the incomplete verdict" },
        // Required at execution, not at admission: the family's one
        // collection phase owns the refusal so an omitted fact is reported
        // beside every other invalid field in the same response
        // (packages/cli/AGENTS.md § Aggregated validation).
        { name: "requiredDomains", ownership: "caller" as const, route, required: false, constraint: "required at execution; comma-separated non-empty domain names, one entry per required seat - a domain with two seats appears twice; never inferred - an omission is refused beside the other field diagnostics" },
        { name: "openedDomains", ownership: "caller" as const, route, required: false, constraint: "required at execution; comma-separated domain names, one entry per seat that returned evidence - a domain with two seats appears twice, and both entries are needed when both returned; an empty list is legal, an omission is refused beside the other field diagnostics" },
        // Deliberately no `allowedValues`: admission would short-circuit the
        // collection phase and hide the other tally faults. The family's own
        // check is the single validator for the accepted values.
        { name: "diffBasis", ownership: "caller" as const, route, required: false, constraint: "required at execution; one of readable | unreadable - an omission or an unaccepted value is refused beside the other field diagnostics" },
        { name: "partialScope", ownership: "caller" as const, route, required: false, constraint: "optional; repeat once per scope a seat declared as truncated coverage; each entry is a single line of non-blank text; the entries join the derived unscanned list when the run is unsettled and are echoed as declaredScopes when it settles" },
      ] : []),
      ...(verb === "report-path" ? [
        { name: "reviewsDir", ownership: "derivable" as const, route, required: false, constraint: "defaults to {REVIEW_DIR} under the harness dir" },
        { name: "stage", ownership: "caller" as const, route, required: true, condition: { field: "slug", present: true }, constraint: "stage and slug must be supplied together" },
        { name: "slug", ownership: "caller" as const, route, required: true, condition: { field: "stage", present: true }, constraint: "stage and slug must be supplied together" },
        { name: "date", ownership: "caller" as const, route, required: false, constraint: "defaults to local calendar date" },
      ] : []),
      ...(verb === "worktree-cleanup" ? [
        { name: "reportSaved", ownership: "caller" as const, route, required: false, constraint: "true is an explicit saved-report assertion; if omitted, the recorded sidecar must say true" },
      ] : []),
      ...(verb === "size" ? [
        { name: "largestFileTotal", ownership: "caller" as const, route, required: false, constraint: "when omitted, derive from touched files at head using Git" },
      ] : []),
      ...(verb === "seat-prompt" ? [
        { name: "worktree", ownership: "derivable" as const, route, required: false, constraint: "defaults to invocation cwd; resolved to an absolute path" },
        { name: "skillRoot", ownership: "derivable" as const, route, required: false, constraint: "defaults to skills/mstar-audit, resolved against cwd" },
        { name: "recon", ownership: "derivable" as const, route, required: false, constraint: "defaults to an empty list" },
        { name: "tier", ownership: "derivable" as const, route, required: false, constraint: "defaults to default" },
        { name: "security", ownership: "derivable" as const, route, required: false, constraint: "defaults to false" },
        { name: "collectFolded", ownership: "derivable" as const, route, required: false, constraint: "defaults to false; when true requires stage 2 and diffFile and cannot be a security seat" },
        { name: "stage", ownership: "caller" as const, route, required: false, allowedValues: ["1", "2"] },
        { name: "stage", ownership: "caller" as const, route, required: true, condition: { field: "collectFolded", equals: true }, allowedValues: ["2"] },
        { name: "diffFile", ownership: "caller" as const, route, required: true, condition: { field: "collectFolded", equals: true } },
        { name: "security", ownership: "caller" as const, route, required: false, condition: { field: "collectFolded", equals: true }, allowedValues: [false] },
      ] : []),
  ]);
}

/**
 * The PR-review catalogue: verbs, CLI syntax, published input schemas and the
 * per-verb requirements. Execution (procedure parsing, seat tallies, the forge
 * publisher lookup) lives in `./pr-review.impl.js` behind the asynchronous
 * `execute` boundary, so publishing the catalogue does not initialize
 * `review-qc`.
 */
export function getPrReviewCommandDefinitions(): readonly CommandDefinition[] {
  return verbs.map((verb) => {
    const contract = contracts[verb]; const id = idFor(verb);
    const fields = [...contract.args.map(({ key }) => key), ...contract.options.map(({ key }) => key)];
    return {
      id, cli: { path: ["pr-review", verb], aliases: [], arguments: contract.args, options: contract.options },
      input: inputSchema.pick(Object.fromEntries(fields.map((field) => [field, true])) as never), output: commandEnvelopeSchema,
      requirements: requirementsFor(verb),
      effects: contract.effects,
      description: contract.description,
      execute: (raw, context): Promise<CommandEnvelope> =>
        import("./pr-review.impl.js").then((module) => module.executePrReview(verb, raw, context)),
    };
  });
}
