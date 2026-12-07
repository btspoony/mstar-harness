import { z } from "zod";
import type { GateResult } from "@mstar-harness/engine/kernel";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext, PayloadDescriptor } from "../types.js";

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

// see packages/engine/src/worktree.ts commitBoundaryCheck - these bounds mirror its admitted ranges, so a doomed matrix is refused at the input boundary.
const COMMIT_BOUNDARY_MAX_MATRIX = 1500;
const COMMIT_BOUNDARY_MAX_TIMEOUT_MS = 2_147_483_647;
const nulFreeString = (member: string, description: string) =>
  z.string({ error: () => `commitBoundary.${member} must be a string without a NUL byte` })
    .regex(/^[^\u0000]*$/u, { error: () => `commitBoundary.${member} must not contain a NUL byte - no process argument can carry it` })
    .describe(description);
const boundedCount = (member: string, maximum: number, description: string) =>
  z.number({ error: () => `commitBoundary.${member} must be an integer in 1..${maximum}` })
    .int({ error: () => `commitBoundary.${member} must be an integer in 1..${maximum}` })
    .min(1, { error: () => `commitBoundary.${member} must be an integer in 1..${maximum}` })
    .max(maximum, { error: () => `commitBoundary.${member} must be an integer in 1..${maximum}` })
    .optional()
    .describe(description);
export const commitBoundarySchema = z.object(
  {
    repo: nulFreeString("repo", "Absolute path of an existing Git checkout used for Git plumbing; the check only creates and removes its own transient worktree registrations"),
    base: nulFreeString("base", "Range base: a commit or ref that MUST be an ancestor of head (the range is base..head, predecessor semantics)"),
    head: nulFreeString("head", "Range head: the commit or ref whose commits are validated, oldest first"),
    testCommand: nulFreeString("testCommand", "Required scoped test command, shell-interpreted with the fresh detached worktree as its starting directory (not a sandbox) and never defaulted; install/build prerequisites and any side effects belong to it. At a terminated boundary a POSIX process group SIGKILL is only attempted (win32: direct child only); when no signal was delivered the descendant's state is unconfirmed, and a descendant that escaped the group (setsid) is bounded only by the grace timer that settles the return. Cancelling the invocation schedules no later boundary and attempts to terminate the active command tree; cleanup is attempted and any leftover is reported separately by worktree.commit.cleanup-failed"),
    maxCommits: boundedCount("maxCommits", COMMIT_BOUNDARY_MAX_MATRIX, "Checked-boundary cap applied after the range is enumerated: integer 1..1500 (default 50). A count within 1500 above this cap may raise it to at least that count or split base..head; a count above 1500, or a Git id-budget overflow, can only narrow or split"),
    timeoutMs: boundedCount("timeoutMs", COMMIT_BOUNDARY_MAX_TIMEOUT_MS, "Per-command timeout: integer 1..2147483647 ms, default 10000, independent of MSTAR_GIT_PROBE_TIMEOUT_MS which only tunes Git plumbing"),
  },
  { error: () => "commitBoundary must be an object with repo, base, head and testCommand (optional maxCommits, timeoutMs)" },
);

export type Input = {
  assignmentFile?: string; branch?: string; planId?: string; plan?: string; workflow?: string; harness?: string;
  mainBranch?: string; entry?: boolean; l2?: boolean; controlClean?: boolean; tracks?: { worktreePath: string; workingBranch: string }[]; files?: string[]; mode?: string; reviewers?: string[];
  target?: string; type?: string; prVariant?: boolean; diffBase?: string; wrap?: boolean; profile?: string; annotations?: boolean; dir?: string; docPath?: string; knowledgeDir?: string;
  skillDir?: string; rolesDir?: string; skillsDir?: string; reportFile?: string;
  commitBoundary?: { repo: string; base: string; head: string; testCommand: string; maxCommits?: number; timeoutMs?: number };
};
/** see packages/commands/src/families/validation.ts `lintOne` — `line` is 1-based; a rule that computes one sets it so the annotation output can locate the finding. */
export type Violation = GateResult["violations"][number] & { line?: number };

