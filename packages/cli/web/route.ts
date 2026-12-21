import { parseIssueQuery, type IssueQuery } from "@mstar-harness/ui";

/** The three primary collaboration destinations, in navigation order. */
export const PRIMARY_DESTINATIONS = ["overview", "issues", "milestones"] as const;

/** A destination and the query string it arrived with. */
export type Address = { readonly route: Route; readonly query: string };

/** One addressable route. The union is the contract: a route not here cannot be emitted. */
export type Route =
  | { name: "overview" }
  | { name: "issues" }
  | { name: "milestones" }
  | { name: "issue"; id: string };

/** The landing route: `#`, `#/` and anything unrecognised. */
export const OVERVIEW: Route = { name: "overview" };

const DETAIL_PARENT = {
  issue: { name: "issues" },
} as const satisfies Record<string, Route>;

type DetailSegment = keyof typeof DETAIL_PARENT;

function isDetailSegment(value: string): value is DetailSegment {
  return value === "issue";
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
 * Unrecognised and retired input — including `#runtime`, `#workflows`,
 * `#iterations`, `#focus`, and `#roadmap` — is the landing destination. The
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
      case "issue":
        return `#${route.name}/${encodeURIComponent(route.id)}`;
      default:
        return `#${route.name}`;
    }
  })();
  return query === "" ? base : `${base}?${query}`;
}

/**
 * The canonical hash to replace in the address bar when a retired, malformed, or
 * unknown hash falls back to `#overview`, or `null` when the hash is already valid.
 */
export function normalizeHash(hash: string): string | null {
  if (hash === "" || hash === "#" || hash === "#/") return null;
  const { route, query } = parseRoute(hash);
  if (route.name !== "overview") return null;
  const canonical = routeHash(route, query);
  if (hash === "#overview" || hash === canonical) return null;
  return "#overview";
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
 * Where a detail returns: the list it was opened from, or its address parent.
 *
 * Two cases, in order:
 *
 *  1. a recorded non-detail origin — the page that linked the record. Only a route that is
 *     not itself a record qualifies (`isDetailRoute`), so a record never becomes another
 *     record's, or its own, return target;
 *  2. the static parent — the list that owns the record — for a reload, a hand-typed
 *     hash, or a link from outside the product.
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
 * Only a record opened from a page that is not itself a record records an origin.
 * `detailReturnTarget` applies the same rule when it reads the origin back.
 */
export function recordedOrigin(next: Route, current: Route): Route | null {
  return isDetailRoute(next) && !isDetailRoute(current) ? current : null;
}

/**
 * What Escape does at one address.
 *
 * It means "one step out", which exists only on a detail — the routes that name a single
 * record. On a destination or the landing page there is nothing to step out of, and the
 * key must do nothing: in a search box the reader's intent is to clear the input, and
 * navigating away discarded the filters they were typing.
 */
export function escapeTarget(address: Address, origin?: Route | null): Address | null {
  switch (address.route.name) {
    case "issue":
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
 */
export function parentOf(route: Route): Route | null {
  switch (route.name) {
    case "overview":
      return null;
    case "issue":
      return DETAIL_PARENT[route.name];
    default:
      return OVERVIEW;
  }
}
