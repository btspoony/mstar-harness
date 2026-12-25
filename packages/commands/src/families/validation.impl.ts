import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import { storeRootDir, trackedDirCandidates, resolveAdrDir, resolveKnowledgeDir, resolveSpecsDir, ArchitectureConfigError, DocumentFrontmatterError, extractFrontmatterAndBody, loadMstarc, parseSimpleFrontmatter, parseDocumentFrontmatter, parseDocumentFrontmatterEntries, TestingConfigError, validateIntegrationMergeLease, isReadOnlyAssignmentRole, resolveDispatchCaller, readMainWorktree, resolveHarnessDir, validateDocumentFrontmatter, resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { GateResult } from "@mstar-harness/engine/kernel";
import { analyzeTestHygiene, assertKnowledgeDocumentCompleteness, assertLightDarkParity, assertSddTddTriple, ADR_BUCKETS, ADR_CLASSES, checkArchBoundaries, checkLockedPathsDiff, checkLockedPathsDiffManifest, checkLockedPathsDiffWithBase, classifySkillLint, completenessLevel, findSimplifyMarkers, findTemporaryMarkers, findCommentedCode, findCommentPointers, findUnclassifiedComments, findUntrackedTodos, isTestFilePath, isTestSourcePath, LOCKED_PATHS_FILE, normalizeRepoPath, sourceDialect, findEphemeralCitations, findProvenanceCitations, CODE_FILE_EXTENSIONS, lintAdrDoc, lintAdrTree, lintIterationCompass, lintFiveQuestion, lintFrontmatter, lintLoadOrder, lintShippedTaskPacks, registeredPackSkills, lintSpecsDoc, lintSpecsTree, lintStrategySections, planEvidenceBaselines, planQualityBar, scopeGuard, stripFrontmatter, validateDesignTokenFrontmatter, validateCapabilityAsset, validateCapabilityDeclarations, validateRoleMapping, validateSchemaFields, checkMarkdownLinks, checkParagraphAnchoring, readTrackedMarkdown } from "@mstar-harness/engine/lint";
import type { AdrLintFailure, MarkdownLinkDiagnostic, LintProfile, PlanEvidenceBaselines, TestHygieneFileInput } from "@mstar-harness/engine/lint";
import { VERSION_PIN_BASELINE_PATH, VERSION_PIN_BASELINE_STALE_CODE, readVersionPinBaseline, scanVersionPins, staleVersionPinRows, versionPinFix, versionPinMessage, versionPinMigrationNotice, versionPinRepoPath, versionPinStaleFix, versionPinStaleMessage, type VersionPinBaseline } from "@mstar-harness/engine/lint";
import { CAPABILITY_TRIGGER_FACTS, DIRECT_REQUEST_KINDS, DIRECT_STARTUP_EXCLUSIONS, ROLE_CAPABILITY_DECLARATIONS, ROLE_MAPPING, effectiveDirectTriggers, resolveAssignmentDispatch, resolveAssignmentPreset, resolveDirectRequest, runBoundedUnit, selectCapabilityClosure, selectedTargetsResolve } from "@mstar-harness/engine/lint";
import type { AssignmentDispatch } from "@mstar-harness/engine/lint";
import type { DirectMode, PresetDecision, UnitIntent } from "@mstar-harness/engine/lint";
import { validateFindingDoc, validateQcReport } from "@mstar-harness/engine/review-qc";
import { antiRecursionPrecheck, assertDefaultBranchProtected, assertQcAlignment, assertDualIdentity, assignmentRunLimits, activeLifecyclePlanId, declaredAssignmentBranches, executionModeToN, workflowEntryPreDispatchCheck, assertControlClean, deliveryTreeCheck, hasHarnessRoot, l1PreDispatchCheck, l2PreDispatchCheck, legacyAssignmentShape, legacyFormatViolation, normalizeAssignmentRole, probeCheckoutRoot, parseAssignmentBranchForms, parseAssignmentFields, parseBranchPolicyDirectOnBranch, SddScriptError, readAssignmentSource, validateAssignmentFields, validateControlWriteAssignment, planDeclaredHeaders, PlanPathError, declaresWriteIntent } from "@mstar-harness/engine/workflow";
import type { AssignmentSourceResult, ActiveLifecycleBranch, QcAlignmentAssignment, ExecutionState } from "@mstar-harness/engine/workflow";
import { refusalEnvelope } from "../envelope.js";
import { resolveCliPath } from "../host-health.js";
import { launchDirectoryRefusal, type LaunchDirectoryField } from "./launch-workspace.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { verbs, type Input, type Violation } from "./validation.js";

/** see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — One contract for `worktree.verify --tracks`: the typed input field drives publication and boundary validation, while the shared schema also serves the CLI's JSON decoding and the discovery descriptor. Error messages carry indexed `tracks[N].<field>` paths (the array index is the last numeric path segment, whether the schema runs wrapped in the input object or bare), so a refused request names the offending member. */

/**
 * A deliberate expected-input condition (missing report/assignment/lint target/
 * design/knowledge/skill file, invalid workflow id): it keeps the family's
 * refusal contract and is never the classifier's `command.internal`.
 * see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
 */
class ValidationInputError extends Error {}

function ok(id: string, data: unknown): CommandEnvelope { return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data }; }
function refusal(id: string, code: string, message: string, details?: Record<string, unknown>, recovery?: string): CommandEnvelope<never> {
  return refusalEnvelope({ command: id, status: "refused", code, exitCode: 1, message, ...(details === undefined ? {} : { details }), recovery });
}
function failed(id: string, error: unknown): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof SddScriptError && error.exitCode === 2) return refusalEnvelope({ command: id, status: "usage", code: "usage", exitCode: 2, message });
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : `${id}.refused`;
  return refusalEnvelope({ command: id, status: "refused", code, exitCode: 1, message, recovery: "Read this command's contract with mstar schema --command <id>, then rerun the command after correcting the reported problem." });
}
function required(value: string | undefined, message: string): string { if (value === undefined || value.trim() === "") throw new SddScriptError(message, 2); return value; }
function rejected(id: string, result: GateResult, fallback: string, extra: Record<string, unknown> = {}): CommandEnvelope<never> {
  const first = result.violations[0];
  return refusal(id, first?.code ?? fallback, first?.message ?? fallback, { violations: result.violations, ...extra }, "Correct each violation listed in the details as its fix directs, then rerun this command; read this command's contract with mstar schema --command <id>.");
}
function gateData(result: GateResult) { return { ok: result.ok, violations: result.violations }; }
/** see packages/engine/src/domains/workflow/review-selection.ts `selectReview` — `none` is the declared-empty token; a list that mixes it with real names reaches the selector's unknown-name refusal. */
function declaredSelectionNames(raw: readonly string[] | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const names = raw.map((name) => name.trim()).filter((name) => name !== "");
  return names.length === 1 && names[0]!.toLowerCase() === "none" ? [] : names;
}
/** see packages/engine/src/domains/workflow/review-selection.ts `review-selection.policy.reason-missing` — a text without a colon stays the owner, so the selector refuses the absent reason by name. */
function parsePolicyOverride(raw: string | undefined): { owner: string; reason: string } | undefined {
  const text = raw?.trim() ?? "";
  if (text === "") return undefined;
  const colon = text.indexOf(":");
  return colon < 0
    ? { owner: text, reason: "" }
    : { owner: text.slice(0, colon).trim(), reason: text.slice(colon + 1).trim() };
}
/** see packages/engine/src/domains/workflow/dispatch.ts `assertDualIdentity` — a reviewer wave is a set: order and repetition never change which seats are dispatched. */
function isSelectedSeatSet(supplied: readonly string[], selected: readonly string[]): boolean {
  const distinct = (seats: readonly string[]): string[] => [...new Set(seats.map((seat) => seat.trim().toLowerCase()).filter((seat) => seat !== ""))];
  const got = distinct(supplied);
  const want = distinct(selected);
  return got.length === want.length && got.every((seat) => want.includes(seat));
}
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const RECORDED_MAIN_BRANCH_RECOVERY = "Declare `main_worktree_branch: <branch>` in each registered plan header, then rerun `mstar worktree verify --workflow <workflow-id> --entry` or L1 `mstar worktree verify <plan-id> --workflow <workflow-id>`";

type RecordedMainBranchResolution =
  | { ok: true; branch: string }
  | { ok: false; code: string; message: string; details: Record<string, unknown> };

function resolveRecordedMainBranch(rows: readonly { planId: string; file: string }[]): RecordedMainBranchResolution {
  if (rows.length === 0) {
    return {
      ok: false,
      code: "worktree.main.declaration-missing",
      message: "the workflow has no registered plan row declaring main_worktree_branch",
      details: { planId: null, path: null },
    };
  }
  const declarations: { planId: string; branch: string }[] = [];
  for (const row of rows) {
    let headers: Map<string, string>;
    try {
      headers = planDeclaredHeaders(row.file);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (error instanceof PlanPathError || error instanceof DocumentFrontmatterError) {
        return {
          ok: false,
          code: "worktree.main.declaration-malformed",
          message: `plan "${row.planId}" header ${row.file} has a malformed main_worktree_branch declaration: ${text}`,
          details: { planId: row.planId, path: row.file, code: error instanceof PlanPathError ? error.code : error.name },
        };
      }
      const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
      return {
        ok: false,
        code: "worktree.main.declaration-unreadable",
        message: `plan "${row.planId}" header ${row.file} cannot be read: ${text}`,
        details: { planId: row.planId, path: row.file, ...(code === undefined ? {} : { code }) },
      };
    }
    const branch = (headers.get("main worktree branch") ?? "").trim();
    if (branch === "") {
      return {
        ok: false,
        code: "worktree.main.declaration-missing",
        message: `plan "${row.planId}" header ${row.file} does not declare a non-empty main_worktree_branch`,
        details: { planId: row.planId, path: row.file },
      };
    }
    declarations.push({ planId: row.planId, branch });
  }
  const distinct = [...new Set(declarations.map((entry) => entry.branch))];
  if (distinct.length > 1) {
    return {
      ok: false,
      code: "worktree.main.declaration-conflicting",
      message: `registered plan headers declare conflicting main_worktree_branch values: ${declarations.map((entry) => `${entry.planId}=${entry.branch}`).join(", ")}`,
      details: { declarations },
    };
  }
  return { ok: true, branch: distinct[0]! };
}

/** see packages/commands/test/validation-lint-git.test.ts "lint --annotations" — one
 * workflow-command line per violation; `line` is omitted when the row carries none and never invented. */
function annotationLine(file: string, violation: { code: string; message: string; line?: number }): string {
  const escape = (text: string): string => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  // see packages/commands/test/validation-lint-git.test.ts "%, comma and colon escaping follows the workflow-command grammar" — `,` and `:` are escaped only inside the `file=`/`line=` properties, per the workflow-command grammar.
  const props = `file=${escape(file).replaceAll(",", "%2C").replaceAll(":", "%3A")}${violation.line === undefined ? "" : `,line=${violation.line}`}`;
  return `::error ${props}::${escape(violation.code)} - ${escape(violation.message)}`;
}

/**
 * see packages/commands/test/validation-lint-git.test.ts "lint --annotations" —
 * `--annotations` emits one stderr workflow command per violation and returns
 * the envelope untouched, so stdout, the exit code and the stderr count lines
 * stay byte-identical to a run without the flag. Rows come from `data.results`
 * on an ok envelope and `details.results` on a refusal.
 *
 * `file=` is checkout-relative, as the workflow-command grammar requires: the
 * envelope keeps its absolute paths and only the annotation boundary rewrites
 * them. A row whose path sits outside `root` keeps its whole path — there is no
 * root-relative spelling, and a `../` traversal a runner cannot resolve is worse.
 */
function annotate(envelope: CommandEnvelope, write: ((line: string) => void) | undefined, root: string): CommandEnvelope {
  if (write === undefined) return envelope;
  const rows = envelope.status === "ok" && isPlainRecord(envelope.data) && Array.isArray(envelope.data.results)
    ? envelope.data.results
    : isPlainRecord(envelope.details) && Array.isArray(envelope.details.results)
      ? envelope.details.results
      : [];
  // see packages/commands/src/families/validation.ts `containsPath` — the
  // admission test runs on the canonical paths (a relative spelling cannot
  // answer containment: an in-checkout dot-dot directory reads with a leading
  // `..`, which a prefix test calls an escape). The EMITTED spelling stays
  // lexical, so a tracked in-checkout symlink is annotated as the document that
  // was linted, not at the target its link resolves to.
  const relative = (file: string): string => {
    if (!containsPath(root, file)) return file;
    const lexical = path.relative(root, file);
    if (lexical !== "" && lexical !== ".." && !lexical.startsWith(`..${path.sep}`) && !path.isAbsolute(lexical)) {
      return lexical.split(path.sep).join("/");
    }
    // see packages/commands/src/families/validation.ts `containsPath` — a
    // checkout root reached through a symlink leaves a lexical spelling that
    // climbs out while containment still holds, so the same row is emitted from
    // the canonical pair rather than falling back to an absolute path.
    const canonical = path.relative(canonicalPath(root), canonicalPath(file));
    return canonical === "" ? file : canonical.split(path.sep).join("/");
  };
  let skipped = 0;
  for (const row of rows) {
    if (!isPlainRecord(row) || typeof row.file !== "string" || !Array.isArray(row.violations)) continue;
    const violations = row.violations.filter((violation): violation is { code: string; message: string; line?: number } =>
      isPlainRecord(violation) && typeof violation.code === "string" && typeof violation.message === "string");
    if (violations.length === 0) continue;
    // see packages/commands/src/families/validation.ts `treeRows` - a workflow
    // `file=` must be a file the runner can open, so a row whose subject is a
    // directory (an unclassed bucket, a tree with no index) annotates nothing.
    // It is COUNTED, never dropped in silence: a zero-annotation run must not be
    // readable as "no violations".
    if (!existsSync(row.file) || !statSync(row.file).isFile()) {
      skipped += violations.length;
      continue;
    }
    for (const violation of violations) write(annotationLine(relative(row.file), violation));
  }
  if (skipped > 0) write(`annotations skipped: ${skipped} (subject not a file)`);
  return envelope;
}
function activeGraphLifecycleBranches(graph: ExecutionState): ActiveLifecycleBranch[] {
  const branches = new Map<string, ActiveLifecycleBranch>();
  for (const workflow of graph.workflows) {
    const workflowId = workflow.state.id;
    for (const view of workflow.plans) {
      const metadata = view.plan.metadata;
      if (!isPlainRecord(metadata)) continue;
      const planId = activeLifecyclePlanId(view.plan);
      const add = (branch: unknown) => {
        if (typeof branch === "string" && branch.trim() !== "") branches.set(`${workflowId}\0${planId ?? ""}\0${branch}`, { branch, workflowId, planId });
      };
      if (Array.isArray(metadata.track_branches)) for (const branch of metadata.track_branches) add(branch);
      add(metadata.working_branch);
    }
  }
  return [...branches.values()];
}
/**
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
 * The project root a path argument belongs to is discovered from the invocation
 * WORKSPACE (`cwd`), never from this process's own directory: on a shared MCP
 * connection the process directory is the HOST's launch checkout, so resolving
 * there read — and linted — a repository the caller never named. The CLI passes
 * the directory the operator ran from, so its `MSTAR_CLI_PROJECT_ROOT` /
 * walk-up behavior is unchanged.
 */
function absolute(cwd: string, input: string): string { return resolveCliPath(input, cwd); }

/** Every file the role loader opens: the hub, each canonical role reference,
 * the shared leaf identity core and the capability declaration asset. Only a
 * corpus holding them can serve a named or hostless request, so a partial
 * checkout never qualifies here.
 * see packages/engine/src/domains/lint/role-capability-packs.ts (validateClosure) */
const CORPUS_FILES = [
  ...new Set(ROLE_MAPPING.map((row) => row.reference)),
  path.join("references", "_shared", "leaf-executor-core.md"),
  path.join("references", "capability-declarations.json"),
].sort();

function corpusAt(root: string): { rolesDir: string; skillsRoot: string } | undefined {
  const rolesDir = path.join(root, "mstar-roles");
  return existsSync(path.join(rolesDir, "SKILL.md")) && CORPUS_FILES.every((file) => existsSync(path.join(rolesDir, file)))
    ? { rolesDir, skillsRoot: root }
    : undefined;
}

/** Codex's candidate marker: its checkout is qualified by the selected closure
 * instead of the whole corpus, so a partial checkout is a candidate that loses
 * to a healthy install instead of hiding it.
 * see packages/engine/src/domains/lint/role-capability-packs.ts (selectedTargetsResolve) */
function corpusMarkerAt(root: string): { rolesDir: string; skillsRoot: string } | undefined {
  const rolesDir = path.join(root, "mstar-roles");
  return existsSync(path.join(rolesDir, "SKILL.md")) ? { rolesDir, skillsRoot: root } : undefined;
}

/** Checkout convenience: the repository's own `skills/`, then the documented
 * home installs. Used only when no host is named.
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md */
function checkoutCorpusRoot(cwd: string): ResolvedCorpus | undefined {
  return (
    (corpusAt(path.join(cwd, "skills")) === undefined ? undefined : { rolesDir: path.join(cwd, "skills", "mstar-roles"), skillsRoot: path.join(cwd, "skills"), source: "checkout" as const }) ??
    (() => {
      const found = corpusAt(path.join(homedir(), ".cursor/plugins/local/morning-star-harness/skills")) ?? corpusAt(path.join(homedir(), ".gemini/config/plugins/morning-star-harness/skills"));
      return found === undefined ? undefined : { ...found, source: "installed" as const };
    })()
  );
}

type ResolvedCorpus = { rolesDir: string; skillsRoot: string; source?: "checkout" | "installed" };

/** The Codex home install alone: the fallback a checkout candidate must beat on
 * the selected closure, never a second probe of the checkout.
 * see packages/engine/src/domains/lint/role-capability-packs.ts (selectedTargetsResolve) */
function codexInstalledCorpus(): ResolvedCorpus | undefined {
  const installed = corpusMarkerAt(path.join(homedir(), ".mstar/harness/skills"));
  return installed === undefined ? undefined : { ...installed, source: "installed" };
}

/** A host's own install, labelled so the caller can tell which tree answered.
 * see packages/cli/src/adapters/omp.ts */
function hostInstalledCorpus(found: { rolesDir: string; skillsRoot: string } | undefined): ResolvedCorpus | undefined {
  return found === undefined ? undefined : { ...found, source: "installed" };
}

/** Concrete corpus for a named host. Host layouts are the plugin manager's
 * documented install destinations or the host's bundled-skill environment
 * variable, and a symbolic skill root is never treated as a path. omp,
 * opencode and dsh resolve project-relative first, so a complete corpus in the
 * invocation directory's own checkout is the same tree at a newer revision and
 * wins over their install; Codex installs this repository's checkout at
 * `~/.mstar/harness`, so the same checkout wins there, but only by the selected
 * closure. The served tree is labelled `checkout` or `installed`.
 * see packages/cli/src/adapters/omp.ts */
