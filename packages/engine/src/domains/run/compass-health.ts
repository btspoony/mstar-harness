/**
 * see skills/mstar-knowledge/references/regression-promotion-loop.md —
 * Read-only compass and subsystem health miner: inspects `.agents/skills/{design-principles,project-goals}/SKILL.md`,
 * checks `sync_commit` drift via the shared kernel helper, summarizes decision overrides and planboard counts,
 * and emits zero-write `mstar planboard add` suggestions.
 */
import { closeSync, constants, lstatSync, openSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { extractFrontmatterAndBody } from "../../kernel/document-frontmatter.js";
import { cellText, compassTable } from "../../kernel/markdown-table.js";
import { extractSyncCommit, resolveSyncCommitDrift, type SyncCommitResolution } from "../../kernel/sync-commit.js";
import { scanDecisionOverrides } from "./drift-miner.js";

const COMPASS_LINE_ADVISORY = 80;

export type CompassSkillId = "design-principles" | "project-goals";

export type CompassFileHealth = Readonly<{
  id: CompassSkillId;
  path: string;
  exists: boolean;
  lineCount: number | null;
  syncCommit: string | null;
  syncStatus: SyncCommitResolution["status"] | "absent";
  stalePaths: readonly string[];
  detail: string;
}>;

export type ProjectGoalSubsystem = Readonly<{
  subsystem: string;
  goal: string;
  guardrail: string;
  gatePointer: string;
  status?: string;
  target?: string;
}>;

export type CompassHealthFinding = Readonly<{
  code: string;
  severity: "advisory" | "warning";
  path: string;
  message: string;
}>;

export type PlanboardCandidateSuggestion = Readonly<{
  title: string;
  reason: string;
  suggestedCommand: string;
}>;

export type CompassPlanboardSummary = Readonly<{
  present: boolean;
  openCandidates: number;
  capturedCount: number;
  grammarFindingsCount: number;
}>;

export type CompassHealthInput = Readonly<{
  projectDir: string;
  harnessRoot?: string;
  headShaOverride?: string | null;
  planboard?: CompassPlanboardSummary;
}>;

export type CompassHealthResult = Readonly<{
  projectDir: string;
  compasses: readonly CompassFileHealth[];
  subsystems: readonly ProjectGoalSubsystem[];
  findings: readonly CompassHealthFinding[];
  decisionOverrideSummary: Readonly<{
    scanned: boolean;
    decisionsScanned: number;
    overrideCount: number;
  }>;
  planboardSummary: CompassPlanboardSummary | null;
  planboardCandidates: readonly PlanboardCandidateSuggestion[];
}>;

export class CompassHealthError extends Error {
  readonly code: string;
  readonly recovery: string;

  constructor(code: string, message: string, recovery: string) {
    super(message);
    this.name = "CompassHealthError";
    this.code = code;
    this.recovery = recovery;
  }
}

type ReadCompassOutcome =
  | { kind: "absent"; relPath: string }
  | { kind: "present"; relPath: string; content: string };

function readCompassNoFollow(projectDir: string, id: CompassSkillId): ReadCompassOutcome {
  const segments = [".agents", "skills", id, "SKILL.md"];
  const relPath = segments.join("/");
  let current = projectDir;
  for (let index = 0; index < segments.length; index += 1) {
    current = join(current, segments[index]!);
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { kind: "absent", relPath };
      }
      throw new CompassHealthError(
        "audit.health.compass-unreadable",
        `Compass path unreadable: ${segments.slice(0, index + 1).join("/")}`,
        "Restore read access to .agents/skills/ under the project root, then rerun mstar audit health.",
      );
    }
    if (stat.isSymbolicLink()) {
      throw new CompassHealthError(
        "audit.health.symlink-refused",
        `Refusing to follow symlinked compass path: ${segments.slice(0, index + 1).join("/")}`,
        "Replace the symlinked .agents/skills entry with a regular directory or file under the project root, then rerun mstar audit health.",
      );
    }
    const isFile = index === segments.length - 1;
    if (isFile && !stat.isFile()) {
      throw new CompassHealthError(
        "audit.health.compass-unreadable",
        `Compass skill path is not a regular file: ${relPath}`,
        "Replace the non-file SKILL.md entry with a regular Markdown file, then rerun mstar audit health.",
      );
    }
    if (!isFile && !stat.isDirectory()) {
      return { kind: "absent", relPath };
    }
  }
  let fd: number | undefined;
  try {
    fd = openSync(current, constants.O_RDONLY | constants.O_NOFOLLOW);
    return { kind: "present", relPath, content: readFileSync(fd, "utf8") };
  } catch {
    throw new CompassHealthError(
      "audit.health.compass-unreadable",
      `Compass skill file unreadable: ${relPath}`,
      "Restore read access to the SKILL.md file under .agents/skills/, then rerun mstar audit health.",
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function countLines(content: string): number {
  const normalized = content.replace(/\r\n/g, "\n");
  if (normalized === "") return 0;
  return normalized.replace(/\n$/, "").split("\n").length;
}

function extractCoveredPaths(content: string): string[] {
  const { frontmatter, fenced } = extractFrontmatterAndBody(content);
  if (!fenced) return [];
  let parsed: unknown;
  try {
    parsed = parseYaml(frontmatter);
  } catch {
    return [];
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const raw = (parsed as Record<string, unknown>).covered_paths;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

function parseProjectGoalSubsystems(content: string): ProjectGoalSubsystem[] {
  const { body } = extractFrontmatterAndBody(content);
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const table = compassTable(lines, "Subsystem Goals & Guardrails") ?? compassTable(lines, "Subsystem Goals");
  if (table === null || table.header.length === 0) return [];

  const headerKeys = table.header.map((cell) => cellText(cell).toLowerCase());
  const indexOf = (...candidates: string[]): number =>
    headerKeys.findIndex((header) => candidates.some((candidate) => header.includes(candidate)));

  const subsystemIdx = indexOf("subsystem");
  const goalIdx = indexOf("goal");
  const guardrailIdx = indexOf("guardrail", "signal");
  const gateIdx = indexOf("gate", "eval");
  const statusIdx = indexOf("status");
  const targetIdx = indexOf("target");

  if (subsystemIdx < 0) return [];

  const rows: ProjectGoalSubsystem[] = [];
  for (const row of table.rows) {
    const readCell = (idx: number): string => (idx >= 0 && idx < row.length ? cellText(row[idx]!) : "");
    const subsystem = readCell(subsystemIdx);
    if (subsystem === "") continue;
    const status = statusIdx >= 0 ? readCell(statusIdx) : "";
    const target = targetIdx >= 0 ? readCell(targetIdx) : "";
    rows.push({
      subsystem,
      goal: readCell(goalIdx),
      guardrail: readCell(guardrailIdx),
      gatePointer: readCell(gateIdx),
      ...(status !== "" ? { status } : {}),
      ...(target !== "" ? { target } : {}),
    });
  }
  return rows;
}

function planboardAddCommand(text: string, evidence: string): string {
  const safeText = text.replace(/[`$"\\]/g, (ch) => (ch === '"' ? "'" : `\\${ch}`));
  return `mstar planboard add "${safeText}" --evidence ${evidence}`;
}

function isReadableDirectoryNoFollow(dirPath: string): boolean {
  try {
    const stat = lstatSync(dirPath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Inspect compass skills, `sync_commit` drift, decision overrides, and optional planboard counts
 * without mutating the workspace or harness directory.
 */
export function checkCompassHealth(input: CompassHealthInput): CompassHealthResult {
  const projectDir = resolve(input.projectDir);
  const outcomes: Record<CompassSkillId, ReadCompassOutcome> = {
    "design-principles": readCompassNoFollow(projectDir, "design-principles"),
    "project-goals": readCompassNoFollow(projectDir, "project-goals"),
  };

  if (outcomes["design-principles"].kind === "absent" && outcomes["project-goals"].kind === "absent") {
    throw new CompassHealthError(
      "audit.health.compass-missing",
      `No compass skills found under ${join(projectDir, ".agents", "skills")}`,
      "Run mstar harness init --compass to scaffold .agents/skills/design-principles/SKILL.md and .agents/skills/project-goals/SKILL.md, then rerun mstar audit health.",
    );
  }

  const compasses: CompassFileHealth[] = [];
  const findings: CompassHealthFinding[] = [];
  const planboardCandidates: PlanboardCandidateSuggestion[] = [];
  let subsystems: ProjectGoalSubsystem[] = [];

  for (const id of ["design-principles", "project-goals"] as const) {
    const outcome = outcomes[id];
    if (outcome.kind === "absent") {
      compasses.push({
        id,
        path: outcome.relPath,
        exists: false,
        lineCount: null,
        syncCommit: null,
        syncStatus: "absent",
        stalePaths: [],
        detail: `${outcome.relPath} is missing`,
      });
      findings.push({
        code: "compass.companion-missing",
        severity: "warning",
        path: outcome.relPath,
        message: `Companion compass skill ${outcome.relPath} is missing.`,
      });
      planboardCandidates.push({
        title: `Scaffold missing ${id} compass skill`,
        reason: `${outcome.relPath} is absent while its companion exists.`,
        suggestedCommand: "mstar harness init --compass",
      });
      continue;
    }

    const lineCount = countLines(outcome.content);
    const syncCommit = extractSyncCommit(outcome.content, outcome.relPath);
    const coveredPaths = extractCoveredPaths(outcome.content);
    const drift = resolveSyncCommitDrift(projectDir, syncCommit, coveredPaths, input.headShaOverride);
    compasses.push({
      id,
      path: outcome.relPath,
      exists: true,
      lineCount,
      syncCommit: drift.syncCommit,
      syncStatus: drift.status,
      stalePaths: drift.driftedFiles,
      detail: drift.detail,
    });

    if (drift.status === "stale") {
      findings.push({
        code: "compass.sync-commit-stale",
        severity: "warning",
        path: outcome.relPath,
        message: drift.detail,
      });
      const samplePath = drift.driftedFiles[0] ?? outcome.relPath;
      planboardCandidates.push({
        title: `Refresh ${id} sync_commit`,
        reason: `${drift.driftedFiles.length} covered file(s) changed since ${drift.syncCommit} (including ${samplePath}).`,
        suggestedCommand: planboardAddCommand(`Refresh ${id} sync_commit after drift in ${samplePath}`, outcome.relPath),
      });
    } else if (drift.status === "missing" || drift.status === "invalid" || drift.status === "diff-error") {
      findings.push({
        code: `compass.sync-commit-${drift.status}`,
        severity: "warning",
        path: outcome.relPath,
        message: drift.detail,
      });
      if (drift.status !== "diff-error") {
        planboardCandidates.push({
          title: `Pin valid sync_commit in ${id}`,
          reason: drift.detail,
          suggestedCommand: planboardAddCommand(`Pin valid sync_commit in ${id}`, outcome.relPath),
        });
      }
    }

    if (id === "design-principles") {
      if (lineCount > COMPASS_LINE_ADVISORY) {
        findings.push({
          code: "compass.design-principles.length-advisory",
          severity: "advisory",
          path: outcome.relPath,
          message: `${outcome.relPath} has ${lineCount} lines (advisory ceiling ${COMPASS_LINE_ADVISORY}).`,
        });
        planboardCandidates.push({
          title: "Trim design-principles line count",
          reason: `${outcome.relPath} is ${lineCount} lines, above the ${COMPASS_LINE_ADVISORY}-line advisory.`,
          suggestedCommand: planboardAddCommand(`Trim design-principles SKILL.md below ${COMPASS_LINE_ADVISORY} lines`, outcome.relPath),
        });
      }
      const { body } = extractFrontmatterAndBody(outcome.content);
      if (!/^##\s+Autonomy Tiers\b/im.test(body)) {
        findings.push({
          code: "compass.design-principles.autonomy-tiers-missing",
          severity: "advisory",
          path: outcome.relPath,
          message: `${outcome.relPath} has no "## Autonomy Tiers" section (non-blocking advisory).`,
        });
        planboardCandidates.push({
          title: "Add Autonomy Tiers section to design-principles",
          reason: "Graduated autonomy metadata is absent; add L0/L1 tiers when adopting Decision OS.",
          suggestedCommand: planboardAddCommand("Add Autonomy Tiers section to design-principles", outcome.relPath),
        });
      }
    } else {
      subsystems = parseProjectGoalSubsystems(outcome.content);
    }
  }

  let decisionOverrideSummary: CompassHealthResult["decisionOverrideSummary"] = {
    scanned: false,
    decisionsScanned: 0,
    overrideCount: 0,
  };
  if (input.harnessRoot !== undefined && isReadableDirectoryNoFollow(input.harnessRoot)) {
    const scan = scanDecisionOverrides(input.harnessRoot);
    decisionOverrideSummary = {
      scanned: true,
      decisionsScanned: scan.decisionsScanned,
      overrideCount: scan.decisionOverrides.length,
    };
    if (scan.decisionOverrides.length > 0) {
      findings.push({
        code: "compass.decision-overrides-pending",
        severity: "advisory",
        path: ".agents/skills/design-principles/SKILL.md",
        message: `${scan.decisionOverrides.length} active Owner decision override/note signal(s) found for OD-4 review.`,
      });
      planboardCandidates.push({
        title: "Review Owner decision overrides via OD-4",
        reason: `${scan.decisionOverrides.length} active override/revise/note receipt(s) found across ${scan.decisionsScanned} decision(s).`,
        suggestedCommand: planboardAddCommand(
          `Review ${scan.decisionOverrides.length} Owner decision override(s) via OD-4`,
          ".agents/skills/design-principles/SKILL.md",
        ),
      });
    }
  }

  const planboardSummary = input.planboard ?? null;
  if (planboardSummary !== null && planboardSummary.present && planboardSummary.grammarFindingsCount > 0) {
    findings.push({
      code: "compass.planboard-grammar-findings",
      severity: "advisory",
      path: "planboard.md",
      message: `planboard.md reports ${planboardSummary.grammarFindingsCount} grammar finding(s); run mstar planboard show to check issue-state drift.`,
    });
  }

  return {
    projectDir,
    compasses,
    subsystems,
    findings,
    decisionOverrideSummary,
    planboardSummary,
    planboardCandidates,
  };
}
