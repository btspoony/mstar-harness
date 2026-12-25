/**
 * see packages/engine/src/kernel/mstarc.ts — declarative `[architecture] deny_import`
 * boundary checker over repository source files.
 */
import path from "node:path";
import type { DenyImportRule, ValidationResult } from "../../kernel/index.js";
import { SOURCE_CODE, SOURCE_COMMENT, scanSource } from "./comment-scan.js";

/** Parsed module import or re-export occurrence. */
export type ExtractedImport = {
  specifier: string;
  line: number;
  kind: "static-import" | "side-effect-import" | "re-export" | "dynamic-import";
};

/** Validation finding emitted when an import violates a `deny_import` rule. */
export type ArchBoundaryViolation = ValidationResult & {
  file: string;
  line: number;
  rule: string;
  specifier: string;
  resolvedTarget: string;
};

/** Aggregate outcome of `checkArchBoundaries`. */
export type ArchBoundaryResult = {
  ok: boolean;
  checkedFiles: number;
  violations: ArchBoundaryViolation[];
};

const JS_TO_TS_EXT: Readonly<Record<string, string>> = {
  ".js": ".ts",
  ".jsx": ".tsx",
  ".mjs": ".mts",
  ".cjs": ".cts",
};

const IMPORT_CLAUSE =
  "(?:\\*\\s+as\\s+[A-Za-z_$][\\w$]*|\\{[^}]*\\}|[A-Za-z_$][\\w$]*(?:\\s*,\\s*(?:\\*\\s+as\\s+[A-Za-z_$][\\w$]*|\\{[^}]*\\}))?)";

const STATIC_IMPORT_RE = new RegExp(
  `\\bimport\\b(?:\\s+type\\b)?\\s+${IMPORT_CLAUSE}\\s+from\\s*["']([^"'\\r\\n]+)["']`,
  "g",
);

const SIDE_EFFECT_IMPORT_RE = /\bimport\b\s*["']([^"'\r\n]+)["']/g;

const RE_EXPORT_RE =
  /\bexport\b(?:\s+type\b)?\s+(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|\{[^}]*\})\s+from\s*["']([^"'\r\n]+)["']/g;

const DYNAMIC_IMPORT_RE = /\bimport\b\s*\(\s*["'`]([^"'`\r\n]+)["'`]\s*(?:,[^)]*)?\)/g;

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
 * Match a normalized repository path against a glob supporting `**/`, `/**`,
 * `**`, `*`, and `?`.
 */
export function matchRepoGlob(repoPath: string, pattern: string): boolean {
  const normPath = normalizeRepoPath(repoPath);
  const normPattern = normalizeRepoPath(pattern);
  if (normPattern === "") return false;
  let re = "^";
  let i = 0;
  while (i < normPattern.length) {
    if (normPattern.startsWith("**/", i)) {
      re += "(?:.*/)?";
      i += 3;
      continue;
    }
    if (normPattern.startsWith("/**", i) && i + 3 === normPattern.length) {
      re += "/.*";
      i += 3;
      continue;
    }
    if (normPattern.startsWith("**", i)) {
      re += ".*";
      i += 2;
      continue;
    }
    const ch = normPattern[i];
    if (ch === "*") {
      re += "[^/]*";
    } else if (ch === "?") {
      re += "[^/]";
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      re += `\\${ch}`;
    } else {
      re += ch;
    }
    i += 1;
  }
  re += "$";
  return new RegExp(re).test(normPath);
}

function lineNumberAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function isPrecededByDot(text: string, index: number): boolean {
  let i = index - 1;
  while (i >= 0 && /\s/.test(text[i])) i -= 1;
  return i >= 0 && text[i] === ".";
}

function maskComments(text: string, scan: Uint8Array): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    out += scan[i] === SOURCE_COMMENT && text[i] !== "\n" ? " " : text[i];
  }
  return out;
}

function specifierOffset(fullMatch: string, matchIndex: number, specifier: string): number {
  const idx = fullMatch.lastIndexOf(specifier);
  return idx >= 0 ? matchIndex + idx : matchIndex;
}