function installedCorpusRoot(host: string, cwd: string, includeCheckout = true): ResolvedCorpus | undefined {
  const home = homedir();
  const dataHome = process.env["XDG_DATA_HOME"];
  if (includeCheckout && (host === "omp" || host === "opencode" || host === "dsh")) {
    const checkout = corpusMarkerAt(path.join(cwd, "skills"));
    if (checkout !== undefined) return { ...checkout, source: "checkout" };
  }
  switch (host) {
    case "omp":
      return hostInstalledCorpus(
        corpusAt(path.join(cwd, ".omp/plugins/node_modules/@mstar-harness/omp/skills")) ??
          corpusAt(
            path.join(
              dataHome === undefined || dataHome === "" ? path.join(home, ".omp/plugins") : path.join(dataHome, "omp/plugins"),
              "node_modules/@mstar-harness/omp/skills",
            ),
          ),
      );
    case "opencode":
      return hostInstalledCorpus(corpusAt(path.join(cwd, "node_modules/@mstar-harness/opencode-v2/harness-skills")));
    case "dsh": {
      const bundled = process.env["DSH_BUNDLED_SKILL_DIR"];
      return hostInstalledCorpus(
        (bundled === undefined || bundled === "" ? undefined : corpusAt(bundled)) ??
          corpusAt(path.join(cwd, "node_modules/@mstar-harness/dsh/harness-skills")),
      );
    }
    case "cursor":
      return hostInstalledCorpus(corpusAt(path.join(home, ".cursor/plugins/local/morning-star-harness/skills")));
    case "agy":
      return hostInstalledCorpus(corpusAt(path.join(home, ".gemini/config/plugins/morning-star-harness/skills")));
    case "codex": {
      const checkout = corpusMarkerAt(path.join(cwd, "skills"));
      if (checkout !== undefined) return { ...checkout, source: "checkout" };
      return codexInstalledCorpus();
    }
    case "qoder": {
      const pluginRoot = process.env["QODER_PLUGIN_ROOT"];
      return pluginRoot === undefined || pluginRoot === "" ? undefined : hostInstalledCorpus(corpusAt(path.join(pluginRoot, "skills")));
    }
    default:
      return undefined;
  }
}
/** see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — Physical path when the target exists, lexical `resolve` otherwise — a caller may name a directory that is not created yet, and a symlinked or `./`-spelled equal path must compare equal. */
function canonicalPath(target: string): string {
  try { return realpathSync(target); } catch { return path.resolve(target); }
}
/**
 * see packages/commands/test/validation-lint-git.test.ts "an in-checkout `..notes/` directory is accepted" —
 * containment on the RESOLVED paths: both sides are canonical first, then the
 * target is under the root when its path segments do not climb out. A relative
 * spelling cannot answer this: an in-checkout directory named `..notes` has a
 * `path.relative` form starting with `..`, which a prefix test reads as an escape.
 */
