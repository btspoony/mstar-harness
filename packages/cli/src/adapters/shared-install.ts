import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCliCommand } from "../exec";
import { resolveProjectRoot } from "../utils";

export const REPO_URL = "https://github.com/btspoony/mstar-harness.git";
export const PLUGIN_NAME = "morning-star-harness";
export const HARNESS_REPO_PATH = path.join(os.homedir(), ".mstar", "harness");

const HARNESS_MARKERS = [
  ".codex-plugin/plugin.json",
  ".zcode-plugin/plugin.json",
  ".omp-plugin/plugin.json",
  ".antigravity-plugin/plugin.json",
];

/** Command names the old install linked but the harness no longer ships: the
 *  entry contract's naming rule keeps `codebase-*` for writes and names the
 *  read-only audit `amazing-audit`.
 *  see skills/mstar-harness-core/references/entry-contract.md */
const LEGACY_PROJECT_COMMAND_NAMES = ["codebase-audit"] as const;

export const PROJECT_COMMAND_NAMES = [
  "iteration-start",
  "iteration-drive",
  "iteration-loop",
  "amazing-audit",
  "codebase-comment-cleanup",
  "codebase-arch-governance",
  "amazing-test-audit",
  "amazing-pr-review",
  "amazing-e2e-check",
] as const;

