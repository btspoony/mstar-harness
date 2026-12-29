import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ValidationResult } from "../../kernel/core.js";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "../../kernel/document-frontmatter.js";
import { gitOutput } from "../../kernel/git-probe.js";
import { extractSyncCommit, resolveSyncCommitDrift } from "../../kernel/sync-commit.js";

export { extractSyncCommit, matchesCoveredPath, normalizeCoveredPath, resolveSyncCommitDrift, type SyncCommitResolution } from "../../kernel/sync-commit.js";

export const REPO_SKILLS_INDEX_START_MARKER = "<!-- mstar:repo-skills:start -->";
export const REPO_SKILLS_INDEX_END_MARKER = "<!-- mstar:repo-skills:end -->";
const DEFAULT_RETIRE_WINDOW_DAYS = 90;
const COMPASS_SKILL_KINDS = new Set(["design-principles", "project-goals"]);
const COMPASS_SKILL_MAX_LINES = 80;
const HEX_SHA_RE = /^[0-9a-f]{7,64}$/i;
const SCHEME_RE = /^[a-zA-Z][\w+.-]*:/;

export type RepoSkillBudgetCheck = (text: string) => {
  ok: boolean;
  violations: Array<{ line?: number; message: string; fix: string }>;
};

function resolveGitHead(projectDir: string): string | null {
  try {
    const out = gitOutput(projectDir, ["rev-parse", "HEAD"]);
    const sha = out?.toString("utf8").trim() ?? "";
    return HEX_SHA_RE.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

export type RepoSkillFinding = ValidationResult & {
  line?: number;
};

export type RepoSkillRow = {
  file: string;
  slug: string;
  violations: RepoSkillFinding[];
  markers: string[];
};

export type RepoSkillsLintResult = {
  ok: boolean;
  rows: RepoSkillRow[];
  warnings: RepoSkillFinding[];
  skills: string[];
};

function isInsideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function readCoveredPaths(parsed: Record<string, unknown>): string[] {
  const raw = parsed.covered_paths;
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "");
}

function findBrokenRelativeLinks(repoRoot: string, skillFile: string, body: string, bodyLineOffset = 0): RepoSkillFinding[] {
  const findings: RepoSkillFinding[] = [];
  const canonicalRoot = (() => {
    try {
      return realpathSync(repoRoot);
    } catch {
      return resolve(repoRoot);
    }
  })();
  const skillDir = dirname(skillFile);
  const lines = body.split(/\r?\n/);
  let inFence = false;
  const linkRe = /\[[^\]]+\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const match of line.matchAll(linkRe)) {
      const rawTarget = match[1]!.trim();
      if (
        rawTarget === "" ||
        rawTarget.startsWith("#") ||
        rawTarget.startsWith("{") ||
        rawTarget.startsWith("//") ||
        SCHEME_RE.test(rawTarget) ||
        rawTarget.startsWith("/")
      ) {
        continue;
      }
      const rawPath = rawTarget.split("#")[0]!.split("?")[0]!;
      if (rawPath === "") continue;
      let targetNoAnchor: string;
      try {
        targetNoAnchor = decodeURIComponent(rawPath);
      } catch {
        findings.push({
          ok: false,
          severity: "medium",
          code: "repo-skills.broken-link",
          line: bodyLineOffset + i + 1,
          message: `relative link "${rawTarget}" has invalid percent-encoding`,
          fix: `Fix percent-encoding in "${rawTarget}" in SKILL.md.`,
        });
        continue;
      }
      const resolvedTarget = resolve(skillDir, targetNoAnchor);
      if (!existsSync(resolvedTarget)) {
        findings.push({
          ok: false,
          severity: "medium",
          code: "repo-skills.broken-link",
          line: bodyLineOffset + i + 1,
          message: `relative link "${rawTarget}" does not exist`,
          fix: `Update or remove the broken relative link "${rawTarget}" in SKILL.md.`,
        });
        continue;
      }
      try {
        const realTarget = realpathSync(resolvedTarget);
        if (!isInsideRoot(canonicalRoot, realTarget)) {
          findings.push({
            ok: false,
            severity: "medium",
            code: "repo-skills.broken-link",
            line: bodyLineOffset + i + 1,
            message: `relative link "${rawTarget}" resolves outside the repository root`,
            fix: `Point "${rawTarget}" to a target inside ${repoRoot}.`,
          });
        }
      } catch {
        findings.push({
          ok: false,
          severity: "medium",
          code: "repo-skills.broken-link",
          line: bodyLineOffset + i + 1,
          message: `relative link "${rawTarget}" cannot be resolved`,
          fix: `Replace "${rawTarget}" with a readable in-repository path.`,
        });
      }
    }
  }
  return findings;
}

