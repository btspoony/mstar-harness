import { realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import GithubSlugger from "github-slugger";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { toString as mdastToString } from "mdast-util-to-string";
import { gfm } from "micromark-extension-gfm";
import { isMap, parseDocument } from "yaml";
import type { Definition, Heading, Image, ImageReference, Link, LinkReference, ListItem, Root, RootContent } from "mdast";
import { isSensitivePath } from "./paths.js";
import type {
  RenderViewMarkdownInput,
  ViewLink,
  ViewRenderedDocument,
  ViewRoot,
  ViewRoots,
  ViewTocEntry,
} from "./types.js";

const ROOT_NAMES: readonly ViewRoot[] = ["notes", "iterations", "evidence"];

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function extractFrontmatter(source: string): { frontmatter: Record<string, unknown>; body: string } {
  if (!source.startsWith("---\n") && !source.startsWith("---\r\n")) return { frontmatter: {}, body: source };
  const lines = source.split("\n");
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^(?:---|\.\.\.)\s*\r?$/.test(lines[i]!)) {
      close = i;
      break;
    }
  }
  if (close < 0) return { frontmatter: {}, body: source };
  const raw = lines.slice(1, close).join("\n");
  const doc = parseDocument(raw, { strict: true });
  const data = doc.errors.length === 0 && isMap(doc.contents) ? doc.toJS() : undefined;
  return {
    frontmatter: typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {},
    body: lines.slice(close + 1).join("\n"),
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

type LinkResolution =
  | { kind: "internal"; root: ViewRoot; relPath: string; suffix: string }
  | { kind: "blocked" }
  | { kind: "fragment"; href: string };

function resolveTarget(roots: ViewRoots, sourceRoot: ViewRoot, sourceRelPath: string, rawUrl: string): LinkResolution {
  if (rawUrl.startsWith("#")) return { kind: "fragment", href: rawUrl };
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawUrl) || rawUrl.startsWith("//")) return { kind: "blocked" };
  const suffixAt = rawUrl.search(/[?#]/);
  const suffix = suffixAt === -1 ? "" : rawUrl.slice(suffixAt);
  const pathPart = suffixAt === -1 ? rawUrl : rawUrl.slice(0, suffixAt);
  let decoded = pathPart;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return { kind: "blocked" };
  }
  const baseDir = dirname(join(roots[sourceRoot], sourceRelPath));
  const candidate = realOrSelf(resolve(baseDir, decoded));
  for (const root of ROOT_NAMES) {
    if (inside(roots[root], candidate)) {
      const relPath = relative(roots[root], candidate).replace(/\\/g, "/");
      if (isSensitivePath(relPath)) return { kind: "blocked" };
      return { kind: "internal", root, relPath, suffix };
    }
  }
  return { kind: "blocked" };
}

function hrefFor(root: ViewRoot, relPath: string): string {
  return `/view/${root}/${relPath.split("/").map(encodeURIComponent).join("/")}`;
}

function frontmatterCard(frontmatter: Record<string, unknown>): string {
  const entries = Object.entries(frontmatter);
  if (entries.length === 0) return "";
  const rows = entries
    .map(([key, value]) => `<li><code>${escapeHtml(key)}</code>: ${escapeHtml(typeof value === "string" ? value : JSON.stringify(value))}</li>`)
    .join("");
  const summary = entries.find(([key]) => key === "status" || key === "revision") ?? entries[0]!;
  const summaryText = `${summary[0]}: ${typeof summary[1] === "string" ? summary[1] : JSON.stringify(summary[1])}`;
  return `<details class="frontmatter"><summary>${escapeHtml(summaryText)}</summary><ul>${rows}</ul></details>\n`;
}

