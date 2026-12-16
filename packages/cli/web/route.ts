import { parseIssueQuery, type IssueQuery } from "@mstar-harness/ui";

/** The four primary destinations, in navigation order. */
export const PRIMARY_DESTINATIONS = ["overview", "issues", "milestones", "runtime"] as const;
export type PrimaryDestination = (typeof PRIMARY_DESTINATIONS)[number];

/**
 * The two list browsers nested under Runtime, in navigation order.
 *
 * They are the lists the Runtime destination owns: the execution graph is what the
 * screen shows first, and the stored workflow and iteration records are its drilldowns.
 * They are not primary destinations, so they have no navigation entry of their own.
 */
export const RUNTIME_BROWSERS = ["workflows", "iterations"] as const;
export type RuntimeBrowser = (typeof RUNTIME_BROWSERS)[number];

/** A destination and the query string it arrived with. */
export type Address = { readonly route: Route; readonly query: string };

/** One addressable route. The union is the contract: a route not here cannot be emitted. */
export type Route =
  | { name: "overview" }
  | { name: "issues" }
  | { name: "milestones" }
  | { name: "runtime"; browser: RuntimeBrowser | null }
  | { name: "issue"; id: string }
  | { name: "workflow"; id: string }
  | { name: "iteration"; id: string };

/** The landing route: `#`, `#/` and anything unrecognised. */
export const OVERVIEW: Route = { name: "overview" };

/** The Runtime graph itself: the destination's first screen, and the browsers' parent. */
export const RUNTIME: Route = { name: "runtime", browser: null };

const DETAIL_PARENT = {
  issue: { name: "issues" },
  workflow: { name: "runtime", browser: "workflows" },
  iteration: { name: "runtime", browser: "iterations" },
} as const satisfies Record<string, Route>;

type DetailSegment = keyof typeof DETAIL_PARENT;

function isDetailSegment(value: string): value is DetailSegment {
  return value === "issue" || value === "workflow" || value === "iteration";
}

/**
 * Whether a route names a single record.
 *
 * The record routes are the only ones with a Back that steps out to the page that
 * linked them; every other route is a page a record can be opened from and return to.
 */
export function isDetailRoute(route: Route): boolean {
  return isDetailSegment(route.name);
}

function isRuntimeBrowser(value: string): value is RuntimeBrowser {
  return (RUNTIME_BROWSERS as readonly string[]).includes(value);
}

/**
 * Split a hash into its path segments and its query string.
 *
 * A hash always starts with `#` (or is empty); anything else is not an address at
 * all, and the parser says so rather than treating a bare word as a route.
 */
function isHash(value: string): boolean {
  return value === "" || value.startsWith("#");
}

/** Split a hash into its path segments and its query string, tolerating `#`/`#/`. */
function splitHash(hash: string): { segments: string[]; query: string } {
  const withoutHash = hash.startsWith("#") ? hash.slice(1) : hash;
  const [rawPath = "", ...queryParts] = withoutHash.split("?");
  const query = queryParts.join("?");
  const segments = rawPath.split("/").filter((segment) => segment !== "");
  return { segments, query };
}

/** Decode one path segment, or `null` when it is malformed. */
function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * The route a hash addresses.
 *
 * Unrecognised input — including `#roadmap` — is the landing destination. The
 * parser never guesses a nearest match: a wrong route that renders is worse than a
 * landing page that is honest about where the reader is.
 */
export function parseRoute(hash: string): Address {
  if (!isHash(hash)) return { route: OVERVIEW, query: "" };
  const { segments, query } = splitHash(hash);
  return { route: parseSegments(segments), query };
}

function parseSegments(segments: readonly string[]): Route {
  const first = segments[0];
  if (first === undefined) return OVERVIEW;

  if (first === "overview") return OVERVIEW;
  if (first === "issues" || first === "milestones") return { name: first };

  if (first === "runtime") {
    const second = segments[1];
    return second !== undefined && isRuntimeBrowser(second) ? { name: "runtime", browser: second } : RUNTIME;
  }

  if (isDetailSegment(first)) {
    const rawId = segments[1];
    if (rawId === undefined) return OVERVIEW;
    const id = decodeSegment(rawId);
    if (id === null || id === "") return OVERVIEW;
    return { name: first, id };
  }

  return OVERVIEW;
}