function containsPath(root: string, target: string): boolean {
  const rel = path.relative(canonicalPath(root), canonicalPath(target));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — One input this family reads as a path, declared once for the whole family. */
type PathInput = Readonly<{
  field: keyof Input;
  /** see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — What the field names, for the refusal cause and the diagnostic. */
  subject: string;
  /** see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — Omission is derived from another NAMED input, so only a relative value is refused. */
  optional?: true;
  /** see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — The value is an ARRAY of paths: every entry is refused on its own. */
  each?: true;
}>;
/**
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
 * Every path input the validation family reads, declared ONCE:
 * `launchDirectoryPaths` applies the same rule to all of them, before any
 * handler branch runs.
 *
 * On a connection that declared no workspace the invocation directory is the
 * MCP server's LAUNCH directory (the host's own checkout), so a relative value
 * would read an artifact the caller never named and answer with a convincing
 * verdict for the wrong project. The CLI never trips the rule: its `cwd` is the
 * directory the operator ran from.
 *
 * `worktree.verify` and `lint --type compound` declare none: they read the
 * invocation control root, so the resolver refuses them on such a connection
 * before a launch-directory workspace exists.
 */
const pathInputs: Record<(typeof verbs)[number], readonly PathInput[]> = {
  "roles.dispatch": [{ field: "assignmentFile", subject: "the assignment file" }],
  "worktree.verify": [],
  "worktree.qc-alignment": [{ field: "files", subject: "the assignment file", each: true }],
  "review.seats": [{ field: "assignmentFile", subject: "the assignment file" }],
  // `lint` is root-free: an omitted target falls back to --type corpus
  // resolution (and, with no --type, to a usage refusal), and both read the
  // invocation directory. Unlike `skillsDir`, the omission is NOT derived from
  // another named input, so on a launch-directory connection it must be
  // refused rather than resolved there.
  // see packages/commands/src/families/launch-workspace.ts
  lint: [{ field: "target", subject: "the lint target" }],
  "roles.validate": [
    { field: "rolesDir", subject: "the role corpus directory" },
    // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — An omitted skillsDir is the roles dir's PARENT, i.e. derived from the
    // directory the caller named above, so only a relative value is refused.
    { field: "skillsDir", subject: "the skills root", optional: true },
  ],
  "roles.direct": [
    // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — Either directory names the corpus: `--skills-dir` derives
    // `<skillsDir>/mstar-roles` and `--roles-dir` derives the skills root, so
    // each value is absolute-only while the PAIR requirement is
    // `pathInputGroups`.
    { field: "rolesDir", subject: "the role corpus directory", optional: true },
    { field: "skillsDir", subject: "the skills root", optional: true },
  ],
  "review.validate-qc-report": [{ field: "reportFile", subject: "the report file" }],
};
/**
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
 * A member whose subject is named by ONE of several directory inputs: the
 * handler derives the rest from whichever one the caller names, so no single
 * field of the group carries the requirement on its own.
 */
const pathInputGroups: Partial<Record<(typeof verbs)[number], { fields: readonly (keyof Input)[]; subject: string }>> = {
  "roles.direct": { fields: ["rolesDir", "skillsDir"], subject: "the role corpus directory" },
};
/**
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
 * The family's ONE application of the launch-directory rule: with no declared
 * workspace, every path this validator reads must be absolute, and every
 * offending input is reported in one refusal. A named workspace keeps
 * resolving the relative path UNDER it, unchanged.
 */
function launchDirectoryPaths(command: (typeof verbs)[number], input: Input, context: InvocationContext): CommandEnvelope<never> | undefined {
  // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — `roles.direct --facts` answers from the compiled trigger tables and
  // reads no path, so nothing it returns can come from the launch directory.
  if (command === "roles.direct" && input.facts === true) return undefined;
  const fields = pathInputs[command].flatMap((entry): LaunchDirectoryField[] => {
    const value: unknown = input[entry.field];
    if (entry.each === true) {
      const paths = Array.isArray(value) ? value.filter((file): file is string => typeof file === "string") : [];
      return paths.map((file, index) => ({
        field: `${entry.field}[${index}]`,
        subject: paths.length === 1 ? entry.subject : `${entry.subject} #${index + 1}`,
        value: file,
      }));
    }
    return [{
      field: entry.field,
      subject: entry.subject,
      value: typeof value === "string" ? value : undefined,
      ...(entry.optional === true ? { optional: true as const } : {}),
    }];
  });
  // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — a group's omission is one requirement: the handler derives the
  // rest from whichever member is named, and with none named it falls back to
  // discovery from the invocation directory.
  const group = pathInputGroups[command];
  if (group !== undefined && !group.fields.some((field) => typeof input[field] === "string")) {
    fields.push({ field: group.fields[0]!, subject: group.subject, value: undefined });
  }
  return fields.length === 0 ? undefined : launchDirectoryRefusal(command, context, { fields });
}

/** see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — why: one extension source — the engine list the CI selector is asserted against, never a second literal. */
const codeExtensions: Record<string, true> = Object.fromEntries(CODE_FILE_EXTENSIONS.map((ext) => [ext, true]));
const provenanceExtensions: Record<string, true> = { ".md": true, ".ts": true };
/** why: `iteration` names ONE document — the iteration's own compass — so its
 * selector is that filename, and it governs a named file as much as a walk.
 * see skills/mstar-iteration/references/iteration-artifact-boundaries.md */
const isCompass = (file: string): boolean => path.basename(file) === "delivery-compass.md";
/** why: a forced type selects its files — an extension set for the
 * dialect-shaped types, and the compass filename for `iteration`, whose
 * subject is one known document rather than every Markdown file a walk sees.
 * `--type code` must collect only code: a SKILL.md the same walk sees carries
 * fixtures and prose the code rules do not describe.
 * see skills/mstar-iteration/references/iteration-artifact-boundaries.md */
const typeAccept: Partial<Record<LintType, (file: string) => boolean>> = {
  code: (file) => codeExtensions[path.extname(file).toLowerCase()] === true,
  provenance: (file) => provenanceExtensions[path.extname(file).toLowerCase()] === true,
  iteration: isCompass,
  // see skills/mstar-harness-core/SKILL.md — {KNOWLEDGE_DIR}/README.md is a prose
  // guide with no registration duty, so it is never a schema document.
  knowledge: (file) => /\.md$/i.test(file) && path.basename(file).toLowerCase() !== "readme.md",
};
/** why: `fixtures` is pruned from EVERY walk this collector feeds (comment, provenance, any `--type`), not just the comment one: those trees hold deliberately broken artifacts (a `broken-skill` SKILL.md among them), so walking them would report the fixtures' own defects as the tree's, and a narrower prune would only add that noise. Other entries are build output no walk reads. The provenance guard in `scripts/drift-lint.ts` keeps its own exempt set for its own walk. */
const skipDirs: Record<string, true> = { node_modules: true, ".git": true, dist: true, coverage: true, ".turbo": true, fixtures: true };
type LintType = "plan" | "skill" | "strategy" | "report" | "code" | "finding" | "provenance" | "specs" | "adr" | "acceptance" | "iteration" | "knowledge";
/** The types whose whole rule set is this harness's methodology: the generic
 * profile has no rule for them, so an explicit `--type` refuses and a walk
 * skips the file.
 * see skills/mstar-use-cli/references/checks-and-lints.md § `mstar lint` rule profiles */
const MSTAR_ONLY_TYPES: readonly LintType[] = ["plan", "strategy", "report", "finding", "acceptance", "iteration", "provenance"];
const MSTAR_ONLY_TYPES_LIST = MSTAR_ONLY_TYPES.join(" | ");
function lintType(file: string): LintType | null {
  const base = path.basename(file);
  // why: the dialect rules belong to code, so a non-Markdown file is code no
  // matter which directory it sits in - `plans/scan.ts` is not a plan.
  // see packages/commands/src/families/validation.ts `lintType`
  const ext = path.extname(base).toLowerCase();
  if (ext !== ".md" && codeExtensions[ext] === true) return "code";
  if (base === "delivery-compass.md") return "iteration";
  if (base === "STRATEGY.md") return "strategy";
  if (base === "SKILL.md") return "skill";
  if (/^task-\d+-report\.md$/i.test(base)) return "report";
  const dir = path.dirname(file);
  if (dir.includes(`${path.sep}plans${path.sep}`) || dir.endsWith(`${path.sep}plans`) || /^\d{8}-[a-z0-9.-]+\.md$/i.test(base)) return "plan";
  return null;
}
/** The ADR root a record file belongs to: walk `{bucket}/{class}/` upward.
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
 * A file outside that shape has no root, so no record check applies. */
function adrRootOf(file: string): string | null {
  let dir = path.dirname(file);
  if ((ADR_CLASSES as readonly string[]).includes(path.basename(dir))) dir = path.dirname(dir);
  return (ADR_BUCKETS as readonly string[]).includes(path.basename(dir)) ? path.dirname(dir) : null;
}

/** The corpus types whose directory `lint` derives when no target is named: a
 * `.mstarc` `[config]` declaration wins, else the documented candidate chain,
 * both read from the checkout root with `create: false`. See
 * `skills/mstar-conventions/SKILL.md` § {SPECS_DIR} 解析 / {ADR_DIR}. */
const corpusDirs = {
  adr: { key: "adrDir", mstarcKey: "adr_dir", resolve: resolveAdrDir },
  specs: { key: "specsDir", mstarcKey: "specs_dir", resolve: resolveSpecsDir },
  knowledge: { key: "knowledgeDir", mstarcKey: "knowledge_dir", resolve: resolveKnowledgeDir },
} as const;
type CorpusType = keyof typeof corpusDirs;

/**
 * The corpus directory a `--type adr|specs|knowledge` run reads, composed from
 * the checkout root so a `.mstarc`-only repository resolves (`resolveHarnessDir`
 * answers null without `.mstar`). A missing corpus is `lint.corpus.absent` and a
 * resolved path that exists as a file is `lint.corpus.not-directory` — neither
 * is an `ok` verdict, and nothing is created (`create: false`).
 *
 * see skills/mstar-conventions/SKILL.md
 */
function resolveCorpusDir(context: InvocationContext, type: CorpusType): { ok: true; dir: string } | { ok: false; envelope: CommandEnvelope<never> } {
  const root = probeCheckoutRoot(context.cwd);
  if (root === null) throw new SddScriptError(`usage: lint --type ${type} without a target needs a git checkout - ${context.cwd} is not inside one; pass the directory`, 2);
  const harnessDir = path.join(root, ".mstar");
  const entry = corpusDirs[type];
  // see packages/engine/src/kernel/path.ts trackedDirCandidates — ONE fact serves both
  // the resolution and the refusal, so every path the resolver could have picked
  // is named whatever branch the run ends in.
  const fact = trackedDirCandidates(harnessDir, entry.key, root);
  const dir = entry.resolve(harnessDir, { create: false, repoRoot: root, fact });
  if (!existsSync(dir)) return corpusRefusal(type, entry, fact, dir, "absent");
  // see packages/commands/src/families/validation.ts `resolveCorpusDir` — a
  // resolved corpus is the TREE it names: a `.mstarc` pointing the key at one
  // file must refuse here, never quietly become the single-document check that
  // an explicitly passed file keeps.
  if (!statSync(dir).isDirectory()) return corpusRefusal(type, entry, fact, dir, "not-directory");
  return { ok: true, dir };
}

/** The corpus refusal: the resolved path, the declaration when one is in scope,
 * every candidate the resolver tested, and the key the caller has to write.
 *
 * see skills/mstar-conventions/SKILL.md */
function corpusRefusal(
  type: CorpusType,
  entry: (typeof corpusDirs)[CorpusType],
  fact: { declared: string | null; candidates: readonly string[] },
  dir: string,
  cause: "absent" | "not-directory",
): { ok: false; envelope: CommandEnvelope<never> } {
  const { declared, candidates } = fact;
  const tried = candidates.join(", ");
  const scope = declared === null ? `no .mstarc [config] ${entry.mstarcKey}` : `.mstarc [config] ${entry.mstarcKey} = ${declared}`;
  // see scripts/lint-refusal-quality.ts — the prover proves literal recovery
  // text only, so each type and cause names its own whole literal rather than
  // interpolating the key or the "as a directory" suffix into a template.
  const recovery = type === "adr"
    ? cause === "not-directory"
      ? "declare adr_dir in .mstarc as a directory, create the directory, or pass it as the target"
      : "declare adr_dir in .mstarc, create the directory, or pass it as the target"
    : type === "specs"
      ? cause === "not-directory"
        ? "declare specs_dir in .mstarc as a directory, create the directory, or pass it as the target"
        : "declare specs_dir in .mstarc, create the directory, or pass it as the target"
      : cause === "not-directory"
        ? "declare knowledge_dir in .mstarc as a directory, create the directory, or pass it as the target"
        : "declare knowledge_dir in .mstarc, create the directory, or pass it as the target";
  return {
    ok: false,
    envelope: refusal(
      "lint",
      cause === "absent" ? "lint.corpus.absent" : "lint.corpus.not-directory",
      cause === "absent"
        ? `lint --type ${type} - no ${type} corpus at ${dir} (${scope}; candidates tried: ${tried}); nothing was created`
        : `lint --type ${type} - the resolved corpus of --type ${type} is ${dir}, which is a file (${scope}; candidates tried: ${tried}); nothing was created`,
      { type, key: entry.mstarcKey, resolved: dir, candidates },
      recovery,
    ),
  };
}

/**
 * The directory that owns `scripts/version-pin-baseline.json`, found by walking up
 * from the invocation directory. A filesystem walk, deliberately: a non-code lint
 * owes ZERO Git probes (a code lint owes exactly one), so the baseline root can
 * never be resolved with `git rev-parse`. `start` is returned unchanged when no
 * ancestor carries the artifact — the reader then answers an empty set, which is
 * the intended state for a repository that never migrated.
 *
 * see packages/engine/src/domains/lint/version-pin.ts `VERSION_PIN_BASELINE_PATH` */
function findBaselineRoot(start: string): string {
  let dir = canonicalPath(start);
  for (;;) {
    if (existsSync(path.join(dir, VERSION_PIN_BASELINE_PATH))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return canonicalPath(start);
    dir = parent;
  }
}

/**
 * The archived-history directory of the ADR tree, as a repo-relative prefix, so a
 * `.mstarc` `adr_dir` that is not `docs/adr` still classifies its frozen records.
 * Resolution reuses `trackedDirCandidates` + `resolveAdrDir` — the same chain the
 * corpus walk uses — and reads no file, so the markdown arm stays one walk.
 *
 * see packages/engine/src/domains/lint/version-pin.ts `archivedPrefix` */
function resolveAdrDirForBaseline(checkoutRoot: string): string | undefined {
  const fact = trackedDirCandidates(path.join(checkoutRoot, ".mstar"), "adrDir", checkoutRoot);
  const dir = resolveAdrDir(path.join(checkoutRoot, ".mstar"), { create: false, repoRoot: checkoutRoot, fact });
  const rel = path.relative(checkoutRoot, dir).split(path.sep).join("/");
  return rel === "" || rel.startsWith("..") ? undefined : rel;
}

/** The file-level ratchet a document type reads: every `+++ b/<path>` header is
 * a key of the diff map, so a touched file has one and an untouched file does
 * not. `under` answers whether any changed path sits below a directory.
 *
 * see skills/mstar-doc-corpus/SKILL.md */
function fileRatchet(changed: { root: string; ranges: Map<string, [number, number][]> }) {
  const key = (file: string): string => path.relative(changed.root, canonicalPath(file)).split(path.sep).join("/");
  return {
    root: changed.root,
    key,
    keys: (): Iterable<string> => changed.ranges.keys(),
    file: (file: string): boolean => changed.ranges.has(key(file)),
    under: (dir: string): boolean => {
      for (const changedPath of changed.ranges.keys()) {
        if (containsPath(dir, path.join(changed.root, changedPath))) return true;
      }
      return false;
    },
  };
}

/** see packages/commands/src/families/validation.ts `treeRows` — one `results[]` row per document. */
type DocRow = { readonly file: string; readonly violations: Violation[]; readonly markers?: string[] };

/** see packages/engine/src/kernel/core.ts `GateResult.exemptions` — an exemption
 * or a baseline-recorded legacy claim rides the row's `markers`, the same channel
 * the code arm uses for a counted notice, so a clean exit still states why a
 * document was not judged. The engine already labelled the notice
 * (`version-pin-exempt:` / `version-pin-migration:`); this only adds its line.
 * Each notice lands on the row it names; a tree-level one falls back to the
 * tree's own row, so it is never dropped. */
function withMarkers(rows: DocRow[], tree: string, exemptions: readonly { file?: string; line: number; message: string }[] | undefined): DocRow[] {
  if (exemptions === undefined || exemptions.length === 0) return rows;
  const out = [...rows];
  for (const notice of exemptions) {
    const file = notice.file === undefined ? tree : path.join(tree, notice.file);
    const marker = `${notice.message} @${notice.line}`;
    const index = out.findIndex((row) => row.file === file);
    if (index < 0) out.push({ file, violations: [], markers: [marker] });
    else out[index] = { ...out[index]!, markers: [...(out[index]!.markers ?? []), marker] };
  }
  return out;
}

/**
 * see packages/commands/src/families/validation.ts `annotate` — a row's `file`
 * is what an annotation names, so each finding is grouped by the document it is
 * about. A tree with no findings keeps ONE row for the directory: an empty
 * `results[]` would be indistinguishable from a run that selected nothing.
 */
function treeRows(
  tree: string,
  findings: readonly { readonly file?: string; readonly violation: Violation }[],
): DocRow[] {
  if (findings.length === 0) return [{ file: tree, violations: [] }];
  const rows = new Map<string, Violation[]>();
  for (const { file, violation } of findings) {
    const row = rows.get(path.join(tree, file ?? ".")) ?? [];
    row.push(violation);
    rows.set(path.join(tree, file ?? "."), row);
  }
  return [...rows].map(([file, violations]) => ({ file, violations }));
}

/** The two document layers (`skills/mstar-artifacts/references/knowledge-and-designs.md`):
 * a directory is the tree check, a single file is that document's own check.
 * Their findings carry no line, so the ratchet is file-level: a file the diff
 * does not touch reports nothing, and `undefined` means the target contributes
 * no `results[]` row at all.
 *
 * A TREE check returns one row per offending DOCUMENT, never one row for the
 * directory: a row's `file` is what `--annotations` names, and an annotation on
 * a directory points a reviewer at nothing. A tree finding whose subject is the
 * tree itself (an unclassed bucket directory, a missing or dead index link)
 * keeps the directory or `README.md` it names. */
function lintDocLayer(
  type: "specs" | "adr",
  target: string,
  isDir: boolean,
  profile: LintProfile,
  /** see packages/commands/src/families/validation.ts `lintDocLayer` — the checkout a message's display path is relative to, so both profiles spell a document the same way. */
  displayRoot: string,
  /** see scripts/version-pin-baseline.json - the legacy set, its checkout root, and the
   * archived-history prefix a `.mstarc` `adr_dir` implies. */
  versionPins: { baseline: VersionPinBaseline; checkoutRoot: string; archivedPrefix?: string },
  ratchet?: { readonly root: string; readonly key: (file: string) => string; readonly keys: () => Iterable<string>; readonly file: (file: string) => boolean; readonly under: (dir: string) => boolean },
): DocRow[] | undefined {
  if (type === "specs" && isDir) {
    // see packages/engine/src/domains/lint/lint.ts `lintSpecsTree` — each finding names its
    // document, so the tree's findings group into one row per document AND the
    // ratchet judges them per document: a document the diff does not touch
    // reports nothing even when another member of the same tree changed. A
    // tree-level finding carries no `file` and stays gated by the tree itself.
    const gate = lintSpecsTree(target, { profile, baseline: versionPins.baseline, checkoutRoot: versionPins.checkoutRoot });
    const findings = gate.violations;
    // see packages/commands/src/families/validation.ts `fileRatchet` — `under`
    // is the tree-level predicate (any changed path below the corpus root), so a
    // missing index still reports when a member spec changed; `file` judges a
    // document finding.
    const kept = ratchet === undefined
      ? findings
      : findings.filter((violation) => violation.file === undefined
        ? ratchet.under(target)
        : ratchet.file(path.join(target, violation.file)));
    // see packages/engine/src/kernel/core.ts `GateResult.exemptions` - a document
    // the rule left unjudged says so on its row, never in silence. Under a ratchet
    // the notice obeys the same predicate as a finding: a document the diff does
    // not touch is not selected, so its exemption is not this run's news either.
    const rows = treeRows(target, kept.map((violation) => ({ file: violation.file, violation })));
    return withMarkers(rows, target, ratchet === undefined
      ? gate.exemptions
      : gate.exemptions?.filter((notice) => notice.file === undefined
        ? ratchet.under(target)
        : ratchet.file(path.join(target, notice.file))));
  }
  // see packages/commands/src/families/validation.ts `lintDocLayer` — a document
  // the caller NAMED always keeps its row: only a walk filters, so "checked and
  // clean" never reads as "not selected". The type's own checks still run, so a
  // usage refusal is not bypassed by an untouched file.
  const namedUntouched = !isDir && ratchet !== undefined && !ratchet.file(target);
  if (type === "specs") {
    // see scripts/version-pin-baseline.json - `target` is absolute, so the row is compared
    // against the canonical checkout-relative spelling; without it a legacy claim refuses.
    const gate = lintSpecsDoc(readFileSync(target, "utf8"), target, {
      profile,
      baseline: versionPins.baseline,
      checkoutRoot: versionPins.checkoutRoot,
      repoPath: versionPinRepoPath(versionPins.checkoutRoot, canonicalPath(target)),
      ...(versionPins.archivedPrefix === undefined ? {} : { archivedPrefix: versionPins.archivedPrefix }),
    });
    // see packages/commands/src/families/validation.ts `fileRatchet` - a document the diff does
    // not touch is not selected, so its notices are not this run's news either:
    // the row stays (the caller named it) and carries nothing.
    const markers = namedUntouched ? [] : (gate.exemptions ?? []).map((notice) => `${notice.message} @${notice.line}`);
    return [{ file: target, violations: namedUntouched ? [] : gate.violations, ...(markers.length === 0 ? {} : { markers }) }];
  }
  if (isDir) {
    const tree = lintAdrTree(target, {
      profile,
      baseline: versionPins.baseline,
      checkoutRoot: versionPins.checkoutRoot,
      ...(versionPins.archivedPrefix === undefined ? {} : { archivedPrefix: versionPins.archivedPrefix }),
    });
    const failures = tree.failures;
    // see packages/engine/src/domains/lint/lint.ts — a bucket/class failure names a DIRECTORY,
    // so it is touched when any changed file lives under it; a record failure
    // names its own file and matches exactly. Directory arms keep trailing-slash
    // spellings (`docs/adr/<bucket>/`) so a sibling path never prefix-matches.
    const touched = (failure: AdrLintFailure): boolean => {
      const failurePath = path.join(target, failure.file);
      if (failure.code !== "lint.adr.bucket-unknown" && failure.code !== "lint.adr.class-unknown") return ratchet!.file(failurePath);
      const key = ratchet!.key(failurePath);
      const prefix = key.endsWith("/") ? key : `${key}/`;
      for (const changedPath of ratchet!.keys()) if (changedPath.startsWith(prefix)) return true;
      return false;
    };
    // One row per file the failure names: a record failure carries its own
    // document. A bucket/class failure names a DIRECTORY, so it borrows a
    // touched record under that directory for its row — that file is what
    // `--annotations` can point at; with none it carries no file and annotate
    // skips it, while the finding itself stays in the envelope.
    // see packages/engine/src/domains/lint/lint.ts `AdrLintFailure.file`
    const isDirectoryFailure = (failure: AdrLintFailure): boolean =>
      failure.code === "lint.adr.bucket-unknown" || failure.code === "lint.adr.class-unknown";
    // see packages/commands/src/families/validation.ts `annotate` - a
    // directory-level failure borrows the repo-relative spelling of a touched
    // record under that directory, so its annotation names a file; with no such
    // record it carries no file and the finding stays in the envelope only.
    const touchedRecordUnder = (dir: string): string | undefined => {
      if (ratchet === undefined) return undefined;
      const prefix = `${ratchet.key(dir)}/`;
      // see packages/commands/src/families/validation.ts `fileRatchet` - the
      // changed paths are repo-relative, and the row wants a tree-relative file,
      // so the borrowed spelling is rebased onto the tree.
      const changed = [...ratchet.keys()].find((changedPath) => changedPath.startsWith(prefix));
      return changed === undefined ? undefined : path.relative(target, path.join(ratchet.root, changed));
    };
    const rows = treeRows(target, (ratchet === undefined ? failures : failures.filter(touched)).map((failure) => ({
      file: isDirectoryFailure(failure)
        ? touchedRecordUnder(path.join(target, failure.file)) ?? failure.file
        : failure.file,
      violation: {
        ok: false as const,
        severity: "medium" as const,
        code: failure.code,
        message: failure.message,
        fix: failure.recovery,
        // see packages/engine/src/domains/lint/lint.ts `AdrLintFailure.line` - a
        // record-level failure carries no line, and the row never invents one.
        ...(failure.line === undefined ? {} : { line: failure.line }),
      },
    })));
    // see packages/commands/src/families/validation.ts `fileRatchet` — a record's
    // exemption notice obeys the same selection as its findings, so an untouched
    // record never adds a row of its own.
    return withMarkers(rows, target, ratchet === undefined
      ? tree.exemptions
      : tree.exemptions.filter((notice) => notice.file === undefined
        ? ratchet.under(target)
        : ratchet.file(path.join(target, notice.file))));
  }
  // why: under `generic` a named ADR file earns only the fence check — the
  // `{bucket}/{class}/` usage refusal and the record contract are this
  // harness's layout.
  // see skills/mstar-use-cli/references/checks-and-lints.md § `mstar lint` rule profiles
  if (profile === "generic") {
    // see packages/engine/src/domains/lint/lint.ts `unclosedFenceFailure` — the message carries
    // the name it is given, so the generic arm reports the checkout-relative
    // spelling the mstar arm's corpus-relative path already uses; the row's
    // `file` stays the absolute path the envelope has always carried.
    const display = path.relative(displayRoot, target).split(path.sep).join("/");
    const violations = lintAdrDoc(readFileSync(target, "utf8"), display === "" ? path.basename(target) : display).map((failure) => ({
      ok: false as const, severity: "medium" as const, code: failure.code, message: failure.message, fix: failure.recovery,
      ...(failure.line === undefined ? {} : { line: failure.line }),
    }));
    return [{ file: target, violations: namedUntouched ? [] : violations }];
  }
  const root = adrRootOf(target);
  if (root === null) throw new SddScriptError(`usage: lint <file> --type adr \u2014 ${target} is not under {ADR_DIR}/{bucket}/{class}/`, 2);
  const rel = path.relative(root, target).split(path.sep).join("/");
  const [bucket, kind, ...rest] = rel.split("/");
  if (
    bucket === undefined || kind === undefined ||
    !(ADR_BUCKETS as readonly string[]).includes(bucket) ||
    !(ADR_CLASSES as readonly string[]).includes(kind) ||
    rest.length !== 1 || !rest[0]!.endsWith(".md")
  ) {
    throw new SddScriptError(`usage: lint <file> --type adr \u2014 ${target} is not a record at {ADR_DIR}/{bucket}/{class}/<record>.md`, 2);
  }
  const tree = lintAdrTree(root, {
    baseline: versionPins.baseline,
    checkoutRoot: versionPins.checkoutRoot,
    ...(versionPins.archivedPrefix === undefined ? {} : { archivedPrefix: versionPins.archivedPrefix }),
  });
  const violations = tree.failures
    .filter((failure: AdrLintFailure) => failure.file === rel)
    .map((failure) => ({
      ok: false as const, severity: "medium" as const, code: failure.code, message: failure.message, fix: failure.recovery,
      ...(failure.line === undefined ? {} : { line: failure.line }),
    }));
  // see packages/commands/src/families/validation.ts `fileRatchet` - a named record the diff
  // does not touch keeps its row but carries no notice: it was not selected.
  const markers = namedUntouched
    ? []
    : tree.exemptions.filter((notice) => notice.file === rel).map((notice) => `${notice.message} @${notice.line}`);
  return [{ file: target, violations: namedUntouched ? [] : violations, ...(markers.length === 0 ? {} : { markers }) }];
}

function collectTargets(dir: string, accept: (file: string) => boolean = (file) => lintType(file) !== null): string[] {
  const targets: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name.includes(path.sep)) continue;
      const child = current + entry.name;
      if (entry.isDirectory()) { if (!skipDirs[entry.name]) visit(child + path.sep); }
      else if (entry.isFile() && accept(child)) targets.push(child);
    }
  };
  visit(dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`);
  return targets;
}
/** One refused front-matter read: the code the verb refuses with, a message
 * naming the RESOLVED source (a pointer's target, not the pointer file) and
 * its line, and the supported correction.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md */
type FrontMatterFailure = { ok: false; code: string; message: string; fix: string };

/** why: D16 — the QC alignment fields are Assignment front matter keys, so
 * this reads the fenced block ONLY; a `**Label**: value` body line is never a
 * declaration and never satisfies the alignment check. One parse for the
 * three keys. A refusal is NOT three missing fields: a duplicate key, a
 * malformed line and an unterminated fence each come back as their own
 * diagnostic naming `source` and the line, while genuinely absent keys still
 * produce the missing rows.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function frontMatterScalars(text: string, source: string): { ok: true; planId: string; reviewRange: string; diffBasis: string } | FrontMatterFailure {
  const { frontmatter, fenced } = extractFrontmatterAndBody(text);
  // An opening fence that never closes declares an INVALID surface, not an
  // absent one — the same distinction the plan reader draws.
  // see docs/knowledge/conventions/plan-frontmatter-declarations.md
  if (!fenced && (text.startsWith("---\n") || text.startsWith("---\r\n"))) {
    return {
      ok: false,
      code: "qc.alignment.field.malformed",
      message: `${source}:1: front matter fence is never closed \u2014 the declaration is invalid, not absent`,
      fix: 'close the front matter with a second "---" line',
    };
  }
  const empty = { ok: true as const, planId: "", reviewRange: "", diffBasis: "" };
  if (frontmatter === "") return empty;
  let entries: ReturnType<typeof parseDocumentFrontmatterEntries>;
  try {
    entries = parseDocumentFrontmatterEntries(frontmatter, source);
  } catch (error) {
    if (error instanceof DocumentFrontmatterError) {
      const duplicate = error.message.includes("duplicate key");
      return {
        ok: false,
        code: duplicate ? "qc.alignment.field.duplicate" : "qc.alignment.field.malformed",
        message: duplicate
          ? `duplicate front matter key blocks the QC alignment read: ${error.message}`
          : `front matter does not parse: ${error.message}`,
        fix: error.fix,
      };
    }
    return {
      ok: false,
      code: "qc.alignment.field.malformed",
      message: `${source}: front matter does not parse: ${(error as Error).message}`,
      fix: "rewrite the reported line as a supported `key: value` front matter line",
    };
  }
  // A present-but-non-scalar key is an invalid DECLARATION, not an absent
  // one: the plan reader refuses the same shapes, so aligning on a block
  // scalar's text would pass a pack dispatch then refuses. A bare `key:` is
  // the exception — its empty container is the parser's tentative shape and
  // carries no declaration, so it reads as missing exactly as the absent key.
  // see docs/knowledge/conventions/plan-frontmatter-declarations.md
  for (const key of ["plan_id", "review_range", "diff_basis"] as const) {
    const entry = entries.get(key);
    if (entry === undefined || entry.kind === "scalar") continue;
    const value = entry.value;
    const emptyContainer = entry.rawText === "" && typeof value === "object" && value !== null &&
      (Array.isArray(value) ? value.length === 0 : Object.keys(value).length === 0);
    if (emptyContainer) continue;
    return {
      ok: false,
      code: "qc.alignment.field.malformed",
      message: `${source}:${entry.line}: invalid ${key} \u2014 accepted value: a single scalar on the key line, not a ${entry.kind}`,
      fix: `rewrite the declaration as ${key}: <value> on one line`,
    };
  }
  // The RAW lexeme is the declaration, exactly as the plan reader reads it: a
  // numeric-looking plan id keeps its written spelling instead of the typed
  // scalar, and one surrounding quote pair still strips. `null` / `~` / a bare
  // key carry no declaration, so they read as absent.
  // see docs/knowledge/conventions/plan-frontmatter-declarations.md
  const scalar = (key: string): string => {
    const raw = entries.get(key)?.rawText ?? "";
    if (raw === "" || raw === "null" || raw === "~") return "";
    const text = raw.length >= 2 && (raw[0] === '"' || raw[0] === "'") && raw[raw.length - 1] === raw[0]
      ? raw.slice(1, -1)
      : raw;
    return text.trim();
  };
  return { ok: true, planId: scalar("plan_id"), reviewRange: scalar("review_range"), diffBasis: scalar("diff_basis") };
}
/**
 * why: every validation verb that reads a named assignment file goes through
 * the ONE source resolver (compass D14) instead of a bare `readFileSync`. The
 * CLI's input is already a file, so its content is the resolver's inline input
 * and a pointer line inside it follows the same containment rules every
 * dispatch gate uses — a pointer-form assignment answers the same question on
 * the CLI as it does at a gate. A refusal is terminal for the verb: validating
 * a text that is not the named assignment would report fields on the wrong
 * body.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function resolveAssignmentFile(file: string, context: InvocationContext): AssignmentSourceResult {
  const harnessDir = context.controlRoot ?? resolveProcessHarnessDir(context.cwd);
  return readAssignmentSource(readFileSync(file, "utf8"), { harnessDir });
}
/** see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — why: the count line sums these markers, so the wording lives here once. */
const UNCLASSIFIED_MARKER_PREFIX = "unclassified comment @";
/** see skills/mstar-coding-behavior/references/comments.md § MUST — an
 * unresolved pointer is counted on its own line, never folded into the
 * unclassified corpus, which is a detector-collapse floor. */
const UNRESOLVED_POINTER_MARKER_PREFIX = "unresolved comment pointer @";
const POINTER_PATH_PREFIX_RE = /^(?:docs|skills|packages|scripts)\//;

/** see skills/mstar-coding-behavior/references/comments.md § MUST — a path
 * pointer counts only when its target exists at HEAD and is not a git-ignored
 * build output; a git failure (not a repository) leaves the path accepted.
 * Every other pointer form (a URL, `#<n>`, `issue <n>`, `contract §`) never
 * reaches this check. */
function pointerResolves(target: string, cwd: string): boolean {
  if (!POINTER_PATH_PREFIX_RE.test(target)) return false;
  const resolved = path.join(cwd, target);
  if (!existsSync(resolved)) return false;
  try {
    execFileSync("git", ["check-ignore", "-q", "--", resolved], { cwd, stdio: "ignore" });
    return false;
  } catch {
    return true;
  }
}
/** why: the two arms are not the same question - `undefined` means no ratchet
 * (every comment is reported), an empty list means the diff does not touch this
 * file, so it reports none.
 * see skills/mstar-use-cli/references/checks-and-lints.md § `mstar lint` rule profiles */
type TouchedLines = readonly (readonly [number, number])[];
/** see docs/specs/architecture/document-corpus.md — knowledge lint reads frontmatter through the discovery reader and schema rules, so a malformed line discovery refuses cannot pass lint. */
function knowledgeFrontmatterViolations(text: string, source: string): Violation[] {
  const { frontmatter, fenced } = extractFrontmatterAndBody(text);
  if (!fenced) {
    return [{
      ok: false,
      severity: "medium",
      code: "compound.schema.missing-frontmatter",
      message: "no `---` YAML frontmatter block found \u2014 knowledge docs must open with the schema.yaml contract (mstar-doc-corpus/references/schema.yaml)",
      fix: "add the fenced frontmatter with module, date, problem_type, category, severity",
    }];
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = parseDocumentFrontmatter(frontmatter, source);
  } catch (error) {
    if (error instanceof DocumentFrontmatterError) {
      return [{
        ok: false,
        severity: "high",
        code: "document.frontmatter.invalid",
        line: error.line,
        message: `${source}:${error.line}: frontmatter is not parseable (${error.message})`,
        fix: error.fix,
      }];
    }
    return [{
      ok: false,
      severity: "high",
      code: "document.frontmatter.invalid",
      message: `${source}: frontmatter is not parseable (${error instanceof Error ? error.message : String(error)})`,
    }];
  }
  return validateSchemaFields(parsed);
}

function lintOne(file: string, cwd: string, pointerCache: Map<string, boolean>, type?: LintType, prVariant = false, touched?: TouchedLines, profile: LintProfile = "generic", baselines?: PlanEvidenceBaselines): { violations: Violation[]; markers: string[] } {
  const resolved = type ?? lintType(file);
  // why: the generic profile has no rule for an mstar-only type, whether a
  // walk inferred it or the caller named one file - the row stays (an MCP
  // caller reads the file it named) and carries no violation.
  // see skills/mstar-use-cli/references/checks-and-lints.md § `mstar lint` rule profiles
  if (resolved !== null && profile === "generic" && (MSTAR_ONLY_TYPES as readonly string[]).includes(resolved)) return { violations: [], markers: [] };
  const text = readFileSync(file, "utf8");
  // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — why: the comment rules are the language's, so the file name picks the
  // dialect - a Python `//` is floor division and a `#` opens its comment.
  const dialect = sourceDialect(file);
  const violations: Violation[] = [];
  const markers: string[] = [];
  switch (resolved) {
    case "plan": violations.push(...planQualityBar(text).violations); break;
    case "skill":
      // why: under `generic` only the frontmatter PRESENCE rule holds; the name
      // and description contracts are this harness's skill-authoring rules.
      // see skills/mstar-use-cli/references/checks-and-lints.md § `mstar lint` rule profiles
      violations.push(...lintFrontmatter(text).violations.filter((violation) => profile === "mstar" || violation.code === "lint.frontmatter.missing"));
      break;
    case "strategy": violations.push(...lintStrategySections(text).violations); break;
    case "report": violations.push(...assertSddTddTriple(text, baselines).violations); break;
    case "code": {
      // why: comments.md § Markers makes an unbounded marker a violation, and
      // `shortcut:` is the same label as `simplify:`, so both are gated here.
      // The untracked-TODO and commented-out-code findings stay advisory.
      for (const marker of findSimplifyMarkers(text, dialect)) {
        if (marker.bound === null) {
          violations.push({
            ok: false,
            severity: "medium",
            code: "lint.simplify.no-upgrade-path",
            line: marker.line,
            message: `${marker.label} marker at line ${marker.line} records no bound - state when to upgrade or where its removal is tracked (comments.md \u00a7 Markers)`,
            fix: `state the bound on the marker or a continuation line of its comment block, e.g. "${marker.label}: <limit>, upgrade: <when>" or "removal tracked in status.json"`,
          });
          continue;
        }
        markers.push(`${marker.label} marker @${marker.line}: ${marker.text}`);
      }
      // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — why: this is the ratchet's whole point - without a diff base the same
      // finding stays an advisory marker and the count line is its only
      // output; under `--diff-base` a comment the change added or modified
      // (any line of a block moving counts) becomes a violation instead.
      for (const finding of findUnclassifiedComments(text, dialect, path.relative(cwd, file).split(path.sep).join("/"))) {
        const changed = touched === undefined
          ? false
          : touched.some(([start, end]) => finding.line <= end && finding.endLine >= start);
        if (touched !== undefined && !changed) continue;
        markers.push(`${UNCLASSIFIED_MARKER_PREFIX}${finding.line}: ${finding.text}`);
        if (changed) {
          violations.push({
            ok: false,
            severity: "medium",
            code: "lint.comment.unclassified",
            line: finding.line,
            message: `unclassified comment at line ${finding.line} - the shape matches none of comments.md \u00a7 MUST (marker, contract pointer, @generated, tracked TODO)`,
            fix: 'give the comment a shape: "see docs/<path>" (or skills/packages/scripts), "see https://<url>", "simplify: <ceiling>, upgrade: <when>" / "@generated \u2026", or delete it',
          });
        }
      }
      // see skills/mstar-coding-behavior/references/comments.md § MUST — a
      // pointer is a claim that must resolve at HEAD, so it rides the same
      // ratchet as an unclassified comment.
      for (const pointer of findCommentPointers(text, dialect)) {
        const changed = touched === undefined
          ? false
          : touched.some(([start, end]) => pointer.startLine <= end && pointer.endLine >= start);
        if (touched !== undefined && !changed) continue;
        let resolved = pointerCache.get(pointer.target);
        if (resolved === undefined) {
          resolved = pointerResolves(pointer.target, cwd);
          pointerCache.set(pointer.target, resolved);
        }
        if (resolved) continue;
        markers.push(`${UNRESOLVED_POINTER_MARKER_PREFIX}${pointer.line}: ${pointer.target}`);
        if (changed) {
          violations.push({
            ok: false,
            severity: "medium",
            code: "lint.comment.pointer-unresolved",
            line: pointer.line,
            message: `unresolved comment pointer at line ${pointer.line} - "${pointer.target}" does not resolve at HEAD (comments.md \u00a7 MUST: a contract pointer must resolve)`,
            fix: "point the comment at a target that exists (a docs/skills/packages/scripts path), or delete the pointer",
          });
        }
      }
      for (const todo of findUntrackedTodos(text, dialect)) markers.push(`untracked ${todo.marker} @${todo.line}: ${todo.text}`);
      for (const finding of findCommentedCode(text, dialect)) markers.push(`commented-out code @${finding.line}: ${finding.text}`);
      const temporary = findTemporaryMarkers(text, dialect);
      for (const marker of temporary.markers) markers.push(`temporary marker @${marker.line}: ${marker.text} (${marker.removalPath === null ? "no removal path" : `removal: ${marker.removalPath}`})`);
      violations.push(...temporary.violations); break;
    }
    case "acceptance":
      // why: the PM acceptance gate fields are one document schema, so the
      // lint type reports it under its own namespace instead of a second
      // validator.
      // see docs/knowledge/conventions/brief-acceptance-declarations.md
      for (const schemaViolation of validateDocumentFrontmatter("pm-acceptance", text, "pm-acceptance").violations) {
        violations.push({ ...schemaViolation, code: schemaViolation.code.replace(/^document\.frontmatter\./, "lint.acceptance.frontmatter.") });
      }
      break;
    case "finding": violations.push(...validateFindingDoc(text, prVariant ? { prVariant: true } : {}).violations); break;
    case "iteration": violations.push(...lintIterationCompass(text).violations); break;
    // see packages/engine/src/domains/lint/compound.ts validateSchemaFields — the
    // shared discovery reader and schema rules back the knowledge entry.
    // Under `generic` only the frontmatter-presence rule holds: every other
    // field in that schema is this harness's knowledge convention.
    case "knowledge":
      violations.push(...knowledgeFrontmatterViolations(text, path.relative(cwd, file).split(path.sep).join("/") || path.basename(file)).filter((violation) => profile === "mstar" || violation.code === "compound.schema.missing-frontmatter"));
      break;
    case "provenance":
      for (const citation of findProvenanceCitations(text)) violations.push({ ok: false, severity: "medium", code: `lint.provenance.${citation.kind}`, message: `provenance ${citation.kind} citation at line ${citation.line}: "${citation.match}" \u2014 tracked content must not disclose local plan/iteration ids or dated harness deep paths`, fix: `rewrite "${citation.match}" as a placeholder form (e.g. task-N-report, <plan-id>) or a synthetic example slug (any -example- segment)` });
      break;
    default: throw new SddScriptError(`usage: lint <target> \u2014 unsupported file type "${path.basename(file)}" (lintable: plan files, SKILL.md, STRATEGY.md, task-N-report.md, code files)`, 2);
  }
  return { violations, markers };
}

const ARCH_SOURCE_FILE_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;
const DTS_FILE_RE = /\.d\.[cm]?ts$/i;

function collectArchFiles(
  target: string,
  isDir: boolean,
  root: string,
  touchedSet?: ReadonlySet<string>,
): { path: string; text: string }[] {
  const candidates = !isDir
    ? (ARCH_SOURCE_FILE_RE.test(target) && !DTS_FILE_RE.test(target) ? [target] : [])
    : collectTargets(target, (file) => ARCH_SOURCE_FILE_RE.test(file) && !DTS_FILE_RE.test(file));
  const files: { path: string; text: string }[] = [];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const rel = normalizeRepoPath(path.relative(root, canonicalPath(file)));
    if (rel === "" || rel.startsWith("../")) continue;
    if (touchedSet !== undefined && !touchedSet.has(rel)) continue;
    files.push({ path: rel, text: readFileSync(file, "utf8") });
  }
  return files;
}

