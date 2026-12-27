import { randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "../../kernel/document-frontmatter.js";
import { isValidSkillDraftName } from "./render.js";
import { SKILL_DRAFT_FILE, SkillDraftError } from "./types.js";

export type SkillDraftInspection = {
  draftDir: string;
  skillPath: string;
  text: string;
  name: string;
};

function lstatOrNull(target: string): Stats | null {
  try {
    return lstatSync(target);
  } catch {
    return null;
  }
}

function canonicalPath(target: string): string {
  let dir = resolve(target);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(dir), ...rest.reverse());
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return resolve(target);
      rest.push(basename(dir));
      dir = parent;
    }
  }
}

function isAtOrBelow(dir: string, root: string): boolean {
  const rel = relative(root, dir);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Read and validate the draft directory shape and frontmatter name of SKILL.md. */
export function readSkillDraft(draftDir: string): SkillDraftInspection {
  const draftStat = lstatOrNull(draftDir);
  if (draftStat === null) {
    throw new SkillDraftError("skill-draft.draft-invalid", `draft directory not found: ${draftDir}`, { draftDir });
  }
  if (draftStat.isSymbolicLink()) {
    throw new SkillDraftError("skill-draft.draft-invalid", `draft directory must not be a symlink: ${draftDir}`, { draftDir });
  }
  if (!draftStat.isDirectory()) {
    throw new SkillDraftError("skill-draft.draft-invalid", `draft path is not a directory: ${draftDir}`, { draftDir });
  }
  const skillPath = join(draftDir, SKILL_DRAFT_FILE);
  const skillStat = lstatOrNull(skillPath);
  if (skillStat === null || !skillStat.isFile()) {
    throw new SkillDraftError(
      "skill-draft.draft-invalid",
      `draft has no readable regular ${SKILL_DRAFT_FILE}: ${skillPath}`,
      { draftDir, skillPath },
    );
  }
  const text = readFileSync(skillPath, "utf8");
  const { frontmatter, fenced } = extractFrontmatterAndBody(text);
  if (!fenced) {
    throw new SkillDraftError(
      "skill-draft.draft-invalid",
      `draft ${SKILL_DRAFT_FILE} has no frontmatter block: ${skillPath}`,
      { draftDir, skillPath },
    );
  }
  let name = "";
  try {
    const parsed = parseDocumentFrontmatter(frontmatter, SKILL_DRAFT_FILE);
    if (typeof parsed.name === "string") name = parsed.name;
  } catch (error) {
    throw new SkillDraftError(
      "skill-draft.draft-invalid",
      `draft ${SKILL_DRAFT_FILE} frontmatter cannot be parsed: ${error instanceof Error ? error.message : String(error)}`,
      { draftDir, skillPath },
    );
  }
  if (!isValidSkillDraftName(name)) {
    throw new SkillDraftError(
      "skill-draft.draft-invalid",
      `draft ${SKILL_DRAFT_FILE} frontmatter name "${name}" must be a lowercase-hyphen slug`,
      { draftDir, skillPath, name },
    );
  }
  return { draftDir, skillPath, text, name };
}

function collectDraftFiles(draftDir: string, relativeDir = ""): string[] {
  const directory = relativeDir === "" ? draftDir : join(draftDir, relativeDir);
  const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name));
  const files: string[] = [];
  for (const entry of entries) {
    const relativePath = relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      throw new SkillDraftError("skill-draft.draft-invalid", `draft contains a symlink, refusing to copy it: ${relativePath}`, { draftDir, path: relativePath });
    }
    if (entry.isDirectory()) {
      files.push(...collectDraftFiles(draftDir, relativePath));
      continue;
    }
    if (!entry.isFile()) {
      throw new SkillDraftError("skill-draft.draft-invalid", `draft contains a non-regular entry: ${relativePath}`, { draftDir, path: relativePath });
    }
    files.push(relativePath);
  }
  return files;
}

