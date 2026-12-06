/**
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
export type JsonObject = Record<string, unknown>;

export type FrontmatterAndBody = { frontmatter: string; body: string; fenced: boolean };

/** Parser behavior profile (`document` for host loaders, `flat` for delivery compasses). */
export type FrontmatterProfile = "document" | "flat";

export type FrontmatterEntryKind = "scalar" | "list" | "map" | "block-scalar";

/** One parsed root key: structured value, original scalar text, 1-based line, and structural kind. */
export type FrontmatterEntry = {
  value: unknown;
  rawText: string;
  line: number;
  kind: FrontmatterEntryKind;
};

/** Refusal of a frontmatter line outside the accepted subset. */
export class DocumentFrontmatterError extends Error {
  readonly source: string;
  readonly line: number;
  readonly lineText: string;
  readonly fix: string;

  constructor(source: string, line: number, lineText: string, reason: string, fix: string) {
    super(`${source}:${line}: ${reason}: ${JSON.stringify(lineText)} (fix: ${fix})`);
    this.name = "DocumentFrontmatterError";
    this.source = source;
    this.line = line;
    this.lineText = lineText;
    this.fix = fix;
  }
}

/** Split a document into its frontmatter block and body by scanning lines. */
export function extractFrontmatterAndBody(content: string): FrontmatterAndBody {
  const notFenced: FrontmatterAndBody = { frontmatter: "", body: content, fenced: false };
  if (!content.startsWith("---\n") && !content.startsWith("---\r\n")) {
    return notFenced;
  }
  const contentStart = content.indexOf("\n") + 1;
  let lineStart = contentStart;
  while (lineStart < content.length) {
    const newlineAt = content.indexOf("\n", lineStart);
    const lineEnd = newlineAt === -1 ? content.length : newlineAt;
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const textEnd = newlineAt !== -1 && content[lineEnd - 1] === "\r" ? lineEnd - 1 : lineEnd;
    if (content.slice(lineStart, textEnd) === "---") {
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      let frontmatterEnd = lineStart;
      if (content[frontmatterEnd - 1] === "\n") {
        frontmatterEnd -= 1;
        if (content[frontmatterEnd - 1] === "\r") frontmatterEnd -= 1;
      }
      const frontmatter = content.slice(contentStart, frontmatterEnd);
      const body = newlineAt === -1 ? "" : content.slice(newlineAt + 1);
      return { frontmatter, body, fenced: true };
    }
    if (newlineAt === -1) break;
    lineStart = newlineAt + 1;
  }
  return notFenced;
}

const BARE_KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * The ONE fenced-code tracker over a document's lines.
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
export function fencedCodeTracker(): (line: string) => boolean {
  let open: string | undefined;
  return (line: string): boolean => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open === undefined) {
      if (marker === null) return false;
      open = marker[1]!;
      return true;
    }
    if (marker !== null && marker[1]![0] === open[0] && marker[1]!.length >= open.length && marker[2]!.trim() === "") {
      open = undefined;
    }
    return true;
  };
}

function parseScalar(raw: string): string | number | boolean | null {
  const value = raw.trim();
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null") return null;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return unquote(value);
}

function decodeFlatScalar(raw: string): string {
  if (raw.length >= 2 && raw[0] === '"' && raw[raw.length - 1] === '"') {
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    try {
      return JSON.parse(raw) as string;
    } catch {
      return raw.slice(1, -1);
    }
  }
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  return unquote(raw);
}

function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    if ((first === '"' || first === "'") && value[value.length - 1] === first) {
      return value.slice(1, -1);
    }
  }
  return value;
}

/**
 * Spell one scalar value so this reader decodes it back verbatim.
 */
export function quoteFrontmatterScalar(value: string): string {
  const decodesVerbatim =
    parseScalar(value) === value &&
    value.trim() === value &&
    !/^[[\]{}&*!>|]/.test(value);
  return decodesVerbatim ? value : `"${value}"`;
}

