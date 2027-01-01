/**
 * see skills/mstar-audit/SKILL.md — read-only decision corpus health miner:
 * reads the three core files under `{DECISIONS_DIR}`, active precedents, the
 * fixed `.agents/skills/project-decision/SKILL.md` router, `sync_commit`
 * drift, decision overrides and planboard counts, and emits zero-write
 * `mstar planboard add` suggestions.
 */
import { closeSync, constants, existsSync, lstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import { extractFrontmatterAndBody } from "../../kernel/document-frontmatter.js";
import { cellText, compassTable } from "../../kernel/markdown-table.js";
import { findSymlinkOnPath, resolveDecisionsDir } from "../../kernel/path.js";
import { extractSyncCommit, resolveSyncCommitDrift, type SyncCommitResolution } from "../../kernel/sync-commit.js";
import { scanDecisionOverrides } from "./drift-miner.js";

const COMPASS_LINE_ADVISORY = 80;

export type DecisionFileId = "principles" | "goals" | "autonomy";
const DECISION_FILE_NAMES: Record<DecisionFileId, string> = {
  principles: "principles.md",
  goals: "goals.md",
  autonomy: "autonomy.md",
};

export type CompassFileHealth = Readonly<{
  id: DecisionFileId;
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
  decisionsDir: string;
  decisions: readonly CompassFileHealth[];
  subsystems: readonly ProjectGoalSubsystem[];
  precedents: Readonly<{ active: number; total: number }>;
  findings: readonly CompassHealthFinding[];
  decisionOverrideSummary: Readonly<{
    scanned: boolean;
    decisionsScanned: number;
    overrideCount: number;
    skippedDecisionBlocks: number;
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

type ReadDecisionOutcome =
  | { kind: "absent"; relPath: string }
  | { kind: "present"; relPath: string; content: string };

function displayPath(projectDir: string, target: string): string {
  const rel = relative(projectDir, target);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return target;
  return rel.split(sep).join("/");
}

function assertNoSymlinkSegments(projectDir: string, target: string): void {
  let symlink: string | null;
  try {
    symlink = findSymlinkOnPath(projectDir, target);
  } catch {
    throw new CompassHealthError(
      "audit.health.decisions-unreadable",
      `Decisions path unreadable: ${displayPath(projectDir, target)}`,
      "Restore read access to the decisions corpus under the project root, then rerun mstar audit health.",
    );
  }
  if (symlink !== null) {
    throw new CompassHealthError(
      "audit.health.symlink-refused",
      `Refusing to follow symlinked decisions path: ${displayPath(projectDir, symlink)}`,
      "Replace the symlinked entry with a regular directory or file under the project root, then rerun mstar audit health.",
    );
  }
}

function readDecisionNoFollow(projectDir: string, decisionsDir: string, id: DecisionFileId): ReadDecisionOutcome {
  const target = join(decisionsDir, DECISION_FILE_NAMES[id]);
  const relPath = displayPath(projectDir, target);
  assertNoSymlinkSegments(projectDir, target);
  let stat;
  try {
    stat = lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "absent", relPath };
    throw new CompassHealthError(
      "audit.health.decisions-unreadable",
      `Decisions file unreadable: ${relPath}`,
      "Restore read access to the decisions corpus under the project root, then rerun mstar audit health.",
    );
  }
  if (!stat.isFile()) {
    throw new CompassHealthError(
      "audit.health.decisions-unreadable",
      `Decisions path is not a regular file: ${relPath}`,
      "Replace the non-file entry with a regular Markdown file, then rerun mstar audit health.",
    );
  }
  let fd: number | undefined;
  try {
    fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW);
    return { kind: "present", relPath, content: readFileSync(fd, "utf8") };
  } catch {
    throw new CompassHealthError(
      "audit.health.decisions-unreadable",
      `Decisions file unreadable: ${relPath}`,
      "Restore read access to the decisions file under {DECISIONS_DIR}, then rerun mstar audit health.",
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

type PrecedentScan = {
  active: number;
  total: number;
  drifts: Array<{ relPath: string; name: string; drift: SyncCommitResolution }>;
};

function countActivePrecedents(
  projectDir: string,
  decisionsDir: string,
  headShaOverride?: string | null,
): PrecedentScan {
  const precedentsDir = join(decisionsDir, "precedents");
  assertNoSymlinkSegments(projectDir, precedentsDir);
  if (!existsSync(precedentsDir)) return { active: 0, total: 0, drifts: [] };
  let names: string[];
  try {
    if (!lstatSync(precedentsDir).isDirectory()) return { active: 0, total: 0, drifts: [] };
    names = readdirSync(precedentsDir).sort();
  } catch {
    return { active: 0, total: 0, drifts: [] };
  }
  let active = 0;
  let total = 0;
  const drifts: PrecedentScan["drifts"] = [];
  for (const name of names) {
    if (!name.endsWith(".md") || name === "README.md") continue;
    total += 1;
    const target = join(precedentsDir, name);
    assertNoSymlinkSegments(projectDir, target);
    try {
      if (!lstatSync(target).isFile()) continue;
      const content = readFileSync(target, "utf8");
      const { frontmatter, fenced } = extractFrontmatterAndBody(content);
      if (!fenced) continue;
      const parsed: unknown = parseYaml(frontmatter);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const record = parsed as Record<string, unknown>;
      if (record.status !== "active") continue;
      active += 1;
      const syncCommit = typeof record.sync_commit === "string" ? record.sync_commit.trim() : "";
      if (syncCommit !== "") {
        drifts.push({
          relPath: displayPath(projectDir, target),
          name,
          drift: resolveSyncCommitDrift(projectDir, syncCommit, extractCoveredPaths(content), headShaOverride),
        });
      }
    } catch {
      continue;
    }
  }
  return { active, total, drifts };
}

function checkRouterAdvisory(projectDir: string, findings: CompassHealthFinding[], candidates: PlanboardCandidateSuggestion[]): void {
  const routerTarget = join(projectDir, ".agents", "skills", "project-decision", "SKILL.md");
  const relPath = displayPath(projectDir, routerTarget);
  assertNoSymlinkSegments(projectDir, routerTarget);
  let present = false;
  try {
    const stat = lstatSync(routerTarget);
    present = stat.isFile() && !stat.isSymbolicLink();
  } catch {
    present = false;
  }
  if (present) return;
  findings.push({
    code: "decisions.router-missing",
    severity: "advisory",
    path: relPath,
    message: `${relPath} is missing; run mstar harness init --decisions to scaffold the fixed static decision router.`,
  });
  candidates.push({
    title: "Scaffold fixed project-decision router skill",
    reason: `${relPath} is absent while {DECISIONS_DIR} exists.`,
    suggestedCommand: "mstar harness init --decisions",
  });
}

/**
 * Inspect the decision corpus, `sync_commit` drift, precedents, router presence,
 * decision overrides, and optional planboard counts without mutating the
 * workspace or harness directory.
 */
export function checkCompassHealth(input: CompassHealthInput): CompassHealthResult {
  const projectDir = resolve(input.projectDir);
  const decisionsDir = resolveDecisionsDir(join(projectDir, ".mstar"), { create: false, repoRoot: projectDir });
  assertNoSymlinkSegments(projectDir, decisionsDir);
  const dirStat = (() => {
    try {
      return lstatSync(decisionsDir);
    } catch {
      return null;
    }
  })();
  if (dirStat === null || !dirStat.isDirectory() || dirStat.isSymbolicLink()) {
    throw new CompassHealthError(
      "audit.health.decisions-missing",
      `No decisions corpus found at ${decisionsDir}`,
      "Run mstar harness init --decisions to scaffold .agents/skills/project-decision/SKILL.md and {DECISIONS_DIR}/, then rerun mstar audit health.",
    );
  }

  const outcomes: Record<DecisionFileId, ReadDecisionOutcome> = {
    principles: readDecisionNoFollow(projectDir, decisionsDir, "principles"),
    goals: readDecisionNoFollow(projectDir, decisionsDir, "goals"),
    autonomy: readDecisionNoFollow(projectDir, decisionsDir, "autonomy"),
  };

  const decisions: CompassFileHealth[] = [];
  const findings: CompassHealthFinding[] = [];
  const planboardCandidates: PlanboardCandidateSuggestion[] = [];
  let subsystems: ProjectGoalSubsystem[] = [];
  const decisionsRel = displayPath(projectDir, decisionsDir);

  for (const id of ["principles", "goals", "autonomy"] as const) {
    const outcome = outcomes[id];
    if (outcome.kind === "absent") {
      decisions.push({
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
        code: "decisions.file-missing",
        severity: "warning",
        path: outcome.relPath,
        message: `Decision corpus file ${outcome.relPath} is missing.`,
      });
      planboardCandidates.push({
        title: `Scaffold missing ${id} decision file`,
        reason: `${outcome.relPath} is absent from {DECISIONS_DIR}.`,
        suggestedCommand: "mstar harness init --decisions",
      });
      continue;
    }

    const lineCount = countLines(outcome.content);
    const syncCommit = extractSyncCommit(outcome.content, outcome.relPath);
    const coveredPaths = extractCoveredPaths(outcome.content);
    const drift = resolveSyncCommitDrift(projectDir, syncCommit, coveredPaths, input.headShaOverride);
    decisions.push({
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
        code: "decisions.sync-commit-stale",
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
        code: `decisions.sync-commit-${drift.status}`,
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

    if (id === "principles" || id === "goals") {
      if (lineCount > COMPASS_LINE_ADVISORY) {
        findings.push({
          code: "decisions.length-advisory",
          severity: "advisory",
          path: outcome.relPath,
          message: `${outcome.relPath} has ${lineCount} lines (advisory ceiling ${COMPASS_LINE_ADVISORY}).`,
        });
        planboardCandidates.push({
          title: `Trim ${id} line count`,
          reason: `${outcome.relPath} is ${lineCount} lines, above the ${COMPASS_LINE_ADVISORY}-line advisory.`,
          suggestedCommand: planboardAddCommand(`Trim ${id} below ${COMPASS_LINE_ADVISORY} lines`, outcome.relPath),
        });
      }
      if (id === "goals") {
        subsystems = parseProjectGoalSubsystems(outcome.content);
      }
    } else {
      const { body } = extractFrontmatterAndBody(outcome.content);
      if (!/\bL0\b/.test(body) || !/\bL1\b/.test(body) || !/revoc/i.test(body)) {
        findings.push({
          code: "decisions.autonomy-tiers-missing",
          severity: "advisory",
          path: outcome.relPath,
          message: `${outcome.relPath} must declare L0 boundaries, L1 opt-in autonomy, and single-override revocation (non-blocking advisory).`,
        });
        planboardCandidates.push({
          title: "Declare L0/L1 tiers and revocation in autonomy.md",
          reason: "Graduated autonomy metadata is incomplete.",
          suggestedCommand: planboardAddCommand("Declare L0/L1 tiers and revocation in autonomy.md", outcome.relPath),
        });
      }
    }
  }

  const precedentScan = countActivePrecedents(projectDir, decisionsDir, input.headShaOverride);
  const precedents = { active: precedentScan.active, total: precedentScan.total };
  for (const entry of precedentScan.drifts) {
    const { drift } = entry;
    if (drift.status === "stale") {
      findings.push({
        code: "decisions.precedent-sync-commit-stale",
        severity: "warning",
        path: entry.relPath,
        message: drift.detail,
      });
      const samplePath = drift.driftedFiles[0] ?? entry.relPath;
      planboardCandidates.push({
        title: "Refresh precedent sync_commit",
        reason: `${entry.name}: ${drift.driftedFiles.length} covered file(s) changed since ${drift.syncCommit} (including ${samplePath}).`,
        suggestedCommand: planboardAddCommand(`Refresh precedent ${entry.name} sync_commit after drift in ${samplePath}`, entry.relPath),
      });
    } else if (drift.status === "missing" || drift.status === "invalid" || drift.status === "diff-error") {
      findings.push({
        code: `decisions.precedent-sync-commit-${drift.status}`,
        severity: "warning",
        path: entry.relPath,
        message: drift.detail,
      });
      if (drift.status !== "diff-error") {
        planboardCandidates.push({
          title: "Pin valid sync_commit in precedent",
          reason: `${entry.name}: ${drift.detail}`,
          suggestedCommand: planboardAddCommand(`Pin valid sync_commit in precedent ${entry.name}`, entry.relPath),
        });
      }
    }
  }
  checkRouterAdvisory(projectDir, findings, planboardCandidates);

  let decisionOverrideSummary: CompassHealthResult["decisionOverrideSummary"] = {
    scanned: false,
    decisionsScanned: 0,
    overrideCount: 0,
    skippedDecisionBlocks: 0,
  };
  if (input.harnessRoot !== undefined && isReadableDirectoryNoFollow(input.harnessRoot)) {
    const scan = scanDecisionOverrides(input.harnessRoot);
    decisionOverrideSummary = {
      scanned: true,
      decisionsScanned: scan.decisionsScanned,
      overrideCount: scan.decisionOverrides.length,
      skippedDecisionBlocks: scan.skippedDecisionBlocks,
    };
    if (scan.decisionOverrides.length > 0) {
      const evidencePath = `${decisionsRel}/principles.md`;
      const overrideReview = 'mstar audit override-review --decision-id <id> --receipt-id <id> --target-revision <rev> --reviewer <name> --reason "<why>"';
      findings.push({
        code: "decisions.decision-overrides-pending",
        severity: "advisory",
        path: evidencePath,
        message: `${scan.decisionOverrides.length} active Owner decision override/note signal(s) found for OD-4 review. Settle reviewed receipts with ${overrideReview}.`,
      });
      planboardCandidates.push({
        title: "Review Owner decision overrides via OD-4",
        reason: `${scan.decisionOverrides.length} active override/revise/note receipt(s) found across ${scan.decisionsScanned} active decision(s). Settle reviewed receipts with ${overrideReview}.`,
        suggestedCommand: planboardAddCommand(
          `Review ${scan.decisionOverrides.length} Owner decision override(s) via OD-4`,
          evidencePath,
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
    decisionsDir,
    decisions,
    subsystems,
    precedents,
    findings,
    decisionOverrideSummary,
    planboardSummary,
    planboardCandidates,
  };
}
