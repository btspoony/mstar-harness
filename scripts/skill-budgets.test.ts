/** see scripts/skill-budgets.ts */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_MAX_LINE_CHARS,
  SKILL_BUDGETS_MANIFEST,
  checkSkillBudgets,
  readSkillBudgets,
  type SkillBudget,
} from "./skill-budgets.ts";

/** Markdown body of `count` lines with a trailing newline (wc -l equivalent). */
function body(count: number): string {
  return `${Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n")}\n`;
}

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

function withFixture<T>(
  files: Record<string, string>,
  manifest: SkillBudget[],
  run: (root: string) => T,
): T {
  const root = mkdtempSync(join(tmpdir(), "skill-budgets-"));
  try {
    writeTree(root, { [SKILL_BUDGETS_MANIFEST]: `${JSON.stringify(manifest, null, 2)}\n`, ...files });
    const result = run(root);
    if (result !== null && typeof result === "object" && "then" in result && typeof result.then === "function") {
      throw new Error("withFixture callback must be synchronous — an async callback would outlive its temp directory");
    }
    return result;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const check = (files: Record<string, string>, manifest: SkillBudget[]) =>
  withFixture(files, manifest, (root) => checkSkillBudgets(root, readSkillBudgets(root)));

const b = (file: string, maxLines: number, maxChars: number, maxLineChars?: number): SkillBudget =>
  maxLineChars === undefined ? { file, maxLines, maxChars } : { file, maxLines, maxChars, maxLineChars };

describe("skill budgets", () => {
  test("a file at exactly its line ceiling passes", () => {
    const result = check(
      { "skills/at-ceiling/SKILL.md": body(10), "skills/under/SKILL.md": body(5) },
      [b("skills/at-ceiling/SKILL.md", 10, 500), b("skills/under/SKILL.md", 20, 500)],
    );
    expect(result.failures).toEqual([]);
    expect(result.filesChecked).toBe(2);
  });

  test("a file one line over its ceiling fails with file, lines and maxLines", () => {
    const result = check(
      { "skills/over/SKILL.md": body(11), "skills/at-ceiling/SKILL.md": body(10) },
      [b("skills/over/SKILL.md", 10, 500), b("skills/at-ceiling/SKILL.md", 10, 500)],
    );
    expect(result.failures).toEqual([
      { kind: "over-budget", file: "skills/over/SKILL.md", lines: 11, maxLines: 10, chars: 79, maxChars: 500 },
    ]);
    expect(result.filesChecked).toBe(2);
  });

  test("a file at exactly its character ceiling passes", () => {
    expect(check({ "skills/chars/SKILL.md": "abcdef" }, [b("skills/chars/SKILL.md", 10, 6)]).failures).toEqual([]);
  });

  test("a file one character over its ceiling fails with file, chars and maxChars", () => {
    const result = check({ "skills/chars/SKILL.md": "abcdefg" }, [b("skills/chars/SKILL.md", 10, 6)]);
    expect(result.failures).toEqual([
      { kind: "over-chars", file: "skills/chars/SKILL.md", lines: 1, maxLines: 10, chars: 7, maxChars: 6 },
    ]);
  });

  test("character ceilings count Unicode code points", () => {
    expect(check({ "skills/chars/SKILL.md": "😀" }, [b("skills/chars/SKILL.md", 10, 1)]).failures).toEqual([]);
  });

  test("a ceiling for a missing file fails as manifest-stale", () => {
    const result = check(
      { "skills/budgeted/SKILL.md": body(5) },
      [b("skills/budgeted/SKILL.md", 20, 500), b("skills/gone/SKILL.md", 10, 200)],
    );
    expect(result.failures).toEqual([
      { kind: "manifest-stale", file: "skills/gone/SKILL.md", lines: null, maxLines: 10, chars: null, maxChars: 200 },
    ]);
    expect(result.filesChecked).toBe(1);
  });

  test("a shipped skill file absent from the manifest fails as budget-missing", () => {
    const result = check(
      { "skills/budgeted/SKILL.md": body(5), "skills/unbudgeted/SKILL.md": body(3) },
      [b("skills/budgeted/SKILL.md", 20, 500)],
    );
    expect(result.failures).toEqual([
      { kind: "budget-missing", file: "skills/unbudgeted/SKILL.md", lines: 3, maxLines: null, chars: 21, maxChars: null },
    ]);
    expect(result.filesChecked).toBe(2);
  });

  test("a manifest entry without maxChars is rejected", () => {
    const bad = { file: "skills/a/SKILL.md", maxLines: 20 } as unknown as SkillBudget;
    withFixture({ "skills/a/SKILL.md": body(5) }, [bad], (root) => {
      expect(() => readSkillBudgets(root)).toThrow(/maxChars/);
    });
  });

  test("symlinked and dangling Markdown entries are skipped, not read", () => {
    const outside = mkdtempSync(join(tmpdir(), "skill-budgets-outside-"));
    try {
      writeFileSync(join(outside, "external.md"), body(500));
      withFixture({ "skills/a/SKILL.md": body(10) }, [b("skills/a/SKILL.md", 20, 500)], (root) => {
        symlinkSync(join(outside, "external.md"), join(root, "skills", "a", "linked.md"));
        symlinkSync(join(outside, "missing.md"), join(root, "skills", "a", "dangling.md"));
        const result = checkSkillBudgets(root, readSkillBudgets(root));
        expect(result.filesChecked).toBe(1);
        expect(result.failures).toEqual([]);
      });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("CRLF and bare CR each end a line", () => {
    const result = check(
      {
        "skills/crlf/SKILL.md": "line 1\r\nline 2\r\n",
        "skills/bare-cr/SKILL.md": "line 1\rline 2\rline 3",
      },
      [b("skills/bare-cr/SKILL.md", 2, 100), b("skills/crlf/SKILL.md", 2, 100)],
    );
    expect(result.failures).toEqual([
      { kind: "over-budget", file: "skills/bare-cr/SKILL.md", lines: 3, maxLines: 2, chars: 20, maxChars: 100 },
    ]);
  });

  // see scripts/skill-budgets.ts — countLines counts logical lines, so a file with no trailing newline reports one more line than `wc -l`; AGENTS.md requires one trailing newline, so a wc-derived ceiling is only conservative, never permissive.
  test("a file with no trailing newline counts one line more than wc -l", () => {
    const result = check(
      { "skills/no-final-newline/SKILL.md": "line 1\nline 2\nline 3" },
      [b("skills/no-final-newline/SKILL.md", 2, 100)],
    );
    expect(result.failures).toEqual([
      { kind: "over-budget", file: "skills/no-final-newline/SKILL.md", lines: 3, maxLines: 2, chars: 20, maxChars: 100 },
    ]);
  });

  test("rejects a newly introduced monster line exceeding DEFAULT_MAX_LINE_CHARS when maxLineChars is omitted", () => {
    const monster = "a".repeat(DEFAULT_MAX_LINE_CHARS + 1);
    const result = check(
      { "skills/monster/SKILL.md": `short line\n${monster}\nshort again\n` },
      [b("skills/monster/SKILL.md", 10, 2000)],
    );
    expect(result.failures).toEqual([
      {
        kind: "over-line-chars",
        file: "skills/monster/SKILL.md",
        lines: 3,
        maxLines: 10,
        chars: 11 + monster.length + 1 + 12,
        maxChars: 2000,
        longestLine: DEFAULT_MAX_LINE_CHARS + 1,
        longestLineNumber: 2,
        maxLineChars: DEFAULT_MAX_LINE_CHARS,
      },
    ]);
  });

  test("a line at exactly DEFAULT_MAX_LINE_CHARS passes when maxLineChars is omitted", () => {
    const result = check(
      { "skills/exact/SKILL.md": `${"a".repeat(DEFAULT_MAX_LINE_CHARS)}\n` },
      [b("skills/exact/SKILL.md", 10, 2000)],
    );
    expect(result.failures).toEqual([]);
  });

  test("allows a legacy file under its declared maxLineChars and rejects when exceeded", () => {
    expect(
      check({ "skills/legacy/SKILL.md": `${"x".repeat(750)}\n` }, [b("skills/legacy/SKILL.md", 10, 2000, 750)]).failures,
    ).toEqual([]);
    const result = check(
      { "skills/legacy/SKILL.md": `ok\n\n${"x".repeat(751)}\n` },
      [b("skills/legacy/SKILL.md", 10, 2000, 750)],
    );
    expect(result.failures).toEqual([
      {
        kind: "over-line-chars",
        file: "skills/legacy/SKILL.md",
        lines: 3,
        maxLines: 10,
        chars: 4 + 751 + 1,
        maxChars: 2000,
        longestLine: 751,
        longestLineNumber: 3,
        maxLineChars: 750,
      },
    ]);
  });

  test("a file absent from the manifest is still capped at DEFAULT_MAX_LINE_CHARS", () => {
    const monster = "b".repeat(DEFAULT_MAX_LINE_CHARS + 5);
    const result = check({ "skills/unbudgeted/SKILL.md": `${monster}\n` }, []);
    expect(result.failures).toEqual([
      {
        kind: "budget-missing",
        file: "skills/unbudgeted/SKILL.md",
        lines: 1,
        maxLines: null,
        chars: monster.length + 1,
        maxChars: null,
      },
      {
        kind: "over-line-chars",
        file: "skills/unbudgeted/SKILL.md",
        lines: 1,
        maxLines: null,
        chars: monster.length + 1,
        maxChars: null,
        longestLine: DEFAULT_MAX_LINE_CHARS + 5,
        longestLineNumber: 1,
        maxLineChars: DEFAULT_MAX_LINE_CHARS,
      },
    ]);
  });

  test("readSkillBudgets rejects redundant or invalid maxLineChars overrides", () => {
    for (const bad of [DEFAULT_MAX_LINE_CHARS, 599, 0, -50, 650.5, "700", null]) {
      const manifest = [{ file: "skills/bad/SKILL.md", maxLines: 10, maxChars: 500, maxLineChars: bad } as unknown as SkillBudget];
      withFixture({ "skills/bad/SKILL.md": body(3) }, manifest, (root) => {
        expect(() => readSkillBudgets(root)).toThrow(/maxLineChars/);
      });
    }
  });

  test("line character ceilings count multi-byte Unicode and CJK code points accurately", () => {
    const result = check(
      {
        "skills/emoji/SKILL.md": `${"😀".repeat(DEFAULT_MAX_LINE_CHARS)}\n`,
        "skills/cjk/SKILL.md": `${"规".repeat(DEFAULT_MAX_LINE_CHARS + 1)}\n`,
      },
      [b("skills/emoji/SKILL.md", 10, 2000), b("skills/cjk/SKILL.md", 10, 2000)],
    );
    expect(result.failures).toEqual([
      {
        kind: "over-line-chars",
        file: "skills/cjk/SKILL.md",
        lines: 1,
        maxLines: 10,
        chars: DEFAULT_MAX_LINE_CHARS + 2,
        maxChars: 2000,
        longestLine: DEFAULT_MAX_LINE_CHARS + 1,
        longestLineNumber: 1,
        maxLineChars: DEFAULT_MAX_LINE_CHARS,
      },
    ]);
  });
});