/** Assign as an own data property so `__proto__` never invokes the inherited prototype setter. */
export function setOwn(target: JsonObject, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

interface Level {
  indent: number;
  kind: "map" | "leaf" | "pending" | "list";
  target: JsonObject | string[];
  key?: string;
  parent?: JsonObject;
  childIndent: number | null;
  entry?: FrontmatterEntry;
}

function parseFlowArray(raw: string, profile: FrontmatterProfile, fail: () => never): string[] {
  if (!raw.endsWith("]")) {
    fail();
  }
  const inner = raw.slice(1, -1);
  if (inner.trim() === "") return [];
  let quote: string | null = null;
  for (const ch of inner) {
    if (ch === '"' || ch === "'") {
      if (quote === null) quote = ch;
      else if (quote === ch) quote = null;
    } else if (ch === "," && quote !== null) {
      fail();
    }
  }
  if (quote !== null) {
    fail();
  }
  const items: string[] = [];
  for (const part of inner.split(",")) {
    const item = part.trim();
    if (item === "") {
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      if (profile === "flat") continue;
      fail();
    }
    if (profile === "flat") {
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      const stripped = item.replace(/^["']|["']$/g, "");
      if (stripped.includes("[") || stripped.includes("]")) {
        fail();
      }
      if (stripped === "") continue;
      items.push(stripped);
      continue;
    }
    if (
      item.startsWith("[") ||
      item.startsWith("]") ||
      item.startsWith("{") ||
      item.startsWith("&") ||
      item.startsWith("*") ||
      item.startsWith("!")
    ) {
      fail();
    }
    const first = item[0]!;
    if (first === '"' || first === "'") {
      if (item.length < 2 || item[item.length - 1] !== first) {
        fail();
      }
      items.push(item.slice(1, -1));
      continue;
    }
    if (item.includes('"') || item.includes("'")) {
      fail();
    }
    items.push(item);
  }
  return items;
}

function parseFrontmatterStructure(
  frontmatter: string,
  source: string,
  profile: FrontmatterProfile,
  collectEntries: boolean,
): { root: JsonObject; entries: Map<string, FrontmatterEntry> | null } {
  const lines = frontmatter.split(/\r?\n/);
  const fail = (lineIndex: number, lineText: string, reason: string, fix?: string): never => {
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    throw new DocumentFrontmatterError(
      source,
      lineIndex + 2,
      lineText,
      reason,
      fix ?? "rewrite the line as a supported key: scalar, list or nested-map form",
    );
  };

  const root: JsonObject = {};
  const entries = collectEntries ? new Map<string, FrontmatterEntry>() : null;
  const rootLevel: Level = { indent: -1, kind: "map", target: root, childIndent: null };
  const stack: Level[] = [rootLevel];
  const assign = (
    target: JsonObject,
    key: string,
    value: unknown,
    lineIndex: number,
    rawText: string,
    kind: FrontmatterEntryKind,
  ): FrontmatterEntry | undefined => {
    setOwn(target, key, value);
    if (target !== root || entries === null) return undefined;
    const entry: FrontmatterEntry = { value, rawText, line: lineIndex + 2, kind };
    entries.set(key, entry);
    return entry;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (!raw.trim() || raw.trim().startsWith("#")) continue;

    const leadingWhitespace = raw.match(/^[ \t]*/)?.[0] ?? "";
    if (leadingWhitespace.includes("\t")) {
      fail(i, raw, "tab in indentation", "replace the tab indentation with spaces");
    }
    const indent = leadingWhitespace.length;
    const trimmed = raw.trim();

    if (/^-\s+/.test(trimmed) || trimmed === "-") {
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      while (stack.length > 1 && indent < stack[stack.length - 1].indent) {
        stack.pop();
      }
      const top = stack[stack.length - 1];
      if (top.kind === "pending") {
        // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
        const list: string[] = [];
        setOwn(top.parent!, top.key!, list);
        top.kind = "list";
        top.target = list;
        if (top.entry) {
          top.entry.value = list;
          top.entry.kind = "list";
        }
      }
      if (top.kind !== "list") {
        fail(i, raw, "list item outside a list key");
      }
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      if (top.childIndent === null) {
        top.childIndent = indent;
      } else if (indent !== top.childIndent) {
        fail(i, raw, "list item indent does not match the first item of its list", "align the item's dash with the dash of the first item of its list");
      }
      const item = trimmed.replace(/^-\s*/, "").trim();
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      if (
        item === "" ||
        (profile === "document" &&
          (item.startsWith("[") ||
            item.startsWith("{") ||
            item.startsWith("&") ||
            item.startsWith("*") ||
            item.startsWith("!")))
      ) {
        fail(
          i,
          raw,
          "unsupported list item",
          "quote the item when it is literal text, or replace the alias, anchor, tag or flow construct with a supported scalar value",
        );
      }
      (top.target as string[]).push(unquote(item));
      continue;
    }

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }
    const container = stack[stack.length - 1];
    if (container.kind === "leaf") {
      fail(
        i,
        raw,
        "indented child under a scalar, flow-array or block-scalar key",
        "move the line out to its own key: line, or write the parent as a nested map with indented key: children",
      );
    }
    if (container.kind === "list") {
      fail(
        i,
        raw,
        "key line inside a list",
        "close the list first: a key line cannot sit inside `- item` entries; move it out to its own key: line",
      );
    }
    if (container.kind === "pending") {
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      if (profile === "flat") {
        fail(
          i,
          raw,
          "nested map in flat frontmatter",
          "flat frontmatter accepts only flat root shapes: write the parent as a scalar or flow array on the key line, or as indented `- item` list children \u2014 nested key: children are not accepted",
        );
      }
      container.kind = "map";
    }
    if (container.childIndent === null) {
      if (indent <= container.indent) {
        fail(i, raw, "indent is not deeper than the parent key");
      }
      container.childIndent = indent;
    } else if (indent !== container.childIndent) {
      fail(i, raw, "indent is not the child indent of the open map level");
    }

    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    let separator: number;
    const firstChar = trimmed[0]!;
    if (firstChar === '"' || firstChar === "'") {
      const closingQuote = trimmed.indexOf(firstChar, 1);
      if (closingQuote < 0) {
        fail(i, raw, "unsupported key");
      }
      separator = closingQuote + 1;
      while (separator < trimmed.length && trimmed[separator] === " ") {
        separator += 1;
      }
      if (separator >= trimmed.length || trimmed[separator] !== ":") {
        fail(i, raw, "line is not a key: line");
      }
    } else {
      separator = trimmed.indexOf(":");
    }
    if (separator <= 0) {
      fail(i, raw, "line is not a key: line");
    }
    const keyRaw = trimmed.slice(0, separator).trim();
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const key: string = BARE_KEY.test(keyRaw)
      ? keyRaw
      : keyRaw.length >= 2 &&
          (keyRaw[0] === '"' || keyRaw[0] === "'") &&
          keyRaw[keyRaw.length - 1] === keyRaw[0]
        ? keyRaw.slice(1, -1)
        : fail(i, raw, "unsupported key");
    const rawValue = trimmed.slice(separator + 1).trim();

    const target = container.target as JsonObject;
    if (Object.prototype.hasOwnProperty.call(target, key)) {
      fail(
        i,
        raw,
        `duplicate key ${JSON.stringify(key)}`,
        `remove this repeated ${JSON.stringify(key)} line, or rename one of the two keys when both fields are intended`,
      );
    }

    if (rawValue === "") {
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      const child: JsonObject = {};
      const entry = assign(target, key, child, i, rawValue, "map");
      stack.push({ indent, kind: "pending", target: child, key, parent: target, childIndent: null, entry });
      continue;
    }
    if (rawValue === "{}" && profile === "document") {
      assign(target, key, {}, i, rawValue, "map");
      stack.push({ indent, kind: "leaf", target: {}, childIndent: null });
      continue;
    }
    if ((rawValue === "|" || rawValue === "|-") && profile === "flat") {
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      fail(i, raw, "block scalar in flat frontmatter");
    }
    if (rawValue === "|" || rawValue === "|-") {
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      const keyLineIndex = i;
      const blockLines: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const blockLine = lines[j];
        const blockLeading = blockLine.match(/^[ \t]*/)?.[0] ?? "";
        if (blockLeading.includes("\t")) {
          fail(j, blockLine, "tab in indentation", "replace the tab indentation with spaces");
        }
        const blockIndent = blockLeading.length;
        if (blockLine.trim() && blockIndent <= indent) break;
        // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
        const normalized =
          blockIndent >= indent + 2
            ? blockLine.slice(indent + 2)
            : blockLine.trim()
              ? blockLine.trim()
              : "";
        blockLines.push(normalized);
        i = j;
      }
      assign(target, key, blockLines.join("\n"), keyLineIndex, rawValue, "block-scalar");
      stack.push({ indent, kind: "leaf", target: {}, childIndent: null });
      continue;
    }
    if (profile === "document") {
      if (rawValue.startsWith("|") || rawValue.startsWith(">")) {
        fail(i, raw, "unsupported block indicator");
      }
      if (rawValue.startsWith("&") || rawValue.startsWith("*") || rawValue.startsWith("!")) {
        fail(
          i,
          raw,
          "anchor, alias or tag value",
          "quote the value when it is literal text, or replace the anchor, alias or tag with the supported scalar value",
        );
      }
      if (rawValue.startsWith("{")) {
        fail(
          i,
          raw,
          "inline flow map",
          "write the map as indented key: lines under the key, or quote the value when it is literal text",
        );
      }
    }
    if (rawValue.startsWith("[") && (profile === "document" || /^\[.*\]$/.test(rawValue))) {
      assign(
        target,
        key,
        parseFlowArray(rawValue, profile, () =>
          fail(
            i,
            raw,
            "unsupported flow array",
            "write the list as indented `- item` lines, or rewrite it as a flat array of plain scalar items: [a, b]",
          ),
        ),
        i,
        rawValue,
        "list",
      );
      stack.push({ indent, kind: "leaf", target: {}, childIndent: null });
      continue;
    }

    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    assign(target, key, profile === "flat" ? decodeFlatScalar(rawValue) : parseScalar(rawValue), i, rawValue, "scalar");
    stack.push({ indent, kind: "leaf", target: {}, childIndent: null });
  }

  return { root, entries };
}

/** Parse the strict accepted subset of harness frontmatter. */
export function parseDocumentFrontmatter(
  frontmatter: string,
  source: string,
  profile: FrontmatterProfile = "document",
): JsonObject {
  return parseFrontmatterStructure(frontmatter, source, profile, false).root;
}

/** Entry-level companion of `parseDocumentFrontmatter` from the same single structural pass. */
export function parseDocumentFrontmatterEntries(
  frontmatter: string,
  source: string,
  profile: FrontmatterProfile = "document",
): Map<string, FrontmatterEntry> {
  return parseFrontmatterStructure(frontmatter, source, profile, true).entries!;
}

/** Parse frontmatter with an optional diagnostic label. */
export function parseSimpleFrontmatter(frontmatter: string, source = "frontmatter"): JsonObject {
  return parseDocumentFrontmatter(frontmatter, source);
}