function harnessMarkerPath() {
  for (const marker of HARNESS_MARKERS) {
    const candidate = path.join(HARNESS_REPO_PATH, marker);
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(HARNESS_REPO_PATH, HARNESS_MARKERS[0]);
}

function pathOrSymlinkExists(filePath: string) {
  try {
    fs.lstatSync(filePath);
    return true;
  } catch {
    return false;
  }
}

export function ensureDir(dirPath: string, dryRun: boolean) {
  if (dryRun) return;
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

export function runCommand(command: string[], cwd: string, dryRun: boolean): void {
  runCliCommand(command, { cwd, dryRun });
}

export function ensureLocalHarnessRepo(dryRun: boolean) {
  const notes: string[] = [];
  if (fs.existsSync(HARNESS_REPO_PATH)) {
    const errors = validateLocalHarnessRepo(dryRun);
    if (!errors.length) {
      notes.push(`Using existing local harness repo at ${HARNESS_REPO_PATH}`);
      return notes;
    }
    if (dryRun) throw new Error(errors.join("\n"));
    const brokenPath = `${HARNESS_REPO_PATH}.broken-${Date.now()}`;
    try {
      fs.renameSync(HARNESS_REPO_PATH, brokenPath);
    } catch (error) {
      throw new Error(`${errors.join("\n")}\nCould not move broken checkout aside: ${String(error)}. Recover by moving ${HARNESS_REPO_PATH} aside manually, then rerun the installer.`);
    }
    notes.push(`Moved invalid checkout to ${brokenPath} for diagnosis`);
    ensureDir(path.dirname(HARNESS_REPO_PATH), false);
    try {
      runCommand(["git", "clone", REPO_URL, HARNESS_REPO_PATH], path.dirname(HARNESS_REPO_PATH), false);
    } catch (error) {
      throw new Error(`Existing checkout validation failed:\n${errors.join("\n")}\nRe-clone attempt failed: ${String(error)}. The broken checkout is preserved at ${brokenPath}; remove or move the failed ${HARNESS_REPO_PATH} and rerun the installer.`);
    }
    const cloneErrors = validateLocalHarnessRepo();
    if (cloneErrors.length) {
      throw new Error(`Existing checkout validation failed:\n${errors.join("\n")}\nRe-clone validation failed:\n${cloneErrors.join("\n")}. The broken checkout is preserved at ${brokenPath}; remove or move the failed ${HARNESS_REPO_PATH} and rerun the installer.`);
    }
    notes.push(`Cloned ${REPO_URL} to ${HARNESS_REPO_PATH}`);
    return notes;
  }

  ensureDir(path.dirname(HARNESS_REPO_PATH), dryRun);
  runCommand(["git", "clone", REPO_URL, HARNESS_REPO_PATH], path.dirname(HARNESS_REPO_PATH), dryRun);
  if (!dryRun) {
    const errors = validateLocalHarnessRepo();
    if (errors.length) throw new Error(`Clone validation failed:\n${errors.join("\n")}. Remove or move ${HARNESS_REPO_PATH} and rerun the installer.`);
  }
  notes.push(`Cloned ${REPO_URL} to ${HARNESS_REPO_PATH}`);
  return notes;
}

export function validateLocalHarnessRepo(dryRun = false) {
  const errors: string[] = [];
  if (!fs.existsSync(HARNESS_REPO_PATH)) {
    errors.push(`Missing local harness repo: ${HARNESS_REPO_PATH}`);
    return errors;
  }
  const marker = harnessMarkerPath();
  if (!fs.existsSync(path.join(HARNESS_REPO_PATH, ".git"))) {
    errors.push(`Local harness repo is missing .git: ${HARNESS_REPO_PATH}`);
  } else {
    if (!dryRun) {
      try {
        runCommand(["git", "-C", HARNESS_REPO_PATH, "rev-parse", "--verify", "HEAD"], HARNESS_REPO_PATH, false);
      } catch {
        errors.push(`Local harness repo has no resolvable HEAD: ${HARNESS_REPO_PATH}`);
      }
    }
  }
  if (!fs.existsSync(marker)) {
    errors.push(
      `Local harness repo is missing a plugin marker (expected one of: ${HARNESS_MARKERS.join(", ")}).`,
    );
  }
  return errors;
}

/** Cursor cannot load symlinked plugin roots — use a materialized git checkout. */
export function ensureGitCheckout(repoUrl: string, checkoutPath: string, dryRun: boolean) {
  const notes: string[] = [];
  const parentDir = path.dirname(checkoutPath);

  if (pathOrSymlinkExists(checkoutPath)) {
    const stat = fs.lstatSync(checkoutPath);
    if (stat.isSymbolicLink()) {
      notes.push(
        dryRun
          ? `Would remove symlink at ${checkoutPath} and clone ${repoUrl}`
          : `Removed symlink at ${checkoutPath} (Cursor requires a real directory)`,
      );
      if (dryRun) return notes;
      fs.unlinkSync(checkoutPath);
    } else if (fs.existsSync(path.join(checkoutPath, ".git"))) {
      if (!dryRun) {
        runCommand(["git", "-C", checkoutPath, "pull", "--ff-only"], checkoutPath, dryRun);
      }
      notes.push(`Updated git checkout at ${checkoutPath}`);
      return notes;
    } else {
      throw new Error(`Path exists but is not a git checkout: ${checkoutPath}`);
    }
  }

  ensureDir(parentDir, dryRun);
  if (!dryRun) {
    runCommand(["git", "clone", repoUrl, checkoutPath], parentDir, dryRun);
  }
  notes.push(`${dryRun ? "Would clone" : "Cloned"} ${repoUrl} to ${checkoutPath}`);
  return notes;
}

export function validateGitCheckout(checkoutPath: string, markerRelativePath: string) {
  const errors: string[] = [];
  if (!pathOrSymlinkExists(checkoutPath)) {
    errors.push(`Missing checkout directory: ${checkoutPath}`);
    return errors;
  }
  const stat = fs.lstatSync(checkoutPath);
  if (stat.isSymbolicLink()) {
    errors.push(
      `Path must be a real directory, not a symlink: ${checkoutPath}. Run: mstar-harness init --target cursor`,
    );
    return errors;
  }
  if (!fs.existsSync(path.join(checkoutPath, ".git"))) {
    errors.push(`Path is not a git checkout: ${checkoutPath}`);
  }
  const marker = path.join(checkoutPath, markerRelativePath);
  if (!fs.existsSync(marker)) {
    errors.push(`Missing marker file: ${marker}`);
  }
  return errors;
}

export function ensureSymlink(target: string, linkPath: string, dryRun: boolean) {
  if (pathOrSymlinkExists(linkPath)) {
    const stat = fs.lstatSync(linkPath);
    if (!stat.isSymbolicLink()) {
      throw new Error(`Path exists and is not a symlink: ${linkPath}`);
    }
    if (!fs.existsSync(target)) {
      throw new Error(`Symlink target is missing: ${target}`);
    }
    let actual: string | null = null;
    try {
      actual = fs.realpathSync(linkPath);
    } catch {
      actual = null;
    }
    const expected = fs.realpathSync(target);
    if (actual !== expected) {
      let installerManaged = actual === null;
      if (actual !== null && fs.existsSync(HARNESS_REPO_PATH)) {
        try {
          const harnessRoot = fs.realpathSync(HARNESS_REPO_PATH);
          installerManaged = actual === harnessRoot || actual.startsWith(harnessRoot + path.sep);
        } catch {
          installerManaged = false;
        }
      }
      if (!installerManaged) {
        throw new Error(
          `Symlink ${linkPath} points to ${actual}, which this installer does not manage. ` +
            `Remove it (\`rm -- ${quotePath(linkPath)}\`) and re-run init to link the harness command, or keep your link and skip project command skills.`,
        );
      }
      if (dryRun) return `Would replace symlink ${linkPath} -> ${target}`;
      fs.unlinkSync(linkPath);
      fs.symlinkSync(target, linkPath);
      return `Replaced symlink ${linkPath} -> ${target}`;
    }
    return `Symlink already exists: ${linkPath} -> ${target}`;
  }

  ensureDir(path.dirname(linkPath), dryRun);
  if (!dryRun) fs.symlinkSync(target, linkPath);
  return `Linked ${linkPath} -> ${target}`;
}

export function validateSymlink(target: string, linkPath: string) {
  const errors: string[] = [];
  if (!pathOrSymlinkExists(linkPath)) {
    errors.push(`Missing symlink: ${linkPath}`);
    return errors;
  }
  const stat = fs.lstatSync(linkPath);
  if (!stat.isSymbolicLink()) {
    errors.push(`Path exists but is not a symlink: ${linkPath}`);
    return errors;
  }
  if (!fs.existsSync(target)) {
    errors.push(`Symlink target is missing: ${target}`);
    return errors;
  }
  const actual = fs.realpathSync(linkPath);
  const expected = fs.realpathSync(target);
  if (actual !== expected) {
    errors.push(`Symlink ${linkPath} points to ${actual}, expected ${expected}`);
  }
  return errors;
}

function projectCommandSourcePath(skillName: string) {
  return path.join(HARNESS_REPO_PATH, "commands", `${skillName}.md`);
}

function projectCommandSkillLinkPath(skillName: string) {
  return path.join(resolveProjectRoot(), ".agents", "skills", skillName, "SKILL.md");
}

function quotePath(value: string) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function commandTrackedInHead(skillName: string) {
  try {
    execFileSync("git", ["-C", HARNESS_REPO_PATH, "cat-file", "-e", `HEAD:commands/${skillName}.md`], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

function assertProjectCommandSources(targetId: string, targetLabel: string, dryRun: boolean): string[] {
  if (!fs.existsSync(HARNESS_REPO_PATH)) return [];
  const missing = PROJECT_COMMAND_NAMES.filter((name) => !fs.existsSync(projectCommandSourcePath(name)));
  if (!missing.length) return [];
  const repo = quotePath(HARNESS_REPO_PATH);
  const absent = missing.filter((name) => !commandTrackedInHead(name)).map((name) => quotePath(projectCommandSourcePath(name)));
  const deleted = missing.filter(commandTrackedInHead).map((name) => `commands/${name}.md`);
  const recovery = [
    absent.length ? `The checkout at ${repo} does not have ${absent.join(", ")} in HEAD; refresh it with \`git -C ${repo} pull --ff-only\`.` : "",
    deleted.length ? `The checkout at ${repo} has ${deleted.map(quotePath).join(", ")} in HEAD but not in the working tree; run \`git -C ${repo} restore -- ${deleted.map(quotePath).join(" ")}\`.` : "",
  ].filter(Boolean).join(" ");
  const refusal =
    `Missing ${targetLabel} project command sources: ${missing.map((name) => quotePath(projectCommandSourcePath(name))).join(", ")}. ` +
    `${recovery} Then retry: init --target ${targetId} --scope project.`;
  if (!dryRun) throw new Error(refusal);
  return [`Would refuse: ${refusal}`];
}

/** Link targets under `~/.mstar/harness` are this installer's; anything else is the user's.
 *  Both the lexical and the resolved root match: macOS reports `/private/var` for `/var`.
 *  see skills/mstar-harness-core/references/entry-contract.md */
function pointsIntoHarnessRepo(target: string) {
  const roots = [HARNESS_REPO_PATH];
  try {
    roots.push(fs.realpathSync(HARNESS_REPO_PATH));
  } catch {
    // A missing checkout leaves only the lexical root; a dangling managed link still matches
    // it. see skills/mstar-harness-core/references/entry-contract.md
  }
  return roots.some((root) => target === root || target.startsWith(root + path.sep));
}

type LegacyCommandSkillLink = { linkPath: string; target: string | null; managed: boolean };

function inspectLegacyCommandSkillLink(skillName: string): LegacyCommandSkillLink | null {
  const linkPath = projectCommandSkillLinkPath(skillName);
  if (!pathOrSymlinkExists(linkPath)) return null;
  const stat = fs.lstatSync(linkPath);
  if (!stat.isSymbolicLink()) return { linkPath, target: null, managed: false };
  const target = path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath));
  return { linkPath, target, managed: pointsIntoHarnessRepo(target) };
}

/** Drop the managed `codebase-audit` skill link the old install left behind after the rename. */
export function retireLegacyProjectCommandSkillLinks(dryRun: boolean): string[] {
  const notes: string[] = [];
  for (const skillName of LEGACY_PROJECT_COMMAND_NAMES) {
    const link = inspectLegacyCommandSkillLink(skillName);
    if (!link) continue;
    if (!link.managed || link.target === null) {
      notes.push(`Left a legacy command skill path this installer does not manage in place: ${link.linkPath}${link.target ? ` -> ${link.target}` : ""}`);
      continue;
    }
    if (dryRun) {
      notes.push(`Would remove stale legacy command skill link: ${link.linkPath} -> ${link.target}`);
      continue;
    }
    fs.unlinkSync(link.linkPath);
    notes.push(`Removed stale legacy command skill link: ${link.linkPath} -> ${link.target}`);
  }
  return notes;
}

/** Symlink harness `commands/*.md` into project `.agents/skills/<name>/SKILL.md`. */
export function ensureProjectCommandSkillLinks(targetId: string, targetLabel: string, dryRun: boolean): string[] {
  const notes = assertProjectCommandSources(targetId, targetLabel, dryRun);
  if (notes.length) return notes;
  notes.push(...retireLegacyProjectCommandSkillLinks(dryRun));
  for (const skillName of PROJECT_COMMAND_NAMES) {
    notes.push(ensureSymlink(projectCommandSourcePath(skillName), projectCommandSkillLinkPath(skillName), dryRun));
  }
  notes.push(
    `Installed ${targetLabel} project-scoped command skills under .agents/skills/ (${PROJECT_COMMAND_NAMES.join(", ")}) \u2014 symlinked to harness commands/*.md.`,
  );
  return notes;
}

/** Validate project `.agents/skills/<name>/SKILL.md` symlinks against harness `commands/*.md`.
 *  A path this installer does not own is reported once by
 *  retireLegacyProjectCommandSkillLinks during init, never as a doctor error:
 *  doctor must not fail forever over a user's own file.
 *  see skills/mstar-harness-core/references/entry-contract.md */
export function validateProjectCommandSkillLinks(): string[] {
  const errors: string[] = [];
  for (const skillName of PROJECT_COMMAND_NAMES) {
    errors.push(...validateSymlink(projectCommandSourcePath(skillName), projectCommandSkillLinkPath(skillName)));
  }
  for (const skillName of LEGACY_PROJECT_COMMAND_NAMES) {
    let link: LegacyCommandSkillLink | null;
    try {
      link = inspectLegacyCommandSkillLink(skillName);
    } catch (error) {
      errors.push(`Could not inspect legacy command skill link for ${skillName}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!link || !link.managed || link.target === null) continue;
    errors.push(`Stale legacy command skill link: ${link.linkPath} -> ${link.target}. Run: mstar-harness init at project scope to remove it.`);
  }
  return errors;
}
