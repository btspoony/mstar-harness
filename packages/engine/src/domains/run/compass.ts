import { readFileSync } from "node:fs";
import { parseDocumentFrontmatterEntries } from "../../kernel/document-frontmatter.js";

/** Parse flat-subset YAML frontmatter from a delivery compass file. */
export function parseCompassFrontmatter(filePath: string): Record<string, unknown> {
  return parseCompassFrontmatterText(readFileSync(filePath, "utf8"), filePath);
}

/** Parse flat-subset YAML frontmatter from raw compass content. */
export function parseCompassFrontmatterText(content: string, filePath: string): Record<string, unknown> {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    throw new Error(`no YAML frontmatter fence in ${filePath} (expected first line "---")`);
  }
  const end = lines.indexOf("---", 1);
  if (end === -1) {
    throw new Error(`unterminated YAML frontmatter in ${filePath} (no closing "---")`);
  }
  const frontmatter = lines.slice(1, end).join("\n");
  const entries = parseDocumentFrontmatterEntries(frontmatter, filePath, "flat");
  const doc: Record<string, unknown> = {};
  for (const [key, entry] of entries) {
    const bare = entry.kind !== "list" && entry.rawText === "";
    Object.defineProperty(doc, key, { value: bare ? null : entry.value, enumerable: true, writable: true, configurable: true });
  }
  return doc;
}