function parseCommitTimestampMs(projectDir: string, sha: string): number | null {
  try {
    const out = gitOutput(projectDir, ["show", "-s", "--format=%ct", sha]);
    const raw = out?.toString("utf8").trim() ?? "";
    const seconds = Number(raw);
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
  } catch {
    return null;
  }
}

function readAgentsBlockSlugs(agentsContent: string): string[] | null {
  const startIdx = agentsContent.indexOf(REPO_SKILLS_INDEX_START_MARKER);
  const endIdx = agentsContent.indexOf(REPO_SKILLS_INDEX_END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return null;
  const block = agentsContent.slice(startIdx + REPO_SKILLS_INDEX_START_MARKER.length, endIdx);
  const slugs: string[] = [];
  const seen = new Set<string>();
  for (const match of block.matchAll(/\.agents\/skills\/([^/\s)]+)\/SKILL\.md/g)) {
    const slug = match[1]!;
    if (!seen.has(slug)) {
      seen.add(slug);
      slugs.push(slug);
    }
  }
  return slugs.sort();
}

/**
 * Read-only audit for project-local `.agents/skills/<slug>/SKILL.md`:
 * structure, `sync_commit` resolution/drift, broken relative links, single-file
 * budget, non-blocking compass length (<=80 lines for `design-principles` /
 * `project-goals`) and retire advisories, and root `AGENTS.md` index drift.
 */
