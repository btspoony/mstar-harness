/** see packages/cli/web/main-render.test.ts - The repository Milestones destination, rendered. `main.tsx` is the browser entry the bundler ships, and before this file nothing in the suite imported it: a stale identifier inside the page body compiled into the bundle unseen and failed only when a human opened the dashboard. Mounting the REAL page here runs its render path — hooks and the milestone read's initial loading arm. `renderToStaticMarkup` does not run effects, so the page renders its `loading` arm (nothing) until a read answers. That is enough for this test's contract: the page's body executes without throwing, and the module's entry `mount()` no-ops without a document. */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { LocaleProvider } from "@mstar-harness/ui";

import { MilestonesDestination, severityIssueQuery, visibleFooterFacts } from "./main";
import { routeHash } from "./route";
import type { Address } from "./route";
import { issuesPath } from "./issues-data";

describe("the dashboard milestones page renders", () => {
  test("mounts without a stale reference (the initial read arm is the honest render)", () => {
    const html = renderToStaticMarkup(
      createElement(LocaleProvider, { locale: "en" }, createElement(MilestonesDestination)),
    );
    expect(typeof html).toBe("string");
    expect(html).toBe("");
  });
});

describe("the Overview's links and the footer stay repository-scoped", () => {
  test("a residual severity opens the repository issue list with that severity", () => {
    const query = severityIssueQuery("high");
    expect(query.filters).toMatchObject({ disposition: "open", severity: "high" });
    expect(issuesPath(query)).not.toContain("project=");
  });

  test("reported footer facts stand only under the address that produced them", () => {
    const whole: Address = { route: { name: "overview" }, query: "" };
    const filtered: Address = { route: { name: "overview" }, query: "severity=high" };
    const reported = { factsKey: routeHash(whole.route, whole.query), facts: { openIssues: 3, revision: 9 } };
    expect(visibleFooterFacts(reported, routeHash(whole.route, whole.query))).toEqual({ openIssues: 3, revision: 9 });
    expect(visibleFooterFacts(reported, routeHash(filtered.route, filtered.query))).toEqual({
      openIssues: null,
      revision: null,
    });
  });
});
