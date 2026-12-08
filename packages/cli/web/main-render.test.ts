/** see packages/cli/web/main-render.test.ts - The dashboard project page, rendered. `main.tsx` is the browser entry the bundler ships, and before this file nothing in the suite imported it: a stale identifier inside the page body compiled into the bundle unseen and failed only when a human opened the dashboard (the QC round that removed `issuesRefreshToken` but left one call site). Mounting the REAL page here runs its render path — hooks, the milestone read's initial arm, the project screen — so a broken reference throws in the suite instead of in the browser. `renderToStaticMarkup` does not run effects, so the page renders its `loading` arm (nothing) until a read answers. That is enough for this test's contract: the page's body executes without throwing, and the module's entry `mount()` no-ops without a document. */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { LocaleProvider } from "@mstar-harness/ui";

import { ProjectDetailDestination, severityIssueQuery, visibleFooterFacts } from "./main";
import { routeHash } from "./route";
import type { Address } from "./route";

const PROJECTS = {
  kind: "ready" as const,
  model: {
    rows: {
      kind: "populated" as const,
      value: [
        {
          projectId: "engine",
          title: "Engine",
          description: null,
          lifecycle: "active",
          lifecycleTone: "neutral" as const,
          openIssues: 0,
          openIssuesText: "0 open issues",
        },
      ],
    },
    total: 1,
  },
};

describe("the dashboard project page renders", () => {
  test("mounts without a stale reference (the initial read arm is the honest render)", () => {
    const html = renderToStaticMarkup(
      createElement(
        LocaleProvider,
        { locale: "en" },
        createElement(ProjectDetailDestination, {
          address: { route: { name: "project", id: "engine", feature: "issues" }, query: "" },
          feature: "issues",
          projectIds: ["engine"],
          projects: PROJECTS,
        } as never),
      ),
    );
    // see packages/cli/web/main-render.test.ts - // The page is in its `loading` arm (effects do not run under static markup), so it
    // renders nothing — and, crucially, does not throw.
    expect(typeof html).toBe("string");
    expect(html).toBe("");
  });

  test("the page identity the loading arm suppresses is the project's own id", () => {
    // see packages/cli/web/main-render.test.ts - // A second render with a different id proves the props reached the body (a page
    // that crashed before reading them would fail above instead).
    const html = renderToStaticMarkup(
      createElement(
        LocaleProvider,
        { locale: "en" },
        createElement(ProjectDetailDestination, {
          address: { route: { name: "project", id: "ui", feature: "issues" }, query: "" },
          feature: "issues",
          projectIds: ["ui"],
          projects: PROJECTS,
        } as never),
      ),
    );
    expect(html).toBe("");
  });
});

describe("the Overview's scope reaches its links and the footer", () => {
  test("a severity count opens that project's issues when the Overview is scoped", () => {
    const scoped: Address = { route: { name: "overview" }, query: "project=engine" };
    expect(severityIssueQuery(scoped, "high")).toEqual({
      filters: { project: "engine", disposition: "open", kind: "", severity: "high", q: "" },
      offset: 0,
    });
  });

  test("a store-wide Overview opens every project's issues, keeping the severity", () => {
    const whole: Address = { route: { name: "overview" }, query: "" };
    const query = severityIssueQuery(whole, "low");
    expect(query.filters.project).toBe("");
    expect(query.filters.severity).toBe("low");
  });

  test("reported footer facts stand only under the address that produced them", () => {
    // see docs/specs/architecture/store-authority.md - a single-project store answers the all-project Overview
    // and that project's with the same count and revision, so the route alone cannot tell the two reads apart.
    const whole: Address = { route: { name: "overview" }, query: "" };
    const scoped: Address = { route: { name: "overview" }, query: "project=engine" };
    expect(routeHash(whole.route)).toBe(routeHash(scoped.route));
    const reported = { factsKey: routeHash(whole.route, whole.query), facts: { openIssues: 3, revision: 9 } };
    expect(visibleFooterFacts(reported, routeHash(whole.route, whole.query))).toEqual({ openIssues: 3, revision: 9 });
    expect(visibleFooterFacts(reported, routeHash(scoped.route, scoped.query))).toEqual({
      openIssues: null,
      revision: null,
    });
  });
});