/** Render a view document offline to HTML with frontmatter card, TOC, and rewritten links. */
export function renderViewMarkdown(input: RenderViewMarkdownInput): ViewRenderedDocument {
  const { roots, root, relPath, source } = input;
  const { frontmatter, body } = extractFrontmatter(source);
  const tree = fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const slugger = new GithubSlugger();
  const toc: ViewTocEntry[] = [];
  const links: ViewLink[] = [];
  const definitions = new Map<string, string>();
  const collectDefinitions = (node: RootContent | Root): void => {
    if (node.type === "definition") {
      definitions.set((node as Definition).identifier, (node as Definition).url);
      return;
    }
    if ("children" in node) for (const child of node.children as RootContent[]) collectDefinitions(child);
  };
  collectDefinitions(tree as Root);

  const renderChildren = (nodes: readonly RootContent[] | undefined): string => (nodes ?? []).map((node) => renderNode(node)).join("");

  const renderLinkOrImage = (raw: string, alt: string | null, children: string): string => {
    const resolution = resolveTarget(roots, root, relPath, raw);
    if (resolution.kind === "blocked") {
      links.push({ raw, kind: "blocked" });
      return alt === null ? children : `<span class="blocked-resource">${escapeHtml(alt)}</span>`;
    }
    if (resolution.kind === "fragment") {
      return alt === null
        ? `<a href="${escapeHtml(resolution.href)}">${children}</a>`
        : `<img src="${escapeHtml(resolution.href)}" alt="${escapeHtml(alt)}">`;
    }
    links.push({ raw, kind: "internal", root: resolution.root, relPath: resolution.relPath });
    const url = escapeHtml(hrefFor(resolution.root, resolution.relPath) + resolution.suffix);
    return alt === null ? `<a href="${url}">${children}</a>` : `<img src="${url}" alt="${escapeHtml(alt)}">`;
  };

  const renderNode = (node: RootContent): string => {
    switch (node.type) {
      case "heading": {
        const heading = node as Heading;
        const text = mdastToString(heading);
        const id = slugger.slug(text);
        toc.push({ id, text, depth: heading.depth });
        return `<h${heading.depth} id="${escapeHtml(id)}">${renderChildren(heading.children)}</h${heading.depth}>\n`;
      }
      case "paragraph":
        return `<p>${renderChildren(node.children)}</p>\n`;
      case "text":
        return escapeHtml(node.value);
      case "inlineCode":
        return `<code>${escapeHtml(node.value)}</code>`;
      case "code": {
        const lang = (node.lang ?? "").replace(/[^A-Za-z0-9_+-]/g, "");
        const cls = lang ? ` class="language-${lang}" data-lang="${lang}"` : "";
        return `<pre><code${cls}>${escapeHtml(node.value)}</code></pre>\n`;
      }
      case "emphasis":
        return `<em>${renderChildren(node.children)}</em>`;
      case "strong":
        return `<strong>${renderChildren(node.children)}</strong>`;
      case "delete":
        return `<del>${renderChildren(node.children)}</del>`;
      case "blockquote":
        return `<blockquote>${renderChildren(node.children)}</blockquote>\n`;
      case "list": {
        const tag = node.ordered ? "ol" : "ul";
        const start = node.ordered && node.start && node.start !== 1 ? ` start="${node.start}"` : "";
        return `<${tag}${start}>${renderChildren(node.children)}</${tag}>\n`;
      }
      case "listItem": {
        const item = node as ListItem;
        const checkbox =
          item.checked === null || item.checked === undefined
            ? ""
            : `<input type="checkbox" disabled${item.checked ? " checked" : ""}> `;
        return `<li>${checkbox}${renderChildren(item.children)}</li>`;
      }
      case "table": {
        const rows = node.children.map((row, index) => {
          const cellTag = index === 0 ? "th" : "td";
          const cells = "children" in row ? row.children.map((cell) => `<${cellTag}>${renderChildren(cell.children)}</${cellTag}>`).join("") : "";
          return `<tr>${cells}</tr>`;
        });
        return `<table><thead>${rows[0] ?? ""}</thead><tbody>${rows.slice(1).join("")}</tbody></table>\n`;
      }
      case "tableRow":
        return `<tr>${renderChildren(node.children)}</tr>`;
      case "tableCell":
        return `<td>${renderChildren(node.children)}</td>`;
      case "thematicBreak":
        return "<hr>\n";
      case "break":
        return "<br>\n";
      case "link":
        return renderLinkOrImage((node as Link).url, null, renderChildren(node.children));
      case "image":
        return renderLinkOrImage((node as Image).url, (node as Image).alt ?? "", "");
      case "linkReference": {
        const ref = node as LinkReference;
        const url = definitions.get(ref.identifier);
        return url === undefined ? renderChildren(ref.children) : renderLinkOrImage(url, null, renderChildren(ref.children));
      }
      case "imageReference": {
        const ref = node as ImageReference;
        const url = definitions.get(ref.identifier);
        const alt = ref.alt ?? "";
        return url === undefined ? escapeHtml(alt) : renderLinkOrImage(url, alt, "");
      }
      case "definition":
        return "";
      case "html":
        return escapeHtml(node.value);
      default:
        return "children" in node ? renderChildren(node.children) : "";
    }
  };

  const html = frontmatterCard(frontmatter) + renderChildren((tree as Root).children);
  return { frontmatter, html, toc, links };
}
