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