/**
 * The hash a route emits.
 *
 * The query string is passed in rather than carried on the route, because a route
 * is a destination and a query is a filter state: keeping them separate is what
 * lets a list carry filters without inventing a second route.
 */
export function routeHash(route: Route, query = ""): string {
  const base = (() => {
    switch (route.name) {
      case "overview":
        return "#overview";
      case "runtime":
        return route.browser === null ? "#runtime" : `#runtime/${route.browser}`;
      case "issue":
      case "workflow":
      case "iteration":
        return `#${route.name}/${encodeURIComponent(route.id)}`;
      default:
        return `#${route.name}`;
    }
  })();
  return query === "" ? base : `${base}?${query}`;
}

/** The address the page opens at. The hash is the only routing channel. */
export function initialAddress(hash: string): Address {
  return parseRoute(hash);
}

/**
 * The address one step out, or `null` at the landing destination.
 *
 * Escape and the breadcrumb are the same move from two controls, so they share
 * one function: a second implementation is how the two drift into disagreeing
 * about whether the reader's filters survive.
 */
export function parentAddress(address: Address): Address | null {
  const parent = parentOf(address.route);
  return parent === null ? null : { route: parent, query: address.query };
}

/**
 * Where a detail returns: the browser it was opened from, or its address parent.
 *
 * A record can be opened from more than the list that owns it — the Runtime graph
 * links its workflows, the Overview card links the active one, an iteration's page
 * links the workflow running it. All of those are the *same* record address, so the
 * route alone cannot say which page the reader came from; the caller passes the route
 * of the entry it navigated away from (`origin`), and that is where Back goes.
 *
 * Two cases, in order:
 *
 *  1. a recorded browser origin — the page that linked the record. Only a route that is
 *     not itself a record qualifies (`isDetailRoute`), so a record never becomes another
 *     record's, or its own, return target; an accepted origin can never equal this record,
 *     which rules out a bounce between two linked records;
 *  2. the static parent — the browser that owns the record — for a reload, a hand-typed
 *     hash, a record opened from another record, or a link from outside the product.
 */
export function detailReturnTarget(address: Address, origin?: Route | null): Address | null {
  if (
    origin !== undefined &&
    origin !== null &&
    !isDetailRoute(origin) &&
    routeHash(origin) !== routeHash(address.route)
  ) {
    return { route: origin, query: address.query };
  }
  return parentAddress(address);
}

/**
 * The origin a forward navigation records, or `null`.
 *
 * The history entry's origin is what lets Back return to the page that linked a record.
 * Only a record opened from a page that is not itself a record records one: a record
 * opened from another record records nothing, so Back from it steps out one level to the
 * browser that owns it instead of bouncing between the two records. `detailReturnTarget`
 * applies the same rule when it reads the origin back.
 */
export function recordedOrigin(next: Route, current: Route): Route | null {
  return isDetailRoute(next) && !isDetailRoute(current) ? current : null;
}

/**
 * What Escape does at one address.
 *
 * It means "one step out", which exists only on a detail — the routes that name a single
 * record. On a destination, a browser or the landing page there is nothing to step out
 * of, and the key must do nothing: in a search box the reader's intent is to clear the
 * input, and navigating away discarded the filters they were typing.
 *
 * On a detail it is the same move the breadcrumb makes, through the same function: two
 * controls that answer "one step out" from the same page must not disagree about where
 * that is.
 */
export function escapeTarget(address: Address, origin?: Route | null): Address | null {
  switch (address.route.name) {
    case "issue":
    case "workflow":
    case "iteration":
      return detailReturnTarget(address, origin);
    default:
      return null;
  }
}

/** The filters an address carries, decoded through the shared pair. */
export function routeFilters(address: Address): IssueQuery {
  return parseIssueQuery(address.query);
}

/**
 * The parent a record returns to — Escape and the breadcrumb — or `null` at the
 * landing destination.
 *
 * The static fallback of `detailReturnTarget`: a workflow and an iteration are owned by
 * the browser nested under Runtime, so that is where a record with no recorded origin
 * returns. The Runtime graph itself returns to the landing destination.
 */
export function parentOf(route: Route): Route | null {
  switch (route.name) {
    case "overview":
      return null;
    case "issue":
    case "workflow":
    case "iteration":
      return DETAIL_PARENT[route.name];
    case "runtime":
      return route.browser === null ? OVERVIEW : RUNTIME;
    default:
      return OVERVIEW;
  }
}
