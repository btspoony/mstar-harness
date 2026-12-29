import { lstatSync, readFileSync, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { loadMstarc } from "../../kernel/mstarc.js";

function lstatOrNull(target: string): Stats | null {
  try {
    return lstatSync(target);
  } catch {
    return null;
  }
}

function isDirectory(target: string): boolean {
  const stat = lstatOrNull(target);
  return stat !== null && stat.isDirectory();
}

function checkoutRootOf(startDir: string): string | null {
  let dir = resolve(startDir);
  for (;;) {
    if (lstatOrNull(join(dir, ".git")) !== null) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function readGitDirFile(marker: string): string | null {
  let content: string;
  try {
    content = readFileSync(marker, "utf8");
  } catch {
    return null;
  }
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(content);
  if (match === null) return null;
  const raw = match[1]!;
  return isAbsolute(raw) ? resolve(raw) : resolve(dirname(marker), raw);
}

function readCommonGitDir(gitDir: string): string | null {
  let content: string;
  try {
    content = readFileSync(join(gitDir, "commondir"), "utf8").trim();
  } catch {
    return null;
  }
  return content === "" ? null : resolve(gitDir, content);
}

// see packages/engine/src/domains/skill-draft/notes.ts — a `.git` directory answers itself; a linked worktree's `.git` file points at `<gitdir>/commondir` (or the enclosing `.git`) without spawning git.
function mainWorktreeRootOf(checkoutRoot: string): string {
  const marker = join(checkoutRoot, ".git");
  const stat = lstatOrNull(marker);
  if (stat === null || stat.isDirectory()) return checkoutRoot;
  if (!stat.isFile()) return checkoutRoot;
  const gitDir = readGitDirFile(marker);
  if (gitDir === null) return checkoutRoot;
  const common = readCommonGitDir(gitDir);
  if (common !== null) return dirname(common);
  for (let dir = dirname(gitDir); ; ) {
    if (basename(dir) === ".git" && isDirectory(dir)) return dirname(dir);
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dirname(gitDir);
}

function isAtOrBelow(dir: string, root: string): boolean {
  const rel = relative(root, dir);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * The main worktree (or nearest checkout) root containing `cwd`, resolved from
 * the filesystem only, or `null` when no `.git` marker is found.
 */
export function resolveSkillDraftCheckoutRoot(cwd: string): string | null {
  const start = resolve(cwd);
  const checkout = checkoutRootOf(start);
  if (checkout === null) return null;
  const mainRoot = mainWorktreeRootOf(checkout);
  return isAtOrBelow(start, mainRoot) ? mainRoot : checkout;
}

/**
 * Resolve the harness directory for `cwd` using filesystem checks only,
 * following a linked worktree's `.git` file to the main worktree.
 */
export function resolveSkillDraftHarnessDir(cwd: string): string | null {
  const start = resolve(cwd);
  const checkout = checkoutRootOf(start);
  const candidates: string[] = [];
  if (checkout === null) {
    for (let dir = start; ; ) {
      candidates.push(join(dir, ".mstar"));
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } else {
    const mainRoot = mainWorktreeRootOf(checkout);
    candidates.push(join(mainRoot, ".mstar"), join(checkout, ".mstar"));
    for (let dir = start; dir !== checkout && isAtOrBelow(dir, checkout); dir = dirname(dir)) {
      candidates.push(join(dir, ".mstar"));
    }
  }
  return candidates.find((candidate) => isDirectory(candidate)) ?? null;
}

/**
 * Filesystem-only `{NOTES_DIR}` resolution: walk up for `.mstar`, follow a
 * linked worktree's `.git` file to the main worktree's `.mstar`, and honor a
 * `.mstarc` `notes_dir` override. Never spawns git or any child process.
 */
export function resolveSkillDraftNotesDir(cwd: string): string | null {
  const harnessDir = resolveSkillDraftHarnessDir(cwd);
  if (harnessDir === null) return null;
  const rc = loadMstarc(harnessDir, dirname(harnessDir), { ignoreLanguage: true });
  const declared = rc?.config.notesDir;
  return declared ? resolve(rc!.dir, declared) : join(harnessDir, "notes");
}

function readPackedRef(commonDir: string, refName: string): string | null {
  try {
    const text = readFileSync(join(commonDir, "packed-refs"), "utf8");
    for (const line of text.split(/\r?\n/)) {
      if (line === "" || line.startsWith("#") || line.startsWith("^")) continue;
      const space = line.indexOf(" ");
      if (space === -1) continue;
      if (line.slice(space + 1).trim() === refName) {
        const sha = line.slice(0, space).trim();
        return /^[0-9a-f]{40}$/i.test(sha) ? sha : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Read HEAD commit SHA directly from `.git` metadata without spawning git. */
export function resolveHeadCommitSha(cwd: string): string | null {
  const checkout = checkoutRootOf(resolve(cwd));
  if (checkout === null) return null;
  const marker = join(checkout, ".git");
  const stat = lstatOrNull(marker);
  if (stat === null) return null;
  const gitDir = stat.isDirectory() ? marker : stat.isFile() ? readGitDirFile(marker) : null;
  if (gitDir === null) return null;
  const commonDir = readCommonGitDir(gitDir) ?? gitDir;
  let head: string;
  try {
    head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
  } catch {
    return null;
  }
  if (/^[0-9a-f]{40}$/i.test(head)) return head;
  if (!head.startsWith("ref:")) return null;
  const refName = head.slice(4).trim();
  if (refName === "" || refName.includes("..")) return null;
  for (const base of [gitDir, commonDir]) {
    try {
      const sha = readFileSync(join(base, ...refName.split("/")), "utf8").trim();
      if (/^[0-9a-f]{40}$/i.test(sha)) return sha;
    } catch {}
  }
  return readPackedRef(commonDir, refName);
}
