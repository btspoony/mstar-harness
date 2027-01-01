import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { extractFrontmatterAndBody, parseDocumentFrontmatter, quoteFrontmatterScalar } from "../../kernel/document-frontmatter.js";
import { isValidSkillDraftName } from "./render.js";
import { PRECEDENT_SOURCE_TYPES, SKILL_DRAFT_FILE, SkillDraftError, type PrecedentSourceType } from "./types.js";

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
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function assertDraftSourcePath(draftDir: string, relativePath: string): void {
  const root = resolve(draftDir);
  const rootStat = lstatOrNull(root);
  if (rootStat === null) {
    throw new SkillDraftError("skill-draft.draft-invalid", `draft directory not found: ${draftDir}`, { draftDir, path: relativePath });
  }
  if (rootStat.isSymbolicLink()) {
    throw new SkillDraftError("skill-draft.draft-invalid", `draft directory must not be a symlink: ${draftDir}`, { draftDir, path: relativePath });
  }
  if (!rootStat.isDirectory()) {
    throw new SkillDraftError("skill-draft.draft-invalid", `draft path is not a directory: ${draftDir}`, { draftDir, path: relativePath });
  }
  const segments = relativePath.split("/").filter((part) => part !== "");
  let current = root;
  for (let index = 0; index < segments.length; index += 1) {
    current = join(current, segments[index]!);
    const stat = lstatOrNull(current);
    const isLeaf = index === segments.length - 1;
    if (stat === null) {
      throw new SkillDraftError("skill-draft.draft-invalid", `draft file could not be read: ${relativePath} (path is missing)`, { draftDir, path: relativePath });
    }
    if (stat.isSymbolicLink()) {
      throw new SkillDraftError("skill-draft.draft-invalid", `draft contains a symlink, refusing to copy it: ${relativePath}`, { draftDir, path: relativePath });
    }
    if (isLeaf && !stat.isFile()) {
      throw new SkillDraftError("skill-draft.draft-invalid", `draft contains a non-regular entry: ${relativePath}`, { draftDir, path: relativePath });
    }
    if (!isLeaf && !stat.isDirectory()) {
      throw new SkillDraftError("skill-draft.draft-invalid", `draft parent is not a directory: ${relativePath}`, { draftDir, path: relativePath });
    }
  }
}

function assertDraftSourceContained(draftDir: string, sourcePath: string, relativePath: string): void {
  let realRoot: string;
  let realSource: string;
  try {
    realRoot = realpathSync(resolve(draftDir));
    realSource = realpathSync(sourcePath);
  } catch (error) {
    throw new SkillDraftError(
      "skill-draft.draft-invalid",
      `draft file could not be resolved: ${relativePath} (${error instanceof Error ? error.message : String(error)})`,
      { draftDir, path: relativePath },
    );
  }
  if (realSource === realRoot || !isAtOrBelow(realSource, realRoot)) {
    throw new SkillDraftError(
      "skill-draft.draft-invalid",
      `draft file resolves outside the draft directory: ${relativePath}`,
      { draftDir, path: relativePath },
    );
  }
}

