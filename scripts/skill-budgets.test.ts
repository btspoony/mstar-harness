/**
 * scripts/skill-budgets.ts — Guard 9 semantics. Pins the per-file line and
 * character ceiling contract over the shipped skill Markdown corpus: a file
 * is over budget only above its ceiling, and both directions of manifest drift
 * fail — a stale entry hides a deletion, a missing entry hides growth.
 */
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

function fixture(
  files: Record<string, string>,
  manifest: SkillBudget[],
): { root: string; close: () => void } {
  const root = mkdtempSync(join(tmpdir(), "skill-budgets-"));
  const write = (rel: string, content: string): void => {
    const target = join(root, rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  write(SKILL_BUDGETS_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  for (const [rel, content] of Object.entries(files)) write(rel, content);
  return { root, close: () => rmSync(root, { recursive: true, force: true }) };
}

describe("skill budgets", () => {
  test("a file at exactly its line ceiling passes", () => {
    const repo = fixture(
      { "skills/at-ceiling/SKILL.md": body(10), "skills/under/SKILL.md": body(5) },
      [
        { file: "skills/at-ceiling/SKILL.md", maxLines: 10, maxChars: 500 },
        { file: "skills/under/SKILL.md", maxLines: 20, maxChars: 500 },
      ],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([]);
      expect(result.filesChecked).toBe(2);
    } finally {
      repo.close();
    }
  });

  test("a file one line over its ceiling fails with file, lines and maxLines", () => {
    const repo = fixture(
      { "skills/over/SKILL.md": body(11), "skills/at-ceiling/SKILL.md": body(10) },
      [
        { file: "skills/over/SKILL.md", maxLines: 10, maxChars: 500 },
        { file: "skills/at-ceiling/SKILL.md", maxLines: 10, maxChars: 500 },
      ],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([
        { kind: "over-budget", file: "skills/over/SKILL.md", lines: 11, maxLines: 10, chars: 79, maxChars: 500 },
      ]);
      expect(result.filesChecked).toBe(2);
    } finally {
      repo.close();
    }
  });

  test("a file at exactly its character ceiling passes", () => {
    const repo = fixture(
      { "skills/chars/SKILL.md": "abcdef" },
      [{ file: "skills/chars/SKILL.md", maxLines: 10, maxChars: 6 }],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([]);
    } finally {
      repo.close();
    }
  });

  test("a file one character over its ceiling fails with file, chars and maxChars", () => {
    const repo = fixture(
      { "skills/chars/SKILL.md": "abcdefg" },
      [{ file: "skills/chars/SKILL.md", maxLines: 10, maxChars: 6 }],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([
        { kind: "over-chars", file: "skills/chars/SKILL.md", lines: 1, maxLines: 10, chars: 7, maxChars: 6 },
      ]);
    } finally {
      repo.close();
    }
  });

  // see scripts/skill-budgets.ts — character ceilings count Unicode code points.
  test("character ceilings count Unicode code points", () => {
    const repo = fixture(
      { "skills/chars/SKILL.md": "😀" },
      [{ file: "skills/chars/SKILL.md", maxLines: 10, maxChars: 1 }],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([]);
    } finally {
      repo.close();
    }
  });

  test("a ceiling for a missing file fails as manifest-stale", () => {
    const repo = fixture(
      { "skills/budgeted/SKILL.md": body(5) },
      [
        { file: "skills/budgeted/SKILL.md", maxLines: 20, maxChars: 500 },
        { file: "skills/gone/SKILL.md", maxLines: 10, maxChars: 200 },
      ],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([
        { kind: "manifest-stale", file: "skills/gone/SKILL.md", lines: null, maxLines: 10, chars: null, maxChars: 200 },
      ]);
      expect(result.filesChecked).toBe(1);
    } finally {
      repo.close();
    }
  });

  test("a shipped skill file absent from the manifest fails as budget-missing", () => {
    const repo = fixture(
      { "skills/budgeted/SKILL.md": body(5), "skills/unbudgeted/SKILL.md": body(3) },
      [{ file: "skills/budgeted/SKILL.md", maxLines: 20, maxChars: 500 }],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([
        { kind: "budget-missing", file: "skills/unbudgeted/SKILL.md", lines: 3, maxLines: null, chars: 21, maxChars: null },
      ]);
      expect(result.filesChecked).toBe(2);
    } finally {
      repo.close();
    }
  });

  test("a manifest entry without maxChars is rejected", () => {
    const repo = fixture(
      { "skills/a/SKILL.md": body(5) },
      [{ file: "skills/a/SKILL.md", maxLines: 20 } as unknown as SkillBudget],
    );
    try {
      expect(() => readSkillBudgets(repo.root)).toThrow(/maxChars/);
    } finally {
      repo.close();
    }
  });

  // A symlink is not a shipped skill file (the shared collector skips
  // non-regular entries): a link to external Markdown must not report as an
  // untracked corpus file, and a dangling link must not fail the guard.
  test("symlinked and dangling Markdown entries are skipped, not read", () => {
    const outside = mkdtempSync(join(tmpdir(), "skill-budgets-outside-"));
    try {
      writeFileSync(join(outside, "external.md"), body(500));
      const repo = fixture({ "skills/a/SKILL.md": body(10) }, [{ file: "skills/a/SKILL.md", maxLines: 20, maxChars: 500 }]);
      try {
        symlinkSync(join(outside, "external.md"), join(repo.root, "skills", "a", "linked.md"));
        symlinkSync(join(outside, "missing.md"), join(repo.root, "skills", "a", "dangling.md"));
        const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
        expect(result.filesChecked).toBe(1);
        expect(result.failures).toEqual([]);
      } finally {
        repo.close();
      }
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  // One logical line = one line break of any convention. CRLF is one break, and
  // a bare CR is a break too, so a CR-only file cannot pass as a single line.
  test("CRLF and bare CR each end a line", () => {
    const repo = fixture(
      {
        "skills/crlf/SKILL.md": "line 1\r\nline 2\r\n",
        "skills/bare-cr/SKILL.md": "line 1\rline 2\rline 3",
      },
      [
        { file: "skills/bare-cr/SKILL.md", maxLines: 2, maxChars: 100 },
        { file: "skills/crlf/SKILL.md", maxLines: 2, maxChars: 100 },
      ],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([
        { kind: "over-budget", file: "skills/bare-cr/SKILL.md", lines: 3, maxLines: 2, chars: 20, maxChars: 100 },
      ]);
    } finally {
      repo.close();
    }
  });

  // countLines counts logical lines, so a file with no trailing newline reports
  // one more line than `wc -l`. AGENTS.md requires exactly one trailing newline,
  // so a ceiling derived from `wc -l` can only ever be conservative here — never
  // permissive. Pin that direction; do not silently re-derive ceilings from `wc`.
  test("a file with no trailing newline counts one line more than wc -l", () => {
    const repo = fixture(
      { "skills/no-final-newline/SKILL.md": "line 1\nline 2\nline 3" },
      [{ file: "skills/no-final-newline/SKILL.md", maxLines: 2, maxChars: 100 }],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([
        { kind: "over-budget", file: "skills/no-final-newline/SKILL.md", lines: 3, maxLines: 2, chars: 20, maxChars: 100 },
      ]);
    } finally {
      repo.close();
    }
  });

  test("rejects a newly introduced monster line exceeding DEFAULT_MAX_LINE_CHARS when maxLineChars is omitted", () => {
    const monster = "a".repeat(DEFAULT_MAX_LINE_CHARS + 1);
    const repo = fixture(
      { "skills/monster/SKILL.md": `short line\n${monster}\nshort again\n` },
      [{ file: "skills/monster/SKILL.md", maxLines: 10, maxChars: 2000 }],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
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
    } finally {
      repo.close();
    }
  });

  test("a line at exactly DEFAULT_MAX_LINE_CHARS passes when maxLineChars is omitted", () => {
    const exact = "a".repeat(DEFAULT_MAX_LINE_CHARS);
    const repo = fixture(
      { "skills/exact/SKILL.md": `${exact}\n` },
      [{ file: "skills/exact/SKILL.md", maxLines: 10, maxChars: 2000 }],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
      expect(result.failures).toEqual([]);
    } finally {
      repo.close();
    }
  });

  test("allows a legacy file under its declared maxLineChars and rejects when exceeded", () => {
    const under = fixture(
      { "skills/legacy/SKILL.md": `${"x".repeat(750)}\n` },
      [{ file: "skills/legacy/SKILL.md", maxLines: 10, maxChars: 2000, maxLineChars: 750 }],
    );
    try {
      expect(checkSkillBudgets(under.root, readSkillBudgets(under.root)).failures).toEqual([]);
    } finally {
      under.close();
    }

    const over = fixture(
      { "skills/legacy/SKILL.md": `ok\n\n${"x".repeat(751)}\n` },
      [{ file: "skills/legacy/SKILL.md", maxLines: 10, maxChars: 2000, maxLineChars: 750 }],
    );
    try {
      const result = checkSkillBudgets(over.root, readSkillBudgets(over.root));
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
    } finally {
      over.close();
    }
  });

  test("a file absent from the manifest is still capped at DEFAULT_MAX_LINE_CHARS", () => {
    const monster = "b".repeat(DEFAULT_MAX_LINE_CHARS + 5);
    const repo = fixture(
      { "skills/unbudgeted/SKILL.md": `${monster}\n` },
      [],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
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
    } finally {
      repo.close();
    }
  });

  test("readSkillBudgets rejects redundant or invalid maxLineChars overrides", () => {
    for (const bad of [DEFAULT_MAX_LINE_CHARS, 599, 0, -50, 650.5, "700", null]) {
      const repo = fixture(
        { "skills/bad/SKILL.md": body(3) },
        [{ file: "skills/bad/SKILL.md", maxLines: 10, maxChars: 500, maxLineChars: bad } as unknown as SkillBudget],
      );
      try {
        expect(() => readSkillBudgets(repo.root)).toThrow(/maxLineChars/);
      } finally {
        repo.close();
      }
    }
  });

  test("line character ceilings count multi-byte Unicode and CJK code points accurately", () => {
    const emojiLine = "😀".repeat(DEFAULT_MAX_LINE_CHARS);
    const cjkOver = "规".repeat(DEFAULT_MAX_LINE_CHARS + 1);
    const repo = fixture(
      {
        "skills/emoji/SKILL.md": `${emojiLine}\n`,
        "skills/cjk/SKILL.md": `${cjkOver}\n`,
      },
      [
        { file: "skills/emoji/SKILL.md", maxLines: 10, maxChars: 2000 },
        { file: "skills/cjk/SKILL.md", maxLines: 10, maxChars: 2000 },
      ],
    );
    try {
      const result = checkSkillBudgets(repo.root, readSkillBudgets(repo.root));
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
    } finally {
      repo.close();
    }
  });
});
