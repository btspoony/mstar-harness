/**
/** see skills/mstar-artifacts/references/plan-quality-bar.md - The compass-table reader (`## Plans`, `## PR stack`, `## Acceptance Criteria`) is shared by the lint family and plan quality bar; it lives in kernel because both consumers sit below domain code. */

/** One compass table: its header cells and data rows, in document order. A
 * separator row (`|---|---|`) is formatting, not a row.
 * see https://spec.commonmark.org/0.31.2/#tables */
export type CompassTable = { header: string[]; rows: string[][] };

/** A required or banned section name matches at the start of a heading and ends
 * at a word boundary: `## Vision ##` and `## Vision` match, `## Vision (short)`
 * does not, and `## Plans` never matches `## Plans archive`.
 * see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md */
export function hasSectionName(headings: readonly string[], name: string): boolean {
  return headings.some((heading) => heading.startsWith(name) && !/\w/.test(heading.charAt(name.length)));
}

/** The table under the heading, not every pipe row until the next heading: a
 * later table in the same section is another document's example, never a row
 * of this one. Prose or blank lines may precede the table.
 * see https://spec.commonmark.org/0.31.2/ */
export function compassTable(lines: readonly string[], name: string): CompassTable | null {
  const start = lines.findIndex((line) => line.trim().startsWith("## ") && hasSectionName([line.trim().slice(3).trim()], name));
  if (start < 0) return null;
  const rows: string[][] = [];
  let started = false;
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index]!.trim();
    if (/^#{1,6}\s/.test(line)) break;
    if (!line.startsWith("|")) {
      if (started) break;
      continue;
    }
    started = true;
    const cells = rowCells(line);
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    rows.push(cells);
  }
  const [header, ...data] = rows;
  return { header: header ?? [], rows: data };
}

/** One table row's cells. `\|` is cell CONTENT — a display pipe in a name — not
 * a column separator, so a name cannot shift a neighbouring column's value.
 * see https://spec.commonmark.org/0.31.2/#tables */
function rowCells(line: string): string[] {
  return line
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

/** A cell's comparable text: bold WRAPPING the whole cell is formatting, but a
 * code span's contents are literal once its backticks are gone (CommonMark
 * keeps them verbatim, spaces included), so `_p1_`, `**p1**` and `p1` stay
 * distinct ids.
 * see https://spec.commonmark.org/0.31.2/#code-spans */
export function cellText(cell: string): string {
  let text = cell.trim();
  const code = /^(`+)(.*)\1$/s;
  const bold = /^\*\*(.*)\*\*$/s;
  for (;;) {
    const codeMatch = code.exec(text);
    if (codeMatch !== null) return codeMatch[2]!;
    const boldMatch = bold.exec(text);
    if (boldMatch === null) return text;
    text = boldMatch[1]!.trim();
  }
}
