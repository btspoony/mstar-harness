import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, type Stats } from "node:fs";
import { dirname, join } from "node:path";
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
  const files = collectDraftFiles(draft.draftDir);
  const targetStat = lstatOrNull(input.targetDir);
  if (targetStat !== null) {
    if (!input.force) {
      throw new SkillDraftError(
        "skill-draft.target-exists",
        `target skill directory already exists: ${input.targetDir}; pass --force to overwrite it`,
        { targetDir: input.targetDir },
      );
    }
    if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
      throw new SkillDraftError(
        "skill-draft.target-exists",
        `target path exists and is not a directory: ${input.targetDir}`,
        { targetDir: input.targetDir },
      );
    }
    rmSync(input.targetDir, { recursive: true, force: true });
  }
  mkdirSync(input.targetDir, { recursive: true });
  for (const relativePath of files) {
    const segments = relativePath.split("/");
    const destination = join(input.targetDir, ...segments);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, readFileSync(join(draft.draftDir, ...segments)));
  }
  return { targetDir: input.targetDir, name: draft.name, files };
}
