import { z } from "zod";
import type { GateResult } from "@mstar-harness/engine/kernel";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, CommandRequirement, InvocationContext, PayloadDescriptor } from "../types.js";

const trackPrefix = (path: readonly PropertyKey[]): string => {
  const index = path.filter((part) => typeof part === "number").at(-1);
  return typeof index === "number" ? `tracks[${index}]` : "tracks";
};
export const tracksSchema = z.array(
  z.object(
    {
      worktreePath: z.string({ error: (issue) => `${trackPrefix(issue.path ?? [])}.worktreePath must be a string` }),
      workingBranch: z.string({ error: (issue) => `${trackPrefix(issue.path ?? [])}.workingBranch must be a string` }),
    },
    { error: (issue) => `${trackPrefix(issue.path ?? [])} must be an object with string worktreePath and workingBranch` },
  ),
  { error: () => "tracks must be an array of {worktreePath, workingBranch}" },
);

// see packages/engine/src/domains/workflow/delivery-check.ts deliveryTreeCheck - these bounds mirror its admitted options.
const DELIVERY_CHECK_MAX_TIMEOUT_MS = 2_147_483_647;
// see packages/commands/src/worktree-payload.test.ts - Zod `.regex(/^[^\u0000]*$/u)` emits a non-RE2 pattern in JSON Schema that breaks Go/RE2 MCP hosts (such as `agy`);
// `.refine` keeps the runtime NUL-byte rejection without emitting a `pattern` keyword.
const nulFreeString = (member: string, description: string) =>
  z.string({ error: () => `deliveryCheck.${member} must be a string without a NUL byte` })
    .refine((value) => !value.includes("\u0000"), { error: () => `deliveryCheck.${member} must not contain a NUL byte - no process argument can carry it` })
    .describe(description);
const boundedTimeout = z.number({ error: () => `deliveryCheck.timeoutMs must be an integer in 1..${DELIVERY_CHECK_MAX_TIMEOUT_MS}` })
  .int({ error: () => `deliveryCheck.timeoutMs must be an integer in 1..${DELIVERY_CHECK_MAX_TIMEOUT_MS}` })
  .min(1, { error: () => `deliveryCheck.timeoutMs must be an integer in 1..${DELIVERY_CHECK_MAX_TIMEOUT_MS}` })
  .max(DELIVERY_CHECK_MAX_TIMEOUT_MS, { error: () => `deliveryCheck.timeoutMs must be an integer in 1..${DELIVERY_CHECK_MAX_TIMEOUT_MS}` })
  .optional()
  .describe("One final-tree install/build/scoped-test timeout: integer 1..2147483647 ms, default 600000");
const deliveryCheckSchema = z.object(
  {
    repo: nulFreeString("repo", "Absolute path of an existing Git checkout used for Git plumbing; the check creates and removes only its own temporary detached checkout"),
    head: nulFreeString("head", "Final PR head commit or ref; only this tree is installed, built and tested"),
    testCommand: nulFreeString("testCommand", "Required final-tree command, shell-interpreted in the detached head checkout; it owns dependency install, build and scoped tests and is never defaulted. Cancellation terminates the active process tree on a best-effort basis and always attempts checkout cleanup"),
    timeoutMs: boundedTimeout,
  },
  { error: () => "deliveryCheck must be an object with repo, head and testCommand (optional timeoutMs)" },
);

export type Input = {
  assignmentFile?: string; branch?: string; planId?: string; plan?: string; workflow?: string; harness?: string;
  mainBranch?: string; entry?: boolean; l2?: boolean; controlClean?: boolean; tracks?: { worktreePath: string; workingBranch: string }[]; files?: string[]; mode?: string; reviewers?: string[];
  risks?: string[]; handoffs?: string[]; dual?: string; prBot?: boolean;
  target?: string; type?: string; prVariant?: boolean; diffBase?: string; wrap?: boolean; profile?: string; annotations?: boolean; dir?: string; docPath?: string; knowledgeDir?: string;
  skillDir?: string; rolesDir?: string; skillsDir?: string; scope?: "full" | "mapping"; skillPresets?: string; reportFile?: string;
  role?: string; requestKind?: string[]; trigger?: string[]; intent?: string; preset?: string; assignment?: string; facts?: boolean; host?: string;
  deliveryCheck?: { repo: string; head: string; testCommand: string; timeoutMs?: number };
};
/** see packages/commands/src/families/validation.ts `lintOne` — `line` is 1-based; a rule that computes one sets it so the annotation output can locate the finding. */
export type Violation = GateResult["violations"][number] & { line?: number };

