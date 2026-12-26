import { esc } from "./dom";
import { dictionaries, type Locale } from "./locale";
import {
  resolveCollabTabAllowed,
  resolveNavigationTabs,
  shouldLazyLoadCollab,
  type NavTab,
} from "./state";

export { resolveCollabTabAllowed, resolveNavigationTabs, shouldLazyLoadCollab };

export function renderNavigationSeg(options: {
  tabs: readonly NavTab[];
  active: NavTab;
  mobile?: boolean;
  locale: Locale;
}): string {
  const dict = dictionaries[options.locale];
  const buttons = options.tabs
    .filter((tab): tab is NavTab => tab === "review" || tab === "issues" || tab === "milestones")
    .map((tab) => {
      const active = options.active === tab;
      const label =
        tab === "review"
          ? options.mobile
            ? dict.navReviewShort
            : dict.navReview
          : tab === "issues"
            ? dict.navIssues
            : dict.navMilestones;
      return `<button type="button" class="seg-btn${active ? " is-active" : ""}" data-nav-tab="${tab}" aria-pressed="${active}">${esc(label)}</button>`;
    })
    .join("");
  return `<div class="seg topbar-mode-seg" role="group">${buttons}</div>`;
}

/** Pop-out URL keeps pathname and query, drops token, and forces full=1. */
export function buildEmbedPopOutHref(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete("token");
  params.set("full", "1");
  const query = params.toString();
  return `${pathname || "/"}${query ? `?${query}` : ""}`;
}

export function renderEmbedChrome(options: {
  mode: "sidebar" | "panel";
  tabs: readonly NavTab[];
  active: NavTab;
  theme: "light" | "dark";
  locale: Locale;
  pathname: string;
  search: string;
}): string {
  const dict = dictionaries[options.locale];
  const badge =
    options.mode === "sidebar" ? "DSH" : esc(dict.embedPanelBadge);
  const tabs = options.tabs
    .filter((tab): tab is NavTab => tab === "review" || tab === "issues" || tab === "milestones")
    .map((tab) => {
      const active = options.active === tab;
      const label =
        tab === "review"
          ? dict.navReviewShort
          : tab === "issues"
            ? dict.navIssues
            : dict.navMilestones;
      return `<button type="button" class="embed-tab${active ? " is-active" : ""}" data-nav-tab="${tab}" aria-pressed="${active}">${esc(label)}</button>`;
    })
    .join("");
  const readout = `${options.theme} · ${options.locale === "zh" ? "中文" : "EN"}`;
  const href = buildEmbedPopOutHref(options.pathname, options.search);
  return `<div class="embed-chrome" data-embed="${options.mode}" data-chrome-height="32" role="region" aria-label="${esc(dict.inheritedHost)}"><span class="embed-host-badge" title="${esc(dict.inheritedHost)}">${badge}</span><div class="embed-tabs" role="group" aria-label="${esc(dict.navModeAria)}">${tabs}</div><span class="embed-spacer"></span><span class="embed-host-state" title="${esc(dict.inheritedHost)}">${esc(readout)}</span><button type="button" class="embed-btn" data-embed-theme-toggle="1" title="${esc(dict.themeToggle)}" aria-label="${esc(dict.themeToggle)}">${options.theme === "dark" ? esc(dict.embedThemeToLight) : esc(dict.embedThemeToDark)}</button><button type="button" class="embed-btn" data-embed-locale-toggle="1" title="${esc(dict.localeToggle)}" aria-label="${esc(dict.localeToggle)}">${options.locale === "zh" ? "EN" : "中文"}</button><a class="btn btn-sm embed-popout" href="${esc(href)}" target="_blank" rel="noopener" title="${esc(dict.popOutDesc)}">${esc(dict.popOut)}</a></div>`;
}
