import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, type Dirent } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "../../kernel/document-frontmatter.js";
import { gitOutput } from "../../kernel/git-probe.js";
import { extractSyncCommit, normalizeCoveredPath, resolveSyncCommitDrift } from "../../kernel/sync-commit.js";
import { SymlinkResolutionError, landedPathOf } from "./host-gate-paths.js";
import {
  VerificationError,
  isPlaceholder,
  isSameOrInsideDir,
  resolveGitHeadSha,
  resolveGitHeadShaOrNull,
  resolveLockHarnessRoot,
  safeComponent,
  writeFileAtomic,
} from "./verification-shared.js";

export type BootstrapVerificationInput = {
  harnessRoot: string;
  projectDir?: string;
  app?: string;
  force?: boolean;
  cwd?: string;
};

export type BootstrapVerificationResult = {
  app: string;
  skill_name: string;
  root: string;
  target_dir: string;
  sync_commit: string;
  created: string[];
  skipped: string[];
  conflicts: string[];
  warnings: string[];
  next: string[][];
};

function resolveProjectDir(harnessRoot: string, projectDir?: string, cwd?: string): string {
  const resolvedHarness = resolveLockHarnessRoot(harnessRoot);
  if (projectDir !== undefined) {
    const trimmed = projectDir.trim();
    if (trimmed === "") {
      throw new VerificationError("verify.invalid-input", "projectDir must be a non-empty path.", {
        field: "projectDir",
      });
    }
    return resolve(trimmed);
  }
  if (cwd !== undefined && cwd.trim() !== "") {
    return resolve(cwd);
  }
  return dirname(resolvedHarness);
}

function normalizeVerifyAppName(projectDir: string, rawApp?: string): string {
  if (rawApp !== undefined) {
    const trimmed = rawApp.trim();
    if (trimmed === "") {
      throw new VerificationError("verify.invalid-input", "app must be a non-empty slug.", { field: "app" });
    }
    safeComponent(trimmed, "app");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(trimmed)) {
      throw new VerificationError(
        "verify.invalid-input",
        `Invalid app name "${trimmed}". Use alphanumeric characters, hyphens, or underscores only.`,
        { field: "app", value: trimmed },
      );
    }
    return trimmed.toLowerCase();
  }
  const base = basename(projectDir).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return base !== "" ? base : "app";
}

function assertContainedTargetPath(projectDir: string, candidatePath: string, field: string): string {
  let canonicalRoot: string;
  let canonicalTarget: string;
  try {
    canonicalRoot = landedPathOf(projectDir);
    canonicalTarget = landedPathOf(candidatePath);
  } catch (error) {
    if (error instanceof SymlinkResolutionError) {
      throw new VerificationError(
        "verify.invalid-input",
        `Path "${candidatePath}" failed symlink resolution: ${error.message}`,
        { field, path: candidatePath },
      );
    }
    throw error;
  }
  if (!isSameOrInsideDir(canonicalTarget, canonicalRoot)) {
    throw new VerificationError(
      "verify.invalid-input",
      `Path "${candidatePath}" resolves outside project directory ${projectDir}.`,
      { field, path: candidatePath, resolved_path: canonicalTarget, project_dir: projectDir },
    );
  }
  return candidatePath;
}

function deriveStarterCoveredPaths(projectDir: string): string[] {
  for (const candidate of ["src", "lib", "app", "packages", "README.md", "AGENTS.md", "package.json"]) {
    if (existsSync(join(projectDir, candidate))) return [`${candidate}${/\.[a-z0-9]+$/i.test(candidate) ? "" : "/"}`];
  }
  return [".agents/"];
}

