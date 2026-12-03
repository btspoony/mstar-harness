/**
 * legacy-index.ts -- markdown index tables in legacy registers.
 *
 * Retirement and activation match an index row against the register location it
 * names, so the table parser, the family vocabulary and the row identity live
 * here as one definition instead of inside a registry module. A row's identity
 * is an iteration id or a normalized root-relative location; the two are never
 * cross-matched.
 */

export type RawTable = {
  header: string[];
  headerLine: number;
  firstLine: number;
  lastLine: number;
  rows: { cells: string[]; line: number }[];
};

function cellsOf(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isDelimiterRow(line: string): boolean {
  if (!line.trim().startsWith("|")) return false;
  const cells = cellsOf(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s/g, "")));
}

/** Every markdown table in the file, in document order. */
export function readTables(text: string): RawTable[] {
  const lines = text.split(/\r?\n/);
  const tables: RawTable[] = [];
  for (let i = 0; i < lines.length - 1; i += 1) {
    const line = lines[i]!;
    if (!line.trim().startsWith("|") || !isDelimiterRow(lines[i + 1] ?? "")) continue;
    const rows: { cells: string[]; line: number }[] = [];
    let last = i + 1;
    for (let j = i + 2; j < lines.length; j += 1) {
      const row = lines[j]!;
      if (!row.trim().startsWith("|")) break;
      rows.push({ cells: cellsOf(row), line: j + 1 });
      last = j;
    }
    tables.push({ header: cellsOf(line), headerLine: i + 1, firstLine: i + 1, lastLine: last + 1, rows });
    i = last;
  }
  return tables;
}

/** Plain text of a cell: drop markdown links/backticks, keep the label. */
function cellText(cell: string): string {
  return cell
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`/g, "")
    .trim();
}

function cellLinkTarget(cell: string): string | null {
  const match = /\[[^\]]*\]\(([^)]+)\)/.exec(cell);
  return match === null ? null : match[1]!.trim();
}

export function cellBacktickToken(cell: string): string | null {
  const match = /^`([^`]+)`$/.exec(cell.trim());
  return match === null ? null : match[1]!.trim();
}

/** The path a first-cell reference points at: link target, else a backticked token. */
export function cellReference(cell: string): string | null {
  return cellLinkTarget(cell) ?? cellBacktickToken(cell);
}

export type IndexFamily = "iteration-rows" | "document-rows" | "package-documents";

export function detectIndexFamily(header: string[]): IndexFamily | null {
  const keys = header.map((cell) => cellText(cell).toLowerCase());
  const has = (token: string) => keys.includes(token);
  if (has("iteration")) return "iteration-rows";
  if (has("document") && has("kind")) return "package-documents";
  if (has("document")) return "document-rows";
  return null;
}

type PathResolution = { ok: true; relativePath: string } | { ok: false; reason: string };

/** The normalized root-relative form of a register location. */
function resolveRelativePath(raw: unknown, label: string): PathResolution {
  if (typeof raw !== "string" || raw.trim() === "") return { ok: false, reason: `${label} must be a nonblank relative path` };
  const value = raw.trim().replace(/\\/g, "/");
  if (value.includes("\0")) return { ok: false, reason: `${label} contains a NUL byte` };
  if (value.startsWith("/") || /^[A-Za-z]:\//.test(value)) return { ok: false, reason: `${label} must be relative to its root` };
  const parts: string[] = [];
  for (const part of value.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") return { ok: false, reason: `${label} must not traverse outside its root` };
    parts.push(part);
  }
  if (parts.length === 0) return { ok: false, reason: `${label} must name a path inside its root` };
  return { ok: true, relativePath: parts.join("/") };
}

/**
 * The identity of ONE recognized index row: an iteration row is identified by
 * its own id, and a document/package row by its normalized location, resolved
 * through `resolveRelativePath` so the package owner is part of the form.
 * `null` when the row declares no usable identity.
 */
export function indexRowIdentity(family: IndexFamily, cells: string[], owner: string | null): string | null {
  if (family === "iteration-rows") return cellBacktickToken(cells[0] ?? "");
  const reference = cellReference(cells[0] ?? "");
  if (reference === null) return null;
  const trimmed = reference.replace(/^\.\//, "").replace(/\/+$/, "");
  const resolved = resolveRelativePath(
    family === "package-documents" && owner !== null ? `${owner}/${trimmed}` : trimmed,
    "index row path",
  );
  return resolved.ok ? resolved.relativePath : null;
}
