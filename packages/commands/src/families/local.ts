import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasUnpinnedFrontmatterSyncCommit, scaffoldHarness, syncAgentsRepoSkillsIndex } from "@mstar-harness/engine/application";
import { CANONICAL_ROLE_IDS, CollaborationIdentityError, CoordinationError, detectHost, emitGitignoreSnippet, findSymlinkOnPath, GLOBAL_CONFIG_DIR, HarnessLayoutKeyRetiredError, hasHarnessRootDeclaration, HOST_IDS, LanguageConfigError, LOCAL_CONFIG_FILE, readMainWorktree, resolveAdrDir, resolveCollaborationLocation, resolveDecisionsDir, resolveHarnessDir, resolveIterationDir, resolveKnowledgeDir, resolveLanguagePreferences, resolveNotesDir, resolvePlanDir, resolveProcessHarnessDir, resolveProjectRoot as projectRootFrom, resolveReviewDir, resolveScaffoldDirs, resolveSddDir, resolveSkillRoot, resolveSpecsDir, resolveTrackedResultDir, resolveRunsDir, TOOL_SIGNALS, validateLanguageConfigForWrite, writeProcessLanguageConfig } from "@mstar-harness/engine/kernel";
import type { CollaborationLocation, HostId, ProcessLanguage, StoreContext, ToolSignal } from "@mstar-harness/engine/kernel";
import { checkPathOwnership, isResultPath, nearestExistingDir, pathOwnershipWarning, probeCheckoutRoot, probePathOwnership, setArtifactStore, createFsStore } from "@mstar-harness/engine/run";
import type { PathOwnershipFinding, PathOwnershipTarget, PathOwnershipWarning } from "@mstar-harness/engine/run";
import { z } from "zod";
import { refusalEnvelope } from "../envelope.js";
import { commandEnvelopeSchema } from "../envelope.js";
import {
  agyAgentsRoot,
  collectRetiredAgentFindings,
  detectDoctorTargets,
  diagnoseAgyHost,
  diagnoseCodexHost,
  diagnoseCursorHost,
  diagnoseDshHost,
  diagnoseKimiHost,
  diagnoseMcpTarget,
  diagnoseOmpHost,
  diagnoseZcodeHost,
  DOCTOR_TARGETS,
  HARNESS_MARKERS,
  formatPluginVersionDoctorNote,
  parseOmpPluginList,
  probePathNodeRuntime,
  projectInstallPath,
  resolveCliPath,
  resolveDshProfileDir,
  validateAgyAgentFiles,
  validateAgentPlugin,
  validateCodexAgentFiles,
  validateProjectCommandSkillLinks,
} from "../host-health.js";
import type { DoctorScope, DoctorTarget } from "../host-health.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { launchDirectoryRefusal } from "./launch-workspace.js";
import { diagnoseOpencodeV2Host, OPENCODE_V2_NODE_FLOOR } from "../host-health/opencode-v2.js";
import { compareSemver } from "../host-health/version-compare.js";

const doctorTargets = DOCTOR_TARGETS;
const hostSignals = TOOL_SIGNALS;
const hostIds = HOST_IDS;
const harnessRepoPath = path.join(os.homedir(), ".mstar", "harness");
const agentsTemplate = `# AGENTS.md \u2014 .agents/ (harness layer, distinct from root AGENTS.md)

- Note: this file (\`.agents/AGENTS.md\`) holds harness-layer path conventions only; the optional \`<!-- mstar:repo-skills:start/end -->\` project skills index belongs in repository-root \`AGENTS.md\` (managed via \`mstar harness sync-agents --apply\`).
- Path symbols. The values below are the **bootstrap default** layout \u2014 the paths
  this scaffold creates when the repository declares nothing; a \`.mstarc\` declaration
  overrides them (resolve the live values with \`mstar harness paths\`):
  {HARNESS_DIR} = .mstar/; {PLAN_DIR} = .mstar/plans/; {SDD_DIR} = .mstar/sdd/<plan-id>/;
  {ITERATION_DIR} = .mstar/iterations/; {KNOWLEDGE_DIR} = .agents/knowledge/;
  {SPECS_DIR} = .agents/specs/; {ADR_DIR} = .agents/adr/; {DECISIONS_DIR} = .agents/decisions/; {RUNS_DIR} = .mstar/runs/;
  {NOTES_DIR} = .mstar/notes/ (SSOT: skills/mstar-conventions; .mstarc declares the layout).
- Process vs results: process artifacts (plans/, iterations/, sdd/, runs/,
  notes/) stay under {HARNESS_DIR} and are gitignored; results (this file, {KNOWLEDGE_DIR},
  {SPECS_DIR}, {ADR_DIR}, {DECISIONS_DIR}) are tracked and shared across clones.
- Done: only primary pm may set Done (never leaf seats or mgr); implementers set InReview.
`;

function ok(id: string, data: unknown): CommandEnvelope {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}

function localUserHome(): string {
  const envHome = process.env.HOME?.trim();
  if (envHome !== undefined && envHome !== "") return envHome;
  const envProfile = process.env.USERPROFILE?.trim();
  if (envProfile !== undefined && envProfile !== "") return envProfile;
  return os.homedir();
}

function isExistingDir(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

type LayoutRefusalContext = { scope?: "project" | "global"; targetFile?: string };

async function withLayoutRefusal(
  commandId: string,
  run: () => Promise<CommandEnvelope>,
  contextInfo?: LayoutRefusalContext,
): Promise<CommandEnvelope> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HarnessLayoutKeyRetiredError) {
      return refusalEnvelope({
        command: commandId,
        status: "refused",
        code: "harness.layout-key-retired",
        exitCode: 1,
        message: error.message,
        recovery: "Remove project_dir from .mstarc and declare local notes with notes_dir (default .mstar/notes/). File-era residual registers use the supported pre-upgrade bridge described in docs/migration-6.0.md before upgrading. Then run mstar harness paths.",
      });
    }
    if (error instanceof LanguageConfigError) {
      const details: Record<string, unknown> = {};
      if (contextInfo?.scope !== undefined) details.scope = contextInfo.scope;
      if (contextInfo?.targetFile !== undefined) details.targetFile = contextInfo.targetFile;
      const hasDetails = Object.keys(details).length > 0;
      if (error.code === "language.symlink-refused") {
        const recovery = contextInfo?.scope === "global"
          ? "Replace the symlinked config.ini with a regular file (or remove it), then rerun mstar harness config --scope global --process-lang <auto|zh|en>."
          : "Replace the symlinked config.ini with a regular file (or remove it), then rerun mstar harness config --scope project --process-lang <auto|zh|en>.";
        return refusalEnvelope({
          command: commandId,
          status: "refused",
          code: "language.symlink-refused",
          exitCode: 1,
          message: error.message,
          ...(hasDetails ? { details } : {}),
          recovery,
        });
      }
      return refusalEnvelope({
        command: commandId,
        status: "refused",
        code: "language.invalid-value",
        exitCode: 1,
        message: error.message,
        ...(hasDetails ? { details } : {}),
        recovery: "Set [language] tracked to en or zh in .mstarc and [language] process to auto, zh, or en in .mstarc, config.ini, or MSTAR_PROCESS_LANG (or run mstar harness config --process-lang <auto|zh|en>).",
      });
    }
    if (error instanceof Error && (
      error.message.startsWith("harness.init-skill.symlink-refused:")
      || error.message.startsWith("decisions.init.symlink-refused:")
      || error.message.startsWith("design-md.init-skill.symlink-refused:")
    )) {
      const code = error.message.slice(0, error.message.indexOf(":"));
      const recovery = code === "decisions.init.symlink-refused"
        ? "Replace the symlinked .agents or {DECISIONS_DIR} entry with a regular directory or file under the repository root, then rerun mstar harness init --decisions."
        : code === "harness.init-skill.symlink-refused" || commandId === "harness.init"
          ? "Replace the symlinked .agents/skills entry with a regular directory or file under the repository root, then rerun mstar harness init."
          : "Replace the symlinked .agents/skills entry with a regular directory or file under the repository root, then rerun mstar design-md init-skill.";
      return refusalEnvelope({
        command: commandId,
        status: "refused",
        code,
        exitCode: 1,
        message: error.message,
        recovery,
      });
    }
    throw error;
  }
}