function renderBootstrapSkillMd(app: string, skillName: string, syncCommit: string, starterCoveredPaths: readonly string[]): string {
  return [
    "---",
    `name: ${skillName}`,
    `description: Hermetic local behavioral verification checklist and journey runner guide for ${app}.`,
    `sync_commit: ${syncCommit}`,
    'kind: "verify"',
    "covered_paths:",
    ...starterCoveredPaths.map((entry) => `  - ${JSON.stringify(entry)}`),
    "---",
    "",
    `# ${skillName}`,
    "",
    "Hermetic local verification checklist. Run against local isolated instances only; never send traffic to production or use real user accounts.",
    "",
    "## 5-Axis Hermetic Verification Checklist",
    "",
    "1. **Isolate port & temp dir**: bind loopback (`127.0.0.1`) on an ephemeral port and store all state inside a disposable temp directory.",
    "2. **Seed deterministic fixtures**: create synthetic accounts and minimal deterministic data; avoid live production services or real credentials.",
    "3. **Drive real built surface**: execute the built CLI, server, UI, or contract-integration entrypoint rather than unit tests in `src/`.",
    "4. **Capture evidence + ability-to-fail proof**: record the journey result and how the probe would fail on regression using `mstar verify journey --ability-to-fail`.",
    "5. **Teardown & redact**: stop spawned processes, remove the disposable temp directory, and redact tokens or secrets before persisting evidence.",
    "",
    "## Feature Map",
    "",
    "Maintain scenario-to-path mappings in [features/README.md](features/README.md) and keep `sync_commit` updated when covered surfaces change.",
    "",
  ].join("\n");
}

function renderBootstrapFeaturesReadme(app: string, syncCommit: string, starterCoveredPath: string): string {
  return [
    "---",
    `sync_commit: ${syncCommit}`,
    "---",
    "",
    `# ${app} Verification Feature Map`,
    "",
    "| Feature | Covered paths | Journey scenario | Probe command |",
    "| --- | --- | --- | --- |",
    `| Example feature | \`${starterCoveredPath}\` | \`example-smoke\` | \`<hermetic-command>\` |`,
    "",
  ].join("\n");
}

const REPO_SKILLS_INDEX_START = "<!-- mstar:repo-skills:start -->";
const REPO_SKILLS_INDEX_END = "<!-- mstar:repo-skills:end -->";

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let offset = 0;
  for (;;) {
    const index = haystack.indexOf(needle, offset);
    if (index === -1) return count;
    count += 1;
    offset = index + needle.length;
  }
}

function extractLocalSkillSummary(skillMdText: string, fallbackName: string): { name: string; summary: string } {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(skillMdText);
  let name = fallbackName;
  let description = "";
  if (frontmatter !== null) {
    const nameMatch = /^name:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(frontmatter[1]!);
    if (nameMatch !== null) name = nameMatch[1]!.trim();
    const descMatch = /^description:\s*(?:"([^"]*)"|'([^']*)'|([^\r\n]+))/m.exec(frontmatter[1]!);
    if (descMatch !== null) description = (descMatch[1] ?? descMatch[2] ?? descMatch[3] ?? "").trim();
  }
  const singleLine = description.replace(/\s+/g, " ").trim();
  const summary = singleLine.length > 120 ? `${singleLine.slice(0, 117)}...` : singleLine;
  return { name, summary };
}

function renderLocalRepoSkillsBlock(entries: readonly { slug: string; name: string; summary: string }[]): string {
  return [
    REPO_SKILLS_INDEX_START,
    "## Project Skills (`.agents/skills/`)",
    "",
    "Read the matching repo-local skill before editing covered areas (no Morning Star plugin required):",
    "",
    ...entries.map((entry) =>
      entry.summary
        ? `- [\`${entry.name}\`](.agents/skills/${entry.slug}/SKILL.md) - ${entry.summary}`
        : `- [\`${entry.name}\`](.agents/skills/${entry.slug}/SKILL.md)`,
    ),
    REPO_SKILLS_INDEX_END,
  ].join("\n");
}