/**
 * Copy a validated draft directory into the target skill directory without
 * following symlinks, refusing an existing target unless force is set. Only the
 * target directory is written; no host configuration is touched.
 */
export type PromotedSkillDraft = {
  targetDir: string;
  name: string;
  files: string[];
};

export function promoteSkillDraft(input: { draftDir: string; targetDir: string; force?: boolean }): PromotedSkillDraft {
  const draft = readSkillDraft(input.draftDir);
  const canonicalDraft = canonicalPath(draft.draftDir);
  const canonicalTarget = canonicalPath(input.targetDir);
  if (isAtOrBelow(canonicalDraft, canonicalTarget) || isAtOrBelow(canonicalTarget, canonicalDraft)) {
    throw new SkillDraftError(
      "skill-draft.target-invalid",
      `target directory ${input.targetDir} overlaps the draft directory ${draft.draftDir}; choose another --target`,
      { draftDir: draft.draftDir, targetDir: input.targetDir },
    );
  }
  const files = collectDraftFiles(draft.draftDir);
  const staged = files.map((relativePath) => {
    const segments = relativePath.split("/");
    const sourcePath = join(draft.draftDir, ...segments);
    try {
      return { segments, bytes: readFileSync(sourcePath), mode: lstatSync(sourcePath).mode & 0o777 };
    } catch (error) {
      throw new SkillDraftError(
        "skill-draft.draft-invalid",
        `draft file could not be read: ${relativePath} (${error instanceof Error ? error.message : String(error)})`,
        { draftDir: draft.draftDir, path: relativePath },
      );
    }
  });
  const targetStat = lstatOrNull(input.targetDir);
  if (targetStat !== null) {
    if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
      throw new SkillDraftError(
        "skill-draft.target-invalid",
        `target path exists and is not a directory: ${input.targetDir}; remove or relocate it or choose another --target`,
        { targetDir: input.targetDir },
      );
    }
    if (!input.force) {
      throw new SkillDraftError(
        "skill-draft.target-exists",
        `target skill directory already exists: ${input.targetDir}; pass --force to overwrite it`,
        { targetDir: input.targetDir },
      );
    }
  }
  const directoryMode = targetStat !== null && (targetStat.mode & 0o077) !== 0 ? targetStat.mode & 0o777 : 0o755;
  const parent = dirname(resolve(input.targetDir));
  let tempDir: string | null = null;
  let backupDir: string | null = null;
  try {
    mkdirSync(parent, { recursive: true });
    tempDir = mkdtempSync(join(parent, `.${basename(input.targetDir)}.tmp-`));
    for (const file of staged) {
      const destination = join(tempDir, ...file.segments);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, file.bytes);
      chmodSync(destination, file.mode);
    }
    chmodSync(tempDir, directoryMode);
    if (targetStat !== null) {
      backupDir = join(parent, `.${basename(input.targetDir)}.old-${randomUUID()}`);
      renameSync(input.targetDir, backupDir);
      try {
        renameSync(tempDir, input.targetDir);
        tempDir = null;
      } catch (error) {
        renameSync(backupDir, input.targetDir);
        backupDir = null;
        throw error;
      }
      try {
        rmSync(backupDir, { recursive: true, force: true });
      } catch {}
      backupDir = null;
    } else {
      renameSync(tempDir, input.targetDir);
      tempDir = null;
    }
  } catch (error) {
    if (tempDir !== null) rmSync(tempDir, { recursive: true, force: true });
    if (backupDir !== null && lstatOrNull(input.targetDir) === null) {
      try {
        renameSync(backupDir, input.targetDir);
      } catch {}
    }
    if (error instanceof SkillDraftError) throw error;
    throw new SkillDraftError(
      "skill-draft.target-invalid",
      `target directory ${input.targetDir} could not be written (${error instanceof Error ? error.message : String(error)}); the previous target was left unchanged`,
      { draftDir: draft.draftDir, targetDir: input.targetDir },
    );
  }
  return { targetDir: input.targetDir, name: draft.name, files };
}
