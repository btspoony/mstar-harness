import { existsSync, lstatSync, readdirSync, realpathSync, type Stats } from "node:fs";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { TextDecoder } from "node:util";

const BLIND_SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".kt",
  ".swift",
  ".rb",
  ".php",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".hpp",
  ".cs",
  ".sh",
  ".bash",
  ".zsh",
  ".sql",
  ".css",
  ".scss",
  ".less",
  ".vue",
  ".svelte",
]);

const TEXT_EXTENSIONS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".json",
  ".jsonl",
  ".log",
  ".csv",
  ".yaml",
  ".yml",
  ".toml",
  ".html",
  ".htm",
  ".xml",
  ".css",
  ".diff",
  ".patch",
  ".ini",
  ".conf",
  ".svg",
]);

export function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalize a POSIX relative bundle path, or return null when it is malformed or escapes the root. */
export function tryNormalizeBundlePath(raw: string): string | null {
  if (raw.includes("\0")) return null;
  const slashed = raw.replace(/\\/g, "/");
  if (slashed.startsWith("/") || /^[A-Za-z]:\//.test(slashed)) return null;
  const segments: string[] = [];
  for (const segment of slashed.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") return null;
    segments.push(segment);
  }
  return segments.length === 0 ? null : segments.join("/");
}

/** Whether an error is a failed exclusive-create conflict. */
export function isEexistError(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "EEXIST";
}

export function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Describe why an output path cannot be used, or return null when it is available. */
export function outputConflict(path: string, archive: boolean): string | null {
  const stat = lstatOrNull(path);
  if (stat === null) return null;
  if (archive) return "output archive already exists";
  if (!stat.isDirectory()) return "output path exists and is not a directory";
  if (readdirSync(path).length > 0) return "output directory already exists and is not empty";
  return null;
}

/** Mechanical blind-verifier strip rule: a reason string when the path must be stripped, else null. */
export function blindStripReason(relPath: string): string | null {
  const base = relPath.slice(relPath.lastIndexOf("/") + 1).toLowerCase();
  if (base.endsWith(".diff")) return "blind-verifier: diff file";
  if (base.endsWith(".patch")) return "blind-verifier: patch file";
  if (/^qc-.*\.md$/.test(base)) return "blind-verifier: qc conclusion";
  if (base === "pm-acceptance.md") return "blind-verifier: pm acceptance";
  if (/^task-.*-report\.md$/.test(base)) return "blind-verifier: task report";
  if (/^task-.*-review\.md$/.test(base)) return "blind-verifier: task review";
  const ext = extname(base);
  if (BLIND_SOURCE_EXTENSIONS.has(ext)) return `blind-verifier: source file (${ext})`;
  return null;
}

/** Decode a file as text when it is valid UTF-8 without NUL bytes, or always for a known text extension. */
export function decodeTextFile(data: Buffer, relPath: string): string | null {
  const knownText = TEXT_EXTENSIONS.has(extname(relPath).toLowerCase());
  if (data.includes(0) && !knownText) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return knownText ? data.toString("utf8") : null;
  }
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const abs = resolve(path);
    let dir = abs;
    const tail: string[] = [];
    while (!existsSync(dir)) {
      const parent = resolve(dir, "..");
      if (parent === dir) return abs;
      tail.unshift(dir.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
      dir = parent;
    }
    try {
      return join(realpathSync(dir), ...tail);
    } catch {
      return abs;
    }
  }
}

/** Whether a path's canonical location stays within a root. */
export function isContainedPath(root: string, candidate: string): boolean {
  const rel = relative(canonicalPath(root), canonicalPath(candidate));
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}
