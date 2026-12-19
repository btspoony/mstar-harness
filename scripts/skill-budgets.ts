/**
 * skill-budgets.ts — Guard 9: per-file line, character, and line-length
 * ceilings for the shipped skill Markdown corpus.
 * `scripts/skill-budgets.manifest.json` freezes every file's ceilings at its
 * current size (line count rounded up to a multiple of 10, floor 20; character
 * count rounded up to a multiple of 50, floor 200; optional legacy
 * `maxLineChars` > `DEFAULT_MAX_LINE_CHARS` rounded up to a multiple of 50).
 * A file that grows past any ceiling fails, and manifest drift fails in both
 * directions: a stale entry hides a deletion, a missing entry hides growth.
 * Files without `maxLineChars` are capped at `DEFAULT_MAX_LINE_CHARS` (600
 * Unicode code points per line) so content cannot be crammed into monster
 * lines.
 *
 * The ceiling is a guardrail, not a reduction target: a file at or below its
 * ceiling never has to shrink, and raising a ceiling is legal when the PR
 * justifies the words (relocate -> condense -> raise).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const SKILL_BUDGETS_MANIFEST = "scripts/skill-budgets.manifest.json";
export const DEFAULT_MAX_LINE_CHARS = 600;

export type SkillBudget = {
  file: string;
  maxLines: number;
  maxChars: number;
  maxLineChars?: number;
};

export type SkillBudgetFailure =
  | {
      kind: "over-budget" | "over-chars" | "manifest-stale" | "budget-missing";
      file: string;
      lines: number | null;
      maxLines: number | null;
      chars: number | null;
      maxChars: number | null;
    }
  | {
      kind: "over-line-chars";
      file: string;
      lines: number;
      maxLines: number | null;
      chars: number;
      maxChars: number | null;
      longestLine: number;
      longestLineNumber: number;
      maxLineChars: number;
    };

export type SkillBudgetResult = {
  filesChecked: number;
  failures: SkillBudgetFailure[];
};

/**
 * Read the manifest (`[{ "file": "skills/<skill>/<path>", "maxLines": N, "maxChars": M, "maxLineChars"?: L }]`,
 * sorted by path so each skill directory's files stay adjacent). The manifest
 * is SSOT, so an unreadable or malformed one throws instead of yielding an
 * empty budget set.
 */
export function readSkillBudgets(root: string): SkillBudget[] {
  const raw: unknown = JSON.parse(readFileSync(join(root, SKILL_BUDGETS_MANIFEST), "utf8"));
  if (!Array.isArray(raw)) {
    throw new Error(`${SKILL_BUDGETS_MANIFEST} must be an array of { file, maxLines, maxChars } entries`);
  }
  return raw
    .map((entry) => {
      const { file, maxLines, maxChars, maxLineChars } = (entry ?? {}) as {
        file?: unknown;
        maxLines?: unknown;
        maxChars?: unknown;
        maxLineChars?: unknown;
      };
      if (typeof file !== "string" || !file.startsWith("skills/")) {
        throw new Error(`${SKILL_BUDGETS_MANIFEST}: every entry needs a repo-relative "skills/..." file`);
      }
      if (typeof maxLines !== "number" || !Number.isInteger(maxLines) || maxLines <= 0) {
        throw new Error(`${SKILL_BUDGETS_MANIFEST}: "${file}" needs a positive integer maxLines`);
      }
      if (typeof maxChars !== "number" || !Number.isInteger(maxChars) || maxChars <= 0) {
        throw new Error(`${SKILL_BUDGETS_MANIFEST}: "${file}" needs a positive integer maxChars`);
      }
      if (maxLineChars !== undefined) {
        if (typeof maxLineChars !== "number" || !Number.isInteger(maxLineChars) || maxLineChars <= DEFAULT_MAX_LINE_CHARS) {
          throw new Error(
            `${SKILL_BUDGETS_MANIFEST}: "${file}" maxLineChars must be an integer > ${DEFAULT_MAX_LINE_CHARS} (omit maxLineChars to use the default ${DEFAULT_MAX_LINE_CHARS}-char line cap)`,
          );
        }
        return { file, maxLines, maxChars, maxLineChars };
      }
      return { file, maxLines, maxChars };
    })
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** Compare every shipped skill Markdown file against its line, character, and line-length ceilings. */
export function checkSkillBudgets(root: string, budgets: SkillBudget[]): SkillBudgetResult {
  const ceilings = new Map(budgets.map((budget) => [budget.file, budget]));
  const skillsDir = join(root, "skills");
  // A symlink is not a shipped skill file: skip non-regular entries, matching
  // the shared corpus collector, so external or dangling Markdown is never read.
  const files = readdirSync(skillsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => `skills/${relative(skillsDir, join(entry.parentPath, entry.name)).split(sep).join("/")}`)
    .sort();

  const failures: SkillBudgetFailure[] = [];
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    const fileLines = splitLines(text);
    const lines = fileLines.length;
    const chars = [...text].length;
    const { longestLine, longestLineNumber } = measureLongestLine(fileLines);
    const ceiling = ceilings.get(file);
    if (ceiling === undefined) {
      failures.push({ kind: "budget-missing", file, lines, maxLines: null, chars, maxChars: null });
      if (longestLine > DEFAULT_MAX_LINE_CHARS) {
        failures.push({
          kind: "over-line-chars",
          file,
          lines,
          maxLines: null,
          chars,
          maxChars: null,
          longestLine,
          longestLineNumber,
          maxLineChars: DEFAULT_MAX_LINE_CHARS,
        });
      }
      continue;
    }
    ceilings.delete(file);
    if (lines > ceiling.maxLines) {
      failures.push({
        kind: "over-budget",
        file,
        lines,
        maxLines: ceiling.maxLines,
        chars,
        maxChars: ceiling.maxChars,
      });
    }
    if (chars > ceiling.maxChars) {
      failures.push({
        kind: "over-chars",
        file,
        lines,
        maxLines: ceiling.maxLines,
        chars,
        maxChars: ceiling.maxChars,
      });
    }
    const maxLineChars = ceiling.maxLineChars ?? DEFAULT_MAX_LINE_CHARS;
    if (longestLine > maxLineChars) {
      failures.push({
        kind: "over-line-chars",
        file,
        lines,
        maxLines: ceiling.maxLines,
        chars,
        maxChars: ceiling.maxChars,
        longestLine,
        longestLineNumber,
        maxLineChars,
      });
    }
  }

  for (const file of [...ceilings.keys()].sort()) {
    const ceiling = ceilings.get(file)!;
    failures.push({
      kind: "manifest-stale",
      file,
      lines: null,
      maxLines: ceiling.maxLines,
      chars: null,
      maxChars: ceiling.maxChars,
    });
  }

  return { filesChecked: files.length, failures };
}

function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function measureLongestLine(lines: string[]): { longestLine: number; longestLineNumber: number } {
  let longestLine = 0;
  let longestLineNumber = 0;
  for (let i = 0; i < lines.length; i++) {
    const len = [...lines[i]].length;
    if (len > longestLine) {
      longestLine = len;
      longestLineNumber = i + 1;
    }
  }
  return { longestLine, longestLineNumber };
}
