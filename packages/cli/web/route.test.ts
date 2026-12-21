/**
 * see packages/cli/web/route.test.ts - The URL contract (compass D27). Every route the product can address, and the
 * behaviours that make it a contract rather than a parser: retired
 * destinations are unrecognised input and normalize to `#overview`, the query
 * string is the filters' home, and the parent a detail returns to keeps that
 * query intact.
 */
import { describe, expect, test } from "bun:test";

import { issueQuery, parseIssueQuery } from "@mstar-harness/ui";

import {
  PRIMARY_DESTINATIONS,
  detailReturnTarget,
  normalizeHash,
  parentAddress,
  parentOf,
  parseRoute,
  recordedOrigin,
  routeFilters,
  routeHash,
} from "./route";

describe("every destination in the table", () => {
  test("#overview is the landing destination", () => {
    expect(parseRoute("#overview").route).toEqual({ name: "overview" });
  });

  test("the three primary destinations are overview, issues and milestones", () => {
    expect(parseRoute("#issues").route).toEqual({ name: "issues" });
    expect(parseRoute("#milestones").route).toEqual({ name: "milestones" });
    for (const name of PRIMARY_DESTINATIONS) {
      expect(routeHash(parseRoute(`#${name}`).route)).toBe(`#${name}`);
    }
    expect(PRIMARY_DESTINATIONS).toEqual(["overview", "issues", "milestones"]);
  });

  test("a retired destination's address is unrecognised input, not a route", () => {
    // see packages/cli/web/route.ts - a retired destination is removed, not aliased.
    for (const hash of [
      "#sync-binding",
      "#projects",
      "#project/engine",
      "#project/engine/issues",
      "#runtime",
      "#runtime/workflows",
      "#runtime/iterations",
      "#workflows",
      "#workflow/wf-1",
      "#iterations",
      "#iteration/iter-1",
      "#focus",
      "#roadmap",
    ]) {
      expect(parseRoute(hash).route).toEqual({ name: "overview" });
      expect(parseRoute(hash).route).toEqual(parseRoute("#not-a-route").route);
    }
  });

  test("retired, malformed, and unknown hashes normalize cleanly to #overview", () => {
    for (const hash of [
      "#runtime",
      "#runtime/workflows",
      "#runtime/iterations",
      "#workflows",
      "#workflow/wf-1",
      "#iterations",
      "#iteration/iter-1",
      "#focus",
      "#bogus",
      "#bogus?severity=high",
      "#issue/%E0%A4%A",
    ]) {
      expect(normalizeHash(hash)).toBe("#overview");
    }
    for (const hash of [
      "",
      "#",
      "#/",
      "#overview",
      "#issues",
      "#issues?severity=high",
      "#milestones",
      "#issue/I-000870",
    ]) {
      expect(normalizeHash(hash)).toBeNull();
    }
  });

  test("issue detail keeps a singular resource segment and an id", () => {
    expect(parseRoute("#issue/I-000870").route).toEqual({ name: "issue", id: "I-000870" });
  });

  test("an id is percent-decoded, and a malformed one lands on the default", () => {
    expect(parseRoute("#issue/I%2D000870").route).toEqual({ name: "issue", id: "I-000870" });
    expect(parseRoute("#issue/%E0%A4%A").route).toEqual({ name: "overview" });
  });
});

describe("unknown input lands on the documented default", () => {
  test("empty, bare and unrecognised hashes are the landing destination", () => {
    // `#issues/extra/segments` is a list route: extra path segments are ignored
    // rather than demoting a known destination to the landing page.
    for (const hash of ["", "#", "#/", "#nope", "issues"]) {
      expect(parseRoute(hash).route).toEqual({ name: "overview" });
    }
    expect(parseRoute("#issues/extra/segments").route).toEqual({ name: "issues" });
  });
});