function collectLocalRepoSkillEntries(projectDir: string): {
  entries: { slug: string; name: string; summary: string }[];
  symlinkRefused: boolean;
} {
  const agentsDir = join(projectDir, ".agents");
  const skillsDir = join(agentsDir, "skills");
  const entries: { slug: string; name: string; summary: string }[] = [];
  if (!existsSync(skillsDir)) return { entries, symlinkRefused: false };
  try {
    if (lstatSync(agentsDir).isSymbolicLink() || lstatSync(skillsDir).isSymbolicLink()) {
      return { entries, symlinkRefused: true };
    }
  } catch {
    return { entries, symlinkRefused: false };
  }
  let slugs: string[] = [];
  try {
    slugs = readdirSync(skillsDir).sort();
  } catch {
    slugs = [];
  }
  for (const slug of slugs) {
    const fullDir = join(skillsDir, slug);
    const skillFile = join(fullDir, "SKILL.md");
    try {
      const dirStat = lstatSync(fullDir);
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory() || !existsSync(skillFile)) continue;
      const fileStat = lstatSync(skillFile);
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
    } catch {
      continue;
    }
    const { name, summary } = extractLocalSkillSummary(readFileSync(skillFile, "utf8"), slug);
    entries.push({ slug, name, summary });
  }
  return { entries, symlinkRefused: false };
}

