import type { ViewRenderedDocument, ViewTocEntry } from "../../engine/src/domains/view/types";
import { dictionaries, formatCount, type Locale } from "./locale";
import { $, esc } from "./dom";

const docCache = new WeakMap<HTMLElement, string>();

function setDocCacheIfChanged(el: HTMLElement, cacheKey: string, html: string): boolean {
  if (docCache.get(el) === cacheKey) return false;
  el.innerHTML = html;
  docCache.set(el, cacheKey);
  return true;
}

export type DocumentRenderOptions = {
  locale: Locale;
  readOnlyBanner?: string | null;
  emptyText?: string;
};

function formatFrontmatterValue(key: string, value: unknown): string {
  if (typeof value === "string") return value;
  if (key === "decisions" && Array.isArray(value)) {
    const keys = value.map((item, index) => {
      if (item && typeof item === "object" && "key" in item && typeof item.key === "string") {
        return item.key;
      }
      return `#${index + 1}`;
    });
    return `${value.length} items: ${keys.join(", ")}`;
  }
  return JSON.stringify(value);
}

/** Render a single collapsible frontmatter block for Markdown documents. */
export function renderFrontmatterHtml(
  fm: Record<string, unknown> | undefined,
  locale: Locale,
): string {
  if (!fm || Object.keys(fm).length === 0) return "";
  const dict = dictionaries[locale];
  const entries = Object.entries(fm);
  const rows = entries
    .map(
      ([k, v]) =>
        `<span class="frontmatter-k">${esc(k)}</span><span class="frontmatter-v">${esc(formatFrontmatterValue(k, v))}</span>`,
    )
    .join("");
  return `<details class="frontmatter"><summary><span>${esc(
    formatCount(dict.metadataFields, entries.length, dict.metadataFieldsSingular),
  )}</span><span>${esc(dict.expand)} ▾</span></summary><div class="frontmatter-kv">${rows}</div></details>`;
}

/**
 * Pure renderer emitting a single frontmatter card ahead of the Markdown body.
 * Prevents duplicate frontmatter rendering between full and split document panes.
 */
export function renderDocumentCardHtml(
  doc: ViewRenderedDocument | undefined,
  options: DocumentRenderOptions,
): string {
  const dict = dictionaries[options.locale];
  const banner = options.readOnlyBanner
    ? `<div class="ro-banner" role="note">${esc(options.readOnlyBanner)}</div>`
    : "";
  if (!doc) {
    return `${banner}<p class="empty-state">${esc(options.emptyText ?? dict.documentUnavailable)}</p>`;
  }
  return `${banner}${renderFrontmatterHtml(doc.frontmatter, options.locale)}<div class="doc-body">${doc.html}</div>`;
}

/** Pure renderer for the contract/markdown split pane beside the persistent prototype canvas. */
export function renderSplitDocHtml(
  doc: ViewRenderedDocument | undefined,
  options: DocumentRenderOptions,
): string {
  const dict = dictionaries[options.locale];
  return renderDocumentCardHtml(doc, {
    ...options,
    emptyText: options.emptyText ?? dict.noPrototypeDoc,
  });
}

/** Render the right-hand table of contents navigation for a Markdown document. */
export function renderTocHtml(toc: ViewTocEntry[] | undefined, locale: Locale): string {
  if (!toc || toc.length === 0) return "";
  const dict = dictionaries[locale];
  const items = toc
    .map(
      (h) =>
        `<button type="button" data-depth="${esc(h.depth)}" data-scroll-id="${esc(h.id)}">${esc(h.text)}</button>`,
    )
    .join("");
  return `<div class="doc-toc-title">${esc(dict.onThisPage)}</div>${items}`;
}

export function attachHeadingPinButtons(
  container: HTMLElement,
  fileRelPath: string,
  locale: Locale,
): void {
  const dict = dictionaries[locale];
  for (const h2 of container.querySelectorAll<HTMLElement>(".doc-body h2[id]")) {
    if (h2.querySelector(".pin-heading-btn")) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm pin-heading-btn";
    btn.dataset.pinOpen = `${fileRelPath}#${h2.id}`;
    btn.textContent = dict.pinInlineAdd;
    h2.appendChild(btn);
  }
}

export function renderMarkdownPane(params: {
  doc: ViewRenderedDocument | undefined;
  fileRelPath: string;
  locale: Locale;
  loading: boolean;
  loadError: string | null;
  readOnlyBanner?: string | null;
}): void {
  const dict = dictionaries[params.locale];
  const docMain = $("doc-main");
  const docToc = $("doc-toc");

  if (params.loading) {
    const html = `<div class="empty-state">…</div>`;
    setDocCacheIfChanged(docMain, `loading\0${html}`, html);
    setDocCacheIfChanged(docToc, "", "");
    docToc.hidden = true;
    return;
  }

  if (params.loadError) {
    const html = `<div class="ro-banner" role="alert">${esc(dict.loadFailed)}: ${esc(params.loadError)}</div>`;
    setDocCacheIfChanged(docMain, `error\0${html}`, html);
    setDocCacheIfChanged(docToc, "", "");
    docToc.hidden = true;
    return;
  }

  const docHtml = renderDocumentCardHtml(params.doc, {
    locale: params.locale,
    readOnlyBanner: params.readOnlyBanner,
  });
  const docKey = `doc\0${params.fileRelPath}\0${params.locale}\0${docHtml}`;
  if (setDocCacheIfChanged(docMain, docKey, docHtml) && params.doc && params.fileRelPath) {
    attachHeadingPinButtons(docMain, params.fileRelPath, params.locale);
  }

  const hasToc = Boolean(params.doc?.toc && params.doc.toc.length > 0);
  const tocHtml = hasToc ? renderTocHtml(params.doc?.toc, params.locale) : "";
  setDocCacheIfChanged(docToc, tocHtml, tocHtml);
  docToc.hidden = !hasToc;
  docToc.setAttribute("aria-label", dict.tocAria);
}

export function renderAdhocDocumentPane(params: {
  doc: ViewRenderedDocument;
  locale: Locale;
}): void {
  const dict = dictionaries[params.locale];
  const docMain = $("doc-main");
  const docToc = $("doc-toc");
  const html = `<button type="button" class="btn btn-sm adhoc-back-btn" data-adhoc-back="1">${esc(dict.backToDoc)}</button>${renderDocumentCardHtml(params.doc, { locale: params.locale })}`;
  setDocCacheIfChanged(docMain, `adhoc\0${params.locale}\0${html}`, html);
  setDocCacheIfChanged(docToc, "", "");
  docToc.hidden = true;
}
