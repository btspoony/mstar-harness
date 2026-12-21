import type { Copy } from "@mstar-harness/ui";

import { PRIMARY_DESTINATIONS, type Route } from "./route";

/** The entries the navigation shows: the three primary collaboration destinations, in product order. */
export const NAV_DESTINATIONS = PRIMARY_DESTINATIONS;
export type NavDestination = (typeof NAV_DESTINATIONS)[number];

/**
 * Whether a `Nav` selection names a destination. `Nav` is shared with the dsh
 * host and takes `(id: string)`, so its selection widens here; this is the one
 * place that narrowing happens.
 */
export function isNavDestination(value: string): value is NavDestination {
  return (NAV_DESTINATIONS as readonly string[]).includes(value);
}

export type ShellChrome = {
  navItems: readonly { id: NavDestination; label: string }[];
  skipLink: string;
  footer: string;
  /** `1224 store revision` — the store revision the read was served at. */
  storeRevision: (generation: number) => string;
  /** The footer's leading open-issue count. */
  openIssueCount: (n: number) => string;
};

function navLabel(copy: Copy, id: NavDestination): string {
  return copy.shell.nav[id];
}

/** What a detail's breadcrumb calls the page it returns to. */
export function returnLabel(copy: Copy, route: Route): string {
  switch (route.name) {
    case "overview":
      return copy.overview.pageTitle;
    case "issues":
    case "issue":
      return copy.issues.pageTitle;
    case "milestones":
      return copy.shell.nav.milestones;
  }
}

/** Every string the shell itself shows, read from one dictionary. */
export function shellChrome(copy: Copy): ShellChrome {
  return {
    navItems: NAV_DESTINATIONS.map((id) => ({ id, label: navLabel(copy, id) })),
    skipLink: copy.shell.skipLink,
    footer: copy.shell.footer,
    storeRevision: copy.shell.storeRevision,
    openIssueCount: copy.shell.openIssueCount,
  };
}

/** What a click on the skip link must do, with the DOM kept at arm's length. */
export function skipToMain(
  event: { preventDefault(): void },
  main: () => { focus(): void } | null,
): void {
  // Cancelled unconditionally: letting the hash through would route, and a router
  // that lands on Overview is worse than an affordance that does nothing.
  event.preventDefault();
  main()?.focus();
}

/**
 * The route a navigation entry addresses. Written out rather than cast: the nav
 * union and the route union are two vocabularies, and a cast (`id as …`) is how
 * they drifted — the `overview` entry was typed as a list destination.
 */
const NAV_ROUTE: Record<NavDestination, Route> = {
  overview: { name: "overview" },
  issues: { name: "issues" },
  milestones: { name: "milestones" },
};

/** The route one navigation entry addresses. */
export function navRoute(id: NavDestination): Route {
  return NAV_ROUTE[id];
}

/** The nav entry a route belongs to, or `null` for a destination-less route. */
export function navItemFor(route: Route | { name: string }): NavDestination | null {
  switch (route.name) {
    case "overview":
      return "overview";
    case "issue":
      return "issues";
    case "issues":
    case "milestones":
      return route.name;
    default:
      return null;
  }
}