function loadRepoMstarc(root: string): { ok: true; loaded: ReturnType<typeof loadMstarc> } | { ok: false; envelope: CommandEnvelope<never> } {
  try {
    return { ok: true, loaded: loadMstarc(root, root, { ignoreLanguage: true }) };
  } catch (error) {
    if (error instanceof TestingConfigError) {
      const recovery = error.recovery.includes("positive integer")
        ? "Set [testing] max_test_file_lines to a positive integer in .mstarc (for example: max_test_file_lines=1500). Valid [testing] keys: ratchet, invariant_paths, twin_file, bloated_file_growth, max_test_file_lines, accretion_ratio, max_test_to_prod_ratio. Check mstar lint --help and rerun mstar lint --type test-hygiene --diff-base <ref>."
        : error.recovery.includes("positive finite decimal")
          ? "Set [testing] max_test_to_prod_ratio to a positive finite decimal in .mstarc (for example: max_test_to_prod_ratio=1.5). Valid [testing] keys: ratchet, invariant_paths, twin_file, bloated_file_growth, max_test_file_lines, accretion_ratio, max_test_to_prod_ratio. Check mstar lint --help and rerun mstar lint --type test-hygiene --diff-base <ref>."
          : "Set the invalid [testing] mode key (ratchet, twin_file, bloated_file_growth, accretion_ratio) to warn, error, or off in .mstarc (for example: twin_file=warn). Valid [testing] keys: ratchet, invariant_paths, twin_file, bloated_file_growth, max_test_file_lines, accretion_ratio, max_test_to_prod_ratio. Check mstar lint --help and rerun mstar lint --type test-hygiene --diff-base <ref>.";
      return {
        ok: false,
        envelope: refusal(
          "lint",
          error.code,
          error.message,
          { root, section: "testing" },
          recovery,
        ),
      };
    }
    if (error instanceof ArchitectureConfigError) {
      return {
        ok: false,
        envelope: refusal(
          "lint",
          error.code,
          error.message,
          { root, section: "architecture" },
          "Fix [architecture] deny_import in .mstarc so each rule has the shape <fromGlob>-><toGlob>, then check mstar lint --help and rerun mstar lint --type arch-boundary.",
        ),
      };
    }
    throw error;
  }
}

