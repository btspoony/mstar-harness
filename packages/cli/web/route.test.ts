/**
 * see packages/cli/web/route.test.ts - The URL contract (compass D27). Every route the product can address, and the
 * three behaviours that make it a contract rather than a parser: retired
 * destinations are unrecognised input, the query string is the filters' home,
 * and the parent a detail returns to keeps that query intact.
 */
import { describe, expect, test } from "bun:test";

import { issueQuery, parseIssueQuery } from "@mstar-harness/ui";

import {
  PRIMARY_DESTINATIONS,
  RUNTIME_BROWSERS,
  detailReturnTarget,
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

  test("the four primary destinations are overview, issues, milestones and runtime", () => {
    expect(parseRoute("#issues").route).toEqual({ name: "issues" });
    expect(parseRoute("#milestones").route).toEqual({ name: "milestones" });
    expect(parseRoute("#runtime").route).toEqual({ name: "runtime", browser: null });
    for (const name of PRIMARY_DESTINATIONS) {
      expect(routeHash(parseRoute(`#${name}`).route)).toBe(`#${name}`);
    }
    expect(PRIMARY_DESTINATIONS).toEqual(["overview", "issues", "milestones", "runtime"]);
  });

  test("the two list browsers are nested under Runtime, not destinations of their own", () => {
    for (const browser of RUNTIME_BROWSERS) {
      expect(parseRoute(`#runtime/${browser}`).route).toEqual({ name: "runtime", browser });
      expect(routeHash(parseRoute(`#runtime/${browser}`).route)).toBe(`#runtime/${browser}`);
    }
    expect(parseRoute("#runtime/plans").route).toEqual({ name: "runtime", browser: null });
  });

  test("a retired destination's address is unrecognised input, not a route", () => {
    // see packages/cli/web/route.ts - a retired destination is removed, not aliased.
    for (const hash of [
      "#sync-binding",
      "#projects",
      "#project/engine",
      "#project/engine/issues",
      "#workflows",
      "#iterations",
      "#roadmap",
    ]) {
      expect(parseRoute(hash).route).toEqual({ name: "overview" });
      expect(parseRoute(hash).route).toEqual(parseRoute("#not-a-route").route);
    }
  });

  test("details keep a singular resource segment and an id", () => {
    expect(parseRoute("#issue/I-000870").route).toEqual({ name: "issue", id: "I-000870" });
    expect(parseRoute("#workflow/issue-project-move").route).toEqual({ name: "workflow", id: "issue-project-move" });
    expect(parseRoute("#iteration/iter-1").route).toEqual({ name: "iteration", id: "iter-1" });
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
    expect(parentOf({ name: "workflow", id: "w" })).toEqual({ name: "runtime", browser: "workflows" });
    expect(parentOf({ name: "iteration", id: "i" })).toEqual({ name: "runtime", browser: "iterations" });
  });

  test("a browser returns to the Runtime graph, which is one step from the landing destination", () => {
    expect(parentOf({ name: "runtime", browser: "workflows" })).toEqual({ name: "runtime", browser: null });
    expect(parentOf({ name: "runtime", browser: "iterations" })).toEqual({ name: "runtime", browser: null });
    expect(parentOf({ name: "runtime", browser: null })).toEqual({ name: "overview" });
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
  test("a detail opened from a browser returns to that browser", () => {
    expect(detailReturnTarget(parseRoute("#workflow/w1"), { name: "runtime", browser: "workflows" })).toEqual({
      route: { name: "runtime", browser: "workflows" },
      query: "",
    });
    expect(detailReturnTarget(parseRoute("#workflow/w1"), { name: "runtime", browser: null })).toEqual({
      route: { name: "runtime", browser: null },
      query: "",
    });
  });

  test("a record origin is rejected, so a detail falls back to the browser that lists it", () => {
    expect(detailReturnTarget(parseRoute("#workflow/w1"), { name: "iteration", id: "i1" })).toEqual({
      route: { name: "runtime", browser: "workflows" },
      query: "",
    });
  });

  test("only a forward navigation into a record from a browser records an origin", () => {
    expect(recordedOrigin({ name: "workflow", id: "w1" }, { name: "runtime", browser: "workflows" })).toEqual({
      name: "runtime",
      browser: "workflows",
    });
    expect(recordedOrigin({ name: "workflow", id: "w1" }, { name: "iteration", id: "i1" })).toBeNull();
    expect(recordedOrigin({ name: "runtime", browser: "workflows" }, { name: "workflow", id: "w1" })).toBeNull();
  });

  test("iteration detail, open workflow, Back: the record pair is exited, not cycled", () => {
    const onIteration = parseRoute("#iteration/i1");
    const iterationOrigin = recordedOrigin(onIteration.route, parseRoute("#runtime/iterations").route);
    expect(iterationOrigin).toEqual({ name: "runtime", browser: "iterations" });

    const onWorkflow = parseRoute("#workflow/w1");
    const workflowOrigin = recordedOrigin(onWorkflow.route, onIteration.route);
    expect(workflowOrigin).toBeNull();

    expect(detailReturnTarget(onWorkflow, workflowOrigin)).toEqual({
      route: { name: "runtime", browser: "workflows" },
      query: "",
    });
  });
});

describe("the route model emits no project destination", () => {
  test("no emitted hash names a project or projects page", () => {
    for (const route of [
      { name: "overview" as const },
      { name: "issues" as const },
      { name: "milestones" as const },
      { name: "runtime" as const, browser: null },
      { name: "issue" as const, id: "I-1" },
    ]) {
      expect(routeHash(route)).not.toMatch(/^#\/?(project|projects)\b/);
    }
  });
});