export function lintRepoSkills(
  projectDir: string,
  options: { retireWindowDays?: number; nowMs?: number; checkBudget?: RepoSkillBudgetCheck } = {},
): RepoSkillsLintResult {
  const root = resolve(projectDir);
  const agentsDir = join(root, ".agents");
  const skillsDir = join(agentsDir, "skills");
  const headSha = resolveGitHead(root);
  const retireWindowDays = options.retireWindowDays ?? DEFAULT_RETIRE_WINDOW_DAYS;
  const nowMs = options.nowMs ?? Date.now();
  const rows: RepoSkillRow[] = [];
  const warnings: RepoSkillFinding[] = [];
  const regularSlugs: string[] = [];

  const rootAgentsPath = join(root, "AGENTS.md");
  const rootAgentsContent = (() => {
    try {
      if (!existsSync(rootAgentsPath) || lstatSync(rootAgentsPath).isSymbolicLink()) return null;
      return readFileSync(rootAgentsPath, "utf8");
    } catch {
      return null;
    }
  })();

  if (existsSync(skillsDir)) {
    let blockedBySymlink = false;
    for (const candidate of [agentsDir, skillsDir]) {
      try {
        if (lstatSync(candidate).isSymbolicLink()) {
          blockedBySymlink = true;
          rows.push({
            file: candidate,
            slug: ".agents/skills",
            violations: [
              {
                ok: false,
                severity: "high",
                code: "repo-skills.structure",
                message: `Refusing to scan symlinked directory ${candidate}`,
                fix: "Replace the symlink with a regular directory under the repository root.",
              },
            ],
            markers: [],
          });
        }
      } catch {
        blockedBySymlink = true;
      }
    }
    if (!blockedBySymlink) {
      const dirNames = readdirSync(skillsDir).sort();
      for (const slug of dirNames) {
        const skillDir = join(skillsDir, slug);
        const skillFile = join(skillDir, "SKILL.md");
        let dirStat;
        try {
          dirStat = lstatSync(skillDir);
        } catch {
          continue;
        }
        if (dirStat.isSymbolicLink()) {
          rows.push({
            file: skillDir,
            slug,
            violations: [
              {
                ok: false,
                severity: "medium",
                code: "repo-skills.structure",
                message: `Skill entry "${slug}" is a symlink; repo skills must be regular directories`,
                fix: `Replace .agents/skills/${slug} with a regular directory containing SKILL.md.`,
              },
            ],
            markers: [],
          });
          continue;
        }
        if (!dirStat.isDirectory()) continue;

        const violations: RepoSkillFinding[] = [];
        const markers: string[] = [];

        if (!existsSync(skillFile)) {
          violations.push({
            ok: false,
            severity: "medium",
            code: "repo-skills.structure",
            message: `Missing SKILL.md in .agents/skills/${slug}`,
            fix: `Add .agents/skills/${slug}/SKILL.md with valid frontmatter (name: ${slug}).`,
          });
          rows.push({ file: skillFile, slug, violations, markers });
          continue;
        }
        const fileStat = lstatSync(skillFile);
        if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
          violations.push({
            ok: false,
            severity: "medium",
            code: "repo-skills.structure",
            message: `.agents/skills/${slug}/SKILL.md must be a regular file`,
            fix: `Replace .agents/skills/${slug}/SKILL.md with a regular file.`,
          });
          rows.push({ file: skillFile, slug, violations, markers });
          continue;
        }

        regularSlugs.push(slug);
        const content = readFileSync(skillFile, "utf8");
        const { frontmatter, body, fenced } = extractFrontmatterAndBody(content);
        let parsed: Record<string, unknown> | null = null;
        if (!fenced || frontmatter.trim() === "") {
          violations.push({
            ok: false,
            severity: "medium",
            code: "repo-skills.structure",
            message: `SKILL.md in .agents/skills/${slug} is missing YAML frontmatter`,
            fix: `Add --- frontmatter with name: ${slug} and description.`,
          });
        } else {
          try {
            parsed = parseDocumentFrontmatter(frontmatter, skillFile);
            const declaredName = typeof parsed.name === "string" ? parsed.name.trim() : "";
            if (declaredName === "") {
              violations.push({
                ok: false,
                severity: "medium",
                code: "repo-skills.structure",
                message: `SKILL.md in .agents/skills/${slug} is missing required frontmatter field "name"`,
                fix: `Set name: ${slug} in frontmatter.`,
              });
            } else if (declaredName !== slug) {
              violations.push({
                ok: false,
                severity: "medium",
                code: "repo-skills.structure",
                message: `frontmatter name "${declaredName}" does not match directory name "${slug}"`,
                fix: `Set name: ${slug} or rename the directory to ${declaredName}.`,
              });
            }
            const declaredDescription = typeof parsed.description === "string" ? parsed.description.trim() : "";
            if (declaredDescription === "") {
              violations.push({
                ok: false,
                severity: "medium",
                code: "repo-skills.structure",
                message: `SKILL.md in .agents/skills/${slug} is missing required non-empty frontmatter field "description"`,
                fix: "Add a non-empty description explaining when an agent should use this skill.",
              });
            }
          } catch (error) {
            violations.push({
              ok: false,
              severity: "medium",
              code: "repo-skills.structure",
              message: `SKILL.md frontmatter is invalid: ${error instanceof Error ? error.message : String(error)}`,
              fix: "Fix the YAML frontmatter syntax and rerun mstar lint --type repo-skills.",
            });
          }
        }

        const rawSyncCommit =
          parsed !== null && typeof parsed.sync_commit === "string"
            ? parsed.sync_commit.trim()
            : extractSyncCommit(content, skillFile);
        const kind = parsed !== null && typeof parsed.kind === "string" ? parsed.kind.trim() : "";
        const exemptMissingSync = slug === "corpus-discovery" || kind === "corpus-discovery";
        const coveredPaths = parsed !== null ? readCoveredPaths(parsed) : [];
        const sync = resolveSyncCommitDrift(root, rawSyncCommit, coveredPaths, headSha);
        if (sync.status === "missing") {
          if (!exemptMissingSync) {
            violations.push({
              ok: false,
              severity: "medium",
              code: "repo-skills.sync-commit-missing",
              message: sync.detail,
              fix: "Pin sync_commit to the current git HEAD SHA in SKILL.md frontmatter.",
            });
          }
        } else if (sync.status === "invalid") {
          violations.push({
            ok: false,
            severity: "medium",
            code: "repo-skills.sync-commit-invalid",
            message: sync.detail,
            fix: "Replace sync_commit with a valid git commit SHA reachable from this checkout.",
          });
        } else if (sync.status === "diff-error") {
          violations.push({
            ok: false,
            severity: "medium",
            code: "repo-skills.sync-commit-invalid",
            message: sync.detail,
            fix: "Ensure git history is available (for example git fetch --unshallow) and rerun mstar lint --type repo-skills.",
          });
        } else if (sync.status === "stale") {
          violations.push({
            ok: false,
            severity: "medium",
            code: "repo-skills.sync-commit-stale",
            message: `${sync.detail}: ${sync.driftedFiles.slice(0, 5).join(", ")}`,
            fix: "Review the changed covered_paths, update SKILL.md guidance if needed, and bump sync_commit to HEAD.",
          });
        }

        const bodyIdx = body === "" ? content.length : content.lastIndexOf(body);
        const bodyLineOffset = bodyIdx > 0 ? content.slice(0, bodyIdx).split(/\r?\n/).length - 1 : 0;
        violations.push(...findBrokenRelativeLinks(root, skillFile, body, bodyLineOffset));

        if (options.checkBudget !== undefined) {
          const budget = options.checkBudget(content);
          if (!budget.ok) {
            for (const entry of budget.violations) {
              violations.push({
                ok: false,
                severity: "medium",
                code: "repo-skills.budget",
                ...(entry.line === undefined ? {} : { line: entry.line }),
                message: entry.message,
                fix: entry.fix,
              });
            }
          }
        }

        if (COMPASS_SKILL_KINDS.has(kind)) {
          const normalizedLines = content.replace(/\r\n?/g, "\n").split("\n");
          const lineCount =
            normalizedLines.length > 0 && normalizedLines[normalizedLines.length - 1] === ""
              ? normalizedLines.length - 1
              : normalizedLines.length;
          if (lineCount > COMPASS_SKILL_MAX_LINES) {
            const warning: RepoSkillFinding = {
              ok: false,
              severity: "low",
              code: "repo-skills.compass-length-advisory",
              message: `compass skill "${slug}" (${kind}) is ${lineCount} lines, exceeding the concise 1-page target of ${COMPASS_SKILL_MAX_LINES} lines`,
              fix: `Trim .agents/skills/${slug}/SKILL.md to ${COMPASS_SKILL_MAX_LINES} lines or fewer to keep it scannable (non-blocking advisory).`,
            };
            warnings.push(warning);
            markers.push(`repo-skills.compass-length-advisory: ${warning.message}`);
          }
        }

        if (kind.startsWith("promoted-") && sync.resolvedSha !== null) {
          const commitTimeMs = parseCommitTimestampMs(root, sync.resolvedSha);
          const windowMs = retireWindowDays * 24 * 60 * 60 * 1000;
          const referencedInAgents = rootAgentsContent !== null && rootAgentsContent.includes(slug);
          if (commitTimeMs !== null && nowMs - commitTimeMs > windowMs && !referencedInAgents) {
            const ageDays = Math.floor((nowMs - commitTimeMs) / (24 * 60 * 60 * 1000));
            const warning: RepoSkillFinding = {
              ok: false,
              severity: "low",
              code: "repo-skills.retire-advisory",
              message: `promoted skill "${slug}" (${kind}) is ${ageDays} days old since sync_commit and unreferenced in root AGENTS.md`,
              fix: "Evaluate merging, updating, or retiring this promoted skill (non-blocking advisory).",
            };
            warnings.push(warning);
            markers.push(`repo-skills.retire-advisory: ${warning.message}`);
          }
        }

        rows.push({ file: skillFile, slug, violations, markers });
      }
    }
  }

  if (rootAgentsContent !== null) {
    const indexedSlugs = readAgentsBlockSlugs(rootAgentsContent);
    if (indexedSlugs !== null) {
      const actualSlugs = [...regularSlugs].sort();
      const missingFromIndex = actualSlugs.filter((slug) => !indexedSlugs.includes(slug));
      const extraInIndex = indexedSlugs.filter((slug) => !actualSlugs.includes(slug));
      if (missingFromIndex.length > 0 || extraInIndex.length > 0) {
        const parts: string[] = [];
        if (missingFromIndex.length > 0) parts.push(`missing: ${missingFromIndex.join(", ")}`);
        if (extraInIndex.length > 0) parts.push(`stale: ${extraInIndex.join(", ")}`);
        const warning: RepoSkillFinding = {
          ok: false,
          severity: "low",
          code: "repo-skills.agents-index-drift",
          message: `root AGENTS.md mstar:repo-skills block drifted from .agents/skills/ (${parts.join("; ")})`,
          fix: "Run mstar harness sync-agents --apply to refresh the root AGENTS.md marker block.",
        };
        warnings.push(warning);
        const marker = `repo-skills.agents-index-drift: ${warning.message}`;
        const indexRow = rows.find((row) => row.file === rootAgentsPath);
        if (indexRow !== undefined) indexRow.markers.push(marker);
        else rows.push({ file: rootAgentsPath, slug: "AGENTS.md", violations: [], markers: [marker] });
      }
    }
  }

  if (rows.length === 0) {
    rows.push({ file: skillsDir, slug: ".agents/skills", violations: [], markers: [] });
  }

  return {
    ok: rows.every((row) => row.violations.length === 0),
    rows,
    warnings,
    skills: regularSlugs,
  };
}