export const verbs = ["dispatch.validate", "worktree.check", "worktree.qc-alignment", "review.seats", "lint", "design-md.validate", "compound.validate", "skill.lint", "roles.validate", "qc.validate-report"] as const;
export const schemas: Record<(typeof verbs)[number], z.ZodType<Input>> = {
  "dispatch.validate": z.object({ assignmentFile: z.string().optional(), branch: z.string().optional() }),
  "worktree.check": z.object({ planId: z.string().optional(), plan: z.string().optional(), workflow: z.string().optional(), harness: z.string().optional(), mainBranch: z.string().optional(), entry: z.boolean().optional(), l2: z.boolean().optional(), controlClean: z.boolean().optional(), tracks: tracksSchema.optional(), commitBoundary: commitBoundarySchema.optional() }),
  "worktree.qc-alignment": z.object({ files: z.array(z.string()).optional() }),
  "review.seats": z.object({ assignmentFile: z.string().optional(), mode: z.string().optional(), reviewers: z.array(z.string()).optional() }),
  lint: z.object({ target: z.string().optional(), type: z.string().optional(), prVariant: z.boolean().optional(), diffBase: z.string().optional(), wrap: z.boolean().optional(), profile: z.string().optional(), annotations: z.boolean().optional() }),
  "design-md.validate": z.object({ dir: z.string().optional() }),
  "compound.validate": z.object({ docPath: z.string().optional(), knowledgeDir: z.string().optional() }),
  "skill.lint": z.object({ skillDir: z.string().optional() }),
  "roles.validate": z.object({ rolesDir: z.string().optional(), skillsDir: z.string().optional() }),
  "qc.validate-report": z.object({ reportFile: z.string().optional() }),
};

