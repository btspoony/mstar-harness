import fs from "node:fs";
import path from "node:path";

/** see skills/mstar-harness-core/references/entry-contract.md */
export const LEGACY_PROJECT_COMMAND_NAMES = [
  "codebase-audit",
  "iteration-start",
  "iteration-drive",
  "iteration-loop",
] as const;

export const PROJECT_COMMAND_NAMES = [
  "amazing-audit",
  "codebase-comment-cleanup",
  "codebase-arch-governance",
  "codebase-test-rebalance",
  "codebase-skills-improve",
  "amazing-test-audit",
  "amazing-pr-review",
  "amazing-e2e-check",
  "amazing-wish",
  "amazing-help",
  "amazing-impact-check",
  "amazing-perf-check",
] as const;

function pathOrSymlinkExists(filePath: string): boolean {
  try {
    fs.lstatSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function pointsIntoHarnessRepo(target: string, harnessRepoPath: string): boolean {
  const roots = [harnessRepoPath];
  try {
    roots.push(fs.realpathSync(harnessRepoPath));
  } catch {
    // see skills/mstar-harness-core/references/entry-contract.md — missing checkout still matches lexical root for dangling managed links.
  }
  return roots.some((root) => target === root || target.startsWith(root + path.sep));
}

function projectCommandSkillLinkPath(projectRoot: string, skillName: string): string {
  return path.join(projectRoot, ".agents", "skills", skillName, "SKILL.md");
}

function projectCommandSourcePath(harnessRepoPath: string, skillName: string): string {
  return path.join(harnessRepoPath, "commands", `${skillName}.md`);
}

function initHint(target?: string): string {
  return target ? `mstar-harness init --target ${target} --scope project` : "mstar-harness init at project scope";
}

function validateProjectCommandSymlink(sourcePath: string, linkPath: string, target?: string): string[] {
  const hint = initHint(target);
  if (!pathOrSymlinkExists(linkPath)) {
    return [`Missing project command skill symlink: ${linkPath} (run \`${hint}\`).`];
  }
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(linkPath);
  } catch (error) {
    return [`Could not inspect project command skill symlink ${linkPath}: ${error instanceof Error ? error.message : String(error)}`];
  }
  if (!stat.isSymbolicLink()) {
    return [`Project command skill path must be a symlink: ${linkPath} (run \`${hint}\`).`];
  }
  if (!fs.existsSync(sourcePath)) {
    return [`Project command skill symlink target is missing: ${sourcePath} (run \`${hint}\`).`];
  }
  let actual: string;
  try {
    actual = fs.realpathSync(linkPath);
  } catch (error) {
    return [`Could not resolve project command skill symlink ${linkPath}: ${error instanceof Error ? error.message : String(error)} (run \`${hint}\`).`];
  }
  const expected = fs.realpathSync(sourcePath);
  if (actual !== expected) {
    return [`Project command skill symlink ${linkPath} points to ${actual}, expected ${expected} (run \`${hint}\`).`];
  }
  return [];
}

/** Validate project `.agents/skills/<name>/SKILL.md` symlinks against harness `commands/*.md` and report stale managed legacy links. */
export function validateProjectCommandSkillLinks(
  projectRoot: string,
  harnessRepoPath: string,
  target?: string,
): string[] {
  const errors: string[] = [];
  for (const skillName of PROJECT_COMMAND_NAMES) {
    errors.push(
      ...validateProjectCommandSymlink(
        projectCommandSourcePath(harnessRepoPath, skillName),
        projectCommandSkillLinkPath(projectRoot, skillName),
        target,
      ),
    );
  }
  for (const skillName of LEGACY_PROJECT_COMMAND_NAMES) {
    const linkPath = projectCommandSkillLinkPath(projectRoot, skillName);
    if (!pathOrSymlinkExists(linkPath)) continue;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(linkPath);
    } catch (error) {
      errors.push(`Could not inspect legacy command skill link for ${skillName}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!stat.isSymbolicLink()) continue;
    let resolvedTarget: string;
    try {
      resolvedTarget = path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath));
    } catch (error) {
      errors.push(`Could not inspect legacy command skill link for ${skillName}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!pointsIntoHarnessRepo(resolvedTarget, harnessRepoPath)) continue;
    errors.push(`Stale legacy command skill link: ${linkPath} -> ${resolvedTarget}. Run: ${initHint(target)} to remove it.`);
  }
  return errors;
}
