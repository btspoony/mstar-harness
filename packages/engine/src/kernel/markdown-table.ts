/** see skills/mstar-artifacts/references/plan-quality-bar.md - The compass-table reader (`## Plans`, `## PR stack`, `## Acceptance Criteria`) is shared by the lint family and plan quality bar; it lives in kernel because both consumers sit below domain code. */

/** The dash row right after a table's header: `valid` is a real Markdown
 * delimiter row of the header's width, `missing` is no such row at all,
 * `malformed` is a dash row whose cells are not `---` runs, and
 * `width-mismatch` has a different cell count than the header.
 * see https://spec.commonmark.org/0.31.2/#tables */
export type TableSeparator = "valid" | "missing" | "malformed" | "width-mismatch";

/** One compass table: its header cells, its data rows and its separator row,
 * in document order. A separator row (`|---|---|`) is formatting, not a row.
 * see https://spec.commonmark.org/0.31.2/#tables */
export type CompassTable = { header: string[]; rows: string[][]; separator: TableSeparator };

/** A required or banned section name matches at the start of a heading and ends
 * at a word boundary: `## Vision ##` and `## Vision` match, `## Vision (short)`
 * does not, and `## Plans` never matches `## Plans archive`.
 * see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md */
export function hasSectionName(headings: readonly string[], name: string): boolean {
  return headings.some((heading) => heading.startsWith(name) && !/\w/.test(heading.charAt(name.length)));
}

/** The table under the heading, not every pipe row until the next heading: a
 * later table in the same section is another document's example, never a row
 * of this one. Prose or blank lines may precede the table. `sourceLines` are
 * the same lines before a visibility pass strips their HTML comments,
 * index-aligned: the separator is judged on the row the source wrote.
 * see https://spec.commonmark.org/0.31.2/#tables */
export function compassTable(lines: readonly string[], name: string, sourceLines?: readonly string[]): CompassTable | null {
  const start = lines.findIndex((line) => line.trim().startsWith("## ") && hasSectionName([line.trim().slice(3).trim()], name));
  if (start < 0) return null;
  const table: string[][] = [];
  const positions: number[] = [];
  let started = false;
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index]!.trim();
    if (/^#{1,6}\s/.test(line)) break;
    if (!line.startsWith("|")) {
      if (started) break;
      continue;
    }
    started = true;
    table.push(rowCells(line));
    positions.push(index);
  }
  // see https://spec.commonmark.org/0.31.2/#tables - A dash row is formatting wherever it sits, so the header is the
  // first row that is not one.
  const head = table.findIndex((row) => !isSeparatorRow(row));
  const [header = [], ...rest] = head < 0 ? [] : table.slice(head);
  const second = rest[0];
  // see https://spec.commonmark.org/0.31.2/#tables - A trailing HTML comment is a cell of the source row, so a
  // visibility pass that strips it must not turn the row into a delimiter row it never was.
  const sourceSecond = second === undefined || sourceLines === undefined ? second : rowCells(sourceLines[positions[head + 1]!]!.trim());
  // see https://spec.commonmark.org/0.31.2/#tables - A delimiter row is dash
  // runs with optional alignment colons; three dashes are the readable form.
  const dashRow = second !== undefined && second.length > 0 && second.every((cell) => /^:?-+:?$/.test(cell));
  const measured = (dashRow ? sourceSecond : second)!;
  const separator: TableSeparator = !dashRow
    ? "missing"
    : measured.length !== header.length
      ? "width-mismatch"
      : measured.every((cell) => /^:?-{3,}:?$/.test(cell))
        ? "valid"
        : "malformed";
  return { header, rows: rest.filter((row) => !isSeparatorRow(row)), separator };
}

/** see https://spec.commonmark.org/0.31.2/#tables - A separator row is
 * formatting, never data, so it is skipped wherever it sits in the table. */
function isSeparatorRow(cells: readonly string[]): boolean {
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell));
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