const contract: Record<(typeof verbs)[number], { path: string[]; args: { key: string; required: boolean; variadic: boolean }[]; options: { key: string; flags: string; help?: string; defaultValue?: unknown; context?: "sessionId" }[]; effects: CommandDefinition["effects"]; description: string }> = {
  "dispatch.validate": { path: ["dispatch", "validate"], args: [{ key: "assignmentFile", required: true, variadic: false }], options: [{ key: "branch", flags: "--branch <branch>" }], effects: ["read", "validate"], description: "Validate an Assignment's front matter fields and branch protection. Fields live ONLY in the document's `---`-fenced YAML front matter (snake_case keys: execute_as, delegation, task_category, working_branch / branch_policy, write_domain, worktree_path, control_write_paths, execution_mode, budget, return_shape, task_budget); a retired `**Label**` body-line document refuses `dispatch.assignment.legacy-format` with the front matter recovery. The file's own content may be an `Assignment file: <abs>` pointer instead, resolved under an accepted assignment home. Write domain: control requires `worktree_path`, one branch form, and a `control_write_paths` list; paths are concrete, absolute or relative to `worktree_path`, and must be gitignored in the control checkout. A trailing / declares a directory; a path without it is checked under both file and directory ignore rules and must be ignored in both." },
  "worktree.check": { path: ["worktree", "check"], args: [{ key: "planId", required: false, variadic: false }], options: [{ key: "plan", flags: "--plan <plan-id>" }, { key: "workflow", flags: "--workflow <id>" }, { key: "entry", flags: "--entry" }, { key: "harness", flags: "--harness <path>" }, { key: "mainBranch", flags: "--main-branch <branch>" }, { key: "l2", flags: "--l2" }, { key: "controlClean", flags: "--control-clean" }, { key: "tracks", flags: "--tracks <json>" }, { key: "commitBoundary", flags: "--commit-boundary <json>", help: "Optional; exclusive: validate that every commit in the repo's base..head passes a caller-supplied scoped test command, oldest first, stopping at the first red boundary. Each commit is checked out in its own temporary detached worktree, which is the command's starting directory (not a sandbox). JSON object {repo, base, head, testCommand, maxCommits?, timeoutMs?}: repo is an absolute checkout path; base must be an ancestor of head; no member may contain a NUL byte; testCommand is shell-interpreted, never defaulted, and owns install/build prerequisites and any side effects; maxCommits is an integer 1..1500 (default 50) and timeoutMs an integer 1..2147483647 ms (default 10000, independent of MSTAR_GIT_PROBE_TIMEOUT_MS which only bounds Git plumbing). Range handling is one bounded reverse-topological enumeration (rev-list --topo-order --reverse): MSTAR_GIT_PROBE_TIMEOUT_MS is the traversal bound and refuses worktree.commit.range-timeout (a timed-out ancestry check refuses it too). maxCommits caps the checked boundaries after enumeration, and worktree.commit.range-too-large bases its recovery on the walk count: a count above the 1500 ceiling can only narrow or split because raising maxCommits cannot admit it; a count within 1500 that exceeds maxCommits may raise maxCommits to at least that count (up to 1500) or split the range. A Git id-budget overflow can only narrow or split - raising maxCommits does not widen the fixed id budget. At a terminated boundary a POSIX process group SIGKILL is only attempted (win32: direct child only); when no signal was delivered the descendant's state is unconfirmed, and a descendant that escaped the group (setsid) is bounded only by the grace timer that settles the return. Cancelling the invocation (CLI SIGINT/SIGTERM, MCP request cancellation) schedules no later boundary and attempts to terminate the active command tree, then returns worktree.commit.cancelled; the bounded return does not confirm a descendant exited, and cleanup is attempted with any leftover reported separately by worktree.commit.cleanup-failed. The harness field is MCP root admission/transport context: it may accompany --commit-boundary, the boundary selector never reads it, and it never replaces the payload's repo, base, head or testCommand - it is not a boundary mode selector. Conflicts with every other mode selector." }], effects: ["read", "validate", "process"], description: "Check engine-enforced workflow-entry facts, the L1/L2 worktree pre-dispatch gate, the control root tracked-change gate (--control-clean: refuses while the Git main worktree carries committable changes; a repository without .mstar/ or .mstarc has no control-root contract and skips), or the commit-boundary matrix (--commit-boundary: every commit in the given range must pass the caller's scoped command from a clean checkout; one bounded reverse-topological enumeration walks the range, MSTAR_GIT_PROBE_TIMEOUT_MS is its traversal bound and refuses worktree.commit.range-timeout, maxCommits caps the checked boundaries after enumeration, and worktree.commit.range-too-large bases its recovery on the walk count: a count above the 1500 ceiling can only narrow or split because raising maxCommits cannot admit it, a count within 1500 that exceeds maxCommits may raise maxCommits to at least that count (up to 1500) or split the range, and a Git id-budget overflow can only narrow or split because raising maxCommits does not widen that fixed budget). The harness root selector is MCP root admission/transport context: it may accompany --commit-boundary, is never read by the boundary selector, and never replaces the payload's repo, base, head or testCommand; it is not a boundary mode selector." },
  "worktree.qc-alignment": { path: ["worktree", "qc-alignment"], args: [{ key: "files", required: true, variadic: true }], options: [], effects: ["read", "validate"], description: "Assert QC/QA Assignment alignment." },
  "review.seats": { path: ["review", "seats"], args: [{ key: "assignmentFile", required: true, variadic: false }], options: [{ key: "mode", flags: "--mode <mode>" }, { key: "reviewers", flags: "--reviewers <list>" }], effects: ["read", "validate"], description: "Map execution mode to QC seat count and assert tri identity." },
  lint: { path: ["lint"], args: [{ key: "target", required: false, variadic: false }], options: [{ key: "type", flags: "--type <type>" }, { key: "prVariant", flags: "--pr-variant" }, { key: "diffBase", flags: "--diff-base <ref>" }, { key: "wrap", flags: "--wrap" }, { key: "profile", flags: "--profile <generic|mstar>", defaultValue: "generic", help: "Optional; rule profile, generic (default) or mstar. generic reports only rules that hold for any repository; mstar adds the harness methodology rules (ADR buckets, spec skeleton, plan quality bar, skill frontmatter contract, provenance citations). An mstar-only --type under generic refuses; a type with a generic column never does." }, { key: "annotations", flags: "--annotations", help: "Optional; also emit one GitHub Actions ::error workflow command per violation on stderr. The JSON envelope, the exit code and the stderr count lines stay unchanged. A host that supplies no stderr (an MCP host) receives no annotations, and the run reports `annotations skipped: <n>` instead of dropping them silently." }], effects: ["read", "validate", "process"], description: "Lint harness artifacts by content type (plan | skill | strategy | report | code | finding | provenance | specs | adr | acceptance | iteration | knowledge | markdown), under a rule profile: generic (default) or mstar. generic reports only the rules that hold for any repository — code comments, fences, frontmatter presence, and an ADR/spec document's fence closure plus a dead specs index link; mstar adds the harness methodology rules. An explicit mstar-only type (plan | strategy | report | finding | acceptance | iteration | provenance) under generic is a usage refusal naming --profile mstar, and a walk skips files inferred as those types. A directory is walked; only `code`, `provenance` and `iteration` define a file selector (an extension set, and the `delivery-compass.md` name), so `--type` narrows that walk only for them (`--type code` is the form the comment gate runs), and `--type iteration` also selects nothing for a file that is not a `delivery-compass.md`, while every other type walks every collected file - except `specs` and `adr`, which run their own document-layer tree check instead. `--type acceptance` validates ONE PM acceptance report's front matter (plan_id, gate, verdict, generated_at) against the shared `pm-acceptance` document schema and refuses a directory target, naming the report file. An unclassified comment without `--diff-base` is an advisory marker, with one `unclassified comments: <n>` summary line on stderr; `--diff-base <ref>` turns it into a violation on any comment line the change adds or modifies (any line of a block counts), which refuses the run and exits 1. The ratchet applies to every type: `code` compares line ranges, and any other type reports a file the diff mentions at all (document findings carry no line). A corpus type (`specs` / `adr`) resolves its directory when no target is given - the `.mstarc` `[config]` declaration or the documented candidate chain, never created, and a resolved corpus must be a directory - and an absent corpus refuses `lint.corpus.absent` instead of reporting a clean tree. `knowledge` joins that set and validates every `**/*.md` under the resolved directory with the knowledge schema (`compound validate`'s document check), skipping a basename `README.md`; it never reads `store.db`, so corpus discovery is not part of it, and a FILE target is a usage refusal naming `compound validate`. `--type markdown` requires a directory target inside a git checkout: it resolves every link and heading anchor of the tracked Markdown under that directory against the checkout's whole tracked set, reporting `lint.markdown.link-missing-target` / `link-escapes-root` / `link-invalid-encoding` / `link-unreadable` / `anchor-missing` / `anchor-unsupported-fragment` with a 1-based `line`, and a `git ls-files` failure is `lint.markdown.untracked`. `--wrap` (off by default) additionally reports `lint.markdown.paragraph-wrapped` for each paragraph spanning more than one physical line; wrapping is a house style, not a defect, so it is opt-in. Under `--diff-base` a markdown source is judged only when the diff touches it." },
  "design-md.validate": { path: ["design-md", "validate"], args: [{ key: "dir", required: true, variadic: false }], options: [], effects: ["read", "validate"], description: "Validate DESIGN.md token frontmatter, parity and completeness." },
  "compound.validate": { path: ["compound", "validate"], args: [{ key: "docPath", required: true, variadic: false }], options: [{ key: "knowledgeDir", flags: "--knowledge-dir <dir>" }], effects: ["read", "validate"], description: "Validate a knowledge document and optional index scope." },
  "skill.lint": { path: ["skill", "lint"], args: [{ key: "skillDir", required: true, variadic: false }], options: [], effects: ["read", "validate"], description: "Lint a skill directory." },
  "roles.validate": { path: ["roles", "validate"], args: [], options: [{ key: "rolesDir", flags: "--roles-dir <dir>" }, { key: "skillsDir", flags: "--skills-dir <dir>" }], effects: ["read", "validate"], description: "Validate the role mapping and load-order corpus." },
  "qc.validate-report": { path: ["qc", "validate-report"], args: [{ key: "reportFile", required: true, variadic: false }], options: [], effects: ["read", "validate"], description: "Validate a saved QC seat report." },
};
function definition(verb: (typeof verbs)[number]): CommandDefinition<Input, unknown> {
  const id = verb;
  const item = contract[verb];
  const payloads: Record<string, PayloadDescriptor> | undefined = verb === "worktree.check"
    ? { tracks: { schema: tracksSchema }, commitBoundary: { schema: commitBoundarySchema } }
    : undefined;
  const assignmentHeaderRequirement = {
    name: "assignmentFile",
    ownership: "caller" as const,
    constraint: "the file's fields live ONLY in a `---`-fenced YAML front matter block of snake_case keys (execute_as, delegation, task_category, working_branch / branch_policy, and so on); body `**Label**` lines are prose and declare nothing. The file may instead hold a single `Assignment file: <abs>` pointer line, which is resolved under an accepted assignment home",
  };
  return {
    id,
    cli: { path: item.path, aliases: [], arguments: item.args, options: item.options.map((option) => ({ ...option, required: false })) },
    input: schemas[verb],
    output: commandEnvelopeSchema,
    effects: item.effects,
    description: item.description,
    ...(verb === "dispatch.validate" ? {
      requirements: [
        { ...assignmentHeaderRequirement, route: "cli" as const },
        { ...assignmentHeaderRequirement, route: "mcp" as const },
      ],
    } : {}),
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