function runBin(bin: string): (args: string[]) => string {
  return (args) => {
    try {
      return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      const stdout = (error as { stdout?: string | Buffer }).stdout;
      if (typeof stdout === "string" && stdout !== "") return stdout;
      if (Buffer.isBuffer(stdout) && stdout.length > 0) return stdout.toString("utf8");
      throw error;
    }
  };
}

function localHarnessErrors(): string[] {
  if (!fs.existsSync(harnessRepoPath)) return [`Missing local harness repo: ${harnessRepoPath}`];
  const marker = HARNESS_MARKERS.map((entry) => path.join(harnessRepoPath, entry)).find((entry) => fs.existsSync(entry));
  return marker === undefined
    ? [`Local harness repo is missing a plugin marker (expected one of: ${HARNESS_MARKERS.join(", ")}).`]
    : [];
}

/**
 * Caller-named workspace root (`context.cwd`), never the process launch
 * directory. see docs/specs/architecture/object-first-command-surface.md
 */
function projectRootAt(workspace: string): string {
  return projectRootFrom(workspace);
}

function pluginRoot(explicit: string | undefined, workspace: string): string {
  if (explicit !== undefined) return resolveCliPath(explicit, workspace);
  let candidate = projectRootAt(workspace);
  while (!fs.existsSync(path.join(candidate, "plugin.json"))) {
    const parent = path.dirname(candidate);
    if (parent === candidate) break;
    candidate = parent;
  }
  return candidate;
}

function doctorRecovery(target: DoctorTarget, scope: DoctorScope, hasAgentFindings: boolean): string {
  if (!hasAgentFindings) return "Resolve the health findings listed in the doctor report. Run mstar doctor.";
  if (target === "codex") {
    return scope === "global"
      ? "Resolve the health findings listed in the doctor report. Run: mstar-harness init --target codex --scope global"
      : "Resolve the health findings listed in the doctor report. Run: mstar-harness init --target codex --scope project";
  }
  if (target === "agy") {
    return scope === "global"
      ? "Resolve the health findings listed in the doctor report. Run: mstar-harness init --target agy --scope global"
      : "Resolve the health findings listed in the doctor report. Run: mstar-harness init --target agy --scope project";
  }
  return "Resolve the health findings listed in the doctor report. Run mstar doctor.";
}

function diagnoseOpencodeTarget(root: string): { location: string; errors: string[]; notes: string[] } {
  const result = diagnoseOpencodeV2Host(root, CANONICAL_ROLE_IDS);
  return { location: result.location, errors: result.errors, notes: result.warnings };
}

async function diagnose(target: (typeof doctorTargets)[number], scope: "global" | "project", projectRoot: string, cliVersion: string | null): Promise<{ location: string; errors: string[]; notes: string[] }> {
  if (target === "opencode") {
    const root = scope === "global"
      ? path.join(os.homedir(), ".config", "opencode")
      : projectRoot;
    return diagnoseOpencodeTarget(root);
  }
  if (target === "cursor") {
    const result = diagnoseCursorHost(scope, { project: projectInstallPath(projectRoot) });
    return { location: result.location, errors: result.errors, notes: [] };
  }
  if (target === "kimi") return diagnoseKimiHost();
  if (target === "zcode") {
    const result = diagnoseZcodeHost(scope, { projectRoot, harnessRepoPath });
    return { location: result.location, errors: result.errors, notes: [] };
  }
  if (target === "codex") {
    const result = diagnoseCodexHost(runBin("codex"), path.join(os.homedir(), ".agents", "plugins", "marketplace.json"));
    return {
      location: result.location,
      errors: [
        ...localHarnessErrors(),
        ...result.errors,
        ...(scope === "project" ? validateProjectCommandSkillLinks(projectRoot, harnessRepoPath, "codex") : []),
      ],
      notes: result.notes,
    };
  }
  if (target === "dsh") return diagnoseDshHost(runBin("dsh"));
  if (target === "agy") {
    const result = diagnoseAgyHost(runBin("agy"));
    if (scope === "global") return { location: result.location, errors: result.errors, notes: result.notes };
    return {
      location: result.location,
      errors: [
        ...localHarnessErrors(),
        ...result.errors,
        ...validateProjectCommandSkillLinks(projectRoot, harnessRepoPath, "agy"),
      ],
      notes: result.notes,
    };
  }
  if (target === "omp" && scope === "project") {
    // omp has one user-wide plugin root, so project scope cannot exist.
    // see packages/cli/test/host-presence.test.ts
    return {
      location: harnessRepoPath,
      errors: [
        "omp has no project-scoped plugin installation; run `npx @mstar-harness/cli doctor --target omp --scope global` instead",
      ],
      notes: [],
    };
  }
  let installed: Array<Record<string, unknown>> = [];
  let ompAvailable = true;
  try {
    installed = parseOmpPluginList(runBin("omp")(["plugin", "list", "--json"]));
  } catch {
    ompAvailable = false;
  }
  const result = diagnoseOmpHost({
    harnessRepoPath,
    scope,
    ompAvailable,
    installedPlugins: installed,
    cliVersion,
  });
  return { location: result.location, errors: result.errors, notes: [] };
}
function command<I>(id: string, definition: Omit<CommandDefinition<I, unknown>, "id" | "output">): CommandDefinition<I, unknown> {
  return { id, output: commandEnvelopeSchema, ...definition };
}

/**
 * Whether the start path is a different checkout of this repository.
 *
 * An unidentifiable start path (Git probe failed, so `startCheckout` is null)
 * counts as linked on purpose: the command then answers from the control root,
 * which is the only safe anchor. Loosening this predicate is the fail-open
 * regression the unit test beside it pins.
 */
export function linkedWorktreeOf(controlRoot: string | null, startCheckout: string | null): boolean {
  return controlRoot !== null && startCheckout !== controlRoot;
}

type ControlFacts = {
  harnessDir: string | null;
  controlRoot: string | null;
  controlHarnessDir: string | null;
  linkedWorktree: boolean;
  control: Record<string, unknown>;
  unavailable?: { code: "coordination.not-in-git" | "path.control-root-unreadable"; message: string };
};

/**
 * Resolve the control-root facts from `startDir`; an unreadable main worktree
 * is returned as a named cause, never a fallback to a local guess.
 * see packages/commands/test/local.test.ts
 */