// see packages/engine/src/application/scaffold.ts - why: mirrors repo-skills rendering; unified by the project-corpus track to avoid a domain->application import.
function refreshLocalAgentsRepoSkillsIndex(projectDir: string): string | null {
  const agentsPath = join(projectDir, "AGENTS.md");
  try {
    if (!existsSync(agentsPath)) return null;
    if (lstatSync(agentsPath).isSymbolicLink()) return `Refused to refresh symlinked AGENTS.md: ${agentsPath}`;
    const existing = readFileSync(agentsPath, "utf8");
    const startCount = countOccurrences(existing, REPO_SKILLS_INDEX_START);
    const endCount = countOccurrences(existing, REPO_SKILLS_INDEX_END);
    if (startCount === 0 && endCount === 0) return null;
    if (startCount !== 1 || endCount !== 1) {
      return `AGENTS.md has invalid ${REPO_SKILLS_INDEX_START}/${REPO_SKILLS_INDEX_END} markers; left unchanged.`;
    }
    const startIndex = existing.indexOf(REPO_SKILLS_INDEX_START);
    const endIndex = existing.indexOf(REPO_SKILLS_INDEX_END);
    if (endIndex < startIndex) {
      return `AGENTS.md has out-of-order ${REPO_SKILLS_INDEX_START}/${REPO_SKILLS_INDEX_END} markers; left unchanged.`;
    }
    const collected = collectLocalRepoSkillEntries(projectDir);
    if (collected.symlinkRefused) return `Refused to refresh AGENTS.md repo-skills index through symlinked .agents/skills: ${agentsPath}`;
    const next = existing.slice(0, startIndex) +
      renderLocalRepoSkillsBlock(collected.entries) +
      existing.slice(endIndex + REPO_SKILLS_INDEX_END.length);
    if (next !== existing) writeFileAtomic(agentsPath, next);
    return null;
  } catch (error) {
    return `Failed to refresh AGENTS.md repo-skills index: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Scaffold a hermetic project-local verify-<app> skill directory without overwriting existing files unless force is true. */
export function bootstrapVerification(input: BootstrapVerificationInput): BootstrapVerificationResult {
  const projectDir = resolveProjectDir(input.harnessRoot, input.projectDir, input.cwd);
  const app = normalizeVerifyAppName(projectDir, input.app);
  const skillName = `verify-${app}`;
  const targetDir = assertContainedTargetPath(
    projectDir,
    join(projectDir, ".agents", "skills", skillName),
    "targetDir",
  );
  const syncCommit = resolveGitHeadSha(projectDir);
  const force = input.force === true;

  const starterCoveredPaths = deriveStarterCoveredPaths(projectDir);
  const files: Array<{ path: string; content: string }> = [
    { path: join(targetDir, "SKILL.md"), content: renderBootstrapSkillMd(app, skillName, syncCommit, starterCoveredPaths) },
    { path: join(targetDir, "features", "README.md"), content: renderBootstrapFeaturesReadme(app, syncCommit, starterCoveredPaths[0] ?? ".") },
  ];

  const created: string[] = [];
  const skipped: string[] = [];
  const conflicts: string[] = [];
  const warnings: string[] = [];

  for (const file of files) {
    assertContainedTargetPath(projectDir, file.path, "targetFile");
    if (existsSync(file.path) && !force) {
      skipped.push(file.path);
      conflicts.push(file.path);
      warnings.push(`Skipped existing file without overwriting: ${file.path}. Pass --force to overwrite.`);
      continue;
    }
    mkdirSync(dirname(file.path), { recursive: true });
    writeFileAtomic(file.path, file.content);
    created.push(file.path);
  }

  const agentsRefreshWarning = refreshLocalAgentsRepoSkillsIndex(projectDir);
  if (agentsRefreshWarning !== null) warnings.push(agentsRefreshWarning);

  return {
    app,
    skill_name: skillName,
    root: projectDir,
    target_dir: targetDir,
    sync_commit: syncCommit,
    created,
    skipped,
    conflicts,
    warnings,
    next: [["mstar", "verify", "doctor", "--project-dir", projectDir, "--app", app]],
  };
}

export type DoctorVerificationCheck = {
  id: string;
  ok: boolean;
  detail: string;
};

export type DoctorVerificationInput = {
  harnessRoot: string;
  projectDir?: string;
  app?: string;
  coveredPaths?: string[];
  cwd?: string;
};

export type DoctorVerificationResult = {
  ok: boolean;
  app: string | null;
  root: string;
  target_dir: string | null;
  sync_commit: string | null;
  head_sha: string | null;
  drifted_files: string[];
  checks: DoctorVerificationCheck[];
  warnings: string[];
  next: string[][];
};

function mergeDuplicateCoveredPathBlocks(frontmatter: string): string {
  const lines = frontmatter.split(/\r?\n/);
  const kept: string[] = [];
  const items: string[] = [];
  let insertAt = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^covered_paths:\s*$/.test(lines[i]!)) {
      kept.push(lines[i]!);
      continue;
    }
    if (insertAt === -1) insertAt = kept.length;
    let j = i + 1;
    while (j < lines.length && /^[ \t]+/.test(lines[j]!)) {
      if (/^[ \t]+-\s+/.test(lines[j]!)) items.push(lines[j]!);
      j += 1;
    }
    i = j - 1;
  }
  if (insertAt !== -1) kept.splice(insertAt, 0, "covered_paths:", ...items);
  return kept.join("\n");
}

function parseCoveredPathsFromSkillMd(content: string, sourcePath: string): { paths: string[]; error: string | null } {
  const { frontmatter, fenced } = extractFrontmatterAndBody(content);
  if (!fenced || frontmatter.trim() === "") return { paths: [], error: null };
  let parsed: Record<string, unknown>;
  try {
    parsed = parseDocumentFrontmatter(frontmatter, sourcePath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes('duplicate key "covered_paths"')) return { paths: [], error: message };
    // shortcut: older bootstrap SKILL.md files that appended a covered_paths block merge before parsing, upgrade: remove once those files are retired.
    try {
      parsed = parseDocumentFrontmatter(mergeDuplicateCoveredPathBlocks(frontmatter), sourcePath);
    } catch (mergeError) {
      return { paths: [], error: mergeError instanceof Error ? mergeError.message : String(mergeError) };
    }
  }
  const raw = parsed.covered_paths;
  if (!Array.isArray(raw)) return { paths: [], error: null };
  const paths = raw
    .filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
    .map(normalizeCoveredPath)
    .filter((entry) => entry !== "");
  return { paths, error: null };
}

const GLOB_LITERAL_SPECIALS = "\\^$.*+?()[]{}|";

function escapeGlobLiteral(char: string): string {
  return GLOB_LITERAL_SPECIALS.includes(char) ? `\\${char}` : char;
}

function splitGlobBraceAlternatives(body: string): string[] {
  const alternatives: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i]!;
    if (char === "{" || char === "[") depth += 1;
    else if ((char === "}" || char === "]") && depth > 0) depth -= 1;
    else if (char === "," && depth === 0) {
      alternatives.push(body.slice(start, i));
      start = i + 1;
    }
  }
  alternatives.push(body.slice(start));
  return alternatives;
}

function globSource(pattern: string): string {
  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i]!;
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") {
          source += "(?:.*/)?";
          i += 2;
        } else {
          source += ".*";
          i += 1;
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (char === "?") {
      source += "[^/]";
      continue;
    }
    if (char === "[") {
      const close = pattern.indexOf("]", i + 1);
      if (close > i + 1) {
        const body = pattern.slice(i + 1, close).replace(/^!/, "^");
        source += `[${body}]`;
        i = close;
        continue;
      }
    }
    if (char === "{") {
      let depth = 1;
      let close = -1;
      for (let j = i + 1; j < pattern.length; j += 1) {
        if (pattern[j] === "{") depth += 1;
        else if (pattern[j] === "}") {
          depth -= 1;
          if (depth === 0) {
            close = j;
            break;
          }
        }
      }
      if (close > i + 1) {
        const alternatives = splitGlobBraceAlternatives(pattern.slice(i + 1, close));
        if (alternatives.length > 1) {
          source += `(?:${alternatives.map((alternative) => globSource(alternative)).join("|")})`;
          i = close;
          continue;
        }
      }
    }
    source += escapeGlobLiteral(char);
  }
  return source;
}

function coveredPathGlobRegExp(pattern: string): RegExp {
  return new RegExp(`^${globSource(pattern)}$`);
}

function walkGlobMatches(dir: string, relPrefix: string, regex: RegExp): boolean {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    const rel = relPrefix === "" ? entry.name : `${relPrefix}/${entry.name}`;
    if (regex.test(rel)) return true;
    if (entry.isDirectory() && walkGlobMatches(join(dir, entry.name), rel, regex)) return true;
  }
  return false;
}

function coveredPathExists(projectDir: string, coveredPath: string): boolean {
  const normalized = normalizeCoveredPath(coveredPath);
  if (normalized === "") return true;
  if (!/[*?\[{]/.test(normalized)) return existsSync(join(projectDir, normalized));
  const wildcardIndex = normalized.search(/[*?\[{]/);
  const staticHead = normalized.slice(0, wildcardIndex);
  const staticSlash = staticHead.lastIndexOf("/");
  const baseRel = staticSlash === -1 ? "" : staticHead.slice(0, staticSlash);
  const baseDir = baseRel === "" ? projectDir : join(projectDir, baseRel);
  if (!existsSync(baseDir)) return false;
  return walkGlobMatches(baseDir, baseRel, coveredPathGlobRegExp(normalized));
}

function unionCoveredPaths(groups: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const group of groups) {
    for (const raw of group) {
      const normalized = normalizeCoveredPath(raw);
      if (normalized === "" || seen.has(normalized)) continue;
      seen.add(normalized);
      merged.push(normalized);
    }
  }
  return merged;
}

function parseCoveredPathsFromFeaturesReadme(readmePath: string): string[] {
  if (!existsSync(readmePath)) return [];
  let content: string;
  try {
    content = readFileSync(readmePath, "utf8");
  } catch {
    return [];
  }
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    const cols = trimmed.slice(1, -1).split("|").map((c) => c.trim());
    if (cols.length < 2) continue;
    const col0 = cols[0]!.toLowerCase();
    const col1 = cols[1]!;
    if (col0 === "feature" || /^[-:\s]+$/.test(col1)) continue;
    for (const part of splitGlobBraceAlternatives(col1)) {
      const cleaned = part.trim().replace(/^`|`$/g, "").replace(/^\.\//, "").replace(/\/+$/, "");
      if (cleaned === "" || isPlaceholder(cleaned)) continue;
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        paths.push(cleaned);
      }
    }
  }
  return paths;
}

/** Read-only health check for a project-local verify-<app> skill directory, sync_commit drift, and isolation cues. */
export function doctorVerification(input: DoctorVerificationInput): DoctorVerificationResult {
  const projectDir = resolveProjectDir(input.harnessRoot, input.projectDir, input.cwd);
  const skillsRoot = join(projectDir, ".agents", "skills");
  const headSha = resolveGitHeadShaOrNull(projectDir);
  const explicitApp = input.app !== undefined ? normalizeVerifyAppName(projectDir, input.app) : null;

  let app: string | null = explicitApp;
  let targetDir: string | null = null;
  if (explicitApp !== null) {
    targetDir = assertContainedTargetPath(
      projectDir,
      join(skillsRoot, `verify-${explicitApp}`),
      "targetDir",
    );
  } else if (existsSync(skillsRoot)) {
    const candidates = readdirSync(skillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("verify-") && entry.name.length > "verify-".length)
      .map((entry) => entry.name)
      .sort();
    if (candidates.length > 0) {
      const picked = candidates[0]!;
      app = picked.slice("verify-".length);
      targetDir = assertContainedTargetPath(projectDir, join(skillsRoot, picked), "targetDir");
    }
  }

  const bootstrapCmd = ["mstar", "verify", "bootstrap", "--project-dir", projectDir, ...(app !== null ? ["--app", app] : [])];
  if (targetDir === null || !existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
    const detail = targetDir !== null
      ? `Verification skill directory not found: ${targetDir}`
      : `No verify-* skill directory found under ${skillsRoot}`;
    return {
      ok: false,
      app,
      root: projectDir,
      target_dir: targetDir,
      sync_commit: null,
      head_sha: headSha,
      drifted_files: [],
      checks: [{ id: "skill-dir", ok: false, detail }],
      warnings: [`${detail}. Run ${bootstrapCmd.join(" ")} to scaffold it.`],
      next: [bootstrapCmd],
    };
  }

  const checks: DoctorVerificationCheck[] = [
    { id: "skill-dir", ok: true, detail: `Found ${targetDir}` },
  ];
  const warnings: string[] = [];
  const next: string[][] = [];
  const driftedFiles: string[] = [];

  const skillMdPath = assertContainedTargetPath(projectDir, join(targetDir, "SKILL.md"), "skillMdPath");
  const featuresDirPath = assertContainedTargetPath(projectDir, join(targetDir, "features"), "featuresDirPath");
  const featuresReadmePath = assertContainedTargetPath(
    projectDir,
    join(featuresDirPath, "README.md"),
    "featuresReadmePath",
  );
  const hasSkillMd = existsSync(skillMdPath) && statSync(skillMdPath).isFile();
  const hasFeaturesDir = existsSync(featuresDirPath) && statSync(featuresDirPath).isDirectory();
  checks.push({
    id: "skill-md",
    ok: hasSkillMd,
    detail: hasSkillMd ? `Found ${skillMdPath}` : `Missing ${skillMdPath}`,
  });
  checks.push({
    id: "features-dir",
    ok: hasFeaturesDir,
    detail: hasFeaturesDir ? `Found ${featuresDirPath}` : `Missing ${featuresDirPath}`,
  });
  if (!hasSkillMd || !hasFeaturesDir) {
    warnings.push(`Verification skill is incomplete; run ${bootstrapCmd.join(" ")} to create missing files.`);
    next.push(bootstrapCmd);
  }

  let syncCommit: string | null = null;
  if (hasSkillMd) {
    const skillMdContent = readFileSync(skillMdPath, "utf8");
    syncCommit = extractSyncCommit(skillMdContent);
    const skillCovered = parseCoveredPathsFromSkillMd(skillMdContent, skillMdPath);
    if (skillCovered.error !== null) {
      checks.push({
        id: "skill-frontmatter",
        ok: false,
        detail: `SKILL.md frontmatter could not be parsed: ${skillCovered.error}`,
      });
      warnings.push("SKILL.md frontmatter could not be parsed; covered_paths from SKILL.md were ignored. Fix the frontmatter and rerun mstar verify doctor.");
    }
    const declaredCovered = unionCoveredPaths([
      skillCovered.paths,
      parseCoveredPathsFromFeaturesReadme(featuresReadmePath),
    ]);
    const scope =
      input.coveredPaths !== undefined
        ? input.coveredPaths.map(normalizeCoveredPath).filter((p) => p !== "")
        : declaredCovered;
    const missingCovered = declaredCovered.filter((entry) => !coveredPathExists(projectDir, entry));
    if (missingCovered.length > 0) {
      checks.push({
        id: "covered-paths-missing",
        ok: false,
        detail: `Covered path(s) missing on disk: ${missingCovered.join(", ")}`,
      });
      warnings.push(
        `Covered path(s) missing on disk: ${missingCovered.join(", ")}. Update SKILL.md covered_paths or features/README.md, or rerun ${bootstrapCmd.join(" ")} --force.`,
      );
      next.push([...bootstrapCmd, "--force"]);
    } else {
      checks.push({
        id: "covered-paths",
        ok: true,
        detail: `All ${declaredCovered.length} declared covered path(s) exist`,
      });
    }
    const drift = resolveSyncCommitDrift(projectDir, syncCommit, scope, headSha);
    if (drift.status === "missing") {
      checks.push({ id: "sync-commit", ok: false, detail: drift.detail });
      warnings.push("SKILL.md has no pinned sync_commit SHA; update it to a valid git commit SHA.");
    } else if (drift.status === "invalid") {
      checks.push({ id: "sync-commit", ok: false, detail: drift.detail });
      warnings.push(`${drift.detail}; update sync_commit to a valid git commit SHA.`);
    } else {
      checks.push({ id: "sync-commit", ok: true, detail: `sync_commit resolves to ${drift.resolvedSha}` });
      if (drift.status === "diff-error") {
        checks.push({
          id: "drift",
          ok: false,
          detail: `Failed to compare ${drift.syncCommit}..${drift.headSha} (${drift.detail})`,
        });
        warnings.push(
          `Failed to diff ${drift.resolvedSha}..${drift.headSha} (${drift.detail}); verify git history availability (for example git fetch --unshallow) and rerun mstar verify doctor.`,
        );
      } else if (drift.status === "stale") {
        driftedFiles.push(...drift.driftedFiles);
        checks.push({ id: "drift", ok: false, detail: drift.detail });
        warnings.push(
          `${driftedFiles.length} covered file(s) changed since sync_commit ${drift.syncCommit}: review SKILL.md and features/README.md, then update sync_commit.`,
        );
      } else {
        checks.push({ id: "drift", ok: true, detail: drift.detail });
      }
    }

    const missingCues: string[] = [];
    if (!/\b(?:temp|tmp)\b|disposable/i.test(skillMdContent)) missingCues.push("temp dir");
    if (!/\b(?:port|loopback|localhost|127\.0\.0\.1)\b/i.test(skillMdContent)) missingCues.push("port/loopback");
    if (!/\bhermetic\b|no\s+prod(?:uction)?|no\s+live/i.test(skillMdContent)) missingCues.push("hermetic/no-prod");
    checks.push({
      id: "isolation-cues",
      ok: missingCues.length === 0,
      detail:
        missingCues.length === 0
          ? "Isolation cues present (temp dir, port/loopback, hermetic/no-prod)"
          : `Missing isolation cues: ${missingCues.join(", ")}`,
    });
    if (missingCues.length > 0) {
      warnings.push(`SKILL.md is missing hermetic isolation cues: ${missingCues.join(", ")}.`);
    }
  }

  return {
    ok: checks.every((check) => check.ok),
    app,
    root: projectDir,
    target_dir: targetDir,
    sync_commit: syncCommit,
    head_sha: headSha,
    drifted_files: driftedFiles,
    checks,
    warnings,
    next,
  };
}
