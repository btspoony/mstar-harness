import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "@mstar-harness/engine/kernel";

function statIfPresent(target: string) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function checkParent(target: string) {
  const parent = path.dirname(target);
  const stat = statIfPresent(parent);
  if (stat && !stat.isDirectory()) throw new Error(`Agent directory must be a real directory: ${parent}`);
}

const BACKUP_SUFFIX = ".bak";
const BACKUP_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RETAINED_BACKUPS = 3;

function pruneBackups(target: string, keep: string): void {
  try {
    const dir = path.dirname(target);
    const prefix = `${path.basename(target)}.`;
    const stale = fs.readdirSync(dir)
      .flatMap((name) => {
        const full = path.join(dir, name);
        if (full === keep || !name.startsWith(prefix) || !name.endsWith(BACKUP_SUFFIX)) return [];
        if (!BACKUP_UUID.test(name.slice(prefix.length, -BACKUP_SUFFIX.length))) return [];
        const stat = statIfPresent(full);
        return stat?.isFile() ? [{ full, mtimeMs: stat.mtimeMs }] : [];
      })
      .sort((left, right) => right.mtimeMs - left.mtimeMs)
      .slice(MAX_RETAINED_BACKUPS - 1);
    for (const entry of stale) fs.rmSync(entry.full, { force: true });
  } catch {
    // Stale backups are disposable; never fail the install for one. see packages/cli/src/adapters/codex-agent-files.ts
  }
}

function hasExplicitToolsDeclaration(raw: string): boolean {
  const { frontmatter, fenced } = extractFrontmatterAndBody(raw);
  if (!fenced || frontmatter.trim() === "") return false;
  try {
    const parsed = parseDocumentFrontmatter(frontmatter, "agy-agent");
    return Array.isArray(parsed.tools)
      && parsed.tools.length > 0
      && parsed.tools.every((item) => typeof item === "string" && item.trim() !== "");
  } catch {
    return false;
  }
}

/** Install one Antigravity custom agent markdown file as a regular file with bounded backup on refresh. */
export function ensureAgyAgentFile(source: string, target: string, dryRun: boolean): string[] {
  checkParent(target);
  const stat = statIfPresent(target);
  if (stat?.isSymbolicLink()) {
    const linked = path.resolve(path.dirname(target), fs.readlinkSync(target));
    const matches = linked === path.resolve(source)
      || (fs.existsSync(linked) && fs.existsSync(source) && fs.realpathSync(linked) === fs.realpathSync(source));
    if (!matches) throw new Error(`Refusing unrelated agent symlink: ${target} -> ${linked}`);
  } else if (stat && !stat.isFile()) {
    throw new Error(`Agent path must be a regular file: ${target}`);
  }
  // A dry-run may preview an install before the local harness checkout is populated. see packages/cli/src/adapters/codex-agent-files.ts
  if (dryRun && !fs.existsSync(source)) return [`Would copy agent ${source} to regular file ${target}`];
  const bytes = fs.readFileSync(source);
  let previous: Buffer | undefined;
  if (stat?.isFile()) {
    const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      previous = fs.readFileSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (previous.equals(bytes)) return [`Agent file already current: ${target}`];
  }
  if (dryRun) {
    return [
      ...(previous ? [`Would back up differing agent file: ${target}`] : []),
      `Would ${stat?.isSymbolicLink() ? "replace legacy symlink with" : "install"} regular agent file: ${target}`,
    ];
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const notes: string[] = [];
  if (previous) {
    const backup = `${target}.${randomUUID()}${BACKUP_SUFFIX}`;
    fs.writeFileSync(backup, previous, { flag: "wx", mode: stat!.mode & 0o777 });
    notes.push(`Backed up differing agent file to ${backup}`);
    pruneBackups(target, backup);
  }
  // Rename replaces the directory entry atomically without following a symlink. see packages/cli/src/adapters/codex-agent-files.ts
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, bytes, { flag: "wx", mode: 0o644 });
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  notes.push(`${stat?.isSymbolicLink() ? "Replaced legacy symlink with" : "Installed"} regular agent file: ${target}`);
  return notes;
}

/** Validate one installed Antigravity custom agent file (regular file, byte parity, explicit tools frontmatter). */
export function validateAgyAgentFile(source: string, target: string, scope: string): string[] {
  const hint = `Run: mstar-harness init --target agy --scope ${scope}`;
  try {
    checkParent(target);
    const stat = statIfPresent(target);
    if (!stat) return [`Missing agent file: ${target}. ${hint}`];
    if (stat.isSymbolicLink()) return [`Agent file must not be a symlink: ${target}. ${hint}`];
    if (!stat.isFile()) return [`Agent path must be a regular file: ${target}. Move it aside, then ${hint}`];
    const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const actual = fs.readFileSync(fd);
      if (!actual.equals(fs.readFileSync(source))) {
        return [`Agent file is stale or customized: ${target}. ${hint} (backs up differing bytes before refresh).`];
      }
      if (!hasExplicitToolsDeclaration(actual.toString("utf8"))) {
        return [`Agent file is missing an explicit tools declaration in frontmatter: ${target}. ${hint}`];
      }
    } finally {
      fs.closeSync(fd);
    }
    return [];
  } catch (error) {
    return [`Could not validate agent file ${target}: ${error instanceof Error ? error.message : String(error)}. ${hint}`];
  }
}

/** Install all Antigravity custom agent markdown files from `sourceDir` into `targetDir`. */
export function ensureAgyAgentFiles(sourceDir: string, targetDir: string, dryRun: boolean, scope: string): string[] {
  if (!fs.existsSync(sourceDir)) {
    if (dryRun) return [`Would install Antigravity agents from ${sourceDir} into ${targetDir}`];
    throw new Error(`Missing Antigravity agent sources directory: ${sourceDir}. Run: mstar-harness init --target agy --scope ${scope}`);
  }
  const files = fs.readdirSync(sourceDir).filter((name) => name.endsWith(".md")).sort();
  if (files.length === 0) {
    if (dryRun) return [`Would install Antigravity agents from ${sourceDir} into ${targetDir}`];
    throw new Error(`No Antigravity agent files found in ${sourceDir}. Run: mstar-harness init --target agy --scope ${scope}`);
  }
  const notes: string[] = [];
  for (const fileName of files) {
    notes.push(...ensureAgyAgentFile(path.join(sourceDir, fileName), path.join(targetDir, fileName), dryRun));
  }
  return notes;
}

/** Validate every Antigravity custom agent markdown file in `sourceDir` against `targetDir`. */
export function validateAgyAgentFiles(sourceDir: string, targetDir: string, scope: string): string[] {
  const hint = `Run: mstar-harness init --target agy --scope ${scope}`;
  if (!fs.existsSync(sourceDir)) {
    return [`Missing Antigravity agent sources directory: ${sourceDir}. ${hint}`];
  }
  const files = fs.readdirSync(sourceDir).filter((name) => name.endsWith(".md")).sort();
  if (files.length === 0) {
    return [`No Antigravity agent files found in ${sourceDir}. ${hint}`];
  }
  const errors: string[] = [];
  for (const fileName of files) {
    errors.push(...validateAgyAgentFile(path.join(sourceDir, fileName), path.join(targetDir, fileName), scope));
  }
  return errors;
}