/**
 * Extract static imports, side-effect imports, re-exports, and literal dynamic
 * `import()` specifiers while ignoring comments and non-import literals.
 */
export function extractImports(fileText: string): ExtractedImport[] {
  const scan = scanSource(fileText, "c");
  const masked = maskComments(fileText, scan);
  const found: Array<ExtractedImport & { offset: number }> = [];

  const collect = (re: RegExp, kind: ExtractedImport["kind"], rejectDynamicTemplate: boolean): void => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(masked)) !== null) {
      const kwStart = m.index;
      if (scan[kwStart] !== SOURCE_CODE) continue;
      if (isPrecededByDot(masked, kwStart)) continue;
      const specifier = m[1];
      if (rejectDynamicTemplate && specifier.includes("${")) continue;
      const specOff = specifierOffset(m[0], kwStart, specifier);
      found.push({
        specifier,
        line: lineNumberAt(fileText, specOff),
        kind,
        offset: specOff,
      });
    }
  };

  collect(STATIC_IMPORT_RE, "static-import", false);
  collect(SIDE_EFFECT_IMPORT_RE, "side-effect-import", false);
  collect(RE_EXPORT_RE, "re-export", false);
  collect(DYNAMIC_IMPORT_RE, "dynamic-import", true);

  found.sort((a, b) => a.offset - b.offset);
  return found.map(({ specifier, line, kind }) => ({ specifier, line, kind }));
}

/**
 * Resolve relative module specifiers against `fromFile` using POSIX paths;
 * leave bare and external specifiers unchanged.
 */
export function resolveImportTarget(fromFile: string, specifier: string): string {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const baseDir = path.posix.dirname(normalizeRepoPath(fromFile));
    return normalizeRepoPath(path.posix.join(baseDir, specifier));
  }
  return specifier;
}

function targetMatchesRule(resolvedTarget: string, toPattern: string): boolean {
  if (matchRepoGlob(resolvedTarget, toPattern)) return true;
  const ext = path.posix.extname(resolvedTarget);
  const tsExt = JS_TO_TS_EXT[ext];
  if (tsExt !== undefined) {
    const tsTarget = resolvedTarget.slice(0, -ext.length) + tsExt;
    if (matchRepoGlob(tsTarget, toPattern)) return true;
  }
  return false;
}

/**
 * Check extracted imports in `files` against `[architecture] deny_import`
 * rules. Returns a zero-overhead pass when `rules` is empty.
 */
export function checkArchBoundaries(
  files: readonly { path: string; text: string }[],
  rules: readonly DenyImportRule[],
): ArchBoundaryResult {
  if (rules.length === 0) {
    return { ok: true, checkedFiles: 0, violations: [] };
  }

  let checkedFiles = 0;
  const violations: ArchBoundaryViolation[] = [];

  for (const file of files) {
    const normPath = normalizeRepoPath(file.path);
    const matchingRules = rules.filter((rule) => matchRepoGlob(normPath, rule.from));
    if (matchingRules.length === 0) continue;

    checkedFiles += 1;
    const imports = extractImports(file.text);
    for (const imp of imports) {
      const resolvedTarget = resolveImportTarget(normPath, imp.specifier);
      for (const rule of matchingRules) {
        if (!targetMatchesRule(resolvedTarget, rule.to)) continue;
        violations.push({
          ok: false,
          severity: "high",
          code: "lint.arch-boundary.forbidden-import",
          file: normPath,
          line: imp.line,
          rule: rule.raw,
          specifier: imp.specifier,
          resolvedTarget,
          message: `${normPath}:${imp.line} imports "${imp.specifier}" (resolved: "${resolvedTarget}"), violating [architecture] deny_import rule "${rule.raw}"`,
          fix: `Move the shared contract to a lower/allowed layer instead of importing "${resolvedTarget}" from "${normPath}", or update [architecture] deny_import in .mstarc if the dependency boundary changed.`,
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    checkedFiles,
    violations,
  };
}