// see packages/commands/src/families/validation.impl.ts (roles.direct) — the mode rule is part of the admitted record, so a foreign selector refuses in the first envelope and discovery publishes the same alternatives; explicit `--role` keeps its precedence inside both request and Assignment modes.
const rolesDirectRequirements: readonly CommandRequirement[] = (["cli", "mcp"] as const).flatMap((route) =>
  // see packages/commands/src/families/validation.impl.ts (roles.direct) - `--facts` answers from the compiled trigger tables and returns before any other field is read.
  // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md §1 - attach the two alternative groups onto existing entries so each field renders once while admission enforces every rule unchanged.
  ["role", "requestKind", "trigger", "skillPresets", "mode", "intent", "preset", "assignment", "host", "rolesDir", "skillsDir"].map((name) => ({
    name,
    ownership: "caller" as const,
    route,
    forbiddenWhen: { field: "facts", equals: true },
    ...(name === "assignment"
      ? { alternatives: { cardinality: "at-most-one" as const, members: [{ name: "assignment" }, { name: "requestKind" }] } }
      : name === "role"
        ? { alternatives: { cardinality: "at-least-one" as const, members: [{ name: "facts", whenTrue: true }, { name: "assignment" }, { name: "role" }, { name: "requestKind" }] } }
        : {}),
  })),
);

export const verbs = ["roles.dispatch", "worktree.verify", "worktree.qc-alignment", "review.seats", "lint", "roles.validate", "roles.direct", "review.validate-qc-report"] as const;
const worktreeCheckSchema = z.object({ planId: z.string().optional(), plan: z.string().optional(), workflow: z.string().optional(), harness: z.string().optional(), mainBranch: z.string().optional(), entry: z.boolean().optional(), l2: z.boolean().optional(), controlClean: z.boolean().optional(), tracks: tracksSchema.optional(), deliveryCheck: deliveryCheckSchema.optional() });
export const schemas: Record<(typeof verbs)[number], z.ZodType<Input>> = {
  "roles.dispatch": z.object({ assignmentFile: z.string().optional(), branch: z.string().optional() }).strict(),
  "worktree.verify": worktreeCheckSchema,
  "worktree.qc-alignment": z.object({ files: z.array(z.string()).optional() }),
  "review.seats": z.object({ assignmentFile: z.string().optional(), mode: z.string().optional(), reviewers: z.array(z.string()).optional(), risks: z.array(z.string()).optional(), handoffs: z.array(z.string()).optional(), dual: z.string().optional(), prBot: z.boolean().optional() }),
  lint: z.object({ target: z.string().optional(), type: z.string().optional(), plan: z.string().optional(), prVariant: z.boolean().optional(), diffBase: z.string().optional(), wrap: z.boolean().optional(), profile: z.string().optional(), annotations: z.boolean().optional() }),
  "roles.validate": z.object({ rolesDir: z.string().optional(), skillsDir: z.string().optional(), scope: z.enum(["full", "mapping"]).optional() }),
  "roles.direct": z.object({
    role: z.string().optional(),
    requestKind: z.array(z.string()).optional(),
    trigger: z.array(z.string()).optional(),
    skillPresets: z.string().optional(),
    mode: z.enum(["read-only", "writable", "verification"]).optional(),
    intent: z.enum(["bounded-unit", "plan", "iteration", "done", "delivery"]).optional(),
    preset: z.enum(["direct", "standard", "none"]).optional(),
    assignment: z.string().optional(),
    facts: z.boolean().optional(),
    host: z.string().optional(),
    rolesDir: z.string().optional(),
    skillsDir: z.string().optional(),
  }).strict(),
  "review.validate-qc-report": z.object({ reportFile: z.string().optional() }),
};