export async function executeValidation(id: string, input: Input, context: InvocationContext): Promise<CommandEnvelope> {
  try {
    // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — One rule for the whole family, before any handler branch reads a path.
    const unnamedPaths = launchDirectoryPaths(id as (typeof verbs)[number], input, context);
    if (unnamedPaths !== undefined) return unnamedPaths;
    switch (id) {
      case "roles.dispatch": {
        const file = absolute(context.cwd, required(input.assignmentFile, "usage: roles dispatch <assignment-file> [--branch <branch>]"));
        if (!existsSync(file)) throw new ValidationInputError(`assignment file not found: ${file}`);
        // why: the read goes through the ONE source resolver (compass D14) —
        // the CLI's input is already a file, so its content is inline input
        // to the resolver and a pointer line inside it follows the same
        // containment rules every gate shares. The resolver's refusal is
        // terminal for this command: validating a text that is not the
        // assignment source would report field violations on the wrong body.
        // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
        const source = resolveAssignmentFile(file, context);
        if (!source.ok) {
          return rejected(
            id,
            { ok: false, violations: [{ ok: false, severity: "critical", code: source.code, message: source.message, fix: source.fix }] },
            source.code,
          );
        }
        const text = source.text;
        const violations: Violation[] = [];
        // why: D16 — the retired `**Label**` body-line format is refused with
        // the front matter recovery UP FRONT instead of the schema's generic
        // absent-fence row, so every gate the caller consults answers the same
        // code. Shape detection and the refusal text are the engine's ONE
        // copies; a fenced document keeps the schema verdict.
        // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
        const legacy = legacyAssignmentShape(text);
        if (legacy) violations.push(legacyFormatViolation());
        const fields = parseAssignmentFields(text);
        const readOnly = isReadOnlyAssignmentRole(fields.executeAs ?? "");
        const declaredDelegation =
          fields.delegationReasons !== undefined ||
          fields.delegationReason !== undefined ||
          fields.delegationIsolated !== undefined ||
          fields.delegationUnit !== undefined;
        const envIdentity = process.env.MSTAR_SESSION_IDENTITY;
        const resolvedCaller =
          envIdentity !== undefined && envIdentity.trim() !== ""
            ? resolveDispatchCaller(envIdentity, envIdentity)
            : undefined;
        const callerHoldsOrche =
          resolvedCaller?.known === true && (resolvedCaller.identity === "orche" || resolvedCaller.identity === "pm+orche");
        const validated = validateAssignmentFields(text, {
          writable: readOnly && !(declaredDelegation && declaresWriteIntent(fields)) ? false : undefined,
          reviewSelection: true,
          unit: path.basename(source.path ?? file),
          caller: envIdentity,
          envIdentity,
        });
        violations.push(...validated.violations.filter(
          // why: the legacy refusal supersedes the schema's absent-fence row
          // for Assignment-shaped input — one defect, one message. Any other
          // document keeps the schema row as its whole verdict.
          // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
          (schemaViolation) => !(legacy && schemaViolation.code === "document.frontmatter.absent"),
        ));
        if (!readOnly) {
          const forms = parseAssignmentBranchForms(text);
          const declaredBranch = forms.createForm?.name ?? forms.workingBranch ?? forms.directOn?.branch;
          const branch = declaredBranch ?? input.branch ?? process.env.MSTAR_WORKING_BRANCH;
          if (declaredBranch !== undefined && input.branch !== undefined && declaredBranch.trim() !== input.branch.trim()) {
            violations.push({
              ok: false, severity: "high", code: "dispatch.branch.conflict",
              message: `--branch "${input.branch}" conflicts with Assignment branch "${declaredBranch}"`,
              fix: "use the branch declared by the Assignment or update the Assignment",
            });
          }
          if (fields.writeDomain !== "control") {
            // EVERY declared branch is gated (a `working_branch` list is the
            // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
            // parallel shape), so a second track on `main` is caught too.
            const declared = declaredAssignmentBranches(fields, forms);
            const branches = declared.length > 0 ? declared : branch?.trim() ? [branch] : [];
            const directOnBranch = parseBranchPolicyDirectOnBranch(text);
            for (const target of branches) {
              violations.push(...assertDefaultBranchProtected(target, { directOnException: directOnBranch === target.trim() }).violations);
            }
          } else {
            violations.push(...validateControlWriteAssignment(text, { cwd: context.cwd, assignmentDir: path.dirname(source.path ?? file) }));
          }
        }
        // see packages/engine/src/domains/workflow/dispatch.ts `antiRecursionPrecheck` - the engine matrix is the ONE role table; an unset identity keeps the ordinary pm terminal pre-check semantics (leaf targets allowed, mgr and retired/unknown targets refused).
        const caller = envIdentity !== undefined && envIdentity.trim() !== "" ? envIdentity : "pm";
        violations.push(...antiRecursionPrecheck(caller, fields.executeAs ?? "", { envIdentity }).violations);
        const gate = { ok: violations.length === 0, violations };
        // see packages/engine/src/domains/workflow/run-outcome.ts - both verdicts carry the enforced limit facts, so a refusal names the same recovery the limit declares.
        const runLimits = assignmentRunLimits(fields);
        const derivedDefaults = {
          delegation: fields.delegation !== undefined && fields.delegation.trim() !== ""
            ? fields.delegation
            : normalizeAssignmentRole(fields.executeAs ?? "") === "mgr" && callerHoldsOrche
              ? "allowed"
              : "forbidden",
          acceptance_gate: "pm-acceptance",
          findings_cleanup: "allow-residual",
          who_runs_this_turn: fields.executeAs ?? "",
        };
        return gate.ok
          ? ok(id, {
              ...gateData(gate),
              derivedDefaults,
              runLimits,
              ...(validated.delegation === undefined ? {} : { delegation: validated.delegation }),
              ...(validated.review === undefined ? {} : { review: validated.review }),
            })
          : rejected(id, gate, "dispatch.assignment.invalid", { runLimits });
      }
      case "worktree.verify": {
        const verbUsage = "worktree verify";
        if (id === "worktree.verify") {
          const modes = [
            input.deliveryCheck === undefined ? undefined : "--delivery-check",
            input.controlClean === true ? "--control-clean" : undefined,
            input.l2 === true ? "--l2" : undefined,
            input.entry === true ? "--entry" : undefined,
          ].filter((mode): mode is string => mode !== undefined);
          if (modes.length > 1) {
            throw new SddScriptError(`usage: worktree verify accepts one mode; ${modes.join(" / ")} were combined. Pass --delivery-check, --control-clean, --l2, --entry, or the default L1 check.`, 2);
          }
          if (input.l2 === true && (input.workflow !== undefined || input.plan !== undefined || input.planId !== undefined || input.mainBranch !== undefined)) {
            throw new SddScriptError("usage: worktree verify --l2 --tracks <json> accepts only tracks; --workflow, the plan selector and --main-branch belong to the entry/L1 modes", 2);
          }
          if (input.entry === true && (input.plan !== undefined || input.planId !== undefined)) {
            throw new SddScriptError("usage: worktree verify --entry --workflow <id> accepts no plan selector; plan selection belongs to the L1 mode", 2);
          }
          if (input.entry === true && input.mainBranch !== undefined) {
            throw new SddScriptError("usage: worktree verify --entry --workflow <id> accepts no --main-branch; the override belongs to the L1 mode", 2);
          }
          if (input.l2 !== true && input.tracks !== undefined) {
            throw new SddScriptError("usage: worktree verify --tracks <json> is only valid with --l2; the entry, control-clean, delivery-check and default L1 modes refuse it", 2);
          }
        }
        if (input.deliveryCheck !== undefined) {
          const conflicting = [
            input.plan === undefined ? undefined : "--plan",
            input.planId === undefined ? undefined : "the <plan-id> argument",
            input.workflow === undefined ? undefined : "--workflow",
            input.mainBranch === undefined ? undefined : "--main-branch",
            input.entry === undefined ? undefined : "--entry",
            input.l2 === undefined ? undefined : "--l2",
            input.tracks === undefined ? undefined : "--tracks",
            input.controlClean === undefined ? undefined : "--control-clean",
          ].filter((option): option is string => option !== undefined);
          if (conflicting.length > 0) {
            throw new SddScriptError(`usage: ${verbUsage} --delivery-check <json> \u2014 pass --delivery-check alone, not with ${conflicting.join(" / ")}; run the final-tree check and ${conflicting.join(" / ")} as separate invocations`, 2);
          }
          const delivery = input.deliveryCheck;
          const gate = await deliveryTreeCheck(
            { repo: delivery.repo, head: delivery.head, testCommand: delivery.testCommand },
            {
              ...(delivery.timeoutMs === undefined ? {} : { timeoutMs: delivery.timeoutMs }),
              signal: context.signal,
            },
          );
          return gate.ok ? ok(id, gateData(gate)) : rejected(id, gate, "worktree.delivery.failed");
        }
        if (input.controlClean) {
          // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — why: standalone control-clean mode decides one question, so every
          // other selector is mutually exclusive — accepting one silently would
          // answer the control-root question and skip the selected check.
          // --harness is the one combinable anchor: it names the harness the
          // presence question is asked about.
          const conflicting = [
            input.plan === undefined ? undefined : "--plan",
            input.planId === undefined ? undefined : "the <plan-id> argument",
            input.workflow === undefined ? undefined : "--workflow",
            input.l2 === undefined ? undefined : "--l2",
            input.tracks === undefined ? undefined : "--tracks",
            input.entry === undefined ? undefined : "--entry",
            input.mainBranch === undefined ? undefined : "--main-branch",
          ].filter((option): option is string => option !== undefined);
          if (conflicting.length > 0) {
            throw new SddScriptError(`usage: ${verbUsage} --control-clean [--harness <path>] \u2014 pass --control-clean alone, not with ${conflicting.join(" / ")}; run the control-root check and ${conflicting.join(" / ")} as separate invocations`, 2);
          }
          // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — why: a relative anchor resolves against the invocation workspace, never
          // this process's own directory.
          const harnessAnchor = input.harness === undefined ? undefined : path.resolve(context.cwd, input.harness);
          const main = readMainWorktree(harnessAnchor ?? context.cwd);
          if (main === null) return rejected(id, assertControlClean({ controlRoot: null }), "worktree.main.invalid");
          // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — invariant: a named anchor counts only when the {HARNESS_DIR} chain
          // resolves that exact directory as its checkout's harness - existing is
          // not the same as being a harness. Otherwise the control root's own chain
          // decides, and no declared harness means no control-root contract: the
          // check skips.
          const anchorRoot = harnessAnchor === undefined ? undefined : probeCheckoutRoot(harnessAnchor) ?? main.root;
          const anchorHarness = anchorRoot === undefined ? undefined : resolveHarnessDir(anchorRoot, { localProbe: true, workspaceRoot: anchorRoot });
          const namedHarness = harnessAnchor !== undefined && typeof anchorHarness === "string" && canonicalPath(anchorHarness) === canonicalPath(harnessAnchor);
          if (!hasHarnessRoot(main.root) && !namedHarness) return ok(id, gateData({ ok: true, violations: [] }));
          const gate = assertControlClean({ controlRoot: main });
          // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — why: the literal recovery is what the refusal-quality rule can prove; each
          // violation's own fix stays in the details.
          return gate.ok
            ? ok(id, gateData(gate))
            : refusal(id, gate.violations[0]?.code ?? "worktree.main.invalid", gate.violations[0]?.message ?? "control root tracked-change check failed", gateData(gate), `The control root carries only gitignored process state; move the edits to the checkout that carries the target branch (the delivery or feature worktree) and commit there. Run \`mstar ${verbUsage} --control-clean\`.`);
        }
        if (input.l2) {
          // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — `tracks` reaches here already validated: the typed input field is
          // the boundary contract (published schema == enforced shape), and the
          // CLI adapter decodes the raw JSON string through the same shared
          // schema before executeCommand. Only the absent-field usage gate
          // remains family-owned.
          if (input.tracks === undefined) throw new SddScriptError(`usage: ${verbUsage} --l2 --tracks <json>`, 2);
          const gate = l2PreDispatchCheck({ tracks: input.tracks });
          return gate.ok ? ok(id, gateData(gate)) : rejected(id, gate, "worktree.l2.invalid");
        }
        const plan = input.plan ?? input.planId;
        if (!input.entry && !plan) throw new SddScriptError(`usage: ${verbUsage} <plan-id> --workflow <id> [--harness <path>] [--main-branch <branch>] (or --plan <plan-id>)`, 2);
        const workflow = required(input.workflow, `usage: ${verbUsage} <plan-id> --workflow <id> [--harness <path>] [--main-branch <branch>] (or --plan <plan-id>)`);
        if (workflow === "." || workflow === ".." || workflow.includes("/") || workflow.includes("\\")) throw new ValidationInputError(`invalid workflow id ${JSON.stringify(workflow)}`);
        const harness = resolveProcessHarnessDir(context.cwd, input.harness) ?? context.controlRoot;
        if (!harness) throw new ValidationInputError("harness directory not found");
        // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — The pre-activation snapshot arm is retired (issue #428): the ACTIVE
        // execution authority is the only source, so a control root without one
        // refuses out of `readExecutionState` instead of reading leftover JSON.
        const { readExecutionState } = await import("@mstar-harness/engine/workflow");
        const graph = (await readExecutionState({ harnessDir: harness })).data;
        const registered = graph.workflows.find(({ state }) => state.id === workflow);
        if (!registered) return refusal(id, "worktree.l1.workflow-not-found", `workflow "${workflow}" not found in the active execution authority graph`, { workflowId: workflow, authorityGraph: harness }, `Rerun with a valid workflow id, keeping your original --harness <path> and any --main-branch override for the same mode, then use mstar ${verbUsage}.`);
        const deliveryWorktreePath = typeof registered.state.delivery_worktree_path === "string" ? registered.state.delivery_worktree_path : undefined;
        const deliveryHeadRef = typeof registered.state.delivery?.head_ref === "string" ? registered.state.delivery.head_ref : undefined;
        if (input.entry) {
          const recordedMain = resolveRecordedMainBranch(
            registered.plans.map(({ plan }) => ({ planId: String(plan.id), file: typeof plan.file === "string" ? plan.file : "" })),
          );
          if (!recordedMain.ok) return refusal(id, recordedMain.code, recordedMain.message, { workflowId: workflow, ...recordedMain.details }, RECORDED_MAIN_BRANCH_RECOVERY);
          const gate = workflowEntryPreDispatchCheck({
            workflowType: registered.state.type,
            workflowId: workflow,
            branch: registered.state.branch ?? {},
            expectedMainBranch: recordedMain.branch,
            deliveryWorktreePath,
            deliveryHeadRef,
            mainWorktree: readMainWorktree(context.cwd),
            lifecycleBranches: activeGraphLifecycleBranches(graph),
            integrationLease: registered.integrationLease ?? undefined,
          });
          return gate.ok ? ok(id, gate) : refusal(id, gate.violations[0]?.code ?? "worktree.entry.invalid", gate.violations[0]?.message ?? "workflow-entry checks failed", { ...gate, workflowId: workflow }, `Correct every engine-enforced workflow-entry violation listed in details, then rerun mstar ${verbUsage} --workflow <id> --entry. This does not replace the full pre-dispatch checklist.`);
        }
        const planView = plan === undefined
          ? registered.plans.length === 1 ? registered.plans[0] : undefined
          : registered.plans.find((candidate) => candidate.plan.id === plan);
        if (!planView) return refusal(id, "worktree.l1.plan-not-found", `plan "${plan}" not found in active execution authority graph workflow "${workflow}"`, { workflowId: workflow, planId: plan, authorityGraph: harness }, `Correct the plan id, keeping your original mode and any --main-branch override, then rerun with mstar ${verbUsage}.`);
        const selectedPlanId = planView.plan.id;
        if (typeof selectedPlanId !== "string") return refusal(id, "worktree.l1.plan-not-found", `the selected plan row in workflow "${workflow}" has no string id`, { workflowId: workflow, authorityGraph: harness }, `Correct the plan row's id, keeping your original mode and any --main-branch override, then rerun with mstar ${verbUsage}.`);
        const recordedMain = input.mainBranch === undefined
          ? resolveRecordedMainBranch([{ planId: selectedPlanId, file: typeof planView.plan.file === "string" ? planView.plan.file : "" }])
          : undefined;
        if (recordedMain !== undefined && !recordedMain.ok) return refusal(id, recordedMain.code, recordedMain.message, { workflowId: workflow, ...recordedMain.details }, RECORDED_MAIN_BRANCH_RECOVERY);
        const main = await awaitSpawn(context, ["git", "worktree", "list", "--porcelain"]);
        if (!main.ok) return refusal(id, "worktree.probe.unavailable", main.stderr || "main worktree probe failed", undefined, `Rerun your original scoped call (same mode, plan and any --main-branch override) after the main worktree and branch probes succeed, with mstar ${verbUsage}.`);
        const primary = main.stdout.split(/\r?\n/).find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
        if (!primary) return refusal(id, "worktree.probe.unavailable", "main worktree probe returned no worktree", undefined, `Rerun your original scoped call (same mode, plan and any --main-branch override) after the main worktree and branch probes succeed, with mstar ${verbUsage}.`);
        const mainBranch = await awaitSpawn(context, ["git", "branch", "--show-current"], primary);
        if (!mainBranch.ok) return refusal(id, "worktree.probe.unavailable", mainBranch.stderr || "branch probe failed", undefined, `Rerun your original scoped call (same mode, plan and any --main-branch override) after the main worktree and branch probes succeed, with mstar ${verbUsage}.`);
        const lifecycleBranches = activeGraphLifecycleBranches(graph);
        const metadata = isPlainRecord(planView.plan.metadata) ? planView.plan.metadata : {};
        const gate = l1PreDispatchCheck({
          workflowType: registered.state.type,
          deliveryWorktreePath: deliveryWorktreePath ?? "",
          deliveryHeadRef,
          mainWorktree: { root: primary, branch: mainBranch.stdout.trim() },
          expectedMainBranch: input.mainBranch ?? (recordedMain !== undefined && recordedMain.ok ? recordedMain.branch : ""),
          lifecycleBranches,
          rowWorktreePath: typeof metadata.worktree_path === "string" ? metadata.worktree_path : "",
          rowWorkingBranch: typeof metadata.working_branch === "string" ? metadata.working_branch : "",
          planId: selectedPlanId,
        });
        const lease = registered.integrationLease === null ? { claimed: false as const } : { claimed: true as const, lease: registered.integrationLease };
        if (lease.claimed) {
          const leaseGate = validateIntegrationMergeLease(lease.lease);
          gate.violations.push(...leaseGate.violations);
          gate.ok = gate.violations.length === 0;
        }
        const gateResult = { ...gateData(gate), lease };
        return gate.ok ? ok(id, gateResult) : refusal(id, gate.violations[0]?.code ?? "worktree.l1.invalid", gate.violations[0]?.message ?? "L1 worktree verification failed", gateResult, `Correct each violation listed in the details as its fix directs, then rerun your original scoped call (same mode, plan and any --main-branch override) with mstar ${verbUsage}.`);
      }
      case "worktree.qc-alignment": {
        const files = input.files ?? [];
        if (!files.length) {
          return refusalEnvelope({
            command: id,
            status: "usage",
            code: "command.invalid-input",
            exitCode: 2,
            message: "Invalid input.",
            diagnostics: [{
              path: "files",
              code: "required",
              message: "at least one assignment file is required",
            }],
          });
        }
        // Each assignment is a FILE the caller named: `launchDirectoryPaths`
        // already refused every relative one on an unnamed workspace. The
        // alignment fields are front matter keys — plan_id, review_range and
        // diff_basis — never body labels, and the file resolves through the
        // shared source resolver (a pointer-form assignment aligns on the
        // document it names).
        // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
        const rows: { file: string; assignment: QcAlignmentAssignment }[] = [];
        // A refusal is per FILE and every file's refusal is reported: the verb
        // checks a QC dual pack, so keeping only the first malformed document
        // would hide the rest of the same round's defects. The source label is
        // the RESOLVED path — an `Assignment file:` pointer's target, which is
        // the document that actually failed to parse.
        // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
        const failures: FrontMatterFailure[] = [];
        for (const named of files) {
          const file = absolute(context.cwd, named);
          if (!existsSync(file)) throw new ValidationInputError(`assignment file not found: ${file}`);
          const source = resolveAssignmentFile(file, context);
          if (!source.ok) {
            return rejected(
              id,
              { ok: false, violations: [{ ok: false, severity: source.severity, code: source.code, message: source.message, fix: source.fix }] },
              source.code,
            );
          }
          const resolved = source.path ?? file;
          const scalars = frontMatterScalars(source.text, resolved);
          if (!scalars.ok) {
            failures.push(scalars);
            continue;
          }
          rows.push({
            file: resolved,
            assignment: { planId: scalars.planId, reviewRange: scalars.reviewRange, diffBasis: scalars.diffBasis },
          });
        }
        const assignments = rows.map(({ assignment }) => assignment);
        // A malformed block blocks validation itself, so naming three absent
        // fields would send the caller after the wrong defect.
        // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
        if (failures.length) {
          const [first] = failures;
          return refusal(
            id,
            first!.code,
            failures.length === 1
              ? first!.message
              : `${failures.length} assignment files declare unreadable front matter \u2014 ${first!.message}`,
            { failures: failures.map(({ code, message }) => ({ code, message })), assignments },
            "Fix the front matter of the named assignment file (a `---`-fenced block with plan_id / review_range / diff_basis), then rerun mstar worktree qc-alignment <assignment-file> <assignment-file> with one path per seat so the pack is compared as a whole.",
          );
        }
        const fields: { key: keyof QcAlignmentAssignment; label: string }[] = [
          { key: "planId", label: "plan_id" }, { key: "reviewRange", label: "review_range" }, { key: "diffBasis", label: "diff_basis" },
        ];
        for (const { file, assignment } of rows) {
          const missing = fields.filter(({ key }) => assignment[key] === "");
          if (missing.length) return refusal(id, "qc.alignment.field.missing", `${file}: missing "${missing[0]!.label}" front matter field`, { fields: missing.map(({ label }) => label), file, assignments }, "Add the missing keys to the Assignment front matter (a `---`-fenced block declaring plan_id / review_range / diff_basis), then rerun mstar worktree qc-alignment <assignment-file> <assignment-file> with one path per seat.");
        }
        const gate = assertQcAlignment(assignments);
        return gate.ok ? ok(id, { assignments, ...gateData(gate) }) : rejected(id, gate, "qc.alignment.mismatch");
      }
      case "review.seats": {
        const named = required(input.assignmentFile, 'usage: review seats <assignment-file> [--mode sdd|inline|targeted] [--reviewers <list>] [--risks <list>] [--handoffs <list>] [--dual "<owner>: <reason>"] [--pr-bot]');
        // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — The seat count is read FROM the caller's assignment, whose path the
        // shared rule already required to be absolute on an unnamed workspace.
        const file = absolute(context.cwd, named);
        if (!existsSync(file)) throw new ValidationInputError(`assignment file not found: ${file}`);
        // why: the seat count is read from the caller's assignment through the
        // ONE source resolver — `roles dispatch` and this verb must answer
        // the same for one assignment file, including its pointer form.
        // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
        const source = resolveAssignmentFile(file, context);
        if (!source.ok) {
          return rejected(
            id,
            { ok: false, violations: [{ ok: false, severity: source.severity, code: source.code, message: source.message, fix: source.fix }] },
            source.code,
          );
        }
        const fields = parseAssignmentFields(source.text);
        const mode = input.mode ?? fields.executionMode ?? "";
        const reviewers = input.reviewers ?? [];
        const prBotPresent = input.prBot === true;
        const result = executionModeToN(mode, {
          seats: reviewers,
          risks: declaredSelectionNames(input.risks ?? fields.reviewRisks),
          handoffs: declaredSelectionNames(input.handoffs ?? fields.reviewHandoffs),
          policyOverride: parsePolicyOverride(input.dual),
          prBotPresent,
        });
        const { selection } = result;
        if (!result.ok || selection === undefined) return rejected(id, result, "review.seats.invalid");
        // see packages/engine/src/domains/workflow/review-selection.ts `ReviewSelection.policyOverride` — the dual wave is the one selection whose composition is fixed by name; every other wave is checked against the selected seats below.
        if (selection.policyOverride !== undefined) {
          const dual = assertDualIdentity(reviewers.length === 0 ? selection.seats : reviewers);
          if (!dual.ok) return rejected(id, dual, "review.seats.dual-identity");
        }
        // see packages/engine/src/domains/workflow/review-selection.ts `ReviewSelection.seats` — a supplied wave must be the selection's own seats, in the dispatch namespace so the refusal names the operator action.
        if (reviewers.length > 0 && !isSelectedSeatSet(reviewers, selection.seats)) {
          return rejected(
            id,
            {
              ok: false,
              violations: [{
                ok: false,
                severity: "high",
                code: "dispatch.seat-selection.mismatch",
                message: `reviewer list "${reviewers.join(", ")}" is not the seats this round selects (${selection.seats.join(", ")})`,
                fix: "dispatch exactly the selected seats, or declare the risk or policy override that adds the missing seat",
              }],
            },
            "dispatch.seat-selection.mismatch",
            { reviewers, seats: selection.seats },
          );
        }
        return ok(id, {
          n: result.n,
          mode,
          reviewers,
          seats: selection.seats,
          lenses: selection.lenses,
          taskReview: selection.taskReview,
          taskReviewReasons: selection.taskReviewReasons,
          prBotPresent,
          ...(selection.policyOverride === undefined ? {} : { policyOverride: selection.policyOverride }),
        });
      }
      case "lint": {
        // see packages/commands/test/validation-lint-git.test.ts "lint --annotations" — this only ADDS stderr workflow
        // commands; the envelope, exit code and count lines stay byte-identical.
        const annotations = input.annotations === true ? (line: string) => context.effects.writeStderr?.(line) : undefined;
        const forced = input.type?.trim().toLowerCase();
        const known = ["plan", "skill", "strategy", "report", "code", "finding", "provenance", "specs", "adr", "acceptance", "iteration", "knowledge", "markdown", "compound", "design-md", "test-hygiene", "locked-paths", "arch-boundary"];
        if (forced !== undefined && !known.includes(forced)) throw new SddScriptError(`usage: lint --type must be one of ${known.join(" | ")}, got ${JSON.stringify(input.type)}`, 2);
        // why: an explicitly empty --plan would otherwise fall back to the
        // structural-only check, so the run would answer for no comparison the
        // caller asked for.
        // see skills/mstar-sdd/references/file-handoffs.md § Visual evidence
        if (input.plan !== undefined && input.plan.trim() === "") throw new SddScriptError("usage: lint --plan <plan-file> --type report - --plan was supplied with no path; pass a non-empty plan path with --type report, or omit --plan for the structural check alone", 2);
        const planArg = input.plan;
        // why: only a report carries scenario records, and only the plan declares
        // the revisions they are compared with - under another type the file would
        // be read for nothing and the run would answer for no comparison at all.
        // see skills/mstar-sdd/references/file-handoffs.md § Visual evidence
        if (planArg !== undefined && forced !== "report") throw new SddScriptError(`usage: lint --plan <plan-file> pairs with --type report, got ${forced === undefined ? "no --type" : `--type ${forced}`}; pass --type report with the task report target, or drop --plan`, 2);
        const profile = (input.profile ?? "generic").trim().toLowerCase();
        if (profile !== "generic" && profile !== "mstar") throw new SddScriptError(`usage: lint --profile must be generic | mstar, got ${JSON.stringify(input.profile)}`, 2);
        // why: an explicit mstar-only type under the default profile would run
        // no rule and answer a convincing empty verdict, so it is a usage
        // refusal naming the profile that has rules for it.
        // see skills/mstar-use-cli/references/checks-and-lints.md § `mstar lint` rule profiles
        if (profile === "generic" && forced !== undefined && (MSTAR_ONLY_TYPES as readonly string[]).includes(forced)) {
          throw new SddScriptError(`usage: lint --type ${forced} runs mstar rules only - pass --profile mstar (generic has no rule for ${MSTAR_ONLY_TYPES_LIST})`, 2);
        }
        const named = input.target === undefined || input.target.trim() === "" ? undefined : input.target;
        const isRepoLevelType = forced === "test-hygiene" || forced === "locked-paths" || forced === "arch-boundary";
        const corpus = named === undefined && forced !== undefined && forced in corpusDirs ? forced as CorpusType : undefined;
        const resolved = corpus === undefined ? undefined : resolveCorpusDir(context, corpus);
        if (resolved !== undefined && !resolved.ok) return resolved.envelope;
        let abs = resolved !== undefined ? resolved.dir : named !== undefined ? absolute(context.cwd, named) : undefined;
        if (abs === undefined && isRepoLevelType) {
          const checkout = probeCheckoutRoot(context.cwd);
          if (checkout === null) {
            throw new SddScriptError(`usage: lint --type ${forced} without a target needs a git checkout - ${context.cwd} is not inside one; pass a target path inside a git checkout`, 2);
          }
          abs = canonicalPath(checkout);
        }
        if (abs === undefined) {
          throw new SddScriptError(forced === undefined
            ? "usage: lint <target> (file or dir) - or omit the target only with --type adr | specs | knowledge | test-hygiene | locked-paths | arch-boundary"
            : `usage: lint --type ${forced} needs a target - only adr | specs | knowledge | test-hygiene | locked-paths | arch-boundary resolve their directory without one`, 2);
        }
        if (!existsSync(abs)) throw new ValidationInputError(`lint target not found: ${abs}`);
        const isDir = statSync(abs).isDirectory();
        const probePath = isDir ? abs : path.dirname(abs);
        if (forced === "locked-paths") {
          if (input.diffBase === undefined || input.diffBase.trim() === "") {
            throw new SddScriptError("usage: lint --type locked-paths requires --diff-base <ref> - pass a git ref to compare changed paths against .mstar/locked-paths.json", 2);
          }
          const targetGitRoot = named !== undefined ? probeCheckoutRoot(probePath) : (probeCheckoutRoot(probePath) ?? probeCheckoutRoot(context.cwd));
          if (targetGitRoot === null) {
            throw new SddScriptError(`usage: lint --type locked-paths needs a git checkout - ${abs} is not inside one`, 2);
          }
          const changed = await diffChangeMetadata(context, input.diffBase, targetGitRoot);
          let result = checkLockedPathsDiff(changed.root, changed.allPaths);
          const manifestDeleted = changed.deleted.has(LOCKED_PATHS_FILE);
          const manifestModified = changed.allPaths.includes(LOCKED_PATHS_FILE);
          if (manifestDeleted || !result.present || manifestModified) {
            const baseManifest = await context.effects.spawn({
              argv: ["git", "show", `${changed.baseSha}:${LOCKED_PATHS_FILE}`],
              cwd: changed.root,
              env: {},
              signal: context.signal,
            });
            if (baseManifest.exitCode === 0) {
              if (manifestDeleted || !result.present) {
                const baseResult = checkLockedPathsDiffManifest(baseManifest.stdout, changed.allPaths, LOCKED_PATHS_FILE);
                if (manifestDeleted) {
                  const combinedViolations = [...baseResult.violations];
                  if (
                    !combinedViolations.some((v) => v.code === "lint.locked-paths.invalid-schema") &&
                    !combinedViolations.some((v) => v.path === LOCKED_PATHS_FILE)
                  ) {
                    combinedViolations.unshift({
                      ok: false,
                      severity: "high",
                      code: "lint.locked-paths.modified",
                      file: LOCKED_PATHS_FILE,
                      path: LOCKED_PATHS_FILE,
                      message: `Locked-paths manifest "${LOCKED_PATHS_FILE}" was deleted relative to base ${changed.baseSha}.`,
                      fix: `Restore ${LOCKED_PATHS_FILE} or record an explicit unlock with mstar verify unlock-tests --paths ${LOCKED_PATHS_FILE} --reason "<why>"`,
                    });
                  }
                  result = {
                    ok: false,
                    present: true,
                    violations: combinedViolations,
                    markers: baseResult.markers,
                    unlocked: baseResult.unlocked,
                  };
                } else {
                  result = baseResult;
                }
              } else if (!result.violations.some((v) => v.code === "lint.locked-paths.invalid-schema")) {
                result = checkLockedPathsDiffWithBase(changed.root, baseManifest.stdout, changed.allPaths, LOCKED_PATHS_FILE);
              }
            }
          }
          const manifestFile = path.join(changed.root, LOCKED_PATHS_FILE);
          if (result.ok) {
            const results = [{ file: manifestFile, violations: [] as Violation[], markers: result.markers }];
            return annotate(ok(id, { results, unlocked: result.unlocked, present: result.present }), annotations, changed.root);
          }
          const firstCode = result.violations[0]?.code ?? "lint.locked-paths.modified";
          if (firstCode === "lint.locked-paths.invalid-schema") {
            const results = [{ file: manifestFile, violations: result.violations as Violation[], markers: [] as string[] }];
            return annotate(
              // reachability: manual — names mstar verify lock-tests, which is registered on the sibling verification runtime track rather than this branch
              refusal(
                id,
                firstCode,
                result.violations[0]?.message ?? "invalid .mstar/locked-paths.json manifest",
                { results, unlocked: result.unlocked, present: result.present },
                "Repair .mstar/locked-paths.json to match the required schema or regenerate it with mstar verify lock-tests, and check mstar lint --help for gate options.",
              ),
              annotations,
              changed.root,
            );
          }
          const byFile = new Map<string, { violations: Violation[]; markers: string[] }>();
          for (const violation of result.violations) {
            const rowFile = path.join(changed.root, violation.path ?? LOCKED_PATHS_FILE);
            const bucket = byFile.get(rowFile) ?? { violations: [], markers: [] };
            bucket.violations.push(violation);
            byFile.set(rowFile, bucket);
          }
          if (result.markers.length > 0) {
            const bucket = byFile.get(manifestFile) ?? { violations: [], markers: [] };
            bucket.markers.push(...result.markers);
            byFile.set(manifestFile, bucket);
          }
          const results = [...byFile].map(([file, entry]) => ({ file, violations: entry.violations, markers: entry.markers }));
          return annotate(
            // reachability: manual — names mstar verify unlock-tests, which is registered on the sibling verification runtime track rather than this branch
            refusal(
              id,
              firstCode,
              result.violations[0]?.message ?? "locked path modified without an unlock record",
              { results, unlocked: result.unlocked, present: result.present },
              'Restore the locked path, or record an explicit unlock with mstar verify unlock-tests --paths <path> --reason "<why>" before rerunning mstar lint --type locked-paths --diff-base <ref>.',
            ),
            annotations,
            changed.root,
          );
        }
        if (forced === "test-hygiene") {
          if (input.diffBase === undefined || input.diffBase.trim() === "") {
            throw new SddScriptError("usage: lint --type test-hygiene requires --diff-base <ref> - pass a git ref to scope the incremental test-hygiene ratchet", 2);
          }
          const targetGitRoot = named !== undefined ? probeCheckoutRoot(probePath) : (probeCheckoutRoot(probePath) ?? probeCheckoutRoot(context.cwd));
          if (targetGitRoot === null) {
            throw new SddScriptError(`usage: lint --type test-hygiene needs a git checkout - ${abs} is not inside one`, 2);
          }
          const changed = await diffChangeMetadata(context, input.diffBase, targetGitRoot);
          const cfg = loadRepoMstarc(changed.root);
          if (!cfg.ok) return cfg.envelope;
          const testingCfg = cfg.loaded?.config.testing;
          const ratchet = testingCfg?.ratchet ?? "warn";
          const invariantPaths = testingCfg?.invariantPaths ?? [];
          const twinFileMode = testingCfg?.twinFile;
          const bloatedFileGrowthMode = testingCfg?.bloatedFileGrowth;
          const maxTestFileLines = testingCfg?.maxTestFileLines;
          const accretionRatioMode = testingCfg?.accretionRatio;
          const maxTestToProdRatio = testingCfg?.maxTestToProdRatio;
          if (ratchet === "off") {
            return annotate(ok(id, { results: [{ file: abs, violations: [] as Violation[], markers: [] as string[] }], ratchet: "off", findings: [] }), annotations, changed.root);
          }
          const effectiveTwinFileMode = twinFileMode ?? ratchet;
          let existingTestPaths: string[] = [];
          if (effectiveTwinFileMode !== "off") {
            const lsFiles = await context.effects.spawn({
              argv: ["git", "ls-files", "-z"],
              cwd: changed.root,
              env: {},
              signal: context.signal,
            });
            if (lsFiles.exitCode !== 0) {
              return refusal(
                id,
                "lint.test-hygiene.ls-files-failed",
                `lint --type test-hygiene failed to list tracked files via git ls-files -z: ${lsFiles.stderr.trim() || `exit ${lsFiles.exitCode}`}`,
                { root: changed.root, exitCode: lsFiles.exitCode },
                "Verify the git checkout is healthy (git status / git ls-files) or set [testing] twin_file=off in .mstarc, then check mstar lint --help and rerun mstar lint --type test-hygiene --diff-base <ref>.",
              );
            }
            existingTestPaths = lsFiles.stdout.split("\0").filter((entry) => entry !== "" && isTestFilePath(entry));
          }
          const diffTotals = { testAdded: 0, testDeleted: 0, prodAdded: 0 };
          for (const [relPath, counts] of changed.lineCounts) {
            const ext = path.extname(relPath).toLowerCase();
            if (codeExtensions[ext] !== true) continue;
            if (!containsPath(abs, path.join(changed.root, relPath))) continue;
            if (isTestSourcePath(relPath)) {
              diffTotals.testAdded += counts.added;
              diffTotals.testDeleted += counts.deleted;
            } else {
              diffTotals.prodAdded += counts.added;
            }
          }
          const files: TestHygieneFileInput[] = [];
          for (const [relPath, touchedRanges] of changed.ranges) {
            if (changed.deleted.has(relPath)) continue;
            const ext = path.extname(relPath).toLowerCase();
            if (codeExtensions[ext] !== true) continue;
            const fullPath = path.join(changed.root, relPath);
            if (!containsPath(abs, fullPath)) continue;
            if (!existsSync(fullPath)) continue;
            try {
              if (!statSync(fullPath).isFile()) continue;
            } catch {
              continue;
            }
            const counts = changed.lineCounts.get(relPath);
            files.push({
              path: relPath,
              text: readFileSync(fullPath, "utf8"),
              added: changed.added.has(relPath),
              touchedRanges,
              addedLines: counts?.added ?? 0,
              deletedLines: counts?.deleted ?? 0,
            });
          }
          const result = analyzeTestHygiene({
            ratchet,
            invariantPaths,
            files,
            allDiffPaths: changed.allPaths.filter((p) => !changed.deleted.has(p)),
            twinFileMode,
            bloatedFileGrowthMode,
            maxTestFileLines,
            accretionRatioMode,
            maxTestToProdRatio,
            existingTestPaths,
            deletedPaths: [...changed.deleted],
            diffTotals,
          });
          const byFile = new Map<string, { violations: Violation[]; markers: string[] }>();
          for (const finding of result.findings) {
            const rowFile = path.join(changed.root, finding.file);
            const bucket = byFile.get(rowFile) ?? { violations: [], markers: [] };
            const loc = finding.line !== undefined ? `:${finding.line}` : "";
            bucket.markers.push(`test-hygiene [${finding.kind}] ${finding.file}${loc}: ${finding.message}`);
            if (finding.enforcement === "error") {
              bucket.violations.push({
                ok: false,
                severity: "medium",
                code: finding.code,
                ...(finding.line === undefined ? {} : { line: finding.line }),
                message: finding.message,
                fix: finding.fix,
              });
            }
            byFile.set(rowFile, bucket);
          }
          const results = byFile.size === 0
            ? [{ file: abs, violations: [] as Violation[], markers: [] as string[] }]
            : [...byFile].map(([file, entry]) => ({ file, violations: entry.violations, markers: entry.markers }));
          const warnCount = result.findings.filter((f) => f.enforcement === "warn").length;
          if (warnCount > 0) {
            context.effects.writeStderr?.(`test-hygiene warnings: ${warnCount}`);
          }
          return result.ok
            ? annotate(ok(id, { results, ratchet, findings: result.findings }), annotations, changed.root)
            : annotate(
                refusal(
                  id,
                  result.violations[0]?.code ?? "lint.test-hygiene.violation",
                  "test-hygiene ratchet violations found",
                  { results, ratchet, findings: result.findings },
                  "Replace internal mocks or test-only exports with real contract-integration tests (via /codebase-test-rebalance), or adjust [testing] keys (ratchet, invariant_paths, twin_file, bloated_file_growth, max_test_file_lines, accretion_ratio, max_test_to_prod_ratio) in .mstarc; check mstar lint --help and rerun mstar lint --type test-hygiene --diff-base <ref>.",
                ),
                annotations,
                changed.root,
              );
        }
        if (forced === "arch-boundary") {
          const targetGitRoot = named !== undefined ? probeCheckoutRoot(probePath) : (probeCheckoutRoot(probePath) ?? probeCheckoutRoot(context.cwd));
          if (input.diffBase !== undefined && targetGitRoot === null) {
            throw new SddScriptError(`usage: lint --type arch-boundary --diff-base requires a git checkout - ${abs} is not inside one`, 2);
          }
          const changed = input.diffBase === undefined
            ? undefined
            : await diffChangeMetadata(context, input.diffBase, targetGitRoot!);
          const root = changed?.root ?? targetGitRoot ?? (isDir ? canonicalPath(abs) : canonicalPath(path.dirname(abs)));
          const cfg = loadRepoMstarc(root);
          if (!cfg.ok) return cfg.envelope;
          const rules = cfg.loaded?.config.architecture?.denyImport ?? [];
          if (rules.length === 0) {
            return annotate(ok(id, { results: [{ file: abs, violations: [] as Violation[], markers: [] as string[] }], checkedFiles: 0, rules: 0 }), annotations, root);
          }
          const touchedSet = changed === undefined ? undefined : new Set([...changed.ranges.keys()].map((p) => normalizeRepoPath(p)));
          const selectedFiles = collectArchFiles(abs, isDir, root, touchedSet);
          const result = checkArchBoundaries(selectedFiles, rules);
          const byFile = new Map<string, Violation[]>();
          for (const violation of result.violations) {
            const rowFile = path.join(root, violation.file);
            const bucket = byFile.get(rowFile) ?? [];
            bucket.push({
              ok: false,
              severity: violation.severity,
              code: violation.code,
              line: violation.line,
              message: violation.message,
              fix: violation.fix,
            });
            byFile.set(rowFile, bucket);
          }
          const results = byFile.size === 0
            ? [{ file: abs, violations: [] as Violation[], markers: [] as string[] }]
            : [...byFile].map(([file, violations]) => ({ file, violations, markers: [] as string[] }));
          return result.ok
            ? annotate(ok(id, { results, checkedFiles: result.checkedFiles, rules: rules.length }), annotations, root)
            : annotate(
                refusal(
                  id,
                  result.violations[0]?.code ?? "lint.arch-boundary.forbidden-import",
                  "architecture import-boundary violations found",
                  { results, checkedFiles: result.checkedFiles, rules: rules.length },
                  "Move the shared contract to an allowed layer or update [architecture] deny_import in .mstarc, then check mstar lint --help and rerun mstar lint --type arch-boundary.",
                ),
                annotations,
                root,
              );
        }
        if (forced === "skill") {
          const skillFile = isDir ? path.join(abs, "SKILL.md") : abs;
          if (!existsSync(skillFile)) throw new ValidationInputError(`SKILL.md not found: ${skillFile}`);
          const text = readFileSync(skillFile, "utf8");
          const violations: Violation[] = [...lintFrontmatter(text).violations];
          const skillProfile = classifySkillLint(path.basename(isDir ? abs : path.dirname(skillFile)));
          if (skillProfile.mode !== null) violations.push(...lintFiveQuestion(stripFrontmatter(text), skillProfile.mode).violations);
          violations.push(...findEphemeralCitations(text).map((citation) => ({ ok: false, severity: "medium" as const, code: `skill.ephemeral.${citation.kind}`, message: `ephemeral ${citation.kind} citation at line ${citation.line}: "${citation.match}" \u2014 task artifacts and SDD deeplinks survive nothing; durable skill text cites in-repo artifacts only (knowledge conventions \u00A73)`, fix: `rewrite "${citation.match}" as a placeholder form (e.g. task-N-report, <plan-id>, {SDD_DIR}/task-N-report.md) or cite a stable in-repo artifact instead` })));
          const results = [{ file: skillFile, violations, markers: [] }];
          return violations.length > 0
            ? annotate(refusal(id, violations[0]!.code, "lint violations found", { results, exempt: skillProfile.mode === null }, "Resolve each reported lint violation, then rerun mstar lint <target> --type skill."), annotations, context.cwd)
            : annotate(ok(id, { results, exempt: skillProfile.mode === null }), annotations, context.cwd);
        }
        if (forced === "compound") {
          if (isDir) throw new SddScriptError("usage: lint --type compound <doc-file> - the compound type validates one knowledge document", 2);
          const violations: Violation[] = knowledgeFrontmatterViolations(readFileSync(abs, "utf8"), path.relative(context.cwd, abs).split(path.sep).join("/") || path.basename(abs));
          const results = [{ file: abs, violations, markers: [] }];
          return violations.length > 0
            ? annotate(refusal(id, violations[0]!.code, "lint violations found", { results }, "Resolve each reported lint violation, then rerun mstar lint <target> --type compound."), annotations, context.cwd)
            : annotate(ok(id, { results }), annotations, context.cwd);
        }
        if (forced === "design-md") {
          const dir = isDir ? abs : path.dirname(abs);
          const lightPath = path.join(dir, "DESIGN.md");
          if (!existsSync(lightPath)) throw new ValidationInputError(`design file not found: ${lightPath}`);
          const light = readFileSync(lightPath, "utf8");
          const violations: Violation[] = [...validateDesignTokenFrontmatter(light).violations];
          const darkPath = path.join(dir, "DESIGN.dark.md");
          if (existsSync(darkPath)) violations.push(...assertLightDarkParity(light, readFileSync(darkPath, "utf8")).violations);
          const completeness = completenessLevel(light);
          const results = [{ file: lightPath, violations, markers: [] }];
          return violations.length > 0
            ? annotate(refusal(id, violations[0]!.code, "lint violations found", { results, completeness }, "Resolve each reported lint violation, then rerun mstar lint <target> --type design-md."), annotations, context.cwd)
            : annotate(ok(id, { results, completeness }), annotations, context.cwd);
        }
        // see packages/engine/src/domains/lint/compound.ts validateSchemaYaml — one document
        // per `lint --type compound`; the corpus type walks the resolved tree.
        if (forced === "knowledge" && !isDir) {
          throw new SddScriptError(`usage: lint --type knowledge <dir> - the knowledge type walks a directory; lint --type compound <doc> checks one document`, 2);
        }
        if (forced === "acceptance" && isDir) {
          // One report, one check: an acceptance sweep has no selector (no
          // extension or tree check applies), so a directory would either
          // report success over nothing or check unrelated auto-detected
          // files against the acceptance schema. Name the file instead.
          // see docs/knowledge/conventions/brief-acceptance-declarations.md
          throw new SddScriptError(`usage: lint <report.md> --type acceptance \u2014 the acceptance type validates one PM acceptance report and does not walk a directory; name the report file`, 2);
        }
        const planAbs = planArg === undefined ? undefined : absolute(context.cwd, planArg);
        if (planAbs !== undefined && (!existsSync(planAbs) || statSync(planAbs).isDirectory())) throw new ValidationInputError(`lint --plan target is not a plan file: ${planAbs}`);
        let baselines: PlanEvidenceBaselines | undefined;
        if (planAbs !== undefined) {
          const declared = planEvidenceBaselines(readFileSync(planAbs, "utf8"));
          // why: a named plan that declares no contract revision compares nothing,
          // so the run would report a freshness check it never performed. An
          // unreadable frontmatter is a different cause - the operator repairs
          // that file rather than naming another plan - so each path names its
          // own repair.
          // see skills/mstar-sdd/references/file-handoffs.md § Visual evidence
          if (declared === null) {
            throw new SddScriptError(`usage: lint --plan ${planArg} - the plan frontmatter is unreadable, so no contract baseline exists to compare; run plan lint on that file (mstar lint <plan-file> --type plan --profile mstar reports what its frontmatter refuses), fix it, then rerun`, 2);
          }
          if (declared.contractRevision.trim() === "") {
            throw new SddScriptError(`usage: lint --plan ${planArg} - the plan declares no readable goal_contract_revision in its front matter, so no contract baseline exists to compare; name a plan file that declares it (mstar lint <plan-file> --type plan --profile mstar reports what it refuses)`, 2);
          }
          baselines = declared;
        }
        // why: the rerun must reproduce the SAME check - a dropped --profile
        // would refuse an mstar-only type or silently judge by the generic
        // column instead. The plan arm keeps --plan too, or the rerun would pass
        // the stale record this refusal just found. `${profile}` is not a
        // prover-declared interpolation, so each arm spells its own profile.
        // see skills/mstar-use-cli/references/checks-and-lints.md § `mstar lint` rule profiles
        const rerun = forced === "acceptance"
          ? "Resolve each reported lint violation, then rerun mstar lint <target> --type acceptance --profile mstar."
          // why: a recovery that dropped --plan would rerun the structure check
          // and pass the stale record this refusal just found.
          // see skills/mstar-sdd/references/file-handoffs.md § Visual evidence
          : planArg !== undefined
            ? profile === "mstar"
              ? "Resolve each reported lint violation, then rerun mstar lint <target> --type report --plan <plan-file> --profile mstar, naming the same plan."
              : "Resolve each reported lint violation, then rerun mstar lint <target> --type report --plan <plan-file>, naming the same plan."
            : profile === "mstar"
              ? "Resolve each reported lint violation, then rerun mstar lint <target> --profile mstar, repeating the same --type value if you supplied one."
              : "Resolve each reported lint violation, then rerun mstar lint <target>, repeating the same --type value if you supplied one.";
        // see skills/mstar-coding-behavior/references/comments.md § Ratchet — one
        // diff map serves the line-level code arm and the file-level document arms.
        const changed = input.diffBase === undefined ? undefined : await changedLineRanges(context, input.diffBase);
        const ratchet = changed === undefined ? undefined : fileRatchet(changed);
        // see packages/commands/src/families/validation.ts `annotate` - the
        // annotation boundary needs the checkout root; the envelope keeps its
        // absolute paths, and probing only under --annotations keeps a plain run
        // spawn-free.
        const annotationRoot = annotations === undefined
          ? context.cwd
          : probeCheckoutRoot(context.cwd) ?? (await gitTop(context)) ?? context.cwd;
        // see packages/engine/src/domains/lint/version-pin.ts — the governed
        // surfaces share ONE explicit legacy set, read once from the checkout that
        // owns it; a repository without the artifact has an empty set, so a new pin
        // always fails. A malformed artifact throws, so a broken baseline can never
        // silently disable the gate it documents. `annotationRoot` is the invocation
        // cwd unless `--annotations` is passed, which is a subdirectory for a named
        // file, so the owner is found by walking up to `scripts/version-pin-baseline.json`.
        // why: a filesystem walk, not a Git probe — a non-code lint owes ZERO spawns
        // and a code lint owes exactly one (the comment-pointer root). Asking Git
        // here would break both counts.
        const baselineRoot = findBaselineRoot(annotationRoot);
        const adrRoot = resolveAdrDirForBaseline(baselineRoot);
        const versionPins = {
          baseline: readVersionPinBaseline(baselineRoot),
          checkoutRoot: baselineRoot,
          ...(adrRoot === undefined ? {} : { archivedPrefix: `${adrRoot}/archived` }),
        };
        if (forced === "specs" || forced === "adr") {
          // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — Document layers: a directory is the tree check, a file is one document.
          const rows = lintDocLayer(forced, abs, isDir, profile as LintProfile, annotationRoot, versionPins, ratchet);
          const results = (rows ?? []).map((row) => ({ ...row, markers: row.markers ?? [] }));
          return annotate(results.some((result) => result.violations.length) ? refusal(id, results.flatMap((r) => r.violations)[0]?.code ?? "lint.violations", "lint violations found", { results }, rerun) : ok(id, { results }), annotations, annotationRoot);
        }
        if (forced === "markdown") {
          // see packages/engine/src/domains/lint/markdown-links.ts — a link resolves against
          // the CHECKOUT's tracked set, so the scan needs the checkout root and
          // the named directory only selects which sources are reported.
          const root = probeCheckoutRoot(context.cwd);
          if (root === null) throw new SddScriptError(`usage: lint <dir> --type markdown needs a git checkout - ${context.cwd} is not inside one; markdown links resolve against the checkout's tracked files`, 2);
          if (!isDir) throw new SddScriptError(`usage: lint <dir> --type markdown - the markdown type walks a directory; name the directory that holds ${abs}`, 2);
          // see packages/engine/src/domains/lint/markdown-links.ts readTrackedMarkdown — the
          // target index is every tracked path, so the TARGET named here must
          // itself be tracked: a path outside the checkout has no tracked key,
          // and reporting it `ok` would answer for a directory this type cannot see.
          if (!containsPath(root, abs)) {
            throw new SddScriptError(`usage: lint <dir> --type markdown - ${abs} is outside the checkout at ${root}; name a directory the checkout tracks`, 2);
          }
          const canonicalScope = path.relative(canonicalPath(root), canonicalPath(abs));
          const read = readTrackedMarkdown(root);
          if (read.failures.length > 0) return refusal(id, "lint.markdown.untracked", `lint --type markdown - git ls-files failed at ${root}, so no tracked Markdown set exists to resolve links against`, { root }, "From inside a git checkout that tracks those files, run mstar lint <dir> --type markdown.");
          // see packages/commands/src/families/validation.ts canonicalScope —
          // the prefix selects TRACKED sources, so it is spelled from the canonical
          // scope: an in-checkout symlink has no tracked alias path to match.
          const tracked = canonicalScope.split(path.sep).join("/");
          const prefix = tracked === "" || tracked === "." ? "" : `${tracked}/`;
          // see packages/commands/src/families/validation.ts fileRatchet — the
          // ratchet is file-level for this type too, so an untouched source is
          // not judged even when it holds a dead link. The diff keys the path
          // GIT records, never the resolved realpath: a newly tracked symlink
          // is `+++ b/alias.md` while its realpath lives elsewhere.
          const touchedSource = (source: string): boolean =>
            changed === undefined || ratchet === undefined
              ? true
              : changed.ranges.has(path.relative(changed.root, path.join(root, source)).split(path.sep).join("/"));
          const kept = [...read.tracked]
            .filter((source) => /\.md$/i.test(source))
            .filter((source) => prefix === "" || source.startsWith(prefix))
            .filter(touchedSource)
            .sort();
          const codes: Record<MarkdownLinkDiagnostic["kind"], string> = {
            "missing-target": "lint.markdown.link-missing-target",
            "escapes-root": "lint.markdown.link-escapes-root",
            "invalid-encoding": "lint.markdown.link-invalid-encoding",
            unreadable: "lint.markdown.link-unreadable",
            "missing-anchor": "lint.markdown.anchor-missing",
            "unsupported-fragment": "lint.markdown.anchor-unsupported-fragment",
          };
          const rows = new Map<string, Violation[]>(kept.map((source) => [source, []]));
          // see packages/engine/src/domains/lint/version-pin.ts — an explicit
          // exemption is a NOTICE, not a violation: it rides the row's markers so
          // the run says why a document was not judged.
          const markers = new Map<string, string[]>(kept.map((source) => [source, []]));
          const links = checkMarkdownLinks(root, read.tracked);
          for (const diagnostic of links.diagnostics) {
            const row = rows.get(diagnostic.source);
            if (row === undefined) continue;
            row.push({
              ok: false,
              severity: "medium",
              code: codes[diagnostic.kind],
              line: diagnostic.line,
              message: `link "${diagnostic.rawTarget}" is ${diagnostic.kind} at line ${diagnostic.line}`,
              fix: "point the link at a tracked target that resolves inside the checkout, or correct the anchor to a heading it holds",
            });
          }
          const readSources = new Set(links.readSources);
          // see packages/engine/src/domains/lint/version-pin.ts — the link scan
          // already read each accepted source, so the pin scan reuses that text:
          // no file is opened twice and no directory is walked again. Released
          // changelogs are out of scope by plan, and they are skipped explicitly
          // rather than silently.
          for (const source of kept) {
            const text = links.sourceText.get(source);
            if (text === undefined) continue;
            if (/^(?:.*\/)?CHANGELOG(?:_CN)?\.md$/i.test(source) || source.startsWith(".changes/")) continue;
            const row = rows.get(source);
            if (row === undefined) continue;
            const findings = scanVersionPins(text, {
              path: source,
              ...(versionPins.archivedPrefix === undefined ? {} : { archivedPrefix: versionPins.archivedPrefix }),
              ...(versionPins.baseline.length === 0 ? {} : { baseline: versionPins.baseline }),
            });
            for (const finding of findings) {
              if (finding.exemption !== "none") {
                markers.get(source)!.push(`version-pin-exempt: ${finding.exemption} @${finding.line}: ${finding.claim}`);
                continue;
              }
              // see scripts/version-pin-baseline.json — a legacy claim is a counted
              // migration notice, never a silent pass and never a failure.
              if (finding.legacy) {
                markers.get(source)!.push(`version-pin-migration @${finding.line}: ${versionPinMigrationNotice(finding)}`);
                continue;
              }
              row.push({
                ok: false,
                severity: "medium",
                code: "lint.markdown.version-pin",
                line: finding.line,
                message: versionPinMessage(finding),
                fix: versionPinFix(finding),
              });
            }
            // see packages/engine/src/domains/lint/version-pin.ts `staleVersionPinRows` — the
            // same per-target rule the specs and ADR arms run: a row this source no
            // longer backs is dead, so a reintroduced claim cannot ride it. Only
            // sources this target reads are judged, so per-tree runs stay independent.
            for (const entry of staleVersionPinRows(source, findings, versionPins.baseline)) {
              row.push({
                ok: false,
                severity: "medium",
                code: VERSION_PIN_BASELINE_STALE_CODE,
                line: entry.line,
                message: versionPinStaleMessage(entry),
                fix: versionPinStaleFix(),
              });
            }
          }
          // see packages/engine/src/domains/lint/markdown-links.ts `readSources` — the wrap
          // pass judges exactly the sources the link scan proved readable, in
          // row order: a path that scan rejected (an escaping symlink, a deleted
          // file) is never opened a second time.
          if (input.wrap === true) {
            const readable = kept.filter((source) => readSources.has(source));
            for (const violation of checkParagraphAnchoring(root, readable).violations) {
              rows.get(violation.file)?.push({
                ok: false,
                severity: "low",
                code: "lint.markdown.paragraph-wrapped",
                line: violation.startLine,
                message: `paragraph spans lines ${violation.startLine}-${violation.endLine} - one paragraph is one logical block, so wrap it onto one physical line`,
                fix: "join the paragraph onto one line so an edit to it is not a whole-block diff",
              });
            }
          }
          const results = kept.map((source) => ({ file: path.join(root, source), violations: rows.get(source) ?? [], markers: markers.get(source) ?? [] }));
          return annotate(results.some((result) => result.violations.length) ? refusal(id, results.flatMap((r) => r.violations)[0]?.code ?? "lint.violations", "lint violations found", { results }, rerun) : ok(id, { results }), annotations, annotationRoot);
        }
        const accept = forced === undefined ? undefined : typeAccept[forced as LintType];
        // why: `iteration` names ONE document, so a file the caller names is
        // no more a compass than one a walk sees — `--type iteration` on a
        // note must check nothing, never run the compass rule over prose.
        // see skills/mstar-iteration/references/iteration-artifact-boundaries.md
        const selected = !isDir && forced === "iteration" && !isCompass(abs) ? [] : undefined;
        const walked = selected ?? (!isDir ? [abs] : accept === undefined ? collectTargets(abs) : collectTargets(abs, accept));
        // why: an inferred mstar-only type has no rule under the default
        // profile, so a WALKED directory reports no row for it instead of an
        // empty verdict a caller would read as a pass; a name the caller gave
        // keeps its row and `lintOne` returns it empty.
        // see skills/mstar-use-cli/references/checks-and-lints.md § `mstar lint` rule profiles
        const targets = forced !== undefined || profile === "mstar" || !isDir
          ? walked
          : walked.filter((file) => {
            const inferred = lintType(file);
            return inferred === null || !(MSTAR_ONLY_TYPES as readonly string[]).includes(inferred);
          });
        const needsCode = targets.some((file) => (forced ?? lintType(file)) === "code");
        const repoRoot = changed?.root ?? (needsCode ? await gitTop(context) : undefined) ?? context.cwd;
        const pointerCache = new Map<string, boolean>();
        const results = targets.map((file) => {
          const fileType = forced ?? lintType(file);
          // see skills/mstar-coding-behavior/references/comments.md § Ratchet —
          // document findings carry no line, so an untouched file reports nothing.
          // Only a WALK may omit it: a target the caller named keeps its row with
          // no violations, so "checked and clean" never reads as "not selected".
          // A null type is NOT a document: it falls through to `lintOne`, whose
          // unsupported-type refusal a ratchet run must keep (exit 2, not `ok`).
          if (isDir && ratchet !== undefined && fileType !== null && fileType !== "code" && !ratchet.file(file)) return undefined;
          const touched = changed === undefined || ratchet === undefined
            ? undefined
            : (changed.ranges.get(ratchet.key(file)) ?? []);
          return { file, ...lintOne(file, repoRoot, pointerCache, forced as LintType | undefined, input.prVariant === true, touched, profile as LintProfile, baselines) };
        }).filter((result): result is { file: string; violations: Violation[]; markers: string[] } => result !== undefined);
        // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — why: the count is a summary written beside the envelope, so it is
        // stderr only; a run that linted no code file reports no count.
        if (needsCode) {
          const unclassified = results.reduce((total, result) => total + result.markers.filter((marker) => marker.startsWith(UNCLASSIFIED_MARKER_PREFIX)).length, 0);
          context.effects.writeStderr?.(`unclassified comments: ${unclassified}`);
          const unresolved = results.reduce((total, result) => total + result.markers.filter((marker) => marker.startsWith(UNRESOLVED_POINTER_MARKER_PREFIX)).length, 0);
          if (unresolved > 0) context.effects.writeStderr?.(`unresolved comment pointers: ${unresolved}`);
        }
        return annotate(results.some((result) => result.violations.length) ? refusal(id, results.flatMap((r) => r.violations)[0]?.code ?? "lint.violations", "lint violations found", { results }, rerun) : ok(id, { results }), annotations, annotationRoot);
      }
      case "roles.validate": {
        // The no-argument form validates the CHECKOUT's own corpus (the relative
        // `skills/mstar-roles` default and that directory's parent): the shared
        // rule requires both directories on an unnamed workspace instead, since
        // a clean verdict about the host's repository is a silent wrong answer.
        const rolesDir = absolute(context.cwd, input.rolesDir ?? "skills/mstar-roles");
        const skillsRoot = absolute(context.cwd, input.skillsDir ?? path.dirname(rolesDir));
        const scope = input.scope ?? "full";
        const violations: Violation[] = [...validateRoleMapping(rolesDir).violations];
        const declarationAsset = path.join(rolesDir, "references", "capability-declarations.json");
        const assetFix = "regenerate the asset with bun scripts/export-role-capabilities.ts --write";
        if (scope === "full") {
          if (!existsSync(declarationAsset)) {
            violations.push({
              ok: false,
              severity: "high",
              code: "roles.capability.asset.missing",
              message: `full-corpus roles validate requires the capability declaration asset ${declarationAsset}`,
              fix: assetFix,
            });
          } else {
            try {
              const asset: unknown = JSON.parse(readFileSync(declarationAsset, "utf8"));
              violations.push(...validateCapabilityAsset(asset, { rolesDir, skillsRoot }).violations);
              violations.push(
                ...validateCapabilityDeclarations(ROLE_CAPABILITY_DECLARATIONS, {
                  rolesDir,
                  skillsRoot,
                  requireCanonicalIdentities: true,
                }).violations,
              );
            } catch (error) {
              violations.push({
                ok: false,
                severity: "high",
                code: "roles.capability.asset.invalid",
                message: `capability declaration asset ${declarationAsset} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
                fix: assetFix,
              });
            }
          }
        }
        const registeredPacks = registeredPackSkills(skillsRoot);
        const skillTexts: Record<string, string> = {};
        for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          if (!entry.name.startsWith("mstar-") && !registeredPacks.has(entry.name)) continue;
          const file = path.join(skillsRoot, entry.name, "SKILL.md");
          if (!existsSync(file)) continue;
          try { skillTexts[entry.name] = readFileSync(file, "utf8"); } catch { /* see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — preserve best-effort CLI behavior */ }
        }
        const loadOrder = lintLoadOrder(skillTexts, registeredPacks);
        violations.push(...loadOrder.violations);
        violations.push(...lintShippedTaskPacks(skillsRoot).violations);
        const seenViolations = new Set<string>();
        const uniqueViolations = violations.filter((row) => {
          const key = JSON.stringify(row);
          if (seenViolations.has(key)) return false;
          seenViolations.add(key);
          return true;
        });
        const gate = { ok: uniqueViolations.length === 0, violations: uniqueViolations };
        return gate.ok ? ok(id, { ...gateData(gate), scope, capabilityChecked: scope === "full", siblingCount: Object.keys(skillTexts).length, loadOrderChecked: Object.keys(skillTexts).filter((name) => name !== "mstar-harness-core").length }) : rejected(id, gate, "roles.invalid");
      }
      case "roles.direct": {
        if (input.facts === true) {
          return ok(id, {
            triggers: CAPABILITY_TRIGGER_FACTS,
            requestKinds: DIRECT_REQUEST_KINDS,
            directExclusions: Object.keys(DIRECT_STARTUP_EXCLUSIONS),
            presets: ["direct", "none"],
            note: "standard is lead/PM engine use only; the direct CLI refuses it",
          });
        }
        let rolesDir: string | undefined;
        let skillsRoot: string | undefined;
        let corpusSource: string;
        if (input.rolesDir !== undefined) {
          rolesDir = absolute(context.cwd, input.rolesDir);
          skillsRoot = input.skillsDir === undefined ? path.dirname(rolesDir) : absolute(context.cwd, input.skillsDir);
          corpusSource = "explicit";
        } else if (input.skillsDir !== undefined) {
          skillsRoot = absolute(context.cwd, input.skillsDir);
          const candidate = path.join(skillsRoot, "mstar-roles");
          if (existsSync(candidate)) rolesDir = candidate;
          corpusSource = "explicit";
        } else if (input.host !== undefined) {
          const found = installedCorpusRoot(input.host, context.cwd);
          if (found !== undefined) {
            rolesDir = found.rolesDir;
            skillsRoot = found.skillsRoot;
          }
          corpusSource = found?.source === undefined ? `host:${input.host}` : `host:${input.host}:${found.source}`;
        } else {
          const found = checkoutCorpusRoot(context.cwd);
          if (found !== undefined) {
            rolesDir = found.rolesDir;
            skillsRoot = found.skillsRoot;
          }
          corpusSource = found?.source === "checkout" ? "workspace" : (found?.source ?? "checkout");
        }
        if (rolesDir === undefined || skillsRoot === undefined) {
          return refusal(
            id,
            "roles.direct.corpus.unresolved",
            input.host === undefined
              ? "no role corpus was found from the invocation directory, and no installed skill root resolved it"
              : `no installed role corpus was found for host "${input.host}"`,
            undefined,
            "Run mstar roles direct with --roles-dir <absolute mstar-roles root> --skills-dir <its parent>; the ~/.mstar/harness checkout (maintained by host init) and an extracted Qoder release ZIP both contain skills/mstar-roles.",
          );
        }
        const intent = (input.intent ?? "bounded-unit") as UnitIntent;
        let roleId: string;
        let source: string;
        let preset: PresetDecision;
        let mode: DirectMode;
        let triggers: string[];
        let skills: string[] | undefined;
        let assignment: AssignmentDispatch | undefined;

        if (input.assignment !== undefined) {
          if (!path.isAbsolute(input.assignment)) {
            return refusal(
              id,
              "roles.direct.assignment.path",
              `--assignment "${input.assignment}" is not an absolute path`,
              { assignment: input.assignment },
              "Run mstar roles direct --assignment <file> after materializing the Assignment at an absolute path.",
            );
          }
          const file = absolute(context.cwd, input.assignment);
          if (!existsSync(file)) throw new ValidationInputError(`assignment file not found: ${file}`);
          let assignmentStat;
          try {
            assignmentStat = statSync(file);
          } catch {
            return refusal(
              id,
              "roles.direct.assignment.file",
              `--assignment "${input.assignment}" cannot be inspected as a file`,
              { assignment: input.assignment },
              "Run mstar roles direct --assignment <file> with a materialized regular Assignment file.",
            );
          }
          if (!assignmentStat.isFile()) {
            return refusal(
              id,
              "roles.direct.assignment.file",
              `--assignment "${input.assignment}" is not a regular file`,
              { assignment: input.assignment },
              "Run mstar roles direct --assignment <file> with a materialized regular Assignment file.",
            );
          }
          const parsed = parseSimpleFrontmatter(extractFrontmatterAndBody(readFileSync(file, "utf8")).frontmatter);
          const field = (key: string): string | undefined => (typeof parsed[key] === "string" ? (parsed[key] as string) : undefined);
          if (Object.hasOwn(parsed, "plan_id") && (typeof parsed["plan_id"] !== "string" || (parsed["plan_id"] as string).trim() === "")) {
            return refusal(
              id,
              "roles.direct.assignment.planId",
              "Assignment plan_id is present but is not a non-empty string",
              { planId: parsed["plan_id"] },
              "Run mstar roles direct --assignment <file> after setting plan_id to a plan id string, or omit plan_id.",
            );
          }
          const dispatch = resolveAssignmentDispatch({
            executeAs: field("execute_as"),
            executionMode: field("execution_mode"),
            taskCategory: field("task_category"),
            qcMode: field("qc_mode"),
            reviewPackagePath: field("review_package_path"),
            reviewReportPath: field("review_report_path"),
            qcReportPath: field("qc_report_path"),
            planId: field("plan_id"),
            skillPresets: field("skill_presets"),
          });
          if (!dispatch.ok) return refusal(id, dispatch.refusal.code, dispatch.refusal.message, { fix: dispatch.refusal.fix }, "Run mstar roles direct --assignment <file> after correcting the Assignment fields, or pass explicit flags without --assignment.");
          assignment = dispatch.dispatch;
          if (input.role !== undefined && input.role !== assignment.roleId) {
            return refusal(id, "roles.direct.assignment.role-conflict", `--role "${input.role}" contradicts the Assignment execute_as "${assignment.roleId}"`, { role: input.role }, "Run mstar roles direct --assignment <file> --role <role-id> with the execute_as id.");
          }
          if (input.preset !== undefined && input.preset !== assignment.preset) {
            return refusal(id, "roles.direct.assignment.preset-conflict", `--preset "${input.preset}" contradicts the Assignment Skill presets decision "${assignment.preset}"`, { preset: input.preset }, "Run mstar roles direct --assignment <file>; the Assignment Skill presets decision is authoritative.");
          }
          if (input.skillPresets !== undefined) {
            if (assignment.skills !== undefined) {
              return refusal(
                id,
                "roles.direct.assignment.skillPresets.named-list",
                `--skill-presets "${input.skillPresets}" cannot agree with the Assignment's named skill list, which selects its own members`,
                { skillPresets: input.skillPresets },
                "Run mstar roles direct --assignment <file> and omit --skill-presets; the Assignment's named list owns the selection.",
              );
            }
            const flagPreset = resolveAssignmentPreset(assignment.roleId, input.skillPresets);
            if (!flagPreset.ok) {
              return refusal(id, flagPreset.refusal.code, flagPreset.refusal.message, { fix: flagPreset.refusal.fix }, "Run mstar roles direct --assignment <file>; omit --skill-presets or use the Assignment decision.");
            }
            if (flagPreset.preset !== assignment.preset) {
              return refusal(
                id,
                "roles.direct.assignment.skillPresets-conflict",
                `--skill-presets "${input.skillPresets}" contradicts the Assignment Skill presets decision which selects ${assignment.preset}`,
                { skillPresets: input.skillPresets },
                "Run mstar roles direct --assignment <file>; the Assignment Skill presets decision is authoritative.",
              );
            }
          }
          const expectedMode: DirectMode = assignment.writable ? "writable" : "read-only";
          if (input.mode !== undefined && input.mode !== expectedMode) {
            return refusal(id, "roles.direct.assignment.mode-conflict", `--mode "${input.mode}" contradicts the Assignment method "${assignment.method}" which is ${expectedMode}`, { mode: input.mode }, "Run mstar roles direct --assignment <file>; the Assignment method fixes the authority mode.");
          }
          const facts = new Set(input.trigger ?? []);
          for (const trigger of facts) {
            if (Object.hasOwn(CAPABILITY_TRIGGER_FACTS, trigger)) continue;
            return refusal(
              id,
              "roles.direct.trigger.unknown",
              `direct trigger "${trigger}" is not a documented capability fact`,
              { trigger },
              "Run mstar roles direct --help and pass --trigger with a documented capability fact.",
            );
          }
          for (const trigger of assignment.triggers ?? []) facts.add(trigger);
          if (assignment.method === "sdd-review" || assignment.method === "repo-write") facts.add("sdd");
          roleId = assignment.roleId;
          source = "assignment";
          preset = assignment.preset;
          mode = expectedMode;
          triggers = [...facts];
          skills = assignment.skills;
        } else {
          const resolved = resolveDirectRequest(input.role, input.requestKind ?? [], input.trigger ?? []);
          if (!resolved.ok) return refusal(id, resolved.refusal.code, resolved.refusal.message, { fix: resolved.refusal.fix }, "Run mstar roles direct --help and pass --role <role-id> or --request-kind <kind>.");
          const assignmentPreset = input.skillPresets === undefined ? undefined : resolveAssignmentPreset(resolved.roleId, input.skillPresets);
          if (assignmentPreset !== undefined && !assignmentPreset.ok) {
            return refusal(id, assignmentPreset.refusal.code, assignmentPreset.refusal.message, { fix: assignmentPreset.refusal.fix }, "Run mstar roles direct --skill-presets none, or omit --skill-presets for the leaf direct baseline.");
          }
          if (input.preset !== undefined && assignmentPreset?.ok === true && input.preset !== assignmentPreset.preset) {
            return refusal(
              id,
              "roles.direct.preset.conflict",
              `--preset ${input.preset} conflicts with the Assignment Skill presets decision "${input.skillPresets}" which selects ${assignmentPreset.preset}`,
              { preset: input.preset, assignmentPreset: assignmentPreset.preset },
              "Run mstar roles direct with --skill-presets matching --preset, or pass only one of them.",
            );
          }
          preset = (input.preset ?? (assignmentPreset?.ok === true ? assignmentPreset.preset : "direct")) as PresetDecision;
          if (preset === "standard") {
            return refusal(
              id,
              "roles.direct.preset.lead-only",
              "the standard preset is lead/PM engine use only; a direct unit cannot select the lifecycle startup targets",
              { preset },
              "Run mstar roles direct with --preset direct (default) or --preset none; a PM standard preset stays on the lead entry.",
            );
          }
          roleId = resolved.roleId;
          source = resolved.source;
          mode = (input.mode ?? "read-only") as DirectMode;
          triggers = resolved.triggers;
          skills = undefined;
        }
        // why: tracked writable units imply repo-write; prototyper drafts
        // default to non-branch notes writes unless repo-write is supplied.
        // see packages/engine/src/domains/lint/role-capability-packs.ts (effectiveDirectTriggers)
        triggers = effectiveDirectTriggers(roleId, mode, triggers);
        const taskFacts = { triggers, ...(skills === undefined ? {} : { skills }) };

        const selection = selectCapabilityClosure(roleId, taskFacts, preset);
        if (!selection.ok) return refusal(id, selection.refusal.code, selection.refusal.message, { fix: selection.refusal.fix }, "Run mstar roles direct --help and correct the reported closure problem.");
        // why: a host corpus is qualified by what it can serve, not by what it
        // holds elsewhere. A checkout whose selected targets are incomplete
        // must not hide a healthy install; an explicitly selected corpus is
        // never retried, so its refusal names the missing target.
        // see packages/engine/src/domains/lint/role-capability-packs.ts (selectedTargetsResolve)
        if (
          (corpusSource === "host:codex:checkout" || corpusSource === "host:omp:checkout" || corpusSource === "host:opencode:checkout" || corpusSource === "host:dsh:checkout") &&
          !selectedTargetsResolve(roleId, selection.closure, { rolesDir, skillsRoot })
        ) {
          const installed = corpusSource === "host:codex:checkout"
            ? codexInstalledCorpus()
            : installedCorpusRoot(corpusSource.split(":")[1] ?? "", context.cwd, false);
          if (installed !== undefined && selectedTargetsResolve(roleId, selection.closure, { rolesDir: installed.rolesDir, skillsRoot: installed.skillsRoot })) {
            rolesDir = installed.rolesDir;
            skillsRoot = installed.skillsRoot;
            const host = corpusSource.split(":")[1];
            corpusSource = `host:${host}:${installed.source}`;
          }
        }
        const unit = runBoundedUnit(
          roleId,
          selection.closure,
          { mode, intent, taskFacts, presetDecision: preset },
          { rolesDir, skillsRoot },
        );
        if (!unit.ok) return refusal(id, unit.refusal.code, unit.refusal.message, { violations: [unit.refusal], fix: unit.refusal.fix }, "Run mstar roles direct --help and correct the reported mode or intent.");
        return ok(id, {
          roleId,
          source,
          presetDecision: preset,
          mode,
          intent,
          triggers,
          ...(assignment === undefined ? {} : { assignment }),
          corpus: { rolesDir, skillsRoot, source: corpusSource },
          closure: selection.closure,
          escalations: selection.escalations,
          exit: unit.exit,
        });
      }
      case "review.validate-qc-report": {
        // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — The report path is required but may still be relative: the shared rule
        // already refused a relative one on an unnamed workspace.
        const file = absolute(context.cwd, required(input.reportFile, "report file is required"));
        if (!existsSync(file)) throw new ValidationInputError(`report file not found: ${file}`);
        const gate = validateQcReport(readFileSync(file, "utf8"));
        return gate.ok ? ok(id, gateData(gate)) : rejected(id, gate, "qc.report.invalid");
      }
    default:
      return failed(id, new Error(`unsupported validation command: ${id}`));
    }
  } catch (error) {
    // Expected input conditions keep the family refusal; only a genuinely
    // unexpected uncoded throw is the classifier's.
    // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
    return !(error instanceof ValidationInputError) && !(error instanceof SddScriptError) && engineErrorFacts(error).code === undefined
      ? unexpectedThrowFailure(id, error, context)
      : failed(id, error);
  }
}
async function awaitSpawn(context: InvocationContext, argv: readonly string[], cwd = context.cwd): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const result = await context.effects.spawn({ argv, cwd, env: {}, signal: context.signal });
  return { ok: result.exitCode === 0, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}
/** see skills/mstar-coding-behavior/references/comments.md § MUST — a pointer
 * resolves from the checkout root, not the invocation directory, so a run from
 * a subdirectory still proves repo-relative targets. A cwd outside a git
 * checkout, or a host whose spawn seam cannot start git, keeps the invocation
 * directory; an aborted invocation still propagates. */
async function gitTop(context: InvocationContext): Promise<string | undefined> {
  try {
    const top = await awaitSpawn(context, ["git", "rev-parse", "--show-toplevel"]);
    return top.ok && top.stdout !== "" ? canonicalPath(top.stdout) : undefined;
  } catch (error) {
    if (context.signal.aborted) throw error;
    return undefined;
  }
}
/** why: the new side's count is 0 for a deletion-only hunk, which contributes
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
 * no changed line, so the count is read separately from the start. */
const HUNK_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/** why: the C string git writes beside a header when a path holds a quote,
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
 * a backslash or a control character — `core.quotePath=false` only turns off
 * octal escaping of non-ASCII bytes, not this quoting. */
const C_ESCAPES: Readonly<Record<string, string>> = {
  a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", '"': '"',
};

/** note: decode the C-quoted path git wrote into a header field, or return the field
 * see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md
 * as-is when it is not quoted. A quoted path may be followed by a tab git adds
 * to separate the name from the hunk context; anything after the closing quote
 * is separator. A bare path gets that one trailing tab dropped, which is the
 * only separator git writes for an unquoted name. */
function diffHeaderPath(field: string): string {
  if (!field.startsWith('"')) return field.endsWith("\t") ? field.slice(0, -1) : field;
  let out = "";
  for (let i = 1; i < field.length; i++) {
    const c = field[i]!;
    if (c === '"') return out;
    if (c !== "\\") { out += c; continue; }
    const escape = field[i + 1] ?? "";
    const octal = /^[0-7]{1,3}/.exec(field.slice(i + 1));
    if (octal !== null) {
      out += String.fromCharCode(Number.parseInt(octal[0], 8));
      i += octal[0].length;
      continue;
    }
    out += C_ESCAPES[escape] ?? escape;
    i += 1;
  }
  return out;
}

/**
 * The lines a change adds or modifies against `ref`, per repository-relative
 * path, plus the root those paths are spelled from. A zero-context diff is the
 * whole answer: a modified line is a deletion plus an addition, so the new side
 * carries both, and a deletion-only hunk (`+c,0`) contributes nothing.
 *
 * shortcut: untracked files are absent from `git diff <base>`, so a new file
 * that was never added reports no changed lines. upgrade: stage-aware diffing,
 * when a local ratchet must see files `git add` has not staged.
 */
type DiffChangeMetadata = {
  root: string;
  baseSha: string;
  ranges: Map<string, [number, number][]>;
  added: Set<string>;
  deleted: Set<string>;
  allPaths: string[];
  lineCounts: Map<string, { added: number; deleted: number }>;
};

async function diffChangeMetadata(context: InvocationContext, ref: string, cwd = context.cwd): Promise<DiffChangeMetadata> {
  if (ref.startsWith("-")) {
    throw new SddScriptError(`usage: lint <target> --diff-base <ref> - ref must not start with "-": ${ref}`, 2);
  }
  const base = await awaitSpawn(context, ["git", "merge-base", ref, "HEAD"], cwd);
  if (!base.ok || base.stdout === "") throw new SddScriptError(`usage: lint <target> --diff-base <ref> - git merge-base ${ref} HEAD failed: ${base.stderr || "no merge base"}`, 2);
  const baseSha = base.stdout;
  const top = await awaitSpawn(context, ["git", "rev-parse", "--show-toplevel"], cwd);
  if (!top.ok || top.stdout === "") throw new SddScriptError(`usage: lint <target> --diff-base <ref> - ${cwd} is not inside a git checkout: ${top.stderr}`, 2);
  // why: a checkout may set `diff.noprefix=true` and git still C-quotes a path
  // holding a quote, a backslash or a control character. Forcing both prefixes
  // and decoding the quoted form keeps the map key the caller's own repo
  // path; otherwise the lookup misses, defaults to an empty range list, and a
  // changed unclassified comment passes the ratchet.
  // see skills/mstar-coding-behavior/references/comments.md § Ratchet — a lint
  // run is read-only, so the invocation disables both Git writes a diff can
  // make: `diff.autoRefreshIndex=false` keeps a stale-stat tracked file from
  // refreshing and locking `.git/index`, and `--no-textconv` keeps a
  // `diff.<driver>.cachetextconv` attributes entry from writing
  // `refs/notes/textconv/...` (`--no-ext-diff` covers external diff tools only).
  const diff = await context.effects.spawn({
    argv: ["git", "-c", "core.quotePath=false", "-c", "diff.autoRefreshIndex=false", "diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "--unified=0", "--no-color", "--no-ext-diff", baseSha, "--"],
    cwd,
    env: {},
    signal: context.signal,
  });
  if (diff.exitCode !== 0) throw new SddScriptError(`usage: lint <target> --diff-base <ref> - git diff ${baseSha} failed: ${diff.stderr.trim()}`, 2);
  const rawDiff = await context.effects.spawn({
    argv: ["git", "-c", "core.quotePath=false", "-c", "diff.autoRefreshIndex=false", "diff", "--no-textconv", "--no-ext-diff", "--raw", "-z", baseSha, "--"],
    cwd,
    env: {},
    signal: context.signal,
  });
  if (rawDiff.exitCode !== 0) throw new SddScriptError(`usage: lint <target> --diff-base <ref> - git diff --raw ${baseSha} failed: ${rawDiff.stderr.trim()}`, 2);
  const ranges = new Map<string, [number, number][]>();
  const added = new Set<string>();
  const deleted = new Set<string>();
  const allPathsSet = new Set<string>();
  const lineCounts = new Map<string, { added: number; deleted: number }>();
  const rawTokens = rawDiff.stdout.split("\0");
  for (let i = 0; i < rawTokens.length; i += 1) {
    const header = rawTokens[i]!;
    if (header === "" || !header.startsWith(":")) continue;
    const status = header.split(" ")[4] ?? "";
    if (status.startsWith("R") || status.startsWith("C")) {
      const oldPath = rawTokens[i + 1] ?? "";
      const newPath = rawTokens[i + 2] ?? "";
      i += 2;
      if (oldPath !== "") {
        allPathsSet.add(oldPath);
        if (status.startsWith("R")) deleted.add(oldPath);
      }
      if (newPath !== "") {
        allPathsSet.add(newPath);
        if (status.startsWith("C")) added.add(newPath);
        if (!ranges.has(newPath)) ranges.set(newPath, []);
      }
    } else {
      const filePath = rawTokens[i + 1] ?? "";
      i += 1;
      if (filePath === "") continue;
      allPathsSet.add(filePath);
      if (status.startsWith("A")) {
        added.add(filePath);
        if (!ranges.has(filePath)) ranges.set(filePath, []);
      } else if (status.startsWith("D")) {
        deleted.add(filePath);
      } else if (!ranges.has(filePath)) {
        ranges.set(filePath, []);
      }
    }
  }
  let file: string | undefined;
  let pendingNewFile = false;
  let pendingOldPath: string | undefined;
  // see packages/commands/src/families/validation.ts changedLineRanges — a pure
  // rename carries NO `+++` header, so its destination is read from `rename to`
  // and seeded with an empty list: the document ratchet sees a touched path,
  // while the code ratchet adds no line (the pre-existing lines were not added).
  // A rename that also modifies content emits `rename to` AND ordinary hunks,
  // which append to that same key exactly as for any other file.
  // why: a hunk body line starts with `+`, `-`, ` ` or `\` and may itself
  // spell `+++ b/x`; reading that as a header would reassign the file, drop
  // every changed line of the real file after it, and pass the ratchet
  // vacuously. Headers are therefore read only outside a hunk body.
  let inHunk = false;
  for (const line of diff.stdout.split("\n")) {
    if (inHunk) {
      if (line !== "" && /^[+\- \\]/.test(line)) {
        const countFile = file ?? pendingOldPath;
        if (countFile !== undefined) {
          if (line.startsWith("+")) {
            const entry = lineCounts.get(countFile) ?? { added: 0, deleted: 0 };
            entry.added += 1;
            lineCounts.set(countFile, entry);
          } else if (line.startsWith("-")) {
            const entry = lineCounts.get(countFile) ?? { added: 0, deleted: 0 };
            entry.deleted += 1;
            lineCounts.set(countFile, entry);
          }
        }
        continue;
      }
      inHunk = false;
    }
    if (line.startsWith("diff --git ")) {
      pendingNewFile = false;
      pendingOldPath = undefined;
      file = undefined;
      continue;
    }
    if (line.startsWith("new file mode ")) {
      pendingNewFile = true;
      continue;
    }
    if (line.startsWith("rename from ")) {
      const oldPath = diffHeaderPath(line.slice("rename from ".length));
      deleted.add(oldPath);
      allPathsSet.add(oldPath);
      pendingOldPath = oldPath;
      continue;
    }
    if (line.startsWith("rename to ")) {
      const renamed = diffHeaderPath(line.slice("rename to ".length));
      if (!ranges.has(renamed)) ranges.set(renamed, []);
      allPathsSet.add(renamed);
      file = renamed;
      continue;
    }
    if (line.startsWith("--- ")) {
      const source = diffHeaderPath(line.slice(4));
      pendingOldPath = source === "/dev/null" ? undefined : source.replace(/^a\//, "");
      if (source === "/dev/null") pendingNewFile = true;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const target = diffHeaderPath(line.slice(4));
      if (target === "/dev/null") {
        file = undefined;
        if (pendingOldPath !== undefined) {
          deleted.add(pendingOldPath);
          allPathsSet.add(pendingOldPath);
        }
        continue;
      }
      file = target.replace(/^b\//, "");
      pendingOldPath = undefined;
      allPathsSet.add(file);
      if (pendingNewFile) added.add(file);
      // see skills/mstar-coding-behavior/references/comments.md § Ratchet — a
      // document ratchet reads the key alone, so a deletion-only change stays
      // touched while code reads the (empty) ranges.
      if (!ranges.has(file)) ranges.set(file, []);
      continue;
    }
    const hunk = HUNK_RE.exec(line);
    if (hunk === null) continue;
    inHunk = true;
    if (file === undefined) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (count === 0) continue;
    ranges.get(file)!.push([start, start + count - 1]);
  }
  // see docs/knowledge/architecture-patterns/mcp-pinned-workspace-propagation.md — why: a symlinked checkout (`/tmp` -> `/private/tmp`) answers with its
  // physical path, so the root the caller's targets are spelled from is
  // canonicalized to match.
  return { root: canonicalPath(top.stdout), baseSha, ranges, added, deleted, allPaths: [...allPathsSet], lineCounts };
}

async function changedLineRanges(context: InvocationContext, ref: string): Promise<{ root: string; ranges: Map<string, [number, number][]> }> {
  const { root, ranges } = await diffChangeMetadata(context, ref);
  return { root, ranges };
}