describe("the query string is the filters' home", () => {
  test("a deep link carries the filter keys the shared helpers read", () => {
    const address = parseRoute("#issues?severity=critical&disposition=open&limit=50");
    expect(address.route).toEqual({ name: "issues" });
    expect(address.query).toBe("severity=critical&disposition=open&limit=50");
    expect(routeFilters(address).filters).toMatchObject({ severity: "critical", disposition: "open" });
  });

  test("every filter key round-trips through the shared pair unchanged", () => {
    const search = "disposition=resolved&kind=bug&severity=high&q=tone&limit=50&offset=100";
    expect(issueQuery(parseIssueQuery(search))).toBe(search);
  });

  test("a route hash keeps its query when it is rebuilt", () => {
    const hash = routeHash({ name: "issues" }, "severity=critical");
    expect(hash).toBe("#issues?severity=critical");
    expect(parseRoute(hash).query).toBe("severity=critical");
  });

  test("a detail route emits no query unless one is passed", () => {
    expect(routeHash({ name: "issue", id: "I-1" })).toBe("#issue/I-1");
  });
});

describe("parents, for Escape and the breadcrumb", () => {
  test("a detail returns to its list", () => {
    expect(parentOf({ name: "issue", id: "I-1" })).toEqual({ name: "issues" });
  });

  test("a list returns to the landing destination", () => {
    expect(parentOf({ name: "issues" })).toEqual({ name: "overview" });
    expect(parentOf({ name: "milestones" })).toEqual({ name: "overview" });
  });

  test("the landing destination has no parent", () => {
    expect(parentOf({ name: "overview" })).toBeNull();
  });

  test("Escape from a detail preserves the reader's filters", () => {
    const address = parseRoute("#issue/I-1?severity=critical&disposition=open");
    const parent = parentOf(address.route);
    expect(parent).not.toBeNull();
    const target = routeHash(parent!, address.query);
    expect(target).toBe("#issues?severity=critical&disposition=open");
    expect(parseRoute(target).query).toBe("severity=critical&disposition=open");
  });
});

describe("Escape and the breadcrumb are the same move, from two controls", () => {
  test("Escape: a detail goes to its list with the query preserved", () => {
    const address = parseRoute("#issue/I-1?disposition=resolved&severity=high");
    const parent = parentAddress(address);
    expect(parent).not.toBeNull();
    expect(routeHash(parent!.route, parent!.query)).toBe("#issues?disposition=resolved&severity=high");
  });

  test("a milestones page returns to the landing destination", () => {
    const address = parseRoute("#milestones?severity=high");
    expect(parentAddress(address)?.route).toEqual({ name: "overview" });
  });

  test("at the landing destination there is no parent, so Escape does nothing", () => {
    expect(parentAddress(parseRoute("#overview"))).toBeNull();
  });
});

describe("a record's Back steps out one level, never to another record", () => {
  test("a detail opened from a non-detail route returns to that route", () => {
    expect(detailReturnTarget(parseRoute("#issue/I-1"), { name: "overview" })).toEqual({
      route: { name: "overview" },
      query: "",
    });
    expect(detailReturnTarget(parseRoute("#issue/I-1"), { name: "issues" })).toEqual({
      route: { name: "issues" },
      query: "",
    });
  });

  test("a record origin is rejected, so a detail falls back to the list that owns it", () => {
    expect(detailReturnTarget(parseRoute("#issue/I-1"), { name: "issue", id: "I-2" })).toEqual({
      route: { name: "issues" },
      query: "",
    });
  });

  test("only a forward navigation into a record from a non-detail route records an origin", () => {
    expect(recordedOrigin({ name: "issue", id: "I-1" }, { name: "issues" })).toEqual({ name: "issues" });
    expect(recordedOrigin({ name: "issue", id: "I-1" }, { name: "issue", id: "I-2" })).toBeNull();
    expect(recordedOrigin({ name: "issues" }, { name: "issue", id: "I-1" })).toBeNull();
  });
});

describe("the route model emits no retired destination", () => {
  test("no emitted hash names a retired page", () => {
    for (const route of [
      { name: "overview" as const },
      { name: "issues" as const },
      { name: "milestones" as const },
      { name: "issue" as const, id: "I-1" },
    ]) {
      expect(routeHash(route)).not.toMatch(/^#\/?(project|projects|runtime|workflow|workflows|iteration|iterations|focus)\b/);
    }
  });
});