type ValidationContract = { path: string[]; args: { key: string; required: boolean; variadic: boolean }[]; options: { key: string; flags: string; help?: string; defaultValue?: unknown; context?: "sessionId" }[]; effects: CommandDefinition["effects"]; description: string };
const contractBase: Record<Exclude<(typeof verbs)[number], "worktree.verify">, ValidationContract> & { "worktree.verify.base": ValidationContract } = {
  "roles.dispatch": { path: ["roles", "dispatch"], args: [{ key: "assignmentFile", required: true, variadic: false }], options: [{ key: "branch", flags: "--branch <branch>", help: "Optional branch name override checked against branch-protection rules." }], effects: ["read", "validate"], description: "Validate an Assignment's front matter fields and branch protection. Fields live ONLY in the document's `---`-fenced YAML front matter (snake_case keys: execute_as, task_category, working_branch / branch_policy, write_domain, worktree_path, control_write_paths, execution_mode, budget, return_shape, task_budget, and optional delegation which defaults to forbidden for leaf roles). Derived defaults (delegation, acceptance_gate, findings_cleanup, who_runs_this_turn) are surfaced in the ok output data; retired ceremony keys fail as `document.frontmatter.unknown`. A retired `**Label**` body-line document refuses `dispatch.assignment.legacy-format` with the front matter recovery. The file's own content may be an `Assignment file: <abs>` pointer instead, resolved under an accepted assignment home. Write domain: control requires `worktree_path`, one branch form, and a `control_write_paths` list; paths are concrete, absolute or relative to `worktree_path`, and must be gitignored in the control checkout. A trailing / declares a directory; a path without it is checked under both file and directory ignore rules and must be ignored in both." },
  "worktree.verify.base": { path: ["worktree", "verify"], args: [{ key: "planId", required: false, variadic: false }], options: [{ key: "plan", flags: "--plan <plan-id>" }, { key: "workflow", flags: "--workflow <id>" }, { key: "entry", flags: "--entry" }, { key: "harness", flags: "--harness <path>" }, { key: "mainBranch", flags: "--main-branch <branch>" }, { key: "l2", flags: "--l2" }, { key: "controlClean", flags: "--control-clean" }, { key: "tracks", flags: "--tracks <json>" }, { key: "deliveryCheck", flags: "--delivery-check <json>", help: "Optional; exclusive: validate only the final PR head tree in one temporary detached checkout. JSON object {repo, head, testCommand, timeoutMs?}: repo is an absolute checkout path; head is the final PR commit or ref; testCommand is required, shell-interpreted, and owns dependency install, build and scoped tests. timeoutMs is an integer 1..2147483647 ms (default 600000). Intermediate commits are not checked and cannot block publication. Cancellation attempts to terminate the active command tree and always attempts checkout cleanup. The harness field is MCP root admission/transport context and never replaces the payload fields. Conflicts with every other mode selector." }], effects: ["read", "validate", "process"], description: "Check engine-enforced workflow-entry facts, the L1/L2 worktree pre-dispatch gate, the control root tracked-change gate (--control-clean), or the final PR tree (--delivery-check: one detached checkout of head runs the caller's install/build/scoped-test command; intermediate commits are not publication gates). The harness root selector is MCP root admission/transport context and never replaces the delivery payload." },
  "worktree.qc-alignment": { path: ["worktree", "qc-alignment"], args: [{ key: "files", required: true, variadic: true }], options: [], effects: ["read", "validate"], description: "Assert QC Assignment alignment." },
  "review.seats": { path: ["review", "seats"], args: [{ key: "assignmentFile", required: true, variadic: false }], options: [{ key: "mode", flags: "--mode <sdd|inline|targeted>", help: "Optional; overrides the Assignment's execution_mode." }, { key: "reviewers", flags: "--reviewers <list>", help: "Optional; the seats this round dispatches. A dual override must be exactly qc-specialist,qc-specialist-2; any other list must equal the selected seats, and a list that differs is refused as dispatch.seat-selection.mismatch." }, { key: "risks", flags: "--risks <list>", help: "Required for sdd: the named review risks, or none when the round assessed none. An omitted list is refused as review-selection.risks.missing, and an undeclared risk name is refused with the accepted set." }, { key: "handoffs", flags: "--handoffs <list>", help: "Optional; reasons to review one task before integration (interface-handoff, expensive-downstream-decision), or none." }, { key: "dual", flags: "--dual <owner:reason>", help: 'Optional; an explicit full dual-wave override written "<owner>: <reason>" (quote it). A missing owner or reason is refused.' }, { key: "prBot", flags: "--pr-bot", help: "Optional; mark that an active PR review bot handles routine diff review so sdd with --risks none selects 0 local QC seats." }], effects: ["read", "validate"], description: "Select a round's QC seats by execution mode, declared risks and handoffs, PR bot presence, or an explicit dual override, and assert dual identity for the override wave." },
  lint: { path: ["lint"], args: [{ key: "target", required: false, variadic: false }], options: [{ key: "type", flags: "--type <type>" }, { key: "plan", flags: "--plan <plan-file>", help: "Optional with --type report; read the plan's declared goal_contract_revision and prototype_revision and refuse a scenario record naming another revision or an unconfirmed prototype baseline. Without it report lint proves structure only, never freshness." }, { key: "prVariant", flags: "--pr-variant" }, { key: "diffBase", flags: "--diff-base <ref>" }, { key: "wrap", flags: "--wrap" }, { key: "profile", flags: "--profile <generic|mstar>", defaultValue: "generic", help: "Optional; rule profile, generic (default) or mstar. generic reports only rules that hold for any repository; mstar adds the harness methodology rules (ADR buckets, spec skeleton, plan quality bar, skill frontmatter contract, provenance citations). An mstar-only --type under generic refuses; a type with a generic column never does." }, { key: "annotations", flags: "--annotations", help: "Optional; also emit one GitHub Actions ::error workflow command per violation on stderr. The JSON envelope, the exit code and the stderr count lines stay unchanged. A host that supplies no stderr (an MCP host) receives no annotations, and the run reports `annotations skipped: <n>` instead of dropping them silently." }], effects: ["read", "validate", "process"], description: "Lint harness artifacts by content type (plan | skill | strategy | report | code | finding | provenance | specs | adr | acceptance | iteration | knowledge | markdown | compound | design-md | test-hygiene | locked-paths | arch-boundary), under a rule profile: generic (default) or mstar. generic reports only the rules that hold for any repository \u2014 code comments, fences, frontmatter presence, and an ADR/spec document's fence closure plus a dead specs index link; mstar adds the harness methodology rules. An explicit mstar-only type (plan | strategy | report | finding | acceptance | iteration | provenance) under generic is a usage refusal naming --profile mstar, and a walk skips files inferred as those types. A directory is walked; only `code`, `provenance` and `iteration` define a file selector (an extension set, and the `delivery-compass.md` name), so `--type` narrows that walk only for them (`--type code` is the form the comment gate runs), and `--type iteration` also selects nothing for a file that is not a `delivery-compass.md`, while every other type walks every collected file - except `specs` and `adr`, which run their own document-layer tree check instead. `--type acceptance` validates ONE PM acceptance report's front matter (plan_id, gate, verdict, generated_at) against the shared `pm-acceptance` document schema and refuses a directory target, naming the report file. An unclassified comment without `--diff-base` is an advisory marker, with one `unclassified comments: <n>` summary line on stderr; `--diff-base <ref>` turns it into a violation on any comment line the change adds or modifies (any line of a block counts), which refuses the run and exits 1. The ratchet applies to every type: `code` compares line ranges, and any other type reports a file the diff mentions at all (document findings carry no line). A corpus type (`specs` / `adr`) resolves its directory when no target is given - the `.mstarc` `[config]` declaration or the documented candidate chain, never created, and a resolved corpus must be a directory - and an absent corpus refuses `lint.corpus.absent` instead of reporting a clean tree. `knowledge` joins that set and validates every `**/*.md` under the resolved directory with the knowledge schema (`lint --type compound`'s document check), skipping a basename `README.md`; it never reads `store.db`, so corpus discovery is not part of it, and a FILE target is a usage refusal naming `lint --type compound`. `--type compound` validates one knowledge document file (a directory target is a usage refusal). `--type design-md` validates `DESIGN.md` (and `DESIGN.dark.md` parity when present) under a directory target or the target file's parent directory. `--type markdown` requires a directory target inside a git checkout: it resolves every link and heading anchor of the tracked Markdown under that directory against the checkout's whole tracked set, reporting `lint.markdown.link-missing-target` / `link-escapes-root` / `link-invalid-encoding` / `link-unreadable` / `anchor-missing` / `anchor-unsupported-fragment` with a 1-based `line`, and a `git ls-files` failure is `lint.markdown.untracked`. `--wrap` (off by default) additionally reports `lint.markdown.paragraph-wrapped` for each paragraph spanning more than one physical line; wrapping is a house style, not a defect, so it is opt-in. Under `--diff-base` a markdown source is judged only when the diff touches it. Repo-level generic checks (`test-hygiene`, `locked-paths`, `arch-boundary`) may omit the target inside a git checkout (defaulting to the checkout root). `--type test-hygiene` requires `--diff-base <ref>` and runs the changed-line test-hygiene ratchet (internal relative collaborator mocks, test-only exports, new non-invariant `src/*.test.*` mirrors, `twin-file` duplicates, `bloated-file-growth`, and `accretion-ratio`), configured by `.mstarc [testing]` keys: mode keys (`ratchet`, `twin_file`, `bloated_file_growth`, `accretion_ratio`) accept `warn | error | off` (`twin_file` inherits `ratchet` when omitted; `bloated_file_growth` and `accretion_ratio` default to `warn`); `invariant_paths` takes comma-separated globs; `max_test_file_lines` is a positive integer (default `1500`); `max_test_to_prod_ratio` is a positive decimal (default `1.5`). `--type locked-paths` requires `--diff-base <ref>` and runs the symmetric CI tamper-lock diff gate against `.mstar/locked-paths.json`; locked files pass only with matching `unlocked_records` entries from `mstar verify unlock-tests --paths <path> --reason \"<why>\"`. `--type arch-boundary` runs deterministic import-boundary checks from `.mstarc [architecture] deny_import = <fromGlob>-><toGlob>` (no-op when unconfigured; optional `--diff-base <ref>` scopes to touched files)." },
  "roles.validate": { path: ["roles", "validate"], args: [], options: [{ key: "rolesDir", flags: "--roles-dir <dir>", help: "Path to the mstar-roles skill directory (containing SKILL.md and references/), not the references/ subdirectory." }, { key: "skillsDir", flags: "--skills-dir <dir>", help: "Directory containing mstar-* skills corpus to validate." }, { key: "scope", flags: "--scope <full|mapping>", defaultValue: "full", help: "Optional; full (default) also requires the capability declaration asset, every canonical role identity and valid declaration/chapter targets. mapping runs only the mapping/load-order checks for a narrow fixture." }], effects: ["read", "validate"], description: "Validate the role mapping, load-order and capability declaration corpus." },
  "roles.direct": { path: ["roles", "direct"], args: [], options: [{ key: "assignment", flags: "--assignment <file>", help: "Optional; parse a PM Assignment's front matter (execute_as, execution_mode, task_category, qc_mode, review_package_path, review_report_path, qc_report_path, skill_presets) and return the structured dispatch decision (role, preset, method, writable authority, report path). Conflicts with request kinds." }, { key: "role", flags: "--role <role-id>", help: "Optional; explicit role binding. It wins over request kinds." }, { key: "requestKind", flags: "--request-kind <kinds>", help: "Optional; comma list selecting one role, e.g. prototype (design handoff), goal-verification (read-only evidence judgment), ui, implementation, review, e2e or prose (HEAD-resolvability pass). See --facts for all kinds." }, { key: "trigger", flags: "--trigger <tokens>", help: "Optional; additional documented capability facts (comma list), e.g. design-system for visual evidence, repo-write, phase-gate, ui, cli, high-risk, owner-choice." }, { key: "skillPresets", flags: "--skill-presets <none|standard>", help: "Optional; the Assignment Skill presets decision. none keeps the identity, its triggered role-owned methods and the preset-independent owner-choice advice; standard or omission selects the leaf direct baseline, and the lead standard preset refuses. The flag must agree with the Assignment's own selection, and is rejected when that Assignment names a skill list." }, { key: "mode", flags: "--mode <read-only|writable|verification>", help: "Optional; direct Mode, defaults to read-only. A writable unit supplies the repo-write capability fact to selection and the runner." }, { key: "intent", flags: "--intent <bounded-unit|plan|iteration|done|delivery>", help: "Optional; defaults to bounded-unit. A lifecycle intent refuses and names the lead route." }, { key: "preset", flags: "--preset <direct|standard|none>", help: "Optional; defaults to direct, which drops lifecycle startup targets. A direct unit accepts only direct or none; standard is lead/PM engine use and refuses here." }, { key: "facts", flags: "--facts", help: "Print the machine-readable trigger vocabulary, request kinds, direct exclusions and high-risk/owner-choice conditions from the engine SSOT." }, { key: "host", flags: "--host <host-id>", help: "Optional; resolve that host's corpus to a concrete absolute root (omp, opencode, dsh, cursor, agy, codex, qoder) and refuse when it is absent; a checkout skills/ corpus in the invocation directory serves omp, opencode and dsh first when every selected closure target is a readable regular file there, otherwise their own install serves if it passes the same check; codex applies the same selected-target rule, while cursor, agy and qoder resolve only their install, and an explicitly selected corpus is never retried. Without --host the checkout/workspace default is used. The response names the effective roots and their source, host:<id>:checkout or host:<id>:installed." }, { key: "rolesDir", flags: "--roles-dir <dir>", help: "Optional override path to the mstar-roles skill directory (containing SKILL.md and references/), not the references/ subdirectory." }, { key: "skillsDir", flags: "--skills-dir <dir>", help: "Optional override directory containing mstar-* skills corpus." }], effects: ["read", "validate"], description: "Resolve a direct role binding and return the exact capability closure, escalation hints and bounded-unit exit, or a refusal with recovery. Loads no lifecycle topic." },
  "review.validate-qc-report": { path: ["review", "validate-qc-report"], args: [{ key: "reportFile", required: true, variadic: false }], options: [], effects: ["read", "validate"], description: "Validate a saved QC seat report." },
};
const contract: Record<(typeof verbs)[number], ValidationContract> = {
  ...contractBase,
  "worktree.verify": { ...contractBase["worktree.verify.base"], path: ["worktree", "verify"] },
};
function definition(verb: (typeof verbs)[number]): CommandDefinition<Input, unknown> {
  const id = verb;
  const item = contract[verb];
  const payloads: Record<string, PayloadDescriptor> | undefined = verb === "worktree.verify"
    ? { tracks: { schema: tracksSchema }, deliveryCheck: { schema: deliveryCheckSchema } }
    : undefined;
  const assignmentHeaderRequirement = {
    name: "assignmentFile",
    ownership: "caller" as const,
    constraint: "the file's fields live ONLY in a `---`-fenced YAML front matter block of snake_case keys (execute_as, task_category, working_branch / branch_policy, and so on; delegation defaults to forbidden when omitted on leaf roles); body `**Label**` lines are prose and declare nothing. The file may instead hold a single `Assignment file: <abs>` pointer line, which is resolved under an accepted assignment home",
  };
  return {
    id,
    cli: { path: item.path, arguments: item.args, options: item.options.map((option) => ({ ...option, required: false })) },
    input: schemas[verb],
    output: commandEnvelopeSchema,
    effects: item.effects,
    description: item.description,
    ...(verb === "roles.dispatch" ? {
      requirements: [
        { ...assignmentHeaderRequirement, route: "cli" as const },
        { ...assignmentHeaderRequirement, route: "mcp" as const },
      ],
    } : {}),
    ...(verb === "worktree.verify" ? {
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "deliveryCheck", ownership: "caller" as const, route, required: false, alternatives: { cardinality: "at-most-one" as const, members: [{ name: "deliveryCheck" }, { name: "controlClean", whenTrue: true }, { name: "l2", whenTrue: true }, { name: "entry", whenTrue: true }] }, constraint: "one mode only: --delivery-check, --control-clean, --l2, --entry, or the default L1 check" },
        { name: "entry", ownership: "caller" as const, route, required: false, alternatives: { cardinality: "at-most-one" as const, members: [{ name: "entry", whenTrue: true }, { name: "plan" }, { name: "planId" }] }, constraint: "entry mode accepts --workflow only; it refuses plan selectors and --main-branch" },
        { name: "mainBranch", ownership: "caller" as const, route, required: false, constraint: "L1-only override; entry, L2, control-clean and delivery-check refuse it" },
        { name: "tracks", ownership: "caller" as const, route, required: true, condition: { field: "l2", equals: true }, constraint: "required when --l2 is selected; the other modes refuse it" },
      ]),
    } : {}),
    ...(verb === "roles.direct" ? { requirements: rolesDirectRequirements } : {}),
    ...(payloads === undefined ? {} : { payloads }),
    execute: (input, context) => executeValidation(id, input, context),
  };
}

/**
 * The validation catalog: verbs, published input/payload schemas, CLI syntax,
 * help and requirements. Nothing here reads the engine, so publishing the
 * catalog does not initialize `workflow`, `lint` or `review-qc`; the lint and
 * validation machinery lives in `./validation.impl.js` behind `execute`.
 */
export function getValidationCommandDefinitions(): readonly CommandDefinition[] { return verbs.map(definition); }

function executeValidation(verb: string, input: Input, context: InvocationContext): Promise<CommandEnvelope> {
  return import("./validation.impl.js").then((module) => module.executeValidation(verb, input, context));
}
