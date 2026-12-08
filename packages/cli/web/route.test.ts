/**
 * The URL contract (compass D27). Every route the product can address, and the
 * three behaviours that make it a contract rather than a parser: the removed
 * `#roadmap` destination, the query string the filters live in, and the parent a
 * detail returns to with that query intact.
 */
import { describe, expect, test } from "bun:test";

import { issueQuery, parseIssueQuery } from "@mstar-harness/ui";

import {
  PRIMARY_DESTINATIONS,
  RUNTIME_BROWSERS,
  addressProject,
  detailReturnTarget,
  parentAddress,
  parentOf,
  parseRoute,
  recordedOrigin,
  routeFilters,
  routeHash,
  selectProject,
} from "./route";

describe("every destination in the table", () => {
  test("#overview is the landing destination", () => {
    expect(parseRoute("#overview").route).toEqual({ name: "overview" });
  });

  test("the four primary destinations are overview, issues, projects and runtime", () => {
    expect(parseRoute("#issues").route).toEqual({ name: "issues" });
    expect(parseRoute("#projects").route).toEqual({ name: "projects" });
    expect(parseRoute("#runtime").route).toEqual({ name: "runtime", browser: null });
    for (const name of PRIMARY_DESTINATIONS) {
      expect(routeHash(parseRoute(`#${name}`).route)).toBe(`#${name}`);
    }
    expect(PRIMARY_DESTINATIONS).toEqual(["overview", "issues", "projects", "runtime"]);
  });

  test("the two list browsers are nested under Runtime, not destinations of their own", () => {
    for (const browser of RUNTIME_BROWSERS) {
      expect(parseRoute(`#runtime/${browser}`).route).toEqual({ name: "runtime", browser });
      expect(routeHash(parseRoute(`#runtime/${browser}`).route)).toBe(`#runtime/${browser}`);
    }
    expect(parseRoute("#runtime/plans").route).toEqual({ name: "runtime", browser: null });
  });

  test("a retired destination's address is unrecognised input, not a route", () => {
    // The binding panel's route was removed with the screen it mounted. A
    // bookmarked or hand-typed `#sync-binding` is now the same class of input as
    // any other unknown segment: it lands on the landing destination, which does
    // not guess a nearest match.
    expect(parseRoute("#sync-binding").route).toEqual({ name: "overview" });
    expect(parseRoute("#sync-binding").route).toEqual(parseRoute("#not-a-route").route);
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

describe("the project feature segment", () => {
  test("#project/<id> is the default feature", () => {
    expect(parseRoute("#project/engine").route).toEqual({ name: "project", id: "engine", feature: "issues" });
  });

  test("the one named feature resolves, and the retired one falls back", () => {
    expect(parseRoute("#project/engine/issues").route).toEqual({ name: "project", id: "engine", feature: "issues" });
    expect(parseRoute("#project/engine/iterations").route).toEqual({ name: "project", id: "engine", feature: "issues" });
  });

  test("an unknown feature resolves to the default, never to a third feature", () => {
    expect(parseRoute("#project/engine/workflows").route).toEqual({ name: "project", id: "engine", feature: "issues" });
    expect(parseRoute("#project/engine/roadmap").route).toEqual({ name: "project", id: "engine", feature: "issues" });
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

describe("the retired top-level lists are removed, not aliased", () => {
  test("their hashes are unrecognised input, like any other dead destination", () => {
    // see packages/cli/web/route.ts - a retired destination is removed, not aliased.
    for (const hash of ["#workflows", "#iterations"]) {
      expect(parseRoute(hash).route).toEqual({ name: "overview" });
      expect(parseRoute(hash).route).toEqual(parseRoute("#not-a-route").route);
    }
  });
});

describe("#roadmap is removed, not aliased", () => {
  test("it resolves to the landing destination", () => {
    // see packages/cli/web/route.ts - a retired destination is removed, not aliased.
    expect(parseRoute("#roadmap").route).toEqual({ name: "overview" });
  });

  test("no route in the model can produce a roadmap destination", () => {
    // A stronger statement than the one above: the union has no such member, so
    // round-tripping every reachable destination never emits a bare `#roadmap`.
    for (const hash of ["#overview", "#issues", "#runtime", "#runtime/workflows", "#runtime/iterations", "#projects", "#issue/I-1"]) {
      expect(routeHash(parseRoute(hash).route)).not.toBe("#roadmap");
      expect(routeHash(parseRoute(hash).route)).not.toBe("#workflows");
      expect(routeHash(parseRoute(hash).route)).not.toBe("#iterations");
    }
    expect(routeHash(parseRoute("#project/engine").route)).toBe("#project/engine/issues");
  });
});

describe("the query string is the filters' home", () => {
  test("a deep link carries the filter keys the shared helpers read", () => {
    const address = parseRoute("#issues?severity=critical&disposition=open&limit=50");
    expect(address.route).toEqual({ name: "issues" });
    expect(address.query).toBe("severity=critical&disposition=open&limit=50");
    // `toMatchObject` on literal expectations: spreading the parsed filters into
    // the expected value made this pass for any parse at all.
    expect(routeFilters(address).filters).toMatchObject({ severity: "critical", disposition: "open" });
  });

  test("every filter key round-trips through the shared pair unchanged", () => {
    const search = "disposition=resolved&project=engine&kind=bug&severity=high&q=tone&limit=50&offset=100";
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

  test("a project page drops a project key from the address bar (one authority per page)", () => {
    // The host forces `project=<id>` for the API call; a second `project` key in
    // the URL would let the same page be scoped twice.
    const address = parseRoute("#project/engine/issues?project=other&severity=high");
    expect(address.query).toBe("severity=high");
    expect(routeFilters(address).filters.project).toBe("");
    expect(routeFilters(address).filters.severity).toBe("high");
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

  test("a project feature returns to the project's default feature, then to the list", () => {
    expect(parentOf({ name: "project", id: "engine", feature: "iterations" })).toEqual({
      name: "project",
      id: "engine",
      feature: "issues",
    });
    expect(parentOf({ name: "project", id: "engine", feature: "issues" })).toEqual({ name: "projects" });
  });

  test("a list returns to the landing destination", () => {
    expect(parentOf({ name: "issues" })).toEqual({ name: "overview" });
    expect(parentOf({ name: "projects" })).toEqual({ name: "overview" });
  });

  test("the landing destination has no parent", () => {
    expect(parentOf({ name: "overview" })).toBeNull();
  });

  test("Escape from a detail preserves the reader's filters", () => {
    // Escape must not silently reset the reader's filters.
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

  test("breadcrumb: a project page leaves for the project list", () => {
    const address = parseRoute("#project/engine?severity=high");
    const parent = parentAddress(address);
    expect(parent?.route).toEqual({ name: "projects" });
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
    // see packages/cli/web/route.ts (recordedOrigin, detailReturnTarget) - opening a workflow from the
    // iteration records no origin, so Back lands on the workflows browser, never back on the iteration.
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

describe("the project scope the header selector sets", () => {
  test("a scope-carrying destination keeps the reader where they are", () => {
    const onOverview = parseRoute("#overview");
    expect(selectProject(onOverview, "engine")).toEqual({ route: { name: "overview" }, query: "project=engine" });
    expect(addressProject(selectProject(onOverview, "engine"))).toBe("engine");
    expect(addressProject(parseRoute("#overview?project=engine"))).toBe("engine");
    expect(addressProject(parseRoute("#issues?project=engine"))).toBe("engine");
  });

  test("the all-project read is the absence of the key, never a project picked for the reader", () => {
    expect(addressProject(parseRoute("#overview"))).toBeNull();
    expect(addressProject(selectProject(parseRoute("#overview?project=engine"), null))).toEqual(null);
    expect(selectProject(parseRoute("#overview?project=engine"), null)).toEqual({ route: { name: "overview" }, query: "" });
    expect(addressProject(parseRoute("#runtime?project=engine"))).toBeNull();
  });

  test("every other page hands the scope to the issue list, which filters by it", () => {
    const fromProjects = selectProject(parseRoute("#projects"), "engine");
    expect(fromProjects.route).toEqual({ name: "issues" });
    expect(routeHash(fromProjects.route, fromProjects.query)).toBe("#issues?project=engine");
    // see packages/cli/web/route.ts (`selectProject`) - an id needing escapes is encoded once.
    expect(selectProject(parseRoute("#projects"), "a b")).toEqual({ route: { name: "issues" }, query: "project=a%20b" });
    expect(selectProject(parseRoute("#projects"), null)).toEqual({ route: { name: "issues" }, query: "" });
  });

  test("a chosen scope keeps the filters the reader already had on that page", () => {
    const scoped = selectProject(parseRoute("#issues?disposition=resolved&severity=high"), "engine");
    expect(scoped.route).toEqual({ name: "issues" });
    expect(scoped.query).toBe("disposition=resolved&severity=high&project=engine");
  });

  test("a page index is dropped when the scope changes, because it counted another project's rows", () => {
    // see packages/cli/web/route.ts (`selectProject`) - a kept `offset=50` opened an empty page over ten matching issues.
    const chosen = selectProject(parseRoute("#issues?severity=high&offset=50"), "engine");
    expect(parseIssueQuery(chosen.query)).toEqual({
      filters: { project: "engine", disposition: "open", kind: "", severity: "high", q: "" },
      offset: 0,
    });

    const switched = selectProject(parseRoute("#issues?project=a&offset=50"), "b");
    expect(parseIssueQuery(switched.query).offset).toBe(0);
    expect(parseIssueQuery(switched.query).filters.project).toBe("b");

    const cleared = selectProject(parseRoute("#issues?project=engine&offset=50"), null);
    expect(parseIssueQuery(cleared.query).offset).toBe(0);
    expect(parseIssueQuery(cleared.query).filters.project).toBe("");

    // see docs/specs/architecture/store-authority.md - the same scope re-selected is the same question, so its
    // page stands.
    const same = selectProject(parseRoute("#issues?project=engine&offset=50"), "engine");
    expect(parseIssueQuery(same.query).offset).toBe(50);
    expect(parseIssueQuery(same.query).filters.project).toBe("engine");
  });
});