function controlFacts(startDir: string): ControlFacts {
  const harnessDir = resolveHarnessDir(startDir, { localProbe: true });
  let controlHarnessDir: string | null = null;
  let unavailable: ControlFacts["unavailable"];
  // The process root comes from Git only: the first `worktree list` record is
  // the main checkout. see docs/adr/implemented/architecture/2026-11-20-fixed-harness-root.md
  const controlRoot = readMainWorktree(startDir)?.root ?? null;
  if (unavailable === undefined) {
    try {
      controlHarnessDir = resolveProcessHarnessDir(startDir);
    } catch (error) {
      const code = error instanceof CoordinationError ? error.code : (error as NodeJS.ErrnoException).code;
      if (code !== "coordination.not-in-git" && code !== "EACCES" && code !== "EPERM") throw error;
      unavailable = {
        code: code === "coordination.not-in-git" ? "coordination.not-in-git" : "path.control-root-unreadable",
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
  // A plain subdirectory of the main checkout belongs to that worktree; a nested
  // `git worktree add` is a distinct checkout. see packages/commands/test/local.test.ts
  const linkedWorktree = linkedWorktreeOf(controlRoot, probeCheckoutRoot(startDir));
  return {
    harnessDir,
    controlRoot,
    controlHarnessDir,
    linkedWorktree,
    control: { controlRoot, controlHarnessDir, linkedWorktree, ...(unavailable === undefined ? {} : { controlUnavailable: unavailable.message }) },
    ...(unavailable === undefined ? {} : { unavailable }),
  };
}

function collaborationDiagnostic(
  context: StoreContext,
): CollaborationLocation | { code: string; message: string } {
  try {
    return resolveCollaborationLocation(context);
  } catch (error) {
    if (error instanceof CollaborationIdentityError) {
      return { code: error.code, message: error.message.replace(`[${error.code}] `, "") };
    }
    throw error;
  }
}

/**
 * The harness owning tracked results (`specs` / `knowledge` / `adr`) follows the
 * caller's branch, never the control harness.
 * see docs/specs/architecture/collaboration-authority.md
 */
function trackedHarnessOf(checkoutRoot: string | null): string | null {
  if (checkoutRoot === null) return null;
  return resolveHarnessDir(checkoutRoot, { localProbe: true }) ?? path.join(checkoutRoot, ".mstar");
}

type PathCheckFinding = PathOwnershipFinding | (Omit<PathOwnershipFinding, "code"> & { code: "path.notes-not-ignored" });

/**
 * `path check` answer: no finding is the clean exit-0 envelope; every finding
 * is one refusal carrying them all. see packages/commands/test/local.test.ts
 */
function pathCheckEnvelope(
  command: string,
  data: Record<string, unknown>,
  findings: readonly PathCheckFinding[],
  warnings: readonly PathOwnershipWarning[],
  namedPath: boolean,
): CommandEnvelope {
  const first = findings[0];
  if (first === undefined) return ok(command, { ...data, ok: true, findings: [], warnings });
  const notesFinding = findings.some((finding) => finding.code === "path.notes-not-ignored");
  return refusalEnvelope({
    command,
    status: "refused",
    code: first.code,
    exitCode: 1,
    message: findings.map((finding) => finding.message).join("; "),
    details: { ...data, ok: false, findings, warnings },
    recovery: notesFinding
      ? namedPath
        ? "Make the local notes directory Git-ignored: add the notes path to .gitignore (the default .mstar/ rule covers {HARNESS_DIR}/notes/) or declare a Git-ignored path with notes_dir in .mstarc. To recheck the same <path> you named, run mstar harness paths --check <path>."
        : "Make the local notes directory Git-ignored: add the notes path to .gitignore (the default .mstar/ rule covers {HARNESS_DIR}/notes/) or declare a Git-ignored path with notes_dir in .mstarc. Run mstar harness paths --check."
      : namedPath
        ? "Keep Git-ignored harness files in the control checkout and committable results in the checkout that carries your branch; if a result dir is ignored, write it under .agents/ or declare specs_dir / knowledge_dir / adr_dir / decisions_dir in .mstarc. To recheck the same <path> you named, run mstar harness paths --check <path>."
        : "Keep Git-ignored harness files in the control checkout and committable results in the checkout that carries your branch; if a result dir is ignored, write it under .agents/ or declare specs_dir / knowledge_dir / adr_dir / decisions_dir in .mstarc. Run mstar harness paths --check.",
  });
}

async function scaffoldHarnessAt(commandId: string, input: { path?: string; decisions?: boolean; refreshSkills?: boolean }, context: InvocationContext): Promise<CommandEnvelope> {
  // see packages/engine/src/application/scaffold.ts
  // A scaffold WRITES, so it may only land in a directory somebody named:
  // the explicit `path`, the declared workspace, or the pinned harness. On
  // a connection that declared no workspace the invocation directory is
  // the server's launch directory (the HOST's checkout), and the null-root
  // bootstrap exception does not make it a target.
  const unnamedRoot = launchDirectoryRefusal(commandId, context, {
    fields: [{ field: "path", subject: "the scaffold root", value: input.path }],
  });
  if (unnamedRoot !== undefined) return unnamedRoot;
  // see packages/engine/src/application/scaffold.ts
  // why: An omitted path is the invocation workspace. The harness root is
  // fixed at the Git main worktree's `.mstar`, so the scaffold targets
  // that checkout instead of re-deriving a root from the workspace.
  const root = input.path === undefined ? context.cwd : resolveCliPath(input.path, context.cwd);
  setArtifactStore(createFsStore(resolveScaffoldDirs(root).harnessDir));
  const decisions = input.decisions === true;
  const { harnessDir: resolvedHarness } = resolveScaffoldDirs(root);
  // see packages/engine/src/application/scaffold.ts - tracked workspace files belong to the invoking checkout; a linked
  // worktree scaffolds its own tree, never the primary checkout's.
  const workspaceRootForDecisions = probeCheckoutRoot(root) ?? path.dirname(resolvedHarness);
  const decisionsDir = decisions
    ? resolveDecisionsDir(resolvedHarness, { create: false, repoRoot: workspaceRootForDecisions, configRoot: workspaceRootForDecisions })
    : null;
  const readRegularDecisionsFile = (abs: string): string | null => {
    try {
      if (findSymlinkOnPath(workspaceRootForDecisions, abs) !== null) return null;
      const st = fs.lstatSync(abs);
      return st.isFile() ? fs.readFileSync(abs, "utf8") : null;
    } catch {
      return null;
    }
  };
  const decisionsStateOf = (abs: string): "absent" | "unpinned" | "pinned" => {
    const text = readRegularDecisionsFile(abs);
    if (text === null) return "absent";
    return hasUnpinnedFrontmatterSyncCommit(text) ? "unpinned" : "pinned";
  };
  const routerTarget = path.join(workspaceRootForDecisions, ".agents", "skills", "project-decision", "SKILL.md");
  const agentsIndexTarget = path.join(workspaceRootForDecisions, "AGENTS.md");
  const designSystemTarget = path.join(workspaceRootForDecisions, ".agents", "skills", "design-system", "SKILL.md");
  const decisionsTargets: string[] = decisionsDir === null
    ? []
    : [
        routerTarget,
        path.join(decisionsDir, "principles.md"),
        path.join(decisionsDir, "goals.md"),
        path.join(decisionsDir, "autonomy.md"),
        path.join(decisionsDir, "precedents", "README.md"),
      ];
  const decisionsBefore = decisions
    ? new Map(decisionsTargets.map((target) => [target, decisionsStateOf(target)]))
    : null;
  const agentsIndexBefore = readRegularDecisionsFile(agentsIndexTarget);
  const designSystemBefore = readRegularDecisionsFile(designSystemTarget);
  const projectDecisionBefore = readRegularDecisionsFile(routerTarget);
  const warnings: string[] = [];
  const harnessDir = await scaffoldHarness(root, {
    ...(decisions ? { decisions: true } : {}),
    ...(input.refreshSkills === true ? { refreshSkills: true } : {}),
    warnings,
  });
  const notesDir = resolveScaffoldDirs(root).notesDir;
  const created: string[] = [];
  const skipped: string[] = [];
  // see packages/engine/src/application/scaffold.ts
  // why: the ignore rule and generated guidance are tracked workspace files,
  // so they land in the invoking checkout that carries the caller's branch.
  const workspaceRoot = probeCheckoutRoot(root) ?? path.dirname(harnessDir);
  const defaultHarness = path.join(path.dirname(harnessDir), ".mstar");
  const sameDir = (a: string, b: string): boolean => {
    try {
      return fs.realpathSync(a) === fs.realpathSync(b);
    } catch {
      return path.resolve(a) === path.resolve(b);
    }
  };
  if (sameDir(harnessDir, defaultHarness)) {
    const gitignorePath = path.join(workspaceRoot, ".gitignore");
    const current = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, "utf8") : "";
    if (hasHarnessRootDeclaration(current)) skipped.push(".gitignore (author-owned harness-root declaration)");
    else {
      const lines = new Set(current.split(/\r?\n/).map((line) => line.trim()));
      const snippetLines = emitGitignoreSnippet().split("\n").map((line) => line.trim());
      const missing = snippetLines.filter((line) => line !== "" && !lines.has(line));
      if (missing.length > 0) {
        const prefix = current !== "" && !current.endsWith("\n") ? "\n" : "";
        fs.appendFileSync(gitignorePath, `${prefix}${missing.join("\n")}\n`, "utf8");
        created.push(".gitignore (canonical harness snippet)");
      } else skipped.push(".gitignore (canonical harness snippet already present)");
    }
  } else skipped.push(".gitignore (canonical harness snippet) \u2014 custom harness layout manages its own ignore rules");
  const agentsPath = path.join(workspaceRoot, ".agents", "AGENTS.md");
  if (!fs.existsSync(agentsPath)) {
    fs.mkdirSync(path.dirname(agentsPath), { recursive: true });
    fs.writeFileSync(agentsPath, agentsTemplate, "utf8");
    created.push(".agents/AGENTS.md");
  } else skipped.push(".agents/AGENTS.md (already present)");
  const agentsIndexAfter = readRegularDecisionsFile(agentsIndexTarget);
  if (agentsIndexBefore !== null && agentsIndexAfter !== null && agentsIndexAfter !== agentsIndexBefore) {
    created.push("AGENTS.md (repo-skills index refreshed)");
  }
  const designSystemAfter = readRegularDecisionsFile(designSystemTarget);
  if (designSystemBefore !== null && designSystemAfter !== null && designSystemAfter !== designSystemBefore) {
    created.push(
      hasUnpinnedFrontmatterSyncCommit(designSystemBefore) && !hasUnpinnedFrontmatterSyncCommit(designSystemAfter)
        ? ".agents/skills/design-system/SKILL.md (pinned sync_commit)"
        : ".agents/skills/design-system/SKILL.md (refreshed)",
    );
  }
  if (!decisions && input.refreshSkills === true) {
    const projectDecisionAfter = readRegularDecisionsFile(routerTarget);
    if (projectDecisionAfter !== null) {
      if (projectDecisionBefore === null) created.push(".agents/skills/project-decision/SKILL.md");
      else if (projectDecisionAfter !== projectDecisionBefore) created.push(".agents/skills/project-decision/SKILL.md (refreshed)");
      else skipped.push(".agents/skills/project-decision/SKILL.md (already current)");
    }
  }
  if (decisionsBefore !== null) {
    for (const target of decisionsTargets) {
      const prev = decisionsBefore.get(target);
      const text = readRegularDecisionsFile(target);
      const stillUnpinned = text !== null && hasUnpinnedFrontmatterSyncCommit(text);
      const rel = path.relative(workspaceRootForDecisions, target).split(path.sep).join("/");
      if (prev === "absent") created.push(rel);
      else if (prev === "unpinned" && !stillUnpinned) created.push(`${rel} (pinned sync_commit)`);
      else skipped.push(`${rel} (already present)`);
      if (target !== routerTarget && stillUnpinned) {
        warnings.push(`${rel} has sync_commit: "unpinned" because this repository has no commit yet. Create your first commit, then rerun mstar harness init --decisions (or pin sync_commit to git rev-parse HEAD) so mstar lint --type decisions passes.`);
      }
    }
  }
  return ok(commandId, {
    harnessDir,
    notesDir,
    created,
    skipped,
    ...(warnings.length > 0 ? { warnings } : {}),
  });
}

async function resolveHarnessPaths(commandId: string, input: { path?: string }, context: InvocationContext): Promise<CommandEnvelope> {
  // see packages/commands/src/families/launch-workspace.ts
  // On a connection that declared no workspace the invocation directory is
  // the MCP server's LAUNCH directory (the host's checkout), which says
  // nothing about the caller's workspace: deriving harness/workflow/
  // project/review paths from it would answer about an unrelated project.
  // The start directory is then a required, absolute input.
  const unnamedStart = launchDirectoryRefusal(commandId, context, {
    fields: [{ field: "path", subject: "the start directory", value: input.path }],
  });
  if (unnamedStart !== undefined) return unnamedStart;
  const startDir = input.path === undefined ? context.cwd : resolveCliPath(input.path, context.cwd);
  // see packages/engine/src/kernel/path.ts
  // The `.agents/<kind>/` default belongs to the checkout, never to the
  // harness's parent: a harness configured outside the repository (or
  // nested below it) would otherwise place the created corpus beside
  // itself, where nobody can commit it. Git's top level is the checkout;
  // outside Git the start directory is the only identity available.
  const repoRoot = probeCheckoutRoot(startDir) ?? startDir;
  // see packages/engine/src/kernel/path.ts
  // `controlRoot` is a HARNESS dir, not a workspace boundary; feeding it
  // as `workspaceRoot` makes the resolver refuse the very harness it
  // sits inside (the boundary contains the answer). Resolve from the
  // start directory alone, as the contract's canonical form does.
  const { harnessDir, controlRoot, controlHarnessDir, linkedWorktree, control, unavailable } = controlFacts(startDir);
  // see packages/engine/src/kernel/path.ts
  // A linked checkout whose main worktree cannot be read must not fall
  // back to local artifacts — misreporting the worktree's own directory
  // as the process root is the confusion this command exists to remove.
  if (unavailable !== undefined) {
    return refusalEnvelope({ command: commandId, status: "refused", code: unavailable.code, exitCode: 1, message: `the checkout cannot read its control root`, details: {
        startDir, harnessDir: null, specsDir: null, decisionsDir: null, runsDir: null, notesDir: null, reviewDir: null, ...control, local: { harnessDir },
    } , recovery: "From the main worktree: run mstar status snapshot; or run mstar harness paths and use its controlHarnessDir."});
  }
  if (linkedWorktree && controlRoot !== null) {
  // see packages/engine/src/kernel/path.ts
    // In a linked checkout the local probe is the worktree's own
    // directory (tracked plugin dirs, usually not a harness at all);
    // the process documents live at the control harness.
    if (controlHarnessDir === null) {
      return refusalEnvelope({ command: commandId, status: "refused", code: "path.harness-not-found", exitCode: 1, message: `no control harness dir found for the linked checkout ${startDir} (control root ${controlRoot})`, details: {
        startDir, harnessDir: null, specsDir: null, decisionsDir: null, runsDir: null, notesDir: null, reviewDir: null, ...control, local: { harnessDir },
      } , recovery: "From the main worktree: run mstar harness init; or run mstar harness paths and use its controlHarnessDir."});
    }
  // see docs/specs/architecture/collaboration-authority.md
    // Two owners: gitignored process state follows the control harness,
    // tracked results follow the checkout that carries the branch. The
    // `.mstarc` declaration is read from the main harness (single config
    // source) and applied to the caller checkout only where the path is
    // committable there — the rule `path check` enforces.
    const trackedBase = probeCheckoutRoot(startDir) ?? controlRoot;
    return ok(commandId, {
      startDir,
  // see packages/engine/src/kernel/path.ts
      // `harnessDir` stays the process root: a caller appending
      // `plans/` lands at the process documents. Tracked results are
      // answered explicitly below.
      harnessDir: controlHarnessDir,
      specsDir: resolveTrackedResultDir(trackedBase, controlHarnessDir, "specsDir"),
      knowledgeDir: resolveTrackedResultDir(trackedBase, controlHarnessDir, "knowledgeDir"),
      adrDir: resolveTrackedResultDir(trackedBase, controlHarnessDir, "adrDir"),
      decisionsDir: resolveTrackedResultDir(trackedBase, controlHarnessDir, "decisionsDir"),
      runsDir: resolveRunsDir(controlRoot),
      notesDir: resolveNotesDir(controlRoot),
      reviewDir: resolveReviewDir(controlRoot),
      collaboration: collaborationDiagnostic({ harnessDir: controlHarnessDir, checkoutRoot: controlRoot }),
      language: resolveLanguagePreferences({ harnessDir: controlHarnessDir, repoRoot: trackedBase, processRepoRoot: controlRoot, userHome: localUserHome(), env: process.env }),
      ...control,
      local: {
        harnessDir,
        specsDir: harnessDir === null ? null : resolveSpecsDir(harnessDir, { create: false, repoRoot }),
        knowledgeDir: harnessDir === null ? null : resolveKnowledgeDir(harnessDir, { create: false, repoRoot }),
        adrDir: harnessDir === null ? null : resolveAdrDir(harnessDir, { create: false, repoRoot }),
        decisionsDir: harnessDir === null ? null : resolveDecisionsDir(harnessDir, { create: false, repoRoot }),
        runsDir: harnessDir === null ? null : resolveRunsDir(startDir),
        notesDir: harnessDir === null ? null : resolveNotesDir(startDir),
        reviewDir: harnessDir === null ? null : resolveReviewDir(startDir),
      },
    });
  }
  if (harnessDir === null) {
    return refusalEnvelope({ command: commandId, status: "refused", code: "path.harness-not-found", exitCode: 1, message: `no harness dir found from ${startDir}${controlRoot === null ? "" : ` (control root ${controlRoot})`}`, details: {
      startDir, harnessDir: null, specsDir: null, decisionsDir: null, runsDir: null, notesDir: null, reviewDir: null, ...control,
    } , recovery: "Set the starting path to a directory inside an existing harness. Run mstar harness paths."});
  }
  return ok(commandId, {
    startDir,
    harnessDir,
    specsDir: resolveSpecsDir(harnessDir, { create: false, repoRoot }),
    knowledgeDir: resolveKnowledgeDir(harnessDir, { create: false, repoRoot }),
    adrDir: resolveAdrDir(harnessDir, { create: false, repoRoot }),
    decisionsDir: resolveDecisionsDir(harnessDir, { create: false, repoRoot }),
    runsDir: resolveRunsDir(startDir),
    notesDir: resolveNotesDir(startDir),
    reviewDir: resolveReviewDir(startDir),
    collaboration: collaborationDiagnostic({ harnessDir, checkoutRoot: controlRoot ?? startDir }),
    language: resolveLanguagePreferences({ harnessDir, repoRoot, userHome: localUserHome(), env: process.env }),
    ...control,
  });
}

async function checkHarnessPaths(commandId: string, input: { path?: string }, context: InvocationContext): Promise<CommandEnvelope> {
  // see packages/commands/src/families/launch-workspace.ts
  // Same launch-directory rule as path resolution: an unnamed start path
  // would answer about the host's checkout instead of the caller's.
  const unnamedStart = launchDirectoryRefusal(commandId, context, {
    fields: [{ field: "path", subject: "the path to check", value: input.path }],
  });
  if (unnamedStart !== undefined) return unnamedStart;
  const startDir = input.path === undefined ? context.cwd : resolveCliPath(input.path, context.cwd);
  if (input.path !== undefined) {
  // see packages/engine/src/domains/run/path-check.ts
    // The verdict comes from Git state; the resolved result dirs only
    // decide whether an ignored-but-legal path also earns the warning.
    // The anchor is the nearest existing directory — Git and the harness
    // probe both need a real path, and the target may not exist.
    const anchor = nearestExistingDir(startDir);
    const facts = controlFacts(anchor);
    const { controlRoot } = facts;
    const processHarness = facts.controlHarnessDir ?? facts.harnessDir;
  // see packages/engine/src/domains/run/path-check.ts
    // The caller is the invoker, not the named target: a committable path
    // checked from a linked checkout that lives in the control checkout
    // belongs to the wrong checkout. Outside Git the target's own
    // checkout is the only identity available.
    const callerCheckoutRoot = probeCheckoutRoot(context.cwd) ?? probeCheckoutRoot(anchor);
    const trackedHarness = trackedHarnessOf(callerCheckoutRoot);
    const resultDirs =
      callerCheckoutRoot === null || processHarness === null
        ? []
        : [
            resolveTrackedResultDir(callerCheckoutRoot, processHarness, "specsDir"),
            resolveTrackedResultDir(callerCheckoutRoot, processHarness, "knowledgeDir"),
            resolveTrackedResultDir(callerCheckoutRoot, processHarness, "adrDir"),
            resolveTrackedResultDir(callerCheckoutRoot, processHarness, "decisionsDir"),
          ];
    const probe = probePathOwnership(
      { path: startDir, result: isResultPath(startDir, resultDirs), ...(input.path.endsWith("/") ? { kind: "directory" as const } : {}) },
      controlRoot,
      callerCheckoutRoot,
    );
    const warning = pathOwnershipWarning(probe);
    return pathCheckEnvelope(
      commandId,
      { startDir, trackedHarness, controlRoot, callerCheckoutRoot, result: probe.result, ignored: probe.ignored, checkoutRoot: probe.checkoutRoot },
      probe.code === null ? [] : [probe],
      warning === null ? [] : [warning],
      true,
    );
  }
  const { harnessDir, controlRoot, controlHarnessDir, linkedWorktree, control, unavailable } = controlFacts(startDir);
  if (unavailable !== undefined) {
    return refusalEnvelope({ command: commandId, status: "refused", code: unavailable.code, exitCode: 1, message: `the checkout cannot read its control root`, details: {
      startDir, ...control, checked: [],
    } , recovery: "From the main worktree: run mstar status snapshot; or run mstar harness paths and use its controlHarnessDir."});
  }
  // see docs/specs/architecture/collaboration-authority.md
  // The two domains have different owners. Ignored harness files live in
  // the control harness (unchanged by path resolution). Committable
  // results live in the CALLER's checkout: a linked worktree shares the
  // control harness for ignored state, but its results must be committed
  // from the branch it carries, so resolving them from the control
  // harness would check the wrong checkout and bless results the caller
  // never has.
  const processHarness = linkedWorktree && controlRoot !== null ? controlHarnessDir : harnessDir;
  if (processHarness === null) {
    return refusalEnvelope({ command: commandId, status: "refused", code: "path.harness-not-found", exitCode: 1, message: `no harness dir found from ${startDir}${controlRoot === null ? "" : ` (control root ${controlRoot})`}`, details: {
      startDir, ...control, checked: [],
    } , recovery: "From the main worktree: run mstar harness init; or run mstar harness paths and use its controlHarnessDir."});
  }
  const callerCheckoutRoot = probeCheckoutRoot(startDir);
  // see packages/engine/src/kernel/path.ts
  // Without a probed harness the caller checkout still names a result
  // base; it is only a probe base — nothing is created there.
  const trackedHarness = trackedHarnessOf(callerCheckoutRoot);
  const specsDir = callerCheckoutRoot === null ? null : resolveTrackedResultDir(callerCheckoutRoot, processHarness, "specsDir");
  const knowledgeDir = callerCheckoutRoot === null ? null : resolveTrackedResultDir(callerCheckoutRoot, processHarness, "knowledgeDir");
  const adrDir = callerCheckoutRoot === null ? null : resolveTrackedResultDir(callerCheckoutRoot, processHarness, "adrDir");
  const decisionsDir = callerCheckoutRoot === null ? null : resolveTrackedResultDir(callerCheckoutRoot, processHarness, "decisionsDir");
  const notesDir = resolveNotesDir(processHarness, { harnessDir: processHarness });
  const targets: PathOwnershipTarget[] = [
  // see packages/engine/src/domains/run/path-check.ts
    // The result marking only adds the ignored-result warning.
    ...[specsDir, knowledgeDir, adrDir, decisionsDir].flatMap((dir) => (dir === null ? [] : [{ path: dir, result: true }])),
    { path: resolvePlanDir(processHarness) },
  // see packages/engine/src/kernel/path.ts
    // The per-plan join makes `dirname` the SDD base, declaration included.
    { path: path.dirname(resolveSddDir(processHarness, "path-check")) },
    { path: resolveIterationDir(processHarness) },
    { path: resolveRunsDir(processHarness, { harnessDir: processHarness }) },
    { path: notesDir, kind: "directory" as const },
    { path: resolveReviewDir(processHarness, { harnessDir: processHarness }) },
  ].map((target) => ({ ...target, kind: "directory" as const }));
  // see docs/specs/architecture/store-authority.md
  // The execution store is a file at the harness root.
  const check = checkPathOwnership(targets, controlRoot, callerCheckoutRoot);
  const notesProbe = probePathOwnership({ path: notesDir, kind: "directory" }, controlRoot, callerCheckoutRoot);
  const notesFindings: PathCheckFinding[] =
    notesProbe.ignored === false
      ? [{
          ...notesProbe,
          code: "path.notes-not-ignored",
          severity: "high",
          message: `{NOTES_DIR} ${notesDir} is not Git-ignored; local notes must stay out of Git`,
          fix: "Add the notes path to .gitignore or declare a Git-ignored notes_dir in .mstarc.",
        }]
      : [];
  return pathCheckEnvelope(
    commandId,
    {
      startDir,
      controlRoot,
      callerCheckoutRoot,
      linkedWorktree,
      trackedHarness,
      processHarness,
      specsDir,
      knowledgeDir,
      adrDir,
      decisionsDir,
      notesDir,
      checked: targets,
    },
    [...check.findings, ...notesFindings],
    check.warnings,
    false,
  );
}

async function handleHarnessConfig(
  commandId: string,
  input: { scope?: "project" | "global"; processLang?: string; harness?: string },
  context: InvocationContext,
  refusalContext?: LayoutRefusalContext,
): Promise<CommandEnvelope> {
  const scope = input.scope ?? "project";
  if (refusalContext !== undefined) refusalContext.scope = scope;
  const userHome = localUserHome();
  const explicitHarness = input.harness !== undefined && input.harness.trim() !== "" ? input.harness : undefined;
  let harnessDir: string | null = null;
  let repoRoot: string | null = null;
  let processRepoRoot: string | null = null;

  if (scope === "project") {
    if (explicitHarness !== undefined) {
      harnessDir = resolveCliPath(explicitHarness, context.cwd);
      repoRoot = probeCheckoutRoot(harnessDir) ?? path.dirname(harnessDir);
      processRepoRoot = repoRoot;
    } else {
      const unnamedRoot = launchDirectoryRefusal(commandId, context, {
        fields: [{ field: "harness", subject: "the project harness directory", value: explicitHarness }],
      });
      if (unnamedRoot !== undefined) return unnamedRoot;
      const facts = controlFacts(context.cwd);
      harnessDir = facts.linkedWorktree && facts.controlRoot !== null ? facts.controlHarnessDir : facts.harnessDir;
      repoRoot = probeCheckoutRoot(context.cwd) ?? facts.controlRoot ?? context.cwd;
      processRepoRoot = facts.linkedWorktree && facts.controlRoot !== null ? facts.controlRoot : repoRoot;
    }
  } else if (explicitHarness !== undefined) {
    harnessDir = resolveCliPath(explicitHarness, context.cwd);
    repoRoot = probeCheckoutRoot(harnessDir) ?? path.dirname(harnessDir);
    processRepoRoot = repoRoot;
  } else if (!context.launchDirectory) {
    const facts = controlFacts(context.cwd);
    harnessDir = facts.linkedWorktree && facts.controlRoot !== null ? facts.controlHarnessDir : facts.harnessDir;
    repoRoot = probeCheckoutRoot(context.cwd) ?? facts.controlRoot ?? context.cwd;
    processRepoRoot = facts.linkedWorktree && facts.controlRoot !== null ? facts.controlRoot : repoRoot;
  }

  const targetFile =
    scope === "global"
      ? path.join(path.resolve(userHome), GLOBAL_CONFIG_DIR, LOCAL_CONFIG_FILE)
      : harnessDir === null
        ? null
        : path.join(harnessDir, LOCAL_CONFIG_FILE);

  if (refusalContext !== undefined && targetFile !== null) {
    refusalContext.targetFile = targetFile;
  }

  if (input.processLang === undefined) {
    const language = resolveLanguagePreferences({ harnessDir, repoRoot, processRepoRoot, userHome, env: process.env });
    return ok(commandId, { scope, updated: false, targetFile, language });
  }

  if (scope === "project" && (harnessDir === null || targetFile === null)) {
    return refusalEnvelope({
      command: commandId,
      status: "refused",
      code: "path.harness-not-found",
      exitCode: 1,
      message: `no harness dir found from ${context.cwd}`,
      recovery: "Run mstar harness init first, or pass --harness <path> pointing to an existing harness directory.",
    });
  }

  if (scope === "project" && explicitHarness !== undefined && !isExistingDir(harnessDir!)) {
    return refusalEnvelope({
      command: commandId,
      status: "refused",
      code: "path.harness-not-found",
      exitCode: 1,
      message: `harness dir does not exist: ${harnessDir}`,
      details: { harnessDir, scope, targetFile },
      recovery: "Run mstar harness init to create the harness directory, or run mstar harness paths to locate an existing one.",
    });
  }

  // see packages/engine/src/kernel/language.ts — validate non-target layers
  // before writing so a refusal leaves disk untouched while repairing a
  // corrupted target config.ini remains possible.
  validateLanguageConfigForWrite({
    harnessDir,
    repoRoot,
    processRepoRoot,
    userHome,
    env: process.env,
    explicitProcess: input.processLang as ProcessLanguage,
    targetScope: scope,
  });
  writeProcessLanguageConfig(targetFile!, input.processLang as ProcessLanguage);
  const language = resolveLanguagePreferences({ harnessDir, repoRoot, processRepoRoot, userHome, env: process.env });
  return ok(commandId, { scope, updated: true, targetFile, language });
}

export function getLocalCommandDefinitions(): readonly CommandDefinition[] {
  return [
    command("harness.init", {
      cli: {
        path: ["harness", "init"],
        arguments: [{ key: "path", required: false, variadic: false }],
        options: [
          { key: "decisions", flags: "--decisions", required: false, help: "Opt-in: also seed the static .agents/skills/project-decision/SKILL.md router and {DECISIONS_DIR}/ starter documents (existing files are kept; unpinned sync_commit is pinned on rerun)." },
          { key: "refreshSkills", flags: "--refresh-skills", required: false, help: "Overwrite the static built-in .agents/skills templates with the current CLI templates (corpus-discovery always; project-decision with --decisions; design-system when a design surface exists); refuses symlinked targets." },
        ],
      },
      input: z.object({ path: z.string().min(1).optional(), decisions: z.boolean().optional(), refreshSkills: z.boolean().optional() }),
      effects: ["write"],
      description: "Create the harness directories and local notes directory (pass --decisions to opt in to the project-decision router skill and {DECISIONS_DIR}/ corpus; pass --refresh-skills to update static built-in .agents/skills templates); then run mstar harness sync-agents --apply and mstar setup --check.",
      async execute(input, context) {
        return withLayoutRefusal("harness.init", () => scaffoldHarnessAt("harness.init", input, context));
      },
    }),
    command("harness.paths", {
      cli: {
        path: ["harness", "paths"], arguments: [{ key: "path", required: false, variadic: false }],
        options: [{ key: "check", flags: "--check", required: false, help: "Verify ownership instead of resolving: Git-ignored files must live in the control checkout and committable results in the caller's checkout." }],
      },
      input: z.object({ path: z.string().min(1).optional(), check: z.boolean().optional() }),
      effects: ["read"],
      description: "Resolve harness, specs, knowledge, adr, decisions, workflow, notes and review directories from a start directory; --check verifies their ownership from Git state and that notes are Git-ignored.",
      async execute(input, context) {
        return withLayoutRefusal("harness.paths", () =>
          input.check === true ? checkHarnessPaths("harness.paths", input, context) : resolveHarnessPaths("harness.paths", input, context),
        );
      },
    }),
    command("harness.sync-agents", {
      cli: {
        path: ["harness", "sync-agents"],
        arguments: [],
        options: [
          { key: "projectDir", flags: "--project-dir <abs>", required: false, help: "Target repository root (defaults to the invocation workspace directory)." },
          { key: "apply", flags: "--apply", required: false, help: "Write the updated marker block to root AGENTS.md (default is dry-run preview)." },
        ],
      },
      input: z.object({
        projectDir: z.string().min(1).optional(),
        apply: z.boolean().optional(),
      }).strict(),
      effects: ["read", "write"],
      description: "Preview (default dry-run) or apply (--apply) the idempotent <!-- mstar:repo-skills:start/end --> index block in repository-root AGENTS.md (distinct from .agents/AGENTS.md harness-layer notes). Lists only regular project-local .agents/skills/*/SKILL.md directories, rejects symlinks, includes zero plugin skills, and never touches CLAUDE.md.",
      async execute(input, context) {
        const commandId = "harness.sync-agents";
        const unnamedRoot = launchDirectoryRefusal(commandId, context, {
          fields: [{ field: "projectDir", subject: "the target project directory", value: input.projectDir }],
        });
        if (unnamedRoot !== undefined) return unnamedRoot;
        const targetRoot = input.projectDir === undefined
          ? context.cwd
          : resolveCliPath(input.projectDir, context.cwd);
        if (!isExistingDir(targetRoot)) {
          return refusalEnvelope({
            command: commandId,
            status: "refused",
            code: "harness.sync-agents.invalid-dir",
            exitCode: 1,
            message: `target project directory does not exist or is not a directory: ${targetRoot}`,
            details: { projectDir: targetRoot },
            recovery: "Pass an existing repository root directory to mstar harness sync-agents --project-dir <abs> (add --apply to write root AGENTS.md).",
          });
        }
        const result = syncAgentsRepoSkillsIndex(targetRoot, { apply: input.apply === true });
        if (result.reason === "symlink-refused") {
          return refusalEnvelope({
            command: commandId,
            status: "refused",
            code: "harness.sync-agents.symlink-refused",
            exitCode: 1,
            message: `refusing to sync through symlink: ${result.targetPath}`,
            details: { projectDir: targetRoot, targetPath: result.targetPath },
            recovery: "Replace the symlinked root AGENTS.md or .agents/skills directory with a regular file/directory, then rerun mstar harness sync-agents --project-dir <abs> --apply.",
          });
        }
        if (result.reason === "markers-invalid") {
          return refusalEnvelope({
            command: commandId,
            status: "refused",
            code: "harness.sync-agents.markers-invalid",
            exitCode: 1,
            message: "root AGENTS.md contains unbalanced or out-of-order mstar:repo-skills markers",
            details: { projectDir: targetRoot, targetPath: result.targetPath },
            recovery: "Ensure root AGENTS.md has at most one <!-- mstar:repo-skills:start --> followed by <!-- mstar:repo-skills:end -->, then rerun mstar harness sync-agents --project-dir <abs> --apply.",
          });
        }
        return ok(commandId, {
          projectDir: targetRoot,
          targetPath: result.targetPath,
          applied: result.applied,
          changed: result.changed,
          mode: result.mode,
          skills: result.skills,
          preview: result.preview,
          diff: result.diff,
          ...(input.apply !== true
            ? { note: "Dry-run only; rerun with --apply to write root AGENTS.md (never touches CLAUDE.md or .agents/AGENTS.md)." }
            : !result.changed
              ? { note: "Already in sync; root AGENTS.md unchanged." }
              : {}),
        });
      },
    }),
    command("harness.config", {
      cli: {
        path: ["harness", "config"],
        arguments: [],
        options: [
          { key: "scope", flags: "--scope <scope>", required: false, help: "Target config scope: project (default) or global." },
          { key: "processLang", flags: "--process-lang <lang>", required: false, help: "Set process language preference (auto, zh, or en) in the selected config.ini." },
          { key: "harness", flags: "--harness <path>", required: false, help: "Override the project harness directory." },
        ],
      },
      input: z.object({
        scope: z.enum(["project", "global"]).optional(),
        processLang: z.string().min(1).optional(),
        harness: z.string().optional(),
      }),
      effects: ["read", "write"],
      description: "Read effective two-lane language preferences or write [language].process to project or global config.ini without modifying tracked .mstarc.",
      async execute(input, context) {
        const refusalContext: LayoutRefusalContext = { scope: input.scope ?? "project" };
        return withLayoutRefusal(
          "harness.config",
          () => handleHarnessConfig("harness.config", input, context, refusalContext),
          refusalContext,
        );
      },
    }),
    command("doctor", {
      cli: {
        path: ["doctor"], arguments: [],
        options: [
          { key: "target", flags: "--target <target>", required: false, help: "Host target to diagnose; defaults to auto-detect." },
          { key: "scope", flags: "--scope <scope>", required: false, help: "Target scope: project (default; omp defaults to global) or global." },
        ],
      },
      input: z.object({
        target: z.enum(doctorTargets).optional(),
        scope: z.enum(["global", "project"]).optional(),
      }),
      effects: ["read"],
      description: "Validate Morning Star setup for one or auto-detected supported host target(s).",
      async execute(input, context) {
        const diagnoseSingleTarget = async (
          target: DoctorTarget,
          scope: DoctorScope,
        ): Promise<CommandEnvelope> => {
          const projectRoot = projectRootAt(context.cwd);
          const result = await diagnose(target, scope, projectRoot, context.versions.cli ?? null);
          // see packages/commands/src/host-health/mcp.ts — MCP configs are global by default;
          // project-scoped OpenCode uses the project's opencode.json, while dsh uses its profile.
          const projectOpencodeMcpPath = target === "opencode" && scope === "project"
            ? path.join(projectRoot, "opencode.json")
            : undefined;
          // see packages/commands/src/host-health/mcp.ts — other-scope recovery commands.
          const otherScope = scope === "project" ? "global" : "project";
          const otherScopeDoctorCommand = `mstar doctor --target opencode --scope ${otherScope}`;
          const otherScopeInitCommand = `mstar init --target opencode --scope ${otherScope}`;
          const mcpHealth = (() => {
            if (target === "dsh") return diagnoseMcpTarget("dsh", resolveDshProfileDir());
            const direct = diagnoseMcpTarget(target, os.homedir(), undefined, {
              ...(target === "omp" && result.location !== harnessRepoPath
                ? { ompPluginConfig: path.join(result.location, "mcp.json"), expectedCliVersion: context.versions.cli }
                : {}),
              ...(projectOpencodeMcpPath === undefined ? {} : { configFilePath: projectOpencodeMcpPath }),
              ...(target === "opencode" ? { requireNestedV2Shape: true } : {}),
              otherScopeDoctorCommand,
              otherScopeInitCommand,
            });
            if (target === "agy" && direct.status !== "aligned") {
              const pluginMcpPath = path.join(result.location, "mcp_config.json");
              if (fs.existsSync(pluginMcpPath)) {
                return {
                  ...diagnoseMcpTarget("agy", os.homedir(), undefined, { configFilePath: pluginMcpPath }),
                  notes: [...direct.errors.map((error) => `Host-level MCP config: ${error}`)],
                };
              }
            }
            return direct;
          })();
          // see packages/commands/src/host-health/opencode-v2.ts — OpenCode V2 needs native node:sqlite
          // (Node >= the declared floor); probe PATH independently of this process runtime.
          const pluginRuntimeErrors: string[] = [];
          const v2Floor = OPENCODE_V2_NODE_FLOOR;
          if (target === "opencode" && v2Floor === null) {
            pluginRuntimeErrors.push(
              "OpenCode V2 plugin requires a Node with native node:sqlite, but this CLI resolves no declared floor " +
                "(its manifest declares no `engines.node`), so the PATH node was not checked. " +
                "Reinstall the CLI (`npm i -g @mstar-harness/cli`) so the manifest that declares the floor is reachable.",
            );
          } else if (target === "opencode" && v2Floor !== null) {
            const nodeProbe = probePathNodeRuntime();
            if (nodeProbe.unverifiedCause !== null) {
              pluginRuntimeErrors.push(
                "OpenCode V2 plugin requires Node >=" + v2Floor + " on PATH (node:sqlite); " + nodeProbe.unverifiedCause + ".",
              );
            } else if (compareSemver(nodeProbe.version, v2Floor) < 0) {
              pluginRuntimeErrors.push(
                "OpenCode V2 plugin requires Node >=" + v2Floor + " (node:sqlite); the PATH node reports " + nodeProbe.version + ".",
              );
            }
          }
          const home = os.homedir();
          const activeAgents = target === "agy"
            ? validateAgyAgentFiles(
                path.join(home, ".mstar", "harness", "agy", "agents"),
                scope === "global" ? agyAgentsRoot(home) : path.join(projectRoot, ".agents", "agents"),
                scope,
              )
            : target === "codex"
              ? validateCodexAgentFiles(
                  path.join(home, ".mstar", "harness", "codex", "agents"),
                  scope === "global" ? path.join(home, ".codex", "agents") : path.join(projectRoot, ".codex", "agents"),
                  scope,
                )
              : [];
          const hasActiveAgents = activeAgents.length > 0;
          const retiredAgents = collectRetiredAgentFindings(target, scope, projectRoot);
          const hasRetiredAgents = retiredAgents.length > 0;
          const errors = [...result.errors, ...mcpHealth.errors, ...pluginRuntimeErrors, ...activeAgents, ...retiredAgents];
          const data = {
            ...result,
            errors,
            ...(hasActiveAgents ? { activeAgents } : {}),
            ...(hasRetiredAgents ? { retiredAgents } : {}),
            notes: [...result.notes, ...mcpHealth.notes],
            mcpHealth,
            target,
            scope,
            // see packages/commands/src/host-health/plugin-version-alignment.ts — transport owns
            // per-host discovery; absent hook degrades to the not-installed note.
            pluginVersionNote: formatPluginVersionDoctorNote(
              target,
              context.versions.cli ?? "unknown",
              context.effects.detectPluginVersion?.({ target, scope }) ?? null,
            ),
          };
          return errors.length === 0
            ? ok("doctor", data)
            : refusalEnvelope({
                command: "doctor",
                status: "refused",
                code: "doctor.unhealthy",
                exitCode: 1,
                message: `${errors.length} issue(s)`,
                details: data,
                recovery: doctorRecovery(target, scope, hasActiveAgents || hasRetiredAgents),
              });
        };

        // The project scope refuses an undeclared launch directory; the global
        // scope reads the host installation. see docs/specs/architecture/object-first-command-surface.md
        if (input.target !== undefined) {
          const scope: DoctorScope = input.scope ?? (input.target === "omp" ? "global" : "project");
          const unnamedProject = scope === "project"
            ? launchDirectoryRefusal("doctor", context, { subject: "the project root this diagnosis reads" })
            : undefined;
          if (unnamedProject !== undefined) return unnamedProject;
          return diagnoseSingleTarget(input.target, scope);
        }

        const unnamedProject = input.scope !== "global"
          ? launchDirectoryRefusal("doctor", context, { subject: "the project root this diagnosis reads" })
          : undefined;
        if (unnamedProject !== undefined) return unnamedProject;
        const resolvedProjectRoot = projectRootAt(context.cwd);
        const detected = detectDoctorTargets({
          projectRoot: resolvedProjectRoot,
          scope: input.scope,
        });
        if (detected.length === 0) {
          const undetectedMessage = input.scope === undefined
            ? "No configured Morning Star host target was detected in this project or home directory."
            : `No configured Morning Star host target was detected for --scope ${input.scope}.`;
          return refusalEnvelope({
            command: "doctor",
            status: "refused",
            code: "doctor.target-undetected",
            exitCode: 1,
            message: undetectedMessage,
            details: {
              detectedTargets: [],
              supportedTargets: [...doctorTargets],
              projectRoot: resolvedProjectRoot,
              ...(input.scope === undefined ? {} : { scope: input.scope }),
            },
            recovery: "Specify a host target explicitly: mstar doctor --target <target> --scope <project|global> (supported targets are listed in details.supportedTargets).",
          });
        }
        if (detected.length === 1) {
          const single = detected[0]!;
          return diagnoseSingleTarget(single.target, single.scope);
        }
        const results = [];
        for (const entry of detected) {
          const envelope = await diagnoseSingleTarget(entry.target, entry.scope);
          results.push({ target: entry.target, scope: entry.scope, status: envelope.status, exitCode: envelope.exitCode, result: envelope });
        }
        const unhealthy = results.filter((entry) => entry.exitCode !== 0);
        const details = { detectedTargets: detected, results };
        if (unhealthy.length === 0) return ok("doctor", details);
        const names = unhealthy.map((entry) => `${entry.target} (${entry.scope})`).join(", ");
        return refusalEnvelope({
          command: "doctor",
          status: "refused",
          code: "doctor.unhealthy",
          exitCode: 1,
          message: `${unhealthy.length} of ${results.length} detected target(s) reported issues: ${names}`,
          details,
          recovery: "Inspect the reported targets individually with `mstar doctor --target <target> --scope <scope>` and resolve each finding.",
        });
      },
    }),
    command("host.plugin", {
      cli: { path: ["host", "plugin"], arguments: [], options: [{ key: "root", flags: "--root <path>", required: false }] },
      input: z.object({ root: z.string().optional() }),
      effects: ["validate"],
      description: "Validate a plugin package against Agent Plugins v1.0.0.",
      async execute(input, context) {
        // An omitted root is the caller-named invocation workspace; on a connection
        // that declared no workspace the launch directory is the host checkout.
        // see docs/specs/architecture/object-first-command-surface.md
        const unnamedRoot = launchDirectoryRefusal("host.plugin", context, {
          fields: [{ field: "root", subject: "the plugin package", value: input.root }],
        });
        if (unnamedRoot !== undefined) return unnamedRoot;
        const root = pluginRoot(input.root, context.cwd);
        const result = validateAgentPlugin(root);
        return result.ok
          ? ok("host.plugin", { root, ...result })
          : refusalEnvelope({ command: "host.plugin", status: "refused", code: "plugin.invalid", exitCode: 1, message: result.errors.join("\n"), details: { root, ...result } , recovery: "Correct the plugin package errors listed in the validation report. Run mstar host plugin."});
      },
    }),
    command("host.detect", {
      cli: { path: ["host", "detect"], arguments: [], options: [{ key: "signals", flags: "--signals <list>", required: true }] },
      input: z.object({ signals: z.string().min(1) }),
      effects: ["read"],
      description: "Detect the active host from explicit identity or comma-separated tool-shape signals.",
      async execute(input) {
        const signals = input.signals.split(",").map((signal) => signal.trim()).filter((signal) => signal !== "");
        if (signals.length === 0) return refusalEnvelope({ command: "host.detect", status: "usage", code: "command.invalid-input", exitCode: 2, message: "usage: host detect --signals <comma-list>" });
        const unknown = signals.find((signal) => !hostSignals.includes(signal as (typeof hostSignals)[number]));
        if (unknown !== undefined) return refusalEnvelope({ command: "host.detect", status: "usage", code: "command.invalid-input", exitCode: 2, message: `unknown signal ${JSON.stringify(unknown)} \u2014 accepted: ${hostSignals.join(", ")}` });
        return ok("host.detect", { host: detectHost(signals as ToolSignal[]) });
      },
    }),
    command("host.skill-root", {
      cli: {
        path: ["host", "skill-root"], arguments: [],
        options: [
          { key: "host", flags: "--host <id>", required: true },
          { key: "skill", flags: "--skill <name>", required: true },
          { key: "rel", flags: "--rel <path>", required: false },
        ],
      },
      input: z.object({ host: z.string().min(1), skill: z.string().min(1), rel: z.string().optional() }),
      effects: ["read"],
      description: "Resolve the loaded skill root for a host.",
      async execute(input) {
        if (!hostIds.includes(input.host as (typeof hostIds)[number])) return refusalEnvelope({ command: "host.skill-root", status: "usage", code: "command.invalid-input", exitCode: 2, message: `unknown host ${JSON.stringify(input.host)}` });
        return ok("host.skill-root", { root: resolveSkillRoot(input.host as HostId, { skill: input.skill, rel: input.rel }) });
      },
    }),
  ];
}
