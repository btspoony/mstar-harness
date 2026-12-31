import path from "node:path";

type GlobToken =
  | { kind: "any-dirs" }
  | { kind: "slash-any" }
  | { kind: "globstar" }
  | { kind: "star" }
  | { kind: "qmark" }
  | { kind: "lit"; ch: string };

function tokenizeRepoGlob(pattern: string): GlobToken[] {
  const tokens: GlobToken[] = [];
  let i = 0;
  while (i < pattern.length) {
    if (pattern.startsWith("**/", i)) {
      tokens.push({ kind: "any-dirs" });
      i += 3;
      continue;
    }
    if (pattern.startsWith("/**", i) && i + 3 === pattern.length) {
      tokens.push({ kind: "slash-any" });
      i += 3;
      continue;
    }
    if (pattern.startsWith("**", i)) {
      tokens.push({ kind: "globstar" });
      i += 2;
      continue;
    }
    const ch = pattern[i]!;
    if (ch === "*") {
      tokens.push({ kind: "star" });
    } else if (ch === "?") {
      tokens.push({ kind: "qmark" });
    } else {
      tokens.push({ kind: "lit", ch });
    }
    i += 1;
  }
  return tokens;
}

/**
 * Normalize a repository-relative path to POSIX separators without leading
 * `./`, redundant slashes, dot segments, or trailing directory slashes.
 */
export function normalizeRepoPath(p: string): string {
  const posix = p.replace(/\\/g, "/");
  if (posix.trim() === "") return "";
  const normalized = path.posix.normalize(posix).replace(/^(?:\.\/)+/, "");
  if (normalized === ".") return "";
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

/**
 * Match a normalized repository path against a glob supporting globstar
 * directory, suffix, and inline wildcards (`*` and `?`) in linear time.
 */
export function matchRepoGlob(repoPath: string, pattern: string): boolean {
  const normPath = normalizeRepoPath(repoPath);
  const normPattern = normalizeRepoPath(pattern);
  if (normPattern === "") return false;
  const tokens = tokenizeRepoGlob(normPattern);
  const n = normPath.length;
  let prev = new Uint8Array(n + 1);
  prev[0] = 1;

  for (const tok of tokens) {
    const curr = new Uint8Array(n + 1);
    if (tok.kind === "lit") {
      for (let j = 1; j <= n; j += 1) {
        if (prev[j - 1] === 1 && normPath[j - 1] === tok.ch) curr[j] = 1;
      }
    } else if (tok.kind === "qmark") {
      for (let j = 1; j <= n; j += 1) {
        if (prev[j - 1] === 1 && normPath[j - 1] !== "/") curr[j] = 1;
      }
    } else if (tok.kind === "star") {
      let active = 0;
      for (let j = 0; j <= n; j += 1) {
        if (j > 0 && normPath[j - 1] === "/") active = 0;
        if (prev[j] === 1) active = 1;
        curr[j] = active;
      }
    } else if (tok.kind === "globstar") {
      let active = 0;
      for (let j = 0; j <= n; j += 1) {
        if (prev[j] === 1) active = 1;
        curr[j] = active;
      }
    } else if (tok.kind === "any-dirs") {
      let seen = 0;
      for (let j = 0; j <= n; j += 1) {
        if (prev[j] === 1) {
          seen = 1;
          curr[j] = 1;
        } else if (j > 0 && normPath[j - 1] === "/" && seen === 1) {
          curr[j] = 1;
        }
      }
    } else if (tok.kind === "slash-any") {
      let active = 0;
      for (let j = 0; j <= n; j += 1) {
        curr[j] = active;
        if (prev[j] === 1 && j < n && normPath[j] === "/") active = 1;
      }
    }
    prev = curr;
  }

  return prev[n] === 1;
}