function readSkillDraftFile(draftDir: string, skillPath: string): string {
  assertDraftSourcePath(draftDir, SKILL_DRAFT_FILE);
  let fd: number;
  try {
    fd = openSync(skillPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    throw new SkillDraftError(
      "skill-draft.draft-invalid",
      `draft has no readable regular ${SKILL_DRAFT_FILE}: ${skillPath}`,
      { draftDir, skillPath },
    );
  }
  try {
    if (!fstatSync(fd).isFile()) {
      throw new SkillDraftError(
        "skill-draft.draft-invalid",
        `draft has no readable regular ${SKILL_DRAFT_FILE}: ${skillPath}`,
        { draftDir, skillPath },
      );
    }
    assertDraftSourcePath(draftDir, SKILL_DRAFT_FILE);
    assertDraftSourceContained(draftDir, skillPath, SKILL_DRAFT_FILE);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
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
  const text = readSkillDraftFile(draftDir, skillPath);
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


function draftBodyWithoutFrontmatter(draft: SkillDraftInspection): string {
  const { body } = extractFrontmatterAndBody(draft.text);
  return body.trim();
}

function fencesBalanced(text: string): boolean {
  let open: { char: string; length: number } | undefined;
  for (const line of text.split(/\r?\n/)) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open === undefined) {
      if (match !== null) open = { char: match[1]![0]!, length: match[1]!.length };
      continue;
    }
    if (match !== null && match[1]![0] === open.char && match[1]!.length >= open.length && match[2]!.trim() === "") {
      open = undefined;
    }
  }
  return open === undefined;
}

export type RenderedPromotedDocument = {
  fileName: string;
  content: string;
};

function quotePrecedentTrigger(value: string): string {
  const oneLine = value.replace(/\s+/g, " ").trim();
  const plainSafe = oneLine !== ""
    && !/[:#"'\\]/.test(oneLine)
    && !/^[\[\]{}&*!>|%@`-]/.test(oneLine)
    && !/^(?:true|false|null|~|-?\d+(?:\.\d+)?)$/i.test(oneLine);
  return plainSafe ? oneLine : `|-\n  ${oneLine}`;
}

/** Render a clean incremental precedent file for `{DECISIONS_DIR}/precedents/`. */
export function renderPrecedentFromDraft(
  draft: SkillDraftInspection,
  options: {
    date?: string;
    principles: readonly string[];
    sourceType: PrecedentSourceType;
    reconsiderTrigger?: string;
    subsystems?: readonly string[];
    coveredPaths?: readonly string[];
    syncCommit?: string;
  },
): RenderedPromotedDocument {
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  const principles = options.principles.map((entry) => entry.trim()).filter((entry) => entry !== "");
  const subsystems = (options.subsystems ?? []).map((entry) => entry.trim()).filter((entry) => entry !== "");
  const coveredPaths = (options.coveredPaths ?? []).map((entry) => entry.trim()).filter((entry) => entry !== "");
  if (principles.length === 0 || principles.some((entry) => !/^P\d+$/.test(entry))) {
    throw new SkillDraftError(
      "skill-draft.precedent-fields-required",
      "promoting to a precedent requires non-empty P# principles",
      { draftDir: draft.draftDir, principles },
    );
  }
  if (!(PRECEDENT_SOURCE_TYPES as readonly string[]).includes(options.sourceType)) {
    throw new SkillDraftError(
      "skill-draft.precedent-fields-required",
      `source_type must be one of ${PRECEDENT_SOURCE_TYPES.join(", ")}`,
      { draftDir: draft.draftDir, sourceType: options.sourceType },
    );
  }
  const reconsiderTrigger = (options.reconsiderTrigger?.trim() || `Revisit when the workflow or boundary described in ${draft.name} changes.`).replace(/\s+/g, " ");
  const body = draftBodyWithoutFrontmatter(draft);
  if (body.includes(".mstar/") || reconsiderTrigger.includes(".mstar/")) {
    throw new SkillDraftError(
      "skill-draft.lint-failed",
      `draft ${draft.skillPath} or its reconsider trigger references the local .mstar/ harness root, which precedents may not carry`,
      { draftDir: draft.draftDir, skillPath: draft.skillPath },
    );
  }
  if (!fencesBalanced(body)) {
    throw new SkillDraftError(
      "skill-draft.lint-failed",
      `draft ${draft.skillPath} has an unclosed fenced code block`,
      { draftDir: draft.draftDir, skillPath: draft.skillPath },
    );
  }
  const content = [
    "---",
    "status: active",
    "principles:",
    ...principles.map((entry) => `  - ${quoteFrontmatterScalar(entry)}`),
    ...(subsystems.length > 0
      ? ["subsystems:", ...subsystems.map((entry) => `  - ${quoteFrontmatterScalar(entry)}`)]
      : ["subsystems: []"]),
    `reconsider_trigger: ${quotePrecedentTrigger(reconsiderTrigger)}`,
    `source_type: ${options.sourceType}`,
    ...(coveredPaths.length > 0 && options.syncCommit !== undefined && options.syncCommit.trim() !== ""
      ? [`sync_commit: ${quoteFrontmatterScalar(options.syncCommit.trim())}`]
      : []),
    ...(coveredPaths.length > 0 ? ["covered_paths:", ...coveredPaths.map((entry) => `  - ${quoteFrontmatterScalar(entry)}`)] : []),
    "---",
    "",
    `# Precedent: ${draft.name}`,
    "",
    body,
    "",
  ].join("\n");
  return { fileName: `${date}-${draft.name}.md`, content };
}

function draftFrontmatterValue(draft: SkillDraftInspection, key: string): string | undefined {
  const { frontmatter, fenced } = extractFrontmatterAndBody(draft.text);
  if (!fenced) return undefined;
  try {
    const parsed = parseDocumentFrontmatter(frontmatter, SKILL_DRAFT_FILE);
    const value = parsed[key];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Render a clean knowledge entry for `{KNOWLEDGE_DIR}/<category>/<slug>.md`. */
export function renderKnowledgeFromDraft(
  draft: SkillDraftInspection,
  options: {
    date?: string;
    module?: string;
    category?: string;
    severity?: string;
    problemType?: string;
    affectedPaths?: readonly string[];
    syncCommit?: string;
  } = {},
): RenderedPromotedDocument & { category: string } {
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  const body = draftBodyWithoutFrontmatter(draft);
  const moduleName = options.module?.trim() || draftFrontmatterValue(draft, "module") || "workflow";
  const category = options.category?.trim() || draftFrontmatterValue(draft, "category") || "best-practices";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(category)) {
    throw new SkillDraftError(
      "skill-draft.knowledge-path-invalid",
      `knowledge category "${category}" must be a single lowercase-hyphen directory segment`,
      { draftDir: draft.draftDir, category },
    );
  }
  const severity = options.severity?.trim() || draftFrontmatterValue(draft, "severity") || "low";
  if (!/^(?:critical|high|medium|low)$/.test(severity)) {
    throw new SkillDraftError(
      "skill-draft.knowledge-path-invalid",
      `knowledge severity "${severity}" must be one of critical, high, medium, low`,
      { draftDir: draft.draftDir, severity },
    );
  }
  const problemType = options.problemType?.trim() || draftFrontmatterValue(draft, "problem_type") || "best_practice";
  const affectedPaths = (options.affectedPaths ?? []).map((entry) => entry.trim()).filter((entry) => entry !== "");
  const content = [
    "---",
    `module: ${quoteFrontmatterScalar(moduleName)}`,
    `date: "${date}"`,
    `problem_type: ${quoteFrontmatterScalar(problemType)}`,
    `category: ${quoteFrontmatterScalar(category)}`,
    `severity: ${quoteFrontmatterScalar(severity)}`,
    ...(affectedPaths.length > 0 && options.syncCommit !== undefined && options.syncCommit.trim() !== ""
      ? [`sync_commit: ${quoteFrontmatterScalar(options.syncCommit.trim())}`]
      : []),
    ...(affectedPaths.length > 0 ? ["affected_paths:", ...affectedPaths.map((entry) => `  - ${quoteFrontmatterScalar(entry)}`)] : []),
    "---",
    "",
    `# ${draft.name}`,
    "",
    body,
    "",
  ].join("\n");
  return { fileName: `${draft.name}.md`, content, category };
}

function canonicalAnchorRoot(anchorRoot: string): string {
  const abs = resolve(anchorRoot);
  const stat = lstatOrNull(abs);
  if (stat === null || stat.isSymbolicLink()) return abs;
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

function alignTargetUnderAnchor(target: string, anchorRoot: string): { root: string; target: string } | null {
  if (isAtOrBelow(target, anchorRoot)) return { root: anchorRoot, target };
  const canonical = canonicalAnchorRoot(anchorRoot);
  if (canonical !== anchorRoot && isAtOrBelow(target, canonical)) return { root: canonical, target };
  const segments = target.split(sep);
  for (let index = 1; index < segments.length; index += 1) {
    const prefix = segments.slice(0, index).join(sep) || sep;
    try {
      if (realpathSync(prefix) === canonical) {
        return { root: canonical, target: join(canonical, ...segments.slice(index)) };
      }
    } catch {}
  }
  return null;
}

function checkNoSymlinkSegment(current: string, abs: string, requireDirectory: boolean): boolean {
  let stat;
  try {
    stat = lstatSync(current);
  } catch {
    return false;
  }
  if (stat.isSymbolicLink()) {
    throw new SkillDraftError(
      "skill-draft.target-invalid",
      `refusing to write through symlink ${current}; replace it with a regular directory or file`,
      { targetDir: abs },
    );
  }
  if (requireDirectory && !stat.isDirectory()) {
    throw new SkillDraftError(
      "skill-draft.target-invalid",
      `target parent is not a directory: ${current}`,
      { targetDir: abs },
    );
  }
  return true;
}

function assertNoSymlinkAncestors(target: string, anchorRoot?: string): void {
  const abs = resolve(target);
  if (anchorRoot !== undefined) {
    const aligned = alignTargetUnderAnchor(abs, resolve(anchorRoot));
    if (aligned !== null) {
      if (!checkNoSymlinkSegment(aligned.root, abs, true)) return;
      const segments = relative(aligned.root, aligned.target).split(sep).filter((part) => part !== "" && part !== ".");
      let current = aligned.root;
      for (let index = 0; index < segments.length; index += 1) {
        current = join(current, segments[index]!);
        if (!checkNoSymlinkSegment(current, abs, index < segments.length - 1)) return;
      }
      return;
    }
  }
  const segments = abs.split(sep);
  let current = segments[0] === "" ? sep : segments[0]!;
  for (let index = 1; index < segments.length; index += 1) {
    current = join(current, segments[index]!);
    if (!checkNoSymlinkSegment(current, abs, index < segments.length - 1)) return;
  }
}

/** Atomically write one promoted document, refusing symlinks and existing files unless force is set. */
export function writePromotedDocumentFile(input: { targetFile: string; content: string; force?: boolean; rootDir?: string }): { targetFile: string } {
  const abs = resolve(input.targetFile);
  assertNoSymlinkAncestors(abs, input.rootDir);
  const existing = lstatOrNull(abs);
  if (existing !== null) {
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new SkillDraftError(
        "skill-draft.target-invalid",
        `target path exists and is not a regular file: ${abs}; remove or relocate it`,
        { targetDir: abs },
      );
    }
    if (!input.force) {
      throw new SkillDraftError(
        "skill-draft.target-exists",
        `target file already exists: ${abs}; pass --force to overwrite it`,
        { targetDir: abs },
      );
    }
  }
  const parent = dirname(abs);
  mkdirSync(parent, { recursive: true });
  const tempFile = join(parent, `.${basename(abs)}.tmp-${randomUUID()}`);
  try {
    writeFileSync(tempFile, input.content, { encoding: "utf8", flag: "wx" });
    renameSync(tempFile, abs);
  } catch (error) {
    try {
      rmSync(tempFile, { force: true });
    } catch {}
    throw new SkillDraftError(
      "skill-draft.target-invalid",
      `target file ${abs} could not be written (${error instanceof Error ? error.message : String(error)})`,
      { targetDir: abs },
    );
  }
  return { targetFile: abs };
}

export function promoteSkillDraft(input: { draftDir: string; targetDir: string; force?: boolean; rootDir?: string }): PromotedSkillDraft {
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
  assertNoSymlinkAncestors(resolve(input.targetDir), input.rootDir);
  const files = collectDraftFiles(draft.draftDir);
  const staged = files.map((relativePath) => {
    const segments = relativePath.split("/");
    const sourcePath = join(draft.draftDir, ...segments);
    try {
      assertDraftSourcePath(draft.draftDir, relativePath);
      const fd = openSync(sourcePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile()) throw new Error("draft entry is not a regular file");
        assertDraftSourcePath(draft.draftDir, relativePath);
        assertDraftSourceContained(draft.draftDir, sourcePath, relativePath);
        return { segments, bytes: readFileSync(fd), mode: stat.mode & 0o777 };
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      if (error instanceof SkillDraftError) throw error;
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
  const directoryMode = targetStat !== null ? targetStat.mode & 0o777 : 0o755;
  const parent = dirname(resolve(input.targetDir));
  let tempDir: string | null = null;
  let backupDir: string | null = null;
  try {
    mkdirSync(parent, { recursive: true });
    tempDir = mkdtempSync(join(parent, `.${basename(input.targetDir)}.tmp-`));
    for (const file of staged) {
      const destination = join(tempDir, ...file.segments);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, file.bytes, { flag: "wx" });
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